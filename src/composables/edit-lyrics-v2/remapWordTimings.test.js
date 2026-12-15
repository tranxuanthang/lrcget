import { describe, expect, it } from 'vitest'
import { remapWordTimings } from './remapWordTimings.js'

const line = (words, start_ms, end_ms) => ({
  text: words.map(word => word.text).join(''),
  start_ms,
  end_ms,
  words,
})

const base = () =>
  line(
    [
      { text: 'I ', start_ms: 1000 },
      { text: 'saw ', start_ms: 1200 },
      { text: 'supernova ', start_ms: 1500 },
      { text: 'tonight', start_ms: 2400 },
    ],
    1000,
    3000
  )

describe('remapWordTimings', () => {
  it('keeps the timings and the stored format when a typo is fixed', () => {
    const result = remapWordTimings(base(), 'I saw supernova tonite')
    expect(result.words).toEqual([
      { text: 'I ', start_ms: 1000 },
      { text: 'saw ', start_ms: 1200 },
      { text: 'supernova ', start_ms: 1500 },
      { text: 'tonite', start_ms: 2400 },
    ])
    expect(result.startMs).toBeNull()
    expect(result.endMs).toBeNull()
  })

  it('keeps an explicit end only where the word had one', () => {
    const source = line(
      [
        { text: 'one ', start_ms: 0, end_ms: 300 },
        { text: 'two', start_ms: 500 },
      ],
      0,
      1000
    )
    expect(remapWordTimings(source, 'one twoo').words).toEqual([
      { text: 'one ', start_ms: 0, end_ms: 300 },
      { text: 'twoo', start_ms: 500 },
    ])
  })

  it('keeps the timing when a letter is added at the start of a word', () => {
    const result = remapWordTimings(base(), 'I ssaw supernova tonight')
    expect(result.words.map(word => [word.text, word.start_ms])).toEqual([
      ['I ', 1000],
      ['ssaw ', 1200],
      ['supernova ', 1500],
      ['tonight', 2400],
    ])
  })

  it('splits the word time when dashes are added inside a word', () => {
    const result = remapWordTimings(base(), 'I saw super-no-va tonight')
    expect(result.words).toEqual([
      { text: 'I ', start_ms: 1000 },
      { text: 'saw ', start_ms: 1200 },
      { text: 'super-', start_ms: 1500 },
      { text: 'no-', start_ms: 2000 },
      { text: 'va ', start_ms: 2200 },
      { text: 'tonight', start_ms: 2400 },
    ])
  })

  it('splits the word time when a space is added inside a word', () => {
    const result = remapWordTimings(base(), 'I saw super nova tonight')
    expect(result.words.map(word => [word.text, word.start_ms])).toEqual([
      ['I ', 1000],
      ['saw ', 1200],
      ['super ', 1500],
      ['nova ', 2000],
      ['tonight', 2400],
    ])
  })

  it('joins two words when the space between them is removed', () => {
    const result = remapWordTimings(base(), 'I sawsupernova tonight')
    expect(result.words).toEqual([
      { text: 'I ', start_ms: 1000 },
      { text: 'sawsupernova ', start_ms: 1200 },
      { text: 'tonight', start_ms: 2400 },
    ])
  })

  it('gives a removed middle word time to the next word', () => {
    const result = remapWordTimings(base(), 'I saw tonight')
    expect(result.words).toEqual([
      { text: 'I ', start_ms: 1000 },
      { text: 'saw ', start_ms: 1200 },
      { text: 'tonight', start_ms: 1500 },
    ])
    expect(result.startMs).toBeNull()
    expect(result.endMs).toBeNull()
  })

  it('moves the line end sooner when the last word is removed', () => {
    const result = remapWordTimings(base(), 'I saw supernova')
    expect(result.words.at(-1)).toEqual({ text: 'supernova', start_ms: 1500 })
    expect(result.endMs).toBe(2400)
    expect(result.startMs).toBeNull()
  })

  it('moves the line start later when the first word is removed', () => {
    const result = remapWordTimings(base(), 'saw supernova tonight')
    expect(result.words[0]).toEqual({ text: 'saw ', start_ms: 1200 })
    expect(result.startMs).toBe(1200)
    expect(result.endMs).toBeNull()
  })

  it('keeps the other timings when a word is added', () => {
    const result = remapWordTimings(base(), 'I saw a supernova tonight')
    expect(result.words.map(word => word.text).join('')).toBe('I saw a supernova tonight')
    expect(result.words[0]).toEqual({ text: 'I ', start_ms: 1000 })
    expect(result.words.at(-1)).toEqual({ text: 'tonight', start_ms: 2400 })
  })

  it('gives up when the line has no word timings', () => {
    expect(remapWordTimings({ text: 'a b', start_ms: 0, end_ms: 10, words: [] }, 'a c')).toBeNull()
  })
})
