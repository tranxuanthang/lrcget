import { describe, it, expect } from 'vitest'
import { parseLrcLines, parseLyricsfile, serializeLyricsfile } from './lyricsfile.js'
import { hasValidWords } from './word-tokenizer.js'

describe('parseLrcLines', () => {
  describe('standard LRC', () => {
    it('parses line timestamps and derives end times from the next line', () => {
      const lines = parseLrcLines('[00:12.00] First line\n[00:15.50] Second line')

      expect(lines).toEqual([
        { text: 'First line', start_ms: 12000, end_ms: 15500, words: [] },
        { text: 'Second line', start_ms: 15500, end_ms: undefined, words: [] },
      ])
    })

    it('supports millisecond precision and lines without a space after the timestamp', () => {
      const lines = parseLrcLines('[01:02.345]Hello')

      expect(lines).toEqual([{ text: 'Hello', start_ms: 62345, end_ms: undefined, words: [] }])
    })

    it('ignores metadata tags and unsynchronized lines', () => {
      const lines = parseLrcLines('[ar: Artist]\nnot synced\n[00:01.00] Line')

      expect(lines).toEqual([{ text: 'Line', start_ms: 1000, end_ms: undefined, words: [] }])
    })

    it('keeps angle brackets that are not word timestamps as text', () => {
      const lines = parseLrcLines('[00:01.00] <3 you')

      expect(lines[0]).toMatchObject({ text: '<3 you', words: [] })
    })

    it('returns an empty array for empty input', () => {
      expect(parseLrcLines('')).toEqual([])
      expect(parseLrcLines(null)).toEqual([])
    })
  })

  describe('Enhanced LRC word timestamps', () => {
    it('parses inline word timestamps into words', () => {
      const lines = parseLrcLines(
        '[00:12.45]<00:12.45>The <00:12.90>club <00:13.50>is\n[00:18.50]<00:18.50>So'
      )

      expect(lines[0]).toEqual({
        text: 'The club is',
        start_ms: 12450,
        end_ms: 18500,
        words: [
          { text: 'The ', start_ms: 12450 },
          { text: 'club ', start_ms: 12900 },
          { text: 'is', start_ms: 13500 },
        ],
      })
      expect(lines[1]).toEqual({
        text: 'So',
        start_ms: 18500,
        end_ms: undefined,
        words: [{ text: 'So', start_ms: 18500 }],
      })
    })

    it('collapses spaces placed on both sides of the tags', () => {
      const lines = parseLrcLines('[00:00.00] <00:00.00> example <00:01.00> lyrics <00:01.50> here')

      expect(lines[0].text).toBe('example lyrics here')
      expect(lines[0].words).toEqual([
        { text: 'example ', start_ms: 0 },
        { text: 'lyrics ', start_ms: 1000 },
        { text: 'here', start_ms: 1500 },
      ])
    })

    it('uses a trailing timestamp without text as the line end time', () => {
      const lines = parseLrcLines(
        '[00:01.00]<00:01.00>Hello <00:01.50>world <00:02.20>\n[00:05.00]<00:05.00>Next'
      )

      expect(lines[0]).toMatchObject({ text: 'Hello world', start_ms: 1000, end_ms: 2200 })
      expect(lines[0].words).toEqual([
        { text: 'Hello ', start_ms: 1000 },
        { text: 'world', start_ms: 1500 },
      ])
      expect(lines[1]).toMatchObject({ start_ms: 5000, end_ms: undefined })
    })

    it('ignores a trailing timestamp that is earlier than the last word', () => {
      const lines = parseLrcLines('[00:01.00]<00:01.00>Hello <00:01.50>world <00:01.20>')

      expect(lines[0].end_ms).toBeUndefined()
    })

    it('times text before the first word timestamp from the line start', () => {
      const lines = parseLrcLines('[00:03.00]Hello <00:03.40>world')

      expect(lines[0].words).toEqual([
        { text: 'Hello ', start_ms: 3000 },
        { text: 'world', start_ms: 3400 },
      ])
    })

    it('skips word end markers in the middle of a line', () => {
      const lines = parseLrcLines('[00:01.00]<00:01.00>Hello <00:01.40><00:02.00>world')

      expect(lines[0].text).toBe('Hello world')
      expect(lines[0].words).toEqual([
        { text: 'Hello ', start_ms: 1000 },
        { text: 'world', start_ms: 2000 },
      ])
    })

    it('supports words without separating spaces and millisecond precision tags', () => {
      const lines = parseLrcLines('[00:01.000]<00:01.000>私<00:01.250>は<00:01.500>')

      expect(lines[0]).toMatchObject({ text: '私は', end_ms: 1500 })
      expect(lines[0].words).toEqual([
        { text: '私', start_ms: 1000 },
        { text: 'は', start_ms: 1250 },
      ])
    })

    it('supports word timestamps that use a colon before the fraction', () => {
      const lines = parseLrcLines('[00:00.00]<00:00:00>example<00:01:00>lyrics<00:01:50>here')

      expect(lines[0].text).toBe('examplelyricshere')
      expect(lines[0].words).toEqual([
        { text: 'example', start_ms: 0 },
        { text: 'lyrics', start_ms: 1000 },
        { text: 'here', start_ms: 1500 },
      ])
    })

    it('treats a line with only timestamps as an empty line', () => {
      const lines = parseLrcLines('[00:10.00]<00:10.00>\n[00:12.00] Next')

      expect(lines[0]).toEqual({ text: '', start_ms: 10000, end_ms: 12000, words: [] })
    })

    it('produces words that match the line text', () => {
      const lines = parseLrcLines(
        '[00:00.00]<00:00.00> A  <00:00.50>  spaced <00:00.80> <00:01.00>line '
      )

      expect(lines[0].text).toBe('A spaced line')
      expect(lines[0].words.map(word => word.text)).toEqual(['A ', 'spaced ', 'line'])
      expect(hasValidWords(lines[0])).toBe(true)
    })

    it('keeps word timings when serialized into a lyricsfile', () => {
      const syncedLines = parseLrcLines('[00:01.00]<00:01.00>Hello <00:01.50>world <00:02.20>')
      const lyricsfile = serializeLyricsfile({
        track: { title: 'Title', artist_name: 'Artist' },
        plainLyrics: '',
        syncedLines,
      })
      const parsed = parseLyricsfile(lyricsfile)

      expect(parsed.plainLyrics).toBe('Hello world')
      expect(parsed.syncedLines).toEqual([
        {
          text: 'Hello world',
          start_ms: 1000,
          end_ms: 2200,
          words: [
            { text: 'Hello ', start_ms: 1000, end_ms: undefined },
            { text: 'world', start_ms: 1500, end_ms: undefined },
          ],
        },
      ])
    })
  })
})
