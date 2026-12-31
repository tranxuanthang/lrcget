import { describe, expect, it } from 'vitest'
import { applyTimes } from './sungLines.js'
import { isUsed, lyricWords, sungWords, wordsApart } from './wordLanes.js'

const line = {
  id: 1,
  text: '🐼Y yo te',
  start_ms: 10000,
  end_ms: 12000,
  words: [
    { text: '🐼Y ', start_ms: 10000, end_ms: 10400 },
    { text: 'yo ', start_ms: 10500 },
    { text: 'te', start_ms: 11000 },
  ],
}
const entry = {
  text: '🐼Y yo te',
  start: 10.2,
  end: 12.1,
  words: [
    [10.21, 10.5],
    [10.75, 11.3],
    [11.2, 12.1],
  ],
}

describe('the words to compare', () => {
  it('are read from the lyrics', () => {
    expect(lyricWords(line)).toEqual([
      { text: '🐼Y', start: 10, end: 10.4 },
      { text: 'yo', start: 10.5, end: 11 },
      { text: 'te', start: 11, end: 12 },
    ])
    expect(lyricWords({ ...line, words: [] })).toBe(null)
  })

  it('and from the sung ones, moved', () => {
    const words = sungWords(entry, -0.1)
    expect(words.map(w => [w.text, +w.start.toFixed(2), +w.end.toFixed(2)])).toEqual([
      ['🐼Y', 10.1, 10.4],
      ['yo', 10.65, 11.1],
      ['te', 11.1, 12],
    ])
    expect(sungWords(entry, 0, 'other text')).toBe(null)
  })

  it('tell how far apart they are', () => {
    expect(wordsApart(line, entry)).toBeCloseTo(0.25)
    expect(wordsApart({ ...line, words: [] }, entry)).toBe(0)
    expect(wordsApart(line, { ...entry, words: [] })).toBe(0)
  })

  it('tell if the sung times are in the lyrics', () => {
    const time = { id: 1, start: entry.start, end: entry.end, words: entry.words }
    const only = applyTimes([line], [time])[0]
    const all = applyTimes([line], [time], { withWords: true })[0]
    expect([line, only, all].map(l => isUsed(l, entry, 0, false))).toEqual([false, true, true])
    expect([line, only, all].map(l => isUsed(l, entry, 0, true))).toEqual([false, false, true])
    expect(isUsed(all, entry, -0.07, true)).toBe(false)
  })
})
