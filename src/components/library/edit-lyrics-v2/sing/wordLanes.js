// The words of the lyrics (pink) and of the sung lyrics (blue), to be seen together.

import { fitSyllables } from '@/utils/wordSyllables.js'

const tokens = text => text.match(/\S+/g) ?? []

// The words the lyrics have, as [{ text, start, end }] in seconds; null if only the line is timed
export const lyricWords = line => {
  const words = (line.words ?? []).filter(
    word => word.text?.trim() && Number.isFinite(word.start_ms)
  )
  if (!words.length) return null
  return words.map((word, i) => ({
    text: word.text.trim(),
    start: word.start_ms / 1000,
    end: (word.end_ms ?? words[i + 1]?.start_ms ?? line.end_ms ?? word.start_ms + 300) / 1000,
    ...(word.syllables && {
      syllables: fitSyllables(word).syllables?.map(one => ({
        text: one.text.trim(),
        start: one.start_ms / 1000,
        end: one.end_ms / 1000,
      })),
    }),
  }))
}

// The same of a sung line. null if its text isn't the one that was sung anymore.
export const sungWords = (entry, by = 0, text = entry.text) => {
  const texts = tokens(text)
  if (!entry.words?.length || texts.length !== entry.words.length) return null
  return texts.map((word, i) => {
    const end = Math.min(entry.words[i][1], entry.words[i + 1]?.[0] ?? entry.end) + by
    const parts = entry.syllables?.[i]
    const same = parts?.map(([part]) => part).join('') === word
    return {
      text: word,
      start: (i ? entry.words[i][0] : entry.start) + by,
      end,
      ...(same && {
        syllables: parts.map(([text, at], j) => ({
          text,
          start: at + by,
          end: parts[j + 1] ? parts[j + 1][1] + by : end,
        })),
      }),
    }
  })
}

const SAME = 0.015 // seconds

// Whether the lyrics have the sung times already
export const isUsed = (line, entry, by = 0, withWords = false) => {
  const near = (a, b) => Math.abs(a - b) <= SAME
  if (!near(line.start_ms / 1000, entry.start + by) || !near(line.end_ms / 1000, entry.end + by))
    return false
  const mine = withWords && sungWords(entry, by, line.text)
  if (!mine) return true
  const theirs = lyricWords(line)
  return (
    theirs?.length === mine.length &&
    mine.every((word, i) => near(word.start, theirs[i].start)) &&
    // tapped again: the syllables are new
    (!mine.some(word => word.syllables) ||
      theirs.some(
        (word, i) =>
          word.syllables &&
          mine[i].syllables?.every((one, j) => near(one.start, word.syllables[j]?.start))
      ))
  )
}

// How far apart the words are, in seconds: the one that differs the most. 0 if there's none to compare
export const wordsApart = (line, entry, by = 0) => {
  const [theirs, mine] = [lyricWords(line), sungWords(entry, by, line.text)]
  if (!theirs || theirs.length !== mine?.length) return 0
  return Math.max(...mine.map((word, i) => Math.abs(word.start - theirs[i].start)))
}

const ROW = 18 // px of each lane

// lanes: [{ color, soft, items: [{ text, start, end, words, unsure }] }], from top to bottom.
// view: { from, seconds, now }: what part of the song is seen, and where it's playing.
export const drawLanes = (canvas, lanes, { from, seconds, now }) => {
  const ratio = window.devicePixelRatio || 1
  const [w, h] = [Math.round(canvas.clientWidth * ratio), Math.round(canvas.clientHeight * ratio)]
  if (canvas.width !== w) canvas.width = w
  if (canvas.height !== h) canvas.height = h
  const context = canvas.getContext('2d')
  context.clearRect(0, 0, w, h)
  context.font = `${11.5 * ratio}px sans-serif`
  context.textBaseline = 'middle'
  const x = time => ((time - from) / seconds) * w
  const box = (text, start, end, y, fill, alpha) => {
    const [a, b] = [x(start), Math.max(x(start) + 2 * ratio, x(end))]
    if (b < 0 || a > w) return
    context.save()
    context.beginPath()
    context.rect(a, y, b - a, (ROW - 2) * ratio)
    context.clip()
    context.globalAlpha = alpha
    context.fillStyle = fill
    context.fillRect(a, y, b - a, (ROW - 2) * ratio)
    context.globalAlpha = 1
    context.fillStyle = '#fff'
    context.fillRect(a, y, 1.5 * ratio, (ROW - 2) * ratio)
    // a long one is still read when its start is out of the view
    context.fillText(text, Math.max(a, 0) + 4 * ratio, y + (ROW / 2 - 0.5) * ratio)
    context.restore()
  }
  lanes.forEach(({ color, items }, i) => {
    const y = (i * ROW + 1) * ratio
    for (const { text, start, end, words, unsure, dim } of items) {
      if (x(Math.max(end, words?.at(-1)?.end ?? end)) < 0 || x(start) > w) continue
      const fill = unsure ? '#b45309' : color
      const alpha = dim ? 0.35 : 0.75
      if (!words) {
        box(text, start, end, y, fill, now >= start && now < end ? 1 : alpha)
        continue
      }
      context.globalAlpha = 0.25
      context.fillStyle = fill
      context.fillRect(x(start), y, x(end) - x(start), (ROW - 2) * ratio)
      context.globalAlpha = 1
      for (const word of words) {
        box(
          word.text,
          word.start,
          word.end,
          y,
          fill,
          now >= word.start && now < word.end ? 1 : dim ? 0.3 : 0.6
        )
        // where its other syllables start: a short mark at the bottom
        context.fillStyle = '#fff'
        for (const one of word.syllables?.slice(1) ?? [])
          context.fillRect(x(one.start), y + (ROW - 9) * ratio, 1.5 * ratio, 7 * ratio)
      }
    }
  })
}

export const lanesHeight = count => count * ROW + 2
