import { describe, expect, it } from 'vitest'
import {
  LINE_NUDGE_MS,
  canNudgeLineEndEarlier,
  canNudgeLineStartLater,
  fitLineEnd,
  linkWordEnds,
  moveLineEnd,
  nudgeLineEnd,
  nudgeLineStart,
  syncLineEnd,
  syncLineStart,
} from './line-timing.js'

// [1000, 500] from 10000 gives words at 10000 and 11000 in a line ending at 11500.
const timedLine = (lengths, startMs = 10000) => {
  const words = []
  let timeMs = startMs
  for (const length of lengths) {
    words.push({ text: 'la', start_ms: timeMs, end_ms: timeMs + length })
    timeMs += length
  }
  return { text: 'la'.repeat(lengths.length), start_ms: startMs, end_ms: timeMs, words }
}

const threeWords = () => timedLine([1000, 1000, 1000])
const untimedLine = (start_ms, end_ms) => ({ text: 'la', start_ms, end_ms, words: [] })

// Word starts followed by the line end, after checking that the words leave no gaps.
const timesOf = line => {
  const starts = line.words.map(word => word.start_ms)
  expect(starts[0]).toBe(line.start_ms)
  expect(line.words.map(word => word.end_ms)).toEqual([...starts.slice(1), line.end_ms])
  return [...starts, line.end_ms]
}

const repeat = (count, edit, line) => {
  let nextLine = line
  for (let i = 0; i < count; i++) nextLine = edit(nextLine)
  return nextLine
}

const startLater = line => nudgeLineStart(line, LINE_NUDGE_MS)
const endEarlier = line => nudgeLineEnd(line, -LINE_NUDGE_MS)

describe('linkWordEnds', () => {
  it('replaces stale ends, such as the one a merged word keeps from its first half', () => {
    const words = [
      { text: 'ab', start_ms: 0, end_ms: 1000 },
      { text: 'c', start_ms: 2000 },
    ]
    expect(linkWordEnds(words, 3000).map(word => word.end_ms)).toEqual([2000, 3000])
  })
})

describe('inward nudges', () => {
  it.each([
    [9, [10900, 11000, 12000, 13000]],
    [11, [11100, 11200, 12000, 13000]],
    [19, [11900, 12000, 12100, 13000]],
    [27, [12700, 12800, 12900, 13000]],
  ])('moves the start later %i times', (count, expected) => {
    expect(timesOf(repeat(count, startLater, threeWords()))).toEqual(expected)
  })

  it.each([
    [9, [10000, 11000, 12000, 12100]],
    [11, [10000, 11000, 11800, 11900]],
    [19, [10000, 10900, 11000, 11100]],
    [27, [10000, 10100, 10200, 10300]],
  ])('moves the end earlier %i times', (count, expected) => {
    expect(timesOf(repeat(count, endEarlier, threeWords()))).toEqual(expected)
  })

  it('refuses once no word has room', () => {
    const fullStart = repeat(27, startLater, threeWords())
    const fullEnd = repeat(27, endEarlier, threeWords())

    expect(startLater(fullStart)).toBeNull()
    expect(endEarlier(fullEnd)).toBeNull()
    expect(canNudgeLineStartLater(fullStart)).toBe(false)
    expect(canNudgeLineEndEarlier(fullEnd)).toBe(false)
    expect(canNudgeLineStartLater(threeWords())).toBe(true)
    expect(canNudgeLineEndEarlier(threeWords())).toBe(true)
  })

  it('shortens a word to 10 ms but no further', () => {
    expect(timesOf(startLater(timedLine([110, 1000])))).toEqual([10100, 10110, 11110])
    expect(timesOf(startLater(timedLine([109, 1000])))).toEqual([10100, 10209, 11109])
  })

  it('keeps the length of words that are already shorter', () => {
    expect(timesOf(startLater(timedLine([100, 5, 1000])))).toEqual([10100, 10200, 10205, 11105])
  })

  it('stops instead of pushing when pushing is not allowed', () => {
    const noPush = { canPush: false }
    expect(timesOf(nudgeLineStart(timedLine([110, 1000]), 100, noPush))).toEqual([
      10100, 10110, 11110,
    ])
    expect(nudgeLineStart(timedLine([100, 1000]), 100, noPush)).toBeNull()
    expect(timesOf(nudgeLineEnd(timedLine([1000, 110]), -100, noPush))).toEqual([
      10000, 11000, 11010,
    ])
    expect(nudgeLineEnd(timedLine([1000, 100]), -100, noPush)).toBeNull()
  })

  it('treats a line without word timings as one word', () => {
    expect(startLater(untimedLine(10000, 10110))).toMatchObject({ start_ms: 10100, end_ms: 10110 })
    expect(startLater(untimedLine(10000, 10109))).toBeNull()
    expect(endEarlier(untimedLine(10000, 10109))).toBeNull()
  })

  it('handles lines without an end', () => {
    expect(startLater(untimedLine(10000, undefined))).toMatchObject({
      start_ms: 10100,
      end_ms: undefined,
    })
    expect(endEarlier(untimedLine(10000, undefined))).toBeNull()
    expect(nudgeLineEnd(untimedLine(10000, undefined), 100)).toBeNull()
  })
})

