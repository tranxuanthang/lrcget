import YAML from 'yaml'
import { fitSyllables } from './wordSyllables.js'

export const LYRICSFILE_VERSION = '1.0'
export const INSTRUMENTAL_LRC = '[au: instrumental]'

// Monotonic counter for in-memory line IDs. Used to give every synced line a
// stable identity so Vue v-for keys survive reorder when a user's start_ms
// edit moves the line past its neighbors. Stripped before YAML output.
let _lineIdCounter = 0
export const nextLineId = () => ++_lineIdCounter

const emptyParsedLyricsfile = () => ({
  plainLyrics: '',
  syncedLines: [],
  isInstrumental: false,
  document: null,
})

const normalizeNonEmpty = value => {
  if (typeof value !== 'string') {
    return null
  }

  return value.trim().length > 0 ? value : null
}

const normalizeLrcText = value => {
  if (typeof value !== 'string') {
    return ''
  }

  return value.replace(/\r\n/g, '\n').trimEnd()
}

const stripTimestamp = lyrics => {
  if (typeof lyrics !== 'string') {
    return ''
  }

  return lyrics.replace(/^\[[^\]]+\] */gm, '')
}

const parseLrcTimestamp = token => {
  const match = token.match(/^(\d{2}):(\d{2})[.:](\d{2,3})$/)
  if (!match) {
    return null
  }

  const minutes = Number.parseInt(match[1], 10)
  const seconds = Number.parseInt(match[2], 10)
  const fractionRaw = match[3]
  const fractionMs =
    fractionRaw.length === 2
      ? Number.parseInt(fractionRaw, 10) * 10
      : Number.parseInt(fractionRaw, 10)

  return (minutes * 60 + seconds) * 1000 + fractionMs
}

export const parseLrcLines = syncedLyrics => {
  const normalized = normalizeLrcText(syncedLyrics)
  if (!normalized) {
    return []
  }

  const parsed = normalized
    .split('\n')
    .map(line => {
      const match = line.match(/^\[([^\]]+)\](.*)$/)
      if (!match) {
        return null
      }

      const startMs = parseLrcTimestamp(match[1])
      if (startMs === null) {
        return null
      }

      return {
        text: (match[2] || '').trim(),
        start_ms: startMs,
        words: [],
      }
    })
    .filter(line => line)

  return parsed.map((line, index) => ({
    ...line,
    end_ms: parsed[index + 1]?.start_ms,
  }))
}

const cloneWords = words => {
  if (!Array.isArray(words)) {
    return []
  }

  return words.map(word =>
    fitSyllables({
      text: typeof word?.text === 'string' ? word.text : '',
      start_ms: Number.isFinite(word?.start_ms)
        ? Math.max(0, Math.round(word.start_ms))
        : undefined,
      end_ms: Number.isFinite(word?.end_ms) ? Math.max(0, Math.round(word.end_ms)) : undefined,
      syllables: word?.syllables,
    })
  )
}

// Fields other programs keep in the YAML (tuna-lyrics: progress_color, emoji_images,
// translations, word_sync). Saving must not lose them; publishing leaves them out.
const METADATA_KEYS = [
  'title',
  'artist',
  'album',
  'duration_ms',
  'offset_ms',
  'language',
  'instrumental',
]
const LINE_KEYS = ['id', 'text', 'words', 'start_ms', 'end_ms']
const WORD_KEYS = ['text', 'start_ms', 'end_ms'] // not the syllables, which are only ours

const extrasOf = (object, known) =>
  Object.fromEntries(Object.entries(object || {}).filter(([key]) => !known.includes(key)))

export const withoutLyricsfileExtras = content => {
  const document = YAML.parse(content)
  const only = (object, known) =>
    Object.fromEntries(Object.entries(object).filter(([key]) => known.includes(key)))
  document.metadata = only(document.metadata || {}, METADATA_KEYS)
  if (Array.isArray(document.lines)) {
    document.lines = document.lines.map(line => {
      const own = only(line, LINE_KEYS)
      if (Array.isArray(own.words)) own.words = own.words.map(word => only(word || {}, WORD_KEYS))
      return own
    })
  }
  return YAML.stringify(document)
}

