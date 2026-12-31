import { describe, expect, it } from 'vitest'
import { compareRows, mergeSung, pairSung } from './secondLyrics.js'

const line = (id, text, start) => ({ id, text, start_ms: start * 1000, end_ms: start * 1000 + 900 })
const sung = (text, was, start = was) => ({ text, was, start, end: start + 1, words: [] })
const song = [
  line(1, 'a', 10),
  line(2, 'coro', 20),
  { id: 9, text: '' },
  line(3, 'b', 30),
  line(4, 'coro', 80),
]

describe('the sung lyrics', () => {
  it('go with their lines, also when a chorus is repeated', () => {
    expect([...pairSung(song, [sung('coro', 80, 80.2), sung('a', 10)])].sort()).toEqual([
      [1, 1],
      [4, 0],
    ])
    // the song's line was moved to the sung time, or far from both
    expect(pairSung([line(1, 'a', 14)], [sung('a', 10, 14)]).get(1)).toBe(0)
    expect(pairSung([line(1, 'a', 50)], [sung('a', 10, 14)]).get(1)).toBe(0)
  })

  it('still go with a line whose text was corrected, but not with another one', () => {
    const lines = [line(1, 'Desde Navolato', 10), line(2, 'b', 12)]
    expect([...pairSung(lines, [sung('Sena Bolato', 10.2)])]).toEqual([[1, 0]])
    expect(pairSung(lines, [sung('x', 14)]).size).toBe(0)
  })

  it('keep the other lines when some are sung again', () => {
    const out = mergeSung(
      song,
      [sung('a', 10), sung('coro', 20), sung('coro', 80)],
      [sung('coro', 80, 79)]
    )
    expect(out.map(s => [s.text, s.start])).toEqual([
      ['a', 10],
      ['coro', 20],
      ['coro', 79],
    ])
  })

  it('are compared line by line', () => {
    const rows = compareRows(song, [sung('a', 10, 10.5), sung('gone', 50)], -0.1)
    expect(
      rows.map(r => [r.line?.id ?? null, r.index, r.by === null ? null : +r.by.toFixed(2)])
    ).toEqual([
      [1, 0, 0.4],
      [2, null, null],
      [3, null, null],
      [null, 1, null],
      [4, null, null],
    ])
  })
})
