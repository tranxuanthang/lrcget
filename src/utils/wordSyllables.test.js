import { describe, expect, it } from 'vitest'
import { parseLyricsfile, serializeLyricsfile, withoutLyricsfileExtras } from './lyricsfile.js'
import { fitSyllables } from './wordSyllables.js'
import { remapWordTimings } from '../composables/edit-lyrics-v2/remapWordTimings.js'
import { splitSyncedLineAtWord } from '../composables/edit-lyrics-v2/splitSyncedLine.js'

const word = {
  text: 'nombre ',
  start_ms: 1000,
  end_ms: 1500,
  syllables: [
    { text: 'nom', start_ms: 1000, end_ms: 1300 },
    { text: 'bre ', start_ms: 1300, end_ms: 1500 },
  ],
}
const times = fitted => fitted.syllables?.map(one => [one.start_ms, one.end_ms])

describe('the syllables of a word', () => {
  it('follow its edits', () => {
    expect(fitSyllables(word)).toEqual(word)
    const edit = changes => times(fitSyllables({ ...word, ...changes }))
    expect(edit({ start_ms: 1200, end_ms: 1700 })).toEqual([
      [1200, 1500],
      [1500, 1700],
    ])
    expect(edit({ start_ms: 1100 })).toEqual([
      [1100, 1300],
      [1300, 1500],
    ])
    expect(edit({ end_ms: 1900 })).toEqual([
      [1000, 1300],
      [1300, 1900],
    ])
    expect(edit({ start_ms: 1400 })).toEqual([
      [1400, 1460],
      [1460, 1500],
    ])
    expect(edit({ end_ms: undefined })).toEqual([
      [1000, 1300],
      [1300, 1500],
    ])
    expect(edit({ text: 'hombre ' })).toBe(undefined)
    expect(edit({ start_ms: 1499 })).toBe(undefined)
    expect(fitSyllables({ ...word, text: 'nombre' }).syllables[1].text).toBe('bre')
    expect('syllables' in fitSyllables({ text: 'a', start_ms: 1 })).toBe(false)
  })

  const line = {
    text: 'nombre tu',
    start_ms: 1000,
    end_ms: 2000,
    words: [word, { text: 'tu', start_ms: 1500, end_ms: 2000 }],
  }

  it('are kept in the YAML, and not published', () => {
    const saved = serializeLyricsfile({ syncedLines: [line], plainLyrics: 'nombre tu' })
    const { document, syncedLines } = parseLyricsfile(saved)
    expect(document.lines[0].words).toEqual(line.words)
    expect(syncedLines[0].words[0].syllables).toEqual(word.syllables)
    const published = parseLyricsfile(withoutLyricsfileExtras(saved)).document
    expect(published.lines[0].words[0]).toEqual({ text: 'nombre ', start_ms: 1000, end_ms: 1500 })
  })

  it('stay in the words that a correction or a split leaves alone', () => {
    expect(remapWordTimings(line, 'nombre mi').words[0].syllables).toEqual(word.syllables)
    expect(remapWordTimings(line, 'hombre tu').words[0].syllables).toBe(undefined)
    const [left] = Object.values(splitSyncedLineAtWord(line, line.words, 1)).filter(Array.isArray)
    expect(times(fitSyllables(left[0]))).toEqual([
      [1000, 1300],
      [1300, 1500],
    ])
  })
})
