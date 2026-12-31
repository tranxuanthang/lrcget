import { fitSyllables, moveSyllables } from '@/utils/wordSyllables.js'

// Which lines a take is for, and putting the times it gives in them.

// A line's part is the emoji it starts with (🐼, 🗣️): who sings it. '' if it has none.
const MARK =
  /^\s*(\p{Extended_Pictographic}[\p{Emoji_Modifier}\uFE0F]*(?:\u200D\p{Extended_Pictographic}[\p{Emoji_Modifier}\uFE0F]*)*)/u

export const partOf = text => (text ?? '').match(MARK)?.[1] ?? ''

const isBlank = line => !(line.text ?? '').trim()

// The parts there are, in the order they come: [{ part, count }]
export const partsOf = lines => {
  const counts = new Map()
  for (const line of lines) {
    if (isBlank(line)) continue
    const part = partOf(line.text)
    counts.set(part, (counts.get(part) ?? 0) + 1)
  }
  return [...counts].map(([part, count]) => ({ part, count }))
}

// `part`: a mark, '' for the lines without one, null for all
export const isInPart = (line, part) =>
  !isBlank(line) && (part === null || partOf(line.text) === part)

// The lines of a take, from its first one: the one with that text closest to that time
// (it may have moved since, and a chorus has the same text every time).
export const linesToSing = (lines, part, { first, text }) => {
  const own = lines.filter(line => isInPart(line, part))
  const far = line => Math.abs((line.start_ms ?? Infinity) / 1000 - first)
  const same = own.filter(line => line.text === text)
  const start = (same.length ? same : own).reduce((a, b) => (a && far(a) <= far(b) ? a : b), null)
  return start ? own.slice(own.indexOf(start)) : []
}

// Whether a line sounds together with another one: nobody can sing both in one take
const TOGETHER = 300 // ms
export const isOverlapped = (line, lines) =>
  lines.some(
    other =>
      other !== line &&
      !isBlank(other) &&
      Math.min(line.end_ms, other.end_ms) - Math.max(line.start_ms, other.start_ms) > TOGETHER
  )

const ms = seconds => Math.max(0, Math.round(seconds * 1000))

// The line's own words moved with it; without them if they don't fit anymore
const moveWords = (line, start, end) => {
  const words = line.words ?? []
  const old = words[0]?.start_ms
  if (!Number.isFinite(old)) return words
  const by = start - old
  const moved = words.map(word => ({
    ...word,
    ...(Number.isFinite(word.start_ms) && { start_ms: word.start_ms + by }),
    ...(Number.isFinite(word.end_ms) && { end_ms: Math.min(end, word.end_ms + by) }),
    ...moveSyllables(word, by),
  }))
  return moved.every(word => !(word.start_ms >= end)) ? moved : []
}

const sungWords = (text, spans, start, end, syllables) => {
  const texts = text.match(/\S+\s*/g) ?? []
  if (texts.length !== spans.length) return null
  const starts = spans.map(([a], i) => (i ? ms(a) : start))
  for (let i = 1; i < starts.length; i++) starts[i] = Math.max(starts[i], starts[i - 1] + 10)
  if (starts[starts.length - 1] >= end) return null
  return texts.map((word, i) => {
    const last = Math.max(starts[i] + 10, Math.min(ms(spans[i][1]), starts[i + 1] ?? end))
    const parts = syllables?.[i]
    return fitSyllables({
      text: word,
      start_ms: starts[i],
      end_ms: last,
      syllables: parts?.map(([text, at], j) => ({
        text,
        start_ms: j ? ms(at) : starts[i],
        end_ms: parts[j + 1] ? ms(parts[j + 1][1]) : last,
      })),
    })
  })
}

const SILENCE = 1000 // ms; a shorter space between two lines needs no empty line

// `times`: [{ id, start, end, words, syllables }] in seconds. The lines are sorted again, and the empty
// ones next to a line that changed fill the space there is now, or go if there's none.
export const applyTimes = (lines, times, { withWords = false } = {}) => {
  const byId = new Map(times.map(time => [time.id, time]))
  if (!byId.size) return lines
  const blanks = new Map() // by the line before them
  const sung = []
  let last = null
  for (const line of lines) {
    if (isBlank(line)) {
      blanks.set(last, [...(blanks.get(last) ?? []), line])
      continue
    }
    last = line.id
    const time = byId.get(line.id)
    if (!time) {
      sung.push(line)
      continue
    }
    const start = ms(time.start)
    const end = Math.max(start + 100, ms(time.end))
    const words =
      (withWords && sungWords(line.text, time.words ?? [], start, end, time.syllables)) ||
      moveWords(line, start, end)
    sung.push({ ...line, start_ms: start, end_ms: end, words })
  }
  const at = line => (Number.isFinite(line.start_ms) ? line.start_ms : Infinity)
  const sorted = sung
    .map((line, i) => [line, i])
    .sort((a, b) => at(a[0]) - at(b[0]) || a[1] - b[1])
    .map(([line]) => line)

  const out = [...(blanks.get(null) ?? [])]
  let ended = 0
  sorted.forEach((line, i) => {
    out.push(line)
    ended = Math.max(ended, line.end_ms ?? line.start_ms ?? 0)
    const next = sorted[i + 1]
    const own = blanks.get(line.id) ?? []
    if (!own.length) return
    const changed = byId.has(line.id) || byId.has(next?.id)
    if (!changed) out.push(...own)
    else if (!next)
      out.push({
        ...own[0],
        start_ms: ended,
        end_ms: Math.max(ended, own[own.length - 1].end_ms ?? ended),
      })
    else if (next.start_ms - ended >= SILENCE)
      out.push({ ...own[0], start_ms: ended, end_ms: next.start_ms })
  })
  const opening = out[0]
  if (blanks.has(null) && sorted.length && byId.has(sorted[0].id) && opening)
    opening !== sorted[0] && (out[0] = { ...opening, end_ms: sorted[0].start_ms })
  return out
}
