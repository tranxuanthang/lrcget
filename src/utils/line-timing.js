// Timing edits for synced lines. Each returns a new line whose words run back to back.

export const LINE_NUDGE_MS = 100

// Nudges and squeezes never shorten a word below this; shorter words keep their length.
const MIN_WORD_DURATION_MS = 10

// Ends each word where the next one starts, and the last word at the line end.
export const linkWordEnds = (words, lineEndMs) =>
  words.map((word, index) => ({ ...word, end_ms: words[index + 1]?.start_ms ?? lineEndMs }))

const hasWordTimings = line =>
  Array.isArray(line.words) &&
  line.words.length > 0 &&
  line.words.every(word => Number.isFinite(word.start_ms))

// Word starts followed by the line end. A line without word timings counts as one word.
const getTimes = line => {
  const words = hasWordTimings(line) ? line.words : [line]
  const endMs = line.end_ms ?? words[words.length - 1].end_ms ?? Infinity
  return [...words.map(word => word.start_ms ?? -Infinity), endMs]
}

const withTimes = (line, times, startMs = line.start_ms) => {
  const lastTime = times[times.length - 1]
  const endMs = lastTime === Infinity ? undefined : lastTime
  const words = hasWordTimings(line)
    ? linkWordEnds(
        line.words.map((word, index) => ({ ...word, start_ms: times[index] })),
        endMs
      )
    : line.words

  return { ...line, start_ms: startMs, end_ms: endMs, words }
}

const moveLineStart = (line, timeMs) =>
  withTimes(line, [timeMs, ...getTimes(line).slice(1)], timeMs)

export const moveLineEnd = (line, timeMs) =>
  withTimes(line, [...getTimes(line).slice(0, -1), timeMs])

// Keeps every word's length. Stops at 0, since a line can't start before the track.
const shiftLine = (line, offsetMs) => {
  const offset = Math.max(offsetMs, -line.start_ms)
  return withTimes(
    line,
    getTimes(line).map(time => time + offset),
    line.start_ms + offset
  )
}

// Moves the first time later. A word that would get too short moves whole instead, and the next one
// gives up the time. Returns null if no word has room, or if a word would move without `canPush`.
const nudgeInward = (times, offsetMs, canPush) => {
  const nextTimes = [...times]
  nextTimes[0] += offsetMs

  for (let i = 1; i < times.length; i++) {
    if (times[i] - nextTimes[i - 1] >= MIN_WORD_DURATION_MS) return nextTimes
    if (!canPush) return null
    nextTimes[i] += offsetMs
  }

  return null
}

// Flips times around so the line end can be nudged with the line start's logic.
const mirror = times => times.map(time => -time).reverse()

// Both nudges return null when they aren't possible.
export const nudgeLineStart = (line, offsetMs, { canPush = true } = {}) => {
  const startMs = line.start_ms ?? 0
  if (offsetMs < 0) return moveLineStart(line, Math.max(0, startMs + offsetMs))

  const times = nudgeInward([startMs, ...getTimes(line).slice(1)], offsetMs, canPush)
  return times && withTimes(line, times, times[0])
}

export const nudgeLineEnd = (line, offsetMs, { canPush = true } = {}) => {
  const times = getTimes(line)
  const endMs = times[times.length - 1]
  if (endMs === Infinity) return null
  if (offsetMs > 0) return moveLineEnd(line, endMs + offsetMs)

  const nextTimes = nudgeInward(mirror(times), -offsetMs, canPush)
  return nextTimes && withTimes(line, mirror(nextTimes))
}

export const canNudgeLineStartLater = line => nudgeLineStart(line, LINE_NUDGE_MS) !== null

export const canNudgeLineEndEarlier = line => nudgeLineEnd(line, -LINE_NUDGE_MS) !== null

// Syncs move the start or end alone while it stays inside the first or last word. Past that word,
// the whole line shifts.
export const syncLineStart = (line, timeMs) => {
  const firstWordEndMs = getTimes(line)[1]
  const isPastFirstWord = timeMs >= firstWordEndMs && timeMs > line.start_ms
  return isPastFirstWord ? shiftLine(line, timeMs - line.start_ms) : moveLineStart(line, timeMs)
}

export const syncLineEnd = (line, timeMs) => {
  const [lastWordStartMs, endMs] = getTimes(line).slice(-2)
  const isBeforeLastWord = timeMs <= lastWordStartMs && timeMs < endMs && endMs !== Infinity
  return isBeforeLastWord ? shiftLine(line, timeMs - endMs) : moveLineEnd(line, timeMs)
}

// Ends the line at `timeMs` without moving its start. Words that no longer fit are squeezed in
// before the end, which lands slightly later if there isn't room for all of them.
export const fitLineEnd = (line, timeMs) => {
  const times = getTimes(line)
  const last = times.length - 1
  const minLengths = times.slice(1).map((time, index) => {
    const length = time - times[index]
    return length > 0 ? Math.min(length, MIN_WORD_DURATION_MS) : MIN_WORD_DURATION_MS
  })

  times[last] = Math.max(timeMs, times[0] + minLengths.reduce((total, length) => total + length, 0))
  for (let i = last - 1; i > 0; i--) {
    times[i] = Math.min(times[i], times[i + 1] - minLengths[i])
  }

  return withTimes(line, times)
}
