import { describe, expect, it } from 'vitest'
import { earlier, joinTimes, tapsBehind } from './bothTimes.js'

const time = (start, clear = 0.7) => ({ start, end: start + 2, clear, words: [[start, start + 2]] })
const brief = times => times.map(t => t && [t.start, t.by, t.sure, t.other])

describe('voice and taps at once', () => {
  it('know how late the finger is, leaving out lines that are elsewhere', () => {
    const voice = [time(10), time(15), time(20), time(25), time(40, 0.1)]
    expect(
      tapsBehind(
        voice,
        [10.1, 15.12, 28, 25.08, 40.5].map(t => time(t))
      )
    ).toBeCloseTo(0.1)
    expect(tapsBehind(voice, [time(10.1), null, null, time(25.1), null])).toBe(null)
    expect(earlier(time(10), 0.5)).toMatchObject({ start: 9.5, end: 11.5, words: [[9.5, 11.5]] })
    expect(earlier(null, 1)).toBe(null)
  })

  it('check each other', () => {
    const voice = [time(10), time(15, 0.1), time(20, 0.1), time(25), time(30), null, time(40), null]
    const taps = [
      time(10.2, 1),
      time(15.1, 0.3),
      time(22, 1),
      time(28, 1),
      time(33, 0.2),
      time(35, 1),
      null,
      null,
    ]
    expect(brief(joinTimes(voice, taps))).toEqual([
      [10, 'both', true, undefined],
      [15, 'both', true, undefined], // an unclear voice where the taps are too
      [22, 'taps', true, 20],
      [25, 'voice', false, 28], // both look right: the user decides
      [30, 'voice', true, 33],
      [35, 'taps', true, undefined],
      [40, 'voice', true, undefined],
      null,
    ])
  })
})
