import { describe, expect, it } from 'vitest'
import { joinHyphens } from './hyphenSyllables.js'

const line = (texts, ends = false) => ({
  text: texts.join(''),
  start_ms: 1000,
  end_ms: 1000 + texts.length * 300,
  words: texts.map((text, i) => ({
    text,
    start_ms: 1000 + i * 300,
    ...(ends ? { end_ms: 1300 + i * 300 } : {}),
  })),
})
const says = texts => joinHyphens(line(texts)).words.map(w => w.syllables?.map(s => s.text) ?? w.text)

describe('joinHyphens', () => {
  it('joins the words that were cut, at the same times', () => {
    for (const ends of [false, true]) {
      const got = joinHyphens(line(['like ', 'sa-', 'te-', 'llites'], ends))
      expect(got.text).toBe('like satellites')
      expect(got.words[1]).toMatchObject({
        text: 'satellites',
        start_ms: 1300,
        syllables: [
          { text: 'sa', start_ms: 1300, end_ms: 1600 },
          { text: 'te', start_ms: 1600, end_ms: 1900 },
          { text: 'llites', start_ms: 1900, end_ms: 2200 },
        ],
      })
      expect(joinHyphens(got)).toBe(got)
    }
  })

  it('reads the ones in the lyrics', () => {
    expect(says(['🌹🎸Cú-', 'ra-', 'me'])).toEqual([['🌹🎸Cú', 'ra', 'me']])
    expect(says(['Any-', 'more, ', 'any-', 'more'])).toEqual([['Any', 'more, '], ['any', 'more']])
    expect(says(['super-', 'no, ', 'super-', 'no-', 'va'])).toEqual([
      ['super', 'no, '],
      ['super', 'no', 'va'],
    ])
    expect(says(['A-', 'rrhythmia'])).toEqual([['A', 'rrhythmia']])
    expect(says(['ma-', 'má'])).toEqual([['ma', 'má']])
  })

  it('leaves the "-" that is written', () => {
    expect(says(['uoh-', 'oh-', 'oh-', 'oh'])).toEqual([['uoh-', 'oh-', 'oh-', 'oh']])
    expect(says(['To-', 'to-', 'to ', 'todo'])).toEqual([['To-', 'to-', 'to '], 'todo'])
    expect(says(['(Ka-', 'ching, ', 'ka-', 'ching)'])).toEqual([['(Ka-', 'ching, '], ['ka-', 'ching)']])
    expect(says(['B-', 'I-', 'G'])).toEqual([['B-', 'I-', 'G']])
    expect(joinHyphens(line(['sa-', 'te'], true), { keep: true }).text).toBe('sa-te')
  })

  it("doesn't touch what isn't a cut", () => {
    for (const texts of [
      ['make-up'],
      ['Be-, ', 'be-, ', 'be-'],
      ['la ', 'matra- ', 'Matraca'],
      ['not ', 'resolv-'],
    ]) {
      const one = line(texts)
      expect(joinHyphens(one)).toBe(one)
    }
    const other = { ...line(['sa-', 'te']), text: 'something else' }
    expect(joinHyphens(other)).toBe(other)
  })
})
