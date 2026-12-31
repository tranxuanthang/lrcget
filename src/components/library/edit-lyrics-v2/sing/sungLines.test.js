import { describe, expect, it } from 'vitest'
import { applyTimes, isInPart, isOverlapped, linesToSing, partOf, partsOf } from './sungLines.js'

const line = (id, text, start, end, words = []) => ({
  id,
  text,
  start_ms: start,
  end_ms: end,
  words,
})
const duo = [
  line(1, '🐼Yo sé', 1000, 2000),
  line(2, '🗣️Sé que quieres', 1500, 3000),
  line(3, '', 3000, 9000),
  line(4, 'Me quieres tener', 9000, 10000),
  line(5, '🐼Ah, tu nombre', 11000, 12000),
]
const brief = lines => lines.map(l => [l.id, l.start_ms, l.end_ms])

describe('the parts of a song', () => {
  it('are the emoji the lines start with', () => {
    expect(['🐼Yo', ' 🗣️Sé', 'Me', '👨‍🎤 a', '2 tacos', '', '¡Ay! 🐼'].map(partOf)).toEqual([
      '🐼',
      '🗣️',
      '',
      '👨‍🎤',
      '',
      '',
      '',
    ])
    expect(partsOf(duo)).toEqual([
      { part: '🐼', count: 2 },
      { part: '🗣️', count: 1 },
      { part: '', count: 1 },
    ])
  })

  it('pick the lines of a take', () => {
    const from = (part, first, text) => linesToSing(duo, part, { first, text }).map(l => l.id)
    expect(from('🐼', 1, '🐼Yo sé')).toEqual([1, 5])
    expect(from(null, 9, 'Me quieres tener')).toEqual([4, 5])
    expect(from(null, 10.5, 'it was edited')).toEqual([5])
    expect(from('🤖', 0, 'x')).toEqual([])
    const chorus = [
      line(1, 'a', 1000),
      line(2, 'b', 2000),
      line(3, 'a', 61000),
      line(4, 'b', 62000),
    ]
    expect(linesToSing(chorus, null, { first: 58, text: 'a' }).map(l => l.id)).toEqual([3, 4])
    expect(isInPart(duo[2], null)).toBe(false)
    expect(duo.map(l => isOverlapped(l, duo))).toEqual([true, true, false, false, false])
  })
})

describe('the times of a take', () => {
  it('go to its lines only, which may overlap others, and the silences fit again', () => {
    const out = applyTimes(duo, [{ id: 1, start: 1.7, end: 4.5, words: [] }])
    expect(brief(out)).toEqual([
      [2, 1500, 3000],
      [1, 1700, 4500],
      [4, 9000, 10000],
      [5, 11000, 12000],
    ])
    expect(brief(applyTimes(duo, [{ id: 2, start: 1.6, end: 4, words: [] }]))[2]).toEqual([
      3, 4000, 9000,
    ])
    expect(
      brief(applyTimes(duo, [{ id: 4, start: 3.2, end: 4, words: [] }])).map(l => l[0])
    ).toEqual([1, 2, 4, 5])
    expect(applyTimes(duo, [])).toBe(duo)
  })

  it('move the words there were, or put the sung ones', () => {
    const words = [
      { text: 'Me ', start_ms: 9000 },
      { text: 'quieres', start_ms: 9900, end_ms: 10000 },
    ]
    const lines = [line(1, 'Me quieres', 9000, 10000, words)]
    const time = {
      id: 1,
      start: 5,
      end: 6,
      words: [
        [5, 5.2],
        [5.3, 5.9],
      ],
    }
    expect(applyTimes(lines, [time])[0].words.map(w => w.start_ms)).toEqual([5000, 5900])
    expect(applyTimes(lines, [{ ...time, end: 5.5 }])[0].words).toEqual([])
    expect(applyTimes(lines, [time], { withWords: true })[0].words).toEqual([
      { text: 'Me ', start_ms: 5000, end_ms: 5200 },
      { text: 'quieres', start_ms: 5300, end_ms: 5900 },
    ])
    expect(words[0].start_ms).toBe(9000)
  })
})
