import { describe, expect, it } from 'vitest'
import { lookAround } from './stemLines.js'

const line = (id, start_ms, end_ms, text = 'a') => ({ id, text, start_ms, end_ms })
const at = (line, lines) => {
  const { from, to } = lookAround(line, lines)
  return [from, to].map(t => Math.round(t * 100) / 100)
}

describe('where to look for a line in the vocal stem', () => {
  it('is around it, up to the lines beside it', () => {
    const own = line(2, 10000, 12000)
    expect(at(own, [own])).toEqual([9, 13])
    expect(at(own, [line(1, 5000, 9800), own, line(3, 12100, 14000)])).toEqual([9.5, 12.4])
    expect(at(own, [line(1, 5000, 9800), line(4, 9800, 10000, ''), own])).toEqual([9.5, 13])
    expect(at(line(1, 400, 1000), [])).toEqual([0, 2])
  })

  it('has the whole line when another one sounds at the same time', () => {
    const own = line(2, 10000, 12000)
    expect(at(own, [line(1, 9000, 11000), own, line(3, 11000, 14000)])).toEqual([9.7, 12.3])
  })
})
