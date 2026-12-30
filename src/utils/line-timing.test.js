import { describe, expect, it } from 'vitest'
import { linkWordEnds } from './line-timing.js'

describe('linkWordEnds', () => {
  it('replaces stale ends, such as the one a merged word keeps from its first half', () => {
    const words = [
      { text: 'ab', start_ms: 0, end_ms: 1000 },
      { text: 'c', start_ms: 2000 },
    ]
    expect(linkWordEnds(words, 3000).map(word => word.end_ms)).toEqual([2000, 3000])
  })
})
