import { describe, expect, it } from 'vitest'
import { isUnused, markedParts, partAt } from './cueMarks.js'

const marks = { from: 5, full: 10, ends: 90, to: 94 }

describe('partAt', () => {
  it('tells the parts of the song apart', () => {
    expect([0, 5, 10, 89.9, 90, 94].map(t => partAt(marks, t))).toEqual([
      'unused',
      'fade',
      'full',
      'full',
      'fade',
      'unused',
    ])
  })

  it('uses the whole song without marks', () => {
    expect(partAt(null, 0)).toBe('full')
  })
})

describe('markedParts', () => {
  it('leaves out the empty ones', () => {
    expect(markedParts({ from: 0, full: 0, ends: 90, to: 90 }, 100)).toEqual([
      { kind: 'unused', start: 90, end: 100 },
    ])
    expect(markedParts(marks, 100)).toHaveLength(4)
    expect(markedParts(null, 100)).toEqual([])
  })
})

describe('isUnused', () => {
  it('needs the whole section to be outside', () => {
    expect(isUnused(marks, { start: 1, end: 5 })).toBe(true)
    expect(isUnused(marks, { start: 1, end: 6 })).toBe(false)
    expect(isUnused(marks, { start: 94, end: 99 })).toBe(true)
    expect(isUnused(marks, { start: 1, end: null })).toBe(false)
    expect(isUnused(null, { start: 1, end: 5 })).toBe(false)
  })
})
