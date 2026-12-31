import { nextLineId } from '@/utils/lyricsfile.js'
import { applyTimes } from './sungLines.js'

// Lines that are sung in a take but aren't in the lyrics: finding them, and adding them.

const LONGEST = 0.5 // of a phrase that may be over a line, or over one that was found
const SHORTEST = 0.6 // seconds; in a take with recognized lines, less is a breath or a noise
const SILENCE = 1000 // ms, as in sungLines.js

const isBlank = line => !(line.text ?? '').trim()
const over = ([a, b], spans) =>
  spans.reduce((sum, [c, d]) => sum + Math.max(0, Math.min(b, d) - Math.max(a, c)), 0) / (b - a)

// `voice`: [[start, end]] of each phrase of the take, and `found`: of the lines that were recognized,
// in seconds. Gives [{ start, end, sure }]. Where the lyrics have a line it may just be that one, not
// recognized: if nothing was, it's given too, but not sure; otherwise it isn't.
export const findMissed = (voice, found, lines) => {
  const own = lines
    .filter(line => !isBlank(line) && Number.isFinite(line.start_ms))
    .map(line => [line.start_ms / 1000, (line.end_ms ?? line.start_ms + 1000) / 1000])
  return voice
    .filter(phrase => phrase[1] > phrase[0] && over(phrase, found) < LONGEST)
    .map(phrase => ({ start: phrase[0], end: phrase[1], sure: over(phrase, own) < LONGEST }))
    .filter(({ start, end, sure }) => !found.length || (sure && end - start >= SHORTEST))
}

// `times`: [{ text, start, end, words }] in seconds. Gives the lyrics with them and their ids; an empty
// line they are in goes around them.
export const addLines = (lines, times) => {
  const out = [...lines]
  const added = [...times]
    .sort((a, b) => a.start - b.start)
    .map(time => ({ ...time, id: nextLineId() }))
  for (const { id, text, start, end } of added) {
    const [from, to] = [Math.round(start * 1000), Math.round(end * 1000)]
    const next = out.findIndex(line => !isBlank(line) && line.start_ms > from)
    let at = next < 0 ? out.length : next
    const before = out[at - 1]
    const space = before && isBlank(before) ? before : null
    const line = { id, text, start_ms: from, end_ms: to, words: [] }
    // the space after it; the one before stays with its line, and applyTimes refits both
    const rest =
      space && Number.isFinite(space.end_ms) && space.end_ms - to >= SILENCE
        ? [{ ...space, id: nextLineId(), start_ms: to }]
        : []
    out.splice(at, 0, line, ...rest)
  }
  return {
    lines: applyTimes(out, added, { withWords: true }),
    ids: added.map(({ id }) => id),
  }
}
