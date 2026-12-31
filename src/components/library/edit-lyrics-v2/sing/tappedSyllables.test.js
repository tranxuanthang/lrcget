import { describe, expect, it } from 'vitest'
import { parseLyricsfile, serializeLyricsfile } from '@/utils/lyricsfile.js'
import { earlier, joinTimes } from './bothTimes.js'
import { applyTimes } from './sungLines.js'
import { countLine, matchTaps } from './tappedLines.js'
import { isUsed, lyricWords } from './wordLanes.js'

const text = '🐼Ah, tu nombre olvidé yo preguntar'
const starts = [49.05, 50.77, 50.93, 51.12, 51.28, 51.72, 51.89, 52.81, 53.59, 54.29, 54.94]
const tapped = at => at.map((t, i) => ({ t, end: (at[i + 1] ?? t + 1.5) - 0.08 }))
const line = { id: 1, text, start_ms: 50700, end_ms: 56000, words: [] }

describe('tapped syllables', () => {
  it('go to the YAML inside their words', () => {
    const [found] = matchTaps(tapped(starts), [{ text, start: 50.7 }], true)
    const time = { id: 1, ...earlier(found, 0.14) }
    const lines = applyTimes([line], [time], { withWords: true })
    const saved = parseLyricsfile(serializeLyricsfile({ syncedLines: lines, plainLyrics: text }))
    const words = saved.document.lines[0].words
    expect(words.map(word => word.text).join('')).toBe(text)
    expect(words.map(word => word.syllables?.map(one => [one.text, one.start_ms]))).toEqual([
      undefined,
      undefined,
      [
        ['nom', 50790],
        ['bre ', 50980],
      ],
      [
        ['ol', 51140],
        ['vi', 51580],
        ['dé ', 51750],
      ],
      undefined,
      [
        ['pre', 53450],
        ['gun', 54150],
        ['tar', 54800],
      ],
    ])
    for (const word of words.filter(word => word.syllables)) {
      expect(word.syllables[0].start_ms).toBe(word.start_ms)
      expect(word.syllables.at(-1).end_ms).toBe(word.end_ms)
    }
    // it's the same one; without syllables, it can be used again
    expect(isUsed(lines[0], { text, ...time }, 0, true)).toBe(true)
    const bare = {
      ...lines[0],
      words: lines[0].words.map(word => ({ ...word, syllables: undefined })),
    }
    expect(isUsed(bare, { text, ...time }, 0, true)).toBe(false)
    expect(isUsed(bare, { text, ...time, syllables: null }, 0, true)).toBe(true)
    // moved without its words being timed again
    const later = applyTimes(lines, [{ id: 1, start: 49.91, end: 56.4, words: [] }])
    expect(lyricWords(later[0])[2].syllables.map(one => +one.start.toFixed(2))).toEqual([
      51.79, 51.98,
    ])
  })

  it('are not guessed when there are too few or too many taps', () => {
    for (const at of [starts.slice(0, 9), [...starts, 55.4]]) {
      const [found] = matchTaps(tapped(at), [{ text, start: 49 }], true)
      expect(found.syllables.every(parts => parts === null)).toBe(true)
    }
  })

  it('may be joined with the next word', () => {
    expect(countLine('Que tu cuerpo es alegría', true).joins).toEqual([4])
    const at = [1, 1.2, 1.4, 1.6, 2, 2.2, 2.4, 2.6]
    const [found] = matchTaps(tapped(at), [{ text: 'Que tu cuerpo es alegría' }], true)
    // "po" and "es" share the tap at 1.6
    expect(found.syllables[2].map(([, t]) => t)).toEqual([1.4, 1.6])
    expect(found.words[3][0]).toBeCloseTo(1.8)
    expect(found.words[4][0]).toBe(2)
  })

  it('are put in the words the voice timed, if they fit', () => {
    const taps = {
      start: 1,
      end: 3,
      clear: 1,
      words: [
        [1, 2],
        [2, 3],
      ],
      syllables: [
        [
          ['a', 1],
          ['b', 1.5],
        ],
        [
          ['c', 2],
          ['d', 2.5],
        ],
      ],
    }
    const voice = {
      start: 1.1,
      end: 3,
      clear: 0.9,
      words: [
        [1.1, 1.9],
        [2.6, 3],
      ],
    }
    const [both] = joinTimes([voice], [taps])
    expect(both.syllables).toEqual([
      [
        ['a', 1.1],
        ['b', 1.5],
      ],
      null,
    ])
  })
})