describe('outward nudges', () => {
  it('lengthens only the first or last word', () => {
    expect(timesOf(nudgeLineStart(threeWords(), -100))).toEqual([9900, 11000, 12000, 13000])
    expect(timesOf(nudgeLineEnd(threeWords(), 100))).toEqual([10000, 11000, 12000, 13100])
  })

  it('stops at the start of the track', () => {
    expect(timesOf(nudgeLineStart(timedLine([1000], 50), -100))).toEqual([0, 1050])
  })
})

describe('syncs', () => {
  it.each([
    ['earlier', 9500, [9500, 11000, 12000, 13000]],
    ['inside the first word', 10999, [10999, 11000, 12000, 13000]],
    ['at the end of the first word', 11000, [11000, 12000, 13000, 14000]],
    ['past the line end', 15000, [15000, 16000, 17000, 18000]],
  ])('syncs the start %s', (_, timeMs, expected) => {
    expect(timesOf(syncLineStart(threeWords(), timeMs))).toEqual(expected)
  })

  it.each([
    ['later', 13500, [10000, 11000, 12000, 13500]],
    ['inside the last word', 12001, [10000, 11000, 12000, 12001]],
    ['at the start of the last word', 12000, [9000, 10000, 11000, 12000]],
    ['before the line start', 9000, [6000, 7000, 8000, 9000]],
  ])('syncs the end %s', (_, timeMs, expected) => {
    expect(timesOf(syncLineEnd(threeWords(), timeMs))).toEqual(expected)
  })

  it('never shifts a line to before the track', () => {
    expect(timesOf(syncLineEnd(timedLine([1000, 1000], 500), 1000))).toEqual([0, 1000, 2000])
  })

  it('treats a line without word timings as one word', () => {
    const line = untimedLine(10000, 13000)
    expect(syncLineStart(line, 12000)).toMatchObject({ start_ms: 12000, end_ms: 13000 })
    expect(syncLineStart(line, 15000)).toMatchObject({ start_ms: 15000, end_ms: 18000 })
    expect(syncLineEnd(line, 9000)).toMatchObject({ start_ms: 6000, end_ms: 9000 })
  })

  it('sets a missing start or end without touching the other one', () => {
    expect(syncLineStart(untimedLine(undefined, 5000), 6000)).toMatchObject({
      start_ms: 6000,
      end_ms: 5000,
    })
    expect(syncLineStart(untimedLine(10000, undefined), 15000)).toMatchObject({
      start_ms: 15000,
      end_ms: undefined,
    })
    expect(syncLineEnd(untimedLine(undefined, undefined), 5000)).toMatchObject({
      start_ms: undefined,
      end_ms: 5000,
    })
  })
})

describe('fitLineEnd', () => {
  it.each([
    ['inside the last word', 12500, [10000, 11000, 12000, 12500]],
    ['before the last word', 11500, [10000, 11000, 11490, 11500]],
    ['before several words', 10500, [10000, 10480, 10490, 10500]],
    ['without room for every word', 10005, [10000, 10010, 10020, 10030]],
    ['later than the current end', 13500, [10000, 11000, 12000, 13500]],
  ])('ends the line %s', (_, timeMs, expected) => {
    expect(timesOf(fitLineEnd(threeWords(), timeMs))).toEqual(expected)
  })

  it('keeps the length of words that are already shorter than 10 ms', () => {
    expect(timesOf(fitLineEnd(timedLine([1000, 5, 5]), 10500))).toEqual([
      10000, 10490, 10495, 10500,
    ])
  })

  it('brings back a last word that was saved after its line end', () => {
    const line = {
      text: 'xy',
      start_ms: 7000,
      end_ms: 9700,
      words: [
        { text: 'x', start_ms: 7000, end_ms: 9800 },
        { text: 'y', start_ms: 9800, end_ms: 9700 },
      ],
    }
    expect(timesOf(fitLineEnd(line, 9650))).toEqual([7000, 9640, 9650])
  })
})

describe('moveLineEnd', () => {
  it('moves the last word end with the line end', () => {
    expect(timesOf(moveLineEnd(threeWords(), 12500))).toEqual([10000, 11000, 12000, 12500])
  })
})
