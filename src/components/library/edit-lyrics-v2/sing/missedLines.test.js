import { describe, expect, it } from 'vitest'
import { addLines, findMissed } from './missedLines.js'

const line = (id, text, start, end) => ({ id, text, start_ms: start, end_ms: end, words: [] })
const song = [
  line(1001, 'Que te necesito', 54330, 56760),
  line(1002, '', 56760, 84705),
  line(1003, 'Procuro olvidarte', 84705, 86320),
]

describe('missed lines', () => {
  it('are what is sung where the lyrics have nothing', () => {
    const voice = [
      [54.3, 56.7],
      [62.7, 63.9],
      [84.7, 86.3],
    ]
    const at = found => findMissed(voice, found, song).map(p => [p.start, p.sure])
    // nothing was recognized: it may be a known line sung badly
    expect(at([])).toEqual([
      [54.3, false],
      [62.7, true],
      [84.7, false],
    ])
    expect(at([[54.3, 56.7]])).toEqual([[62.7, true]])
    expect(findMissed([[62.7, 63.1]], [[54.3, 56.7]], song)).toEqual([])
    expect(
      at([
        [54, 57],
        [62.5, 64],
      ])
    ).toEqual([])
  })

  it('are added in the empty line, which goes around them', () => {
    const words = [
      [62.6, 62.9],
      [62.9, 63.2],
      [63.2, 63.8],
    ]
    const { lines, ids } = addLines(song, [
      { text: 'De la Sierra', start: 70.1, end: 71.3, words: [] },
      { text: 'Hoy no más', start: 62.6, end: 63.8, words },
    ])
    expect(lines.map(l => [l.text, l.start_ms, l.end_ms])).toEqual([
      ['Que te necesito', 54330, 56760],
      ['', 56760, 62600],
      ['Hoy no más', 62600, 63800],
      ['', 63800, 70100],
      ['De la Sierra', 70100, 71300],
      ['', 71300, 84705],
      ['Procuro olvidarte', 84705, 86320],
    ])
    expect(lines[2].words.map(w => w.text)).toEqual(['Hoy ', 'no ', 'más'])
    expect(ids).toEqual([lines[2].id, lines[4].id])
    expect(new Set(lines.map(l => l.id)).size).toBe(7)
  })

  it('can go before the first line, after the last, and where there is no empty line', () => {
    const two = [line(1001, 'a', 5000, 6000), line(1002, 'b', 9000, 10000)]
    const at = start =>
      addLines(two, [{ text: 'x', start, end: start + 1, words: [] }]).lines.map(l => l.text)
    expect(at(1)).toEqual(['x', 'a', 'b'])
    expect(at(7)).toEqual(['a', 'x', 'b'])
    expect(at(12)).toEqual(['a', 'b', 'x'])
  })
})
