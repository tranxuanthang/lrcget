import { describe, expect, it } from 'vitest'
import { groupBeats, heldBeat, putBeat } from './recordedBeats.js'

const beat = (t, len = null, color = null) => ({ t, color, len })
const options = { gap: 2, before: 0.4, after: 0.4, duration: 200 }

describe('heldBeat', () => {
  it('keeps how long the key was held, but not for a tap', () => {
    expect(heldBeat(10, 10.52)).toEqual(beat(10, 0.52))
    expect(heldBeat(10, 10.08)).toEqual(beat(10))
  })
})

describe('putBeat', () => {
  it('replaces the beats it overlaps and keeps the order', () => {
    const beats = [beat(1, 0.5), beat(2, 0.5), beat(3, 0.5)]
    expect(putBeat(beats, beat(1.9, 0.4)).map(b => b.t)).toEqual([1, 1.9, 3])
    expect(putBeat(beats, beat(1.6, 0.2)).map(b => b.t)).toEqual([1, 1.6, 2, 3])
  })
})

describe('groupBeats', () => {
  it('cuts at long pauses, with room before the first and after the last beat', () => {
    const recorded = [beat(10, 0.5), beat(11.8, 0.5), beat(20), beat(20.5, 0.3)]
    expect(groupBeats(recorded, [], options)).toEqual({
      created: [
        { start: 9.6, end: 12.7, beats: recorded.slice(0, 2) },
        { start: 19.6, end: 21.2, beats: recorded.slice(2) },
      ],
      extended: [],
    })
  })

  it('measures the pause from the end of a long beat', () => {
    expect(groupBeats([beat(10, 3), beat(14)], [], options).created).toHaveLength(1)
    expect(groupBeats([beat(10), beat(14)], [], options).created).toHaveLength(2)
  })

  it('shares the pause when it is too short for both margins', () => {
    const { created } = groupBeats([beat(10, 0.5), beat(11, 0.5)], [], {
      ...options,
      gap: 0.3,
      before: 0.6,
      after: 0.4,
    })
    expect(created.map(s => [s.start, s.end])).toEqual([
      [9.4, 10.7],
      [10.7, 11.9],
    ])
  })

  it('cuts where the type changes, however short the pause', () => {
    const recorded = [beat(10, 0.4), beat(10.5, 0.4), beat(11.5), beat(11.7)]
    const { created } = groupBeats(recorded, [], { ...options, cuts: [11.5] })
    expect(created.map(s => [s.start, s.end, s.beats.length])).toEqual([
      [9.6, 11.2, 2],
      [11.2, 12.25, 2],
    ])
  })

  it('stays inside the song', () => {
    const { created } = groupBeats([beat(0.1), beat(199.7, 0.2)], [], options)
    expect(created[0].start).toBe(0)
    expect(created[1].end).toBe(200)
  })

  it('adds beats to the section they fall in, and does not run over it', () => {
    const sections = [
      { start: 10, end: 12, beats: [beat(10.5), beat(11.8, null)] },
      { start: 30, end: null, beats: [] },
    ]
    const recorded = [beat(9.8, 0.1), beat(11.7, 0.5), beat(12.7, 0.3)]
    const { created, extended } = groupBeats(recorded, sections, options)
    expect(extended).toEqual([{ index: 0, end: 12.6, beats: [beat(10.5), beat(11.7, 0.5)] }])
    expect(created.map(s => [s.start, s.end])).toEqual([
      [9.4, 10],
      [12.6, 13.4],
    ])
  })

  it('never puts a beat outside its section', () => {
    const recorded = Array.from({ length: 60 }, (_, i) => beat(i * 1.37 + (i % 7) * 0.09, 0.3))
    const sections = [{ start: 20, end: 24, beats: [] }]
    for (const gap of [0, 0.5, 1, 1.1, 3]) {
      const { created, extended } = groupBeats(recorded, sections, { ...options, gap })
      const all = [...created, ...extended.map(e => ({ ...e, start: 20 }))].sort(
        (a, b) => a.start - b.start
      )
      expect(all.flatMap(s => s.beats)).toHaveLength(60)
      all.forEach((s, i) => {
        expect(s.beats.every(b => b.t >= s.start && b.t < s.end)).toBe(true)
        if (i) expect(s.start).toBeGreaterThanOrEqual(all[i - 1].end)
      })
    }
  })
})
