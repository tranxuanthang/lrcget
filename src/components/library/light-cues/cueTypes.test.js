import { describe, expect, it } from 'vitest'
import { beatEnd, beatLength } from './cueTypes.js'

describe('beatLength', () => {
  it('gives a tapped beat a flash that can be seen, shorter between fast beats', () => {
    const beats = [{ t: 1 }, { t: 1.1, len: null }, { t: 2, len: 0.4 }, { t: 3, len: null }]
    expect(beats.map((_, i) => beatLength(beats, i))).toEqual([0.065, 0.15, 0.4, 0.15])
    expect(beatEnd(beats, 1, 5)).toBeCloseTo(1.25)
  })
})
