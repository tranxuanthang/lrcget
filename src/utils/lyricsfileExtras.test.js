import { describe, expect, it } from 'vitest'
import { parseLyricsfile, serializeLyricsfile, withoutLyricsfileExtras } from './lyricsfile.js'

describe('fields of other programs', () => {
  const content = `
version: "1.0"
metadata:
  title: Song
  artist: Artist
  instrumental: false
  progress_color: "#c54446"
  word_sync: true
lines:
  - text: Hello
    start_ms: 1000
    translations:
      es: Hola
`

  it('are kept when saving and left out when publishing', () => {
    const { document, syncedLines, plainLyrics } = parseLyricsfile(content)
    const saved = serializeLyricsfile({ baseDocument: document, syncedLines, plainLyrics })
    const again = parseLyricsfile(saved).document
    expect(again.metadata).toMatchObject({ progress_color: '#c54446', word_sync: true })
    expect(again.lines[0].translations).toEqual({ es: 'Hola' })

    const published = parseLyricsfile(withoutLyricsfileExtras(saved)).document
    expect(published.metadata).toEqual({ title: 'Song', artist: 'Artist', instrumental: false })
    expect(published.lines[0]).toEqual({ text: 'Hello', words: [], start_ms: 1000 })
  })
})
