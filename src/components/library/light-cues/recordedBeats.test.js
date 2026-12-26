import { describe, expect, it } from 'vitest'
import { fitSection, groupBeats, heldBeat, putBeats, recordBeat } from './recordedBeats.js'

const beat = (t, len = null, color = null) => ({ t, color, len })
const options = { gap: 2, before: 0.4, after: 0.4, duration: 200 }

describe('heldBeat', () => {
  it('keeps how long the key was held, but not for a tap', () => {
    expect(heldBeat(10, 10.52)).toEqual(beat(10, 0.52))
    expect(heldBeat(10, 10.08)).toEqual(beat(10))
  })
})

describe('putBeats', () => {
  it('replaces the beats it overlaps and keeps the order', () => {
    const beats = [beat(1, 0.5), beat(2, 0.5), beat(3, 0.5)]
    expect(putBeats(beats, [beat(1.9, 0.4)]).map(b => b.t)).toEqual([1, 1.9, 3])
    expect(putBeats(beats, [beat(1.6, 0.2)]).map(b => b.t)).toEqual([1, 1.6, 2, 3])
  })
})

describe('recordBeat', () => {
  const record = (times, len = null, beats = [], order = []) => {
    for (const t of times) {
      beats = recordBeat(beats, beat(t, len), order)
      order.push(t)
    }
    return { beats, order }
  }
  const fast = Array.from({ length: 20 }, (_, i) => Math.round((10 + i * 0.06) * 1000) / 1000)

  it('keeps every beat of a take, however fast', () => {
    expect(record(fast).beats.map(b => b.t)).toEqual(fast)
  })

  it('shortens a held beat that the next one of the take cuts off', () => {
    const { beats } = record([10, 10.195], 0.2)
    expect(beats).toEqual([beat(10, 0.195), beat(10.195, 0.2)])
  })

  it('replaces an earlier take after going back', () => {
    const first = record([10, 10.12, 10.24, 10.36, 12])
    const again = [10.03, 10.15, 10.27, 10.39]
    const { beats } = record(again, null, first.beats, first.order)
    expect(beats.map(b => b.t)).toEqual([...again, 12])
  })

  it('adds a tap that was missing between two fast ones', () => {
    const first = record([10, 10.24, 10.36])
    const { beats } = record([10.12], null, first.beats, first.order)
    expect(beats.map(b => b.t)).toEqual([10, 10.12, 10.24, 10.36])
  })
})

describe('groupBeats', () => {
  it('keeps fast taps when making sections, also inside an existing one', () => {
    const recorded = Array.from({ length: 8 }, (_, i) => beat(Math.round(1000 + i * 9) / 100))
    const { created } = groupBeats(recorded, [], { ...options, cuts: [recorded[4].t] })
    expect(created.map(s => s.beats.length)).toEqual([4, 4])
    expect(created[1].start).toBe(recorded[4].t)
    const { extended } = groupBeats(recorded, [{ start: 9, end: 12, beats: [] }], options)
    expect(extended[0].beats).toEqual(recorded)
  })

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

describe('fitSection', () => {
  const beats = [beat(60.31, 0.15), beat(60.55, 0.15)]
  it('cuts the empty parts around the beats', () => {
    expect(fitSection({ start: 59.87, end: 62, beats })).toEqual({ start: 60.21, end: 60.8 })
  })
  it('never makes a section longer', () => {
    expect(fitSection({ start: 59.87, end: 60.72, beats })).toEqual({ start: 60.21, end: 60.72 })
    expect(fitSection({ start: 60.25, end: 60.75, beats })).toBe(null)
  })
  it('leaves sections without beats or without an end', () => {
    expect(fitSection({ start: 1, end: 5, beats: [] })).toBe(null)
    expect(fitSection({ start: 1, end: null, beats })).toBe(null)
  })
})