export const normalizeSyncedLine = (line, fallbackText = '') => {
  const words = cloneWords(line?.words)
  const textFromWords = words.map(word => word.text || '').join('')
  const text = typeof line?.text === 'string' ? line.text : textFromWords || fallbackText

  const normalizedLine = {
    ...extrasOf(line, LINE_KEYS),
    id: Number.isFinite(line?.id) ? line.id : nextLineId(),
    text,
    words,
  }

  if (Number.isFinite(line?.start_ms)) {
    normalizedLine.start_ms = Math.max(0, Math.round(line.start_ms))
  }

  if (Number.isFinite(line?.end_ms)) {
    normalizedLine.end_ms = Math.max(0, Math.round(line.end_ms))
  }

  return normalizedLine
}

export const isWhitespaceSyncedLine = line => {
  const hasText = typeof line?.text === 'string' && line.text.trim().length > 0
  if (hasText) {
    return false
  }

  const words = Array.isArray(line?.words) ? line.words : []
  return !words.some(word => typeof word?.text === 'string' && word.text.trim().length > 0)
}

export const formatTimestampMs = timestampMs => {
  if (!Number.isFinite(timestampMs)) {
    return '--:--.---'
  }

  const safeMs = Math.max(0, Math.floor(timestampMs))
  const minutes = Math.floor(safeMs / 60000)
  const seconds = Math.floor((safeMs % 60000) / 1000)
  const milliseconds = safeMs % 1000

  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(milliseconds).padStart(3, '0')}`
}

export const syncedLinePlainText = line => {
  if (Array.isArray(line?.words) && line.words.length > 0) {
    return line.words.map(word => word?.text || '').join('')
  }

  return typeof line?.text === 'string' ? line.text : ''
}

export const plainLyricsFromSyncedLines = lines => {
  if (!Array.isArray(lines)) {
    return ''
  }

  return lines.map(syncedLinePlainText).join('\n')
}

export const createSyncedLinesFromPlain = (plainLyrics, existingLines = []) => {
  const plainLines =
    typeof plainLyrics === 'string' ? plainLyrics.replace(/\r\n/g, '\n').split('\n') : []

  return plainLines.map((text, index) => {
    const existingLine = existingLines[index]
    return normalizeSyncedLine(existingLine, text)
  })
}

const cloneSyncedLines = lines => {
  if (!Array.isArray(lines)) {
    return []
  }

  return lines.map(line => normalizeSyncedLine(line))
}

const formatLrcTimestamp = timestampMs => {
  const safeMs = Math.max(0, Math.floor(timestampMs || 0))
  const minutes = Math.floor(safeMs / 60000)
  const seconds = Math.floor((safeMs % 60000) / 1000)
  const milliseconds = safeMs % 1000

  return `[${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(milliseconds).padStart(3, '0')}]`
}

const linesToLrc = lines => {
  if (!Array.isArray(lines) || lines.length === 0) {
    return ''
  }

  const output = lines
    .map(line => {
      const text =
        Array.isArray(line.words) && line.words.length > 0
          ? line.words.map(word => word.text || '').join('')
          : line.text || ''

      return `${formatLrcTimestamp(line.start_ms)}${text}`
    })
    .join('\n')

  return normalizeNonEmpty(output) || ''
}

const isInstrumentalLyrics = lyrics => {
  const lowered = (lyrics || '').toLowerCase()
  return lowered.includes('[au:') && lowered.includes('instrumental')
}

const durationToMs = duration => {
  if (typeof duration === 'number' && duration > 0) {
    return Math.round(duration * 1000)
  }

  return undefined
}

export const parseLyricsfile = lyricsfileContent => {
  const normalizedLyricsfile = normalizeNonEmpty(lyricsfileContent)
  if (!normalizedLyricsfile) {
    return emptyParsedLyricsfile()
  }

  let document = {}

  try {
    document = YAML.parse(normalizedLyricsfile) || {}
  } catch {
    return emptyParsedLyricsfile()
  }

  const metadata = document.metadata || {}
  const lines = Array.isArray(document.lines) ? document.lines : []
  const isInstrumental = Boolean(metadata.instrumental)
  const syncedLyrics = isInstrumental ? INSTRUMENTAL_LRC : linesToLrc(lines)
  const plainLyrics =
    normalizeNonEmpty(document.plain) || normalizeNonEmpty(stripTimestamp(syncedLyrics)) || ''

  return {
    plainLyrics,
    syncedLyrics,
    syncedLines: cloneSyncedLines(lines),
    isInstrumental,
    document,
  }
}

export const normalizeLrclibLyrics = item => {
  const plainLyrics = normalizeNonEmpty(item?.plainLyrics)
  const syncedLyrics = normalizeNonEmpty(item?.syncedLyrics)
  const instrumental = Boolean(item?.instrumental)
  const lyricsfile = normalizeNonEmpty(item?.lyricsfile)

  if (!lyricsfile) {
    return {
      plainLyrics: plainLyrics || '',
      syncedLyrics: syncedLyrics || '',
      instrumental,
      hasLyricsfile: false,
    }
  }

  const parsed = parseLyricsfile(lyricsfile)
  const fallbackPlainLyrics = normalizeNonEmpty(parsed.plainLyrics) || ''
  const fallbackSyncedLyrics = normalizeNonEmpty(parsed.syncedLyrics) || ''

  return {
    plainLyrics: plainLyrics || fallbackPlainLyrics,
    syncedLyrics: syncedLyrics || fallbackSyncedLyrics,
    instrumental: instrumental || Boolean(parsed.isInstrumental),
    hasLyricsfile: true,
  }
}

export const serializeLyricsfile = ({
  track,
  plainLyrics,
  syncedLines,
  syncedLyrics,
  baseDocument,
  isInstrumental: forceInstrumental,
}) => {
  const normalizedPlain = normalizeNonEmpty(plainLyrics)
  const normalizedSynced = normalizeNonEmpty(syncedLyrics)
  const normalizedSyncedLines = cloneSyncedLines(syncedLines)

  const isInstrumental =
    forceInstrumental || (normalizedSynced ? isInstrumentalLyrics(normalizedSynced) : false)
  const baseMetadata = baseDocument?.metadata || {}
  const baseLines = Array.isArray(baseDocument?.lines) ? baseDocument.lines : []
  const baseLrc = linesToLrc(baseLines)

  let lines = normalizedSyncedLines

  if (!isInstrumental) {
    if (
      lines.length === 0 &&
      normalizedSynced &&
      normalizeLrcText(baseLrc) === normalizeLrcText(normalizedSynced)
    ) {
      lines = cloneSyncedLines(baseLines)
    } else if (lines.length === 0 && normalizedSynced) {
      lines = parseLrcLines(normalizedSynced)
    }
  }

  const plain = isInstrumental
    ? null
    : normalizedPlain || normalizeNonEmpty(stripTimestamp(normalizedSynced || '')) || null

  const metadata = {
    title: track?.title || baseMetadata.title || '',
    artist: track?.artist_name || baseMetadata.artist || '',
    instrumental: isInstrumental,
  }

  const album = normalizeNonEmpty(track?.album_name) || normalizeNonEmpty(baseMetadata.album)
  if (album) {
    metadata.album = album
  }

  const durationMs = durationToMs(track?.duration) ?? baseMetadata.duration_ms
  if (durationMs) {
    metadata.duration_ms = durationMs
  }

  if (typeof baseMetadata.offset_ms === 'number') {
    metadata.offset_ms = baseMetadata.offset_ms
  }

  if (normalizeNonEmpty(baseMetadata.language)) {
    metadata.language = baseMetadata.language
  }

  Object.assign(metadata, extrasOf(baseMetadata, METADATA_KEYS))

  const persistableLines =
    lines.length > 0
      ? lines.map(line => {
          const copy = { ...line }
          delete copy.id
          return copy
        })
      : null

  return YAML.stringify({
    version: LYRICSFILE_VERSION,
    metadata,
    lines: persistableLines,
    plain,
  })
}
