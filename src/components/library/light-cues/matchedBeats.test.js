import { describe, expect, it } from 'vitest'
import { alignSection, alignmentKey, splitAtCuts, suggestedType } from './matchedBeats.js'

const scores = entries => entries.map(([source, score]) => ({ source, score }))

describe('suggestedType', () => {
  it('suggests the best type for a manual section', () => {
    expect(suggestedType('manual', scores([['vocals', 0.4]]))).toBe('vocals')
    expect(suggestedType('manual', [])).toBe(null)
    expect(suggestedType('manual', undefined)).toBe(null)
  })

  it('questions a chosen type only when another fits better', () => {
    const list = scores([
      ['drums', 0.5],
      ['other', 0.48],
      ['bass', 0.4],
      ['kick', 0.25],
    ])
    expect(suggestedType('drums', list)).toBe(null)
    expect(suggestedType('other', list)).toBe(null)
    expect(suggestedType('bass', list)).toBe('drums')
    expect(suggestedType('vocals', list)).toBe('drums')
    // a kick is one of the drums
    expect(suggestedType('kick', list)).toBe(null)
  })

  it('never replaces a blackout', () => {
    expect(suggestedType('blackout', scores([['drums', 0.9]]))).toBe(null)
  })
})

describe('alignmentKey', () => {
  it('changes with the type and the times, not with lengths or colors', () => {
    const section = { source: 'kick', beats: [{ t: 1 }, { t: 2 }] }
    const key = alignmentKey(section)
    expect(
      alignmentKey({
        ...section,
        beats: [
          { t: 1, len: 0.4 },
          { t: 2, color: '#ff0000' },
        ],
      })
    ).toBe(key)
    expect(alignmentKey({ ...section, source: 'bass' })).not.toBe(key)
    expect(alignmentKey({ ...section, beats: [{ t: 1 }, { t: 2.01 }] })).not.toBe(key)
    expect(alignmentKey({ ...section, beats: [{ t: 1 }] })).not.toBe(key)
  })
})

describe('splitAtCuts', () => {
  it('gives each part its beats and shares the pause between them', () => {
    const beats = [
      { t: 10, len: 0.4 },
      { t: 10.5, len: 0.4 },
      { t: 11.5, len: null },
      { t: 15, len: null },
    ]
    const parts = splitAtCuts({ start: 9.5, end: 16, beats }, [2, 3], { before: 0.5, after: 0.5 })
    expect(parts).toEqual([
      { start: 9.5, end: 11.2, beats: beats.slice(0, 2) },
      { start: 11.2, end: 12.15, beats: beats.slice(2, 3) },
      { start: 14.5, end: 16, beats: beats.slice(3) },
    ])
  })
})

describe('alignSection', () => {
  const beat = (t, len = null, color = null) => ({ t, color, len })
  const section = { start: 10, end: 12, beats: [beat(10.1, 0.4, '#ff0000'), beat(11)] }

  it('moves the beats and keeps their length and color', () => {
    expect(alignSection(section, [10.05, 11], {})).toEqual({
      start: 10,
      end: 12,
      beats: [beat(10.05, 0.4, '#ff0000'), beat(11)],
      moved: 1,
    })
  })

  it('grows the section to keep its beats, but not over its neighbours', () => {
    expect(alignSection(section, [9.95, 12.03], {})).toMatchObject({ start: 9.95, end: 12.05 })
    const between = alignSection(section, [9.95, 12.03], { min: 10, max: 12 })
    expect(between).toEqual({ ...section, moved: 0 })
  })

  it('can leave some beats alone', () => {
    const { beats } = alignSection(section, [10.05, 10.95], { only: b => b.t > 10.5 })
    expect(beats.map(b => b.t)).toEqual([10.1, 10.95])
  })
})
