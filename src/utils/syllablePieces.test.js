import { describe, expect, it } from 'vitest'
import { syllables } from '@/components/library/edit-lyrics-v2/sing/tappedLines.js'
import { cutPieces, cutsWord, fromPieces, toPieces } from './wordSyllables.js'

const words = [
  { text: 'Yo ', start_ms: 100 },
  {
    text: 'quiero ',
    start_ms: 300,
    syllables: [
      { text: 'quie', start_ms: 300, end_ms: 500 },
      { text: 'ro ', start_ms: 500, end_ms: 900 },
    ],
  },
  { text: 'más', start_ms: 900, end_ms: 1200 },
]

describe('pieces', () => {
  it('goes to pieces and back', () => {
    const pieces = toPieces(words)
    expect(pieces.map(p => p.text)).toEqual(['Yo ', 'quie', 'ro ', 'más'])
    expect(pieces.map(p => p.inWord === true)).toEqual([false, false, true, false])
    expect(fromPieces(pieces, 1200)).toEqual(words)
  })

  it('moves one syllable, and joins two', () => {
    const pieces = toPieces(words)
    pieces[2].start_ms = 650
    expect(fromPieces(pieces, 1200)[1].syllables.map(s => [s.start_ms, s.end_ms])).toEqual([
      [300, 650],
      [650, 900],
    ])
    const joined = [pieces[0], { ...pieces[1], text: 'quiero ' }, pieces[3]]
    expect(fromPieces(joined, 1200)[1].syllables).toBeUndefined()
  })

  it('ends a last syllable with the line', () => {
    const [word] = fromPieces(
      [
        { text: 'a', start_ms: 0 },
        { text: 'mor', start_ms: 200, inWord: true },
      ],
      700
    )
    expect(word.syllables[1].end_ms).toBe(700)
    expect('end_ms' in word).toBe(false)
  })

  it('cuts the words that are whole', () => {
    const divide = text => syllables(text, true)
    const pieces = toPieces([
      { text: '🐼Ah, ', start_ms: 0 },
      { text: 'olvidé ', start_ms: 300 },
      { text: 'y luego ', start_ms: 900 },
      { text: '좋아?', start_ms: 1200 },
    ])
    const ends = [300, 900, 1200, 1600]
    const got = cutPieces(pieces, divide, i => ends[i])
    expect(got.map(p => p.text)).toEqual(['🐼Ah, ', 'ol', 'vi', 'dé ', 'y luego ', '좋', '아?'])
    expect(got.map(p => p.start_ms)).toEqual([0, 300, 500, 700, 900, 1200, 1400])
    expect(cutPieces(got, divide, () => 9999)).toEqual(got)
  })

  it('knows a cut inside a word', () => {
    expect(cutsWord('quie', 'ro')).toBe(true)
    expect(cutsWord('y ', 'luego')).toBe(false)
    expect(cutsWord('僕', 'は')).toBe(false)
    expect(cutsWord('좋', '아')).toBe(true)
  })
})
