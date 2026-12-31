import { describe, expect, it } from 'vitest'
import { followTap } from './followTaps.js'

const line = (id, voice, start, end, most, least = most) => ({ id, voice, start, end, least, most })
// 1 and 2 are sung by one; 9 sounds over both; 3 starts a bit before 2 ends
const song = [
  line(1, 'a', 10, 12, 5),
  line(9, 'b', 11, 13.5, 4),
  line(2, 'a', 12.5, 17, 5),
  line(3, 'b', 16.4, 19, 4),
  line(4, 'b', 25, 27, 4),
]
const every = (start, count, step = 0.3) =>
  Array.from({ length: count }, (_, i) => start + i * step)
const follow = taps => {
  let state = null
  return taps.map(t => (state = followTap(state, t, song, 10)))
}
const brief = states => states.map(s => `${s.id}.${s.count}`).join(' ')

describe('the syllable being tapped', () => {
  it('goes through the lines one singer can sing', () => {
    const out = follow([...every(10, 5), ...every(12.5, 5), ...every(16.4, 4)])
    expect(brief(out)).toBe('1.1 1.2 1.3 1.4 1.5 2.1 2.2 2.3 2.4 2.5 3.1 3.2 3.3 3.4')
    expect(out.every(s => s.off === 0)).toBe(true)
  })

  it('stays behind after a missed one, until the next line', () => {
    const out = follow([10, 10.3, 10.9, 11.2, ...every(12.5, 2)])
    expect(brief(out)).toBe('1.1 1.2 1.3 1.4 2.1 2.2')
    expect(out[4].off).toBe(-1)
  })

  it('counts the ones too many, and finds its line after some that were not tapped', () => {
    const out = follow([...every(10, 5), 11.25, 11.3, 25.1, 25.4])
    expect(brief(out)).toBe('1.1 1.2 1.3 1.4 1.5 1.6 1.7 4.1 4.2')
    expect(out[7].off).toBe(2)
  })

  it('gives nothing without lines', () => expect(followTap(null, 1, [])).toBe(null))
})
