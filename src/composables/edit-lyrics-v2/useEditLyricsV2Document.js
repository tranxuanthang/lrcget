import { invoke } from '@tauri-apps/api/core'
import { computed, ref, watch } from 'vue'
import {
  createSyncedLinesFromPlain,
  isWhitespaceSyncedLine,
  normalizeSyncedLine,
  parseLyricsfile,
  plainLyricsFromSyncedLines,
  serializeLyricsfile,
} from '@/utils/lyricsfile.js'
import {
  splitSyncedLineAtCaret as divideSyncedLineAtCaret,
  splitSyncedLineAtWord as divideSyncedLineAtWord,
} from '@/composables/edit-lyrics-v2/splitSyncedLine.js'
import { joinHyphens } from '@/utils/hyphenSyllables.js'
import { remapWordTimings } from '@/composables/edit-lyrics-v2/remapWordTimings.js'

const createEmptySyncedLine = () => normalizeSyncedLine({})

const WRITE_YAML_AT_SAVE_KEY = 'lrcget.edit-lyrics-v2.write-yaml-at-save'

const readStoredWriteYamlAtSave = () => {
  try {
    return window.localStorage.getItem(WRITE_YAML_AT_SAVE_KEY) === 'true'
  } catch {
    return false
  }
}

const persistWriteYamlAtSave = value => {
  try {
    window.localStorage.setItem(WRITE_YAML_AT_SAVE_KEY, value ? 'true' : 'false')
  } catch {
    // Ignore quota / private-mode failures; the in-session flag still applies.
  }
}

const MIN_WORD_DURATION_MS = 10

// The first word's start_ms is conceptually the same point as the line's
// start_ms, so nudging line start drags word[0] with it. Then we cascade
// forward: each successive word's start_ms must be at least
// MIN_WORD_DURATION_MS after the previous word's start (so every word keeps
// at least that much room). Words that already sit past the cascade
// threshold stay where they are.
const setLineStartMs = (line, newStartMs) => {
  if (!Array.isArray(line.words) || line.words.length === 0) {
    return { ...line, start_ms: newStartMs }
  }

  const firstWord = line.words[0]
  if (!Number.isFinite(firstWord?.start_ms)) {
    return { ...line, start_ms: newStartMs }
  }

  const updatedWords = [...line.words]
  updatedWords[0] = { ...firstWord, start_ms: newStartMs }

  for (let i = 1; i < updatedWords.length; i++) {
    const prevStart = updatedWords[i - 1].start_ms
    const minStart = prevStart + MIN_WORD_DURATION_MS
    const currentStart = updatedWords[i].start_ms
    if (Number.isFinite(currentStart) && currentStart < minStart) {
      updatedWords[i] = { ...updatedWords[i], start_ms: minStart }
    }
  }

  return { ...line, start_ms: newStartMs, words: updatedWords }
}

// if the last word has an explicit end_ms, drag it with the new line end. 
// Words without an explicit end_ms are left untouched 
// (the lane derives their end from the next word's start or the line end).
const setLineEndMs = (line, newEndMs) => {
  if (!Array.isArray(line.words) || line.words.length === 0) {
    return { ...line, end_ms: newEndMs }
  }

  const lastIdx = line.words.length - 1
  const lastWord = line.words[lastIdx]
  if (!Number.isFinite(lastWord?.end_ms)) {
    return { ...line, end_ms: newEndMs }
  }

  const updatedWords = [...line.words]
  updatedWords[lastIdx] = { ...lastWord, end_ms: newEndMs }

  return { ...line, end_ms: newEndMs, words: updatedWords }
}

// Stable-sort the lines by start_ms. The editor maintains a sorted-by-start_ms
// invariant; this is the helper called after any mutation that can move a line
// past its neighbors. Lines with missing/non-finite start_ms sink to the end.
const sortByStartMs = lines => {
  const tagged = lines.map((line, originalIndex) => ({ line, originalIndex }))
  tagged.sort((a, b) => {
    const aStart = Number.isFinite(a.line.start_ms) ? a.line.start_ms : Infinity
    const bStart = Number.isFinite(b.line.start_ms) ? b.line.start_ms : Infinity
    return aStart - bStart || a.originalIndex - b.originalIndex
  })
  return tagged.map(t => t.line)
}

export function useEditLyricsV2Document({ audioSource, lyricsfile, trackId, progress, toast }) {
  const plainLyrics = ref('')
  const syncedLines = ref([])
  const lyricsfileDocument = ref(null)
  const isDirty = ref(false)
  const selectedSyncedLineIndex = ref(-1)
  // Bulk-selection is keyed by stable line id, not array index, so a reorder
  // (triggered by start_ms mutations) doesn't strand the selection on stale
  // positions. `selectedSyncedLineIndices` below derives the live indices
  // from these ids and the current `syncedLines.value` array.
  const selectedSyncedLineIds = ref([])
  const isSyncedLineEditing = ref(false)
  const isInstrumental = ref(false)
  // Opening a file keeps its stored plain lyrics. Synced edits after that
  // rebuild plain lyrics, so this stays raised while applying a saved document.
  let pausePlainSync = false

  const publishPlainLyricsFromSyncedLines = () => {
    if (pausePlainSync) {
      return
    }

    const nextPlain = plainLyricsFromSyncedLines(syncedLines.value)
    if (nextPlain === plainLyrics.value) {
      return
    }

    plainLyrics.value = nextPlain
    isDirty.value = true
  }

  const selectedSyncedLineIndices = computed(() => {
    if (selectedSyncedLineIds.value.length === 0) return []
    const idSet = new Set(selectedSyncedLineIds.value)
    const indices = []
    syncedLines.value.forEach((line, idx) => {
      if (line?.id !== undefined && idSet.has(line.id)) indices.push(idx)
    })
    return indices
  })

  const clearSyncedLineSelection = () => {
    selectedSyncedLineIds.value = []
  }

  const ensureSelectedSyncedLine = () => {
    if (syncedLines.value.length === 0) {
      selectedSyncedLineIndex.value = -1
      clearSyncedLineSelection()
      return
    }

    if (
      !Number.isInteger(selectedSyncedLineIndex.value) ||
      selectedSyncedLineIndex.value < 0 ||
      selectedSyncedLineIndex.value >= syncedLines.value.length
    ) {
      selectedSyncedLineIndex.value = 0
    }

    const liveIds = new Set(
      syncedLines.value.map(line => line?.id).filter(id => id !== undefined)
    )
    selectedSyncedLineIds.value = selectedSyncedLineIds.value.filter(id => liveIds.has(id))
  }

  // Apply a mutation that may shift a line's start_ms past its neighbors:
  // build the new lines array, re-sort by start_ms, and restore selection by
  // the selected line's stable id
  const applyLineMutation = buildNextLines => {
    const sourceLines = syncedLines.value
    const selectedLineId = sourceLines[selectedSyncedLineIndex.value]?.id ?? null

    const nextLines = buildNextLines(sourceLines)
    const sortedLines = sortByStartMs(nextLines)

    syncedLines.value = sortedLines
    if (selectedLineId !== null) {
      const newIdx = sortedLines.findIndex(line => line.id === selectedLineId)
      if (newIdx >= 0) selectedSyncedLineIndex.value = newIdx
    }
    isDirty.value = true
  }

  const selectSyncedLine = lineIndex => {
    if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= syncedLines.value.length) {
      return
    }

    selectedSyncedLineIndex.value = lineIndex
    clearSyncedLineSelection()
  }

  const selectSyncedLineRange = (start, end) => {
    if (syncedLines.value.length === 0) {
      clearSyncedLineSelection()
      return
    }
    const min = Math.max(0, Math.min(start, end))
    const max = Math.min(syncedLines.value.length - 1, Math.max(start, end))
    const ids = []
    for (let i = min; i <= max; i++) {
      const id = syncedLines.value[i]?.id
      if (id !== undefined) ids.push(id)
    }
    selectedSyncedLineIds.value = ids
  }

  const activateSyncedLine = lineIndex => {
    if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= syncedLines.value.length) {
      return
    }

    selectedSyncedLineIndex.value = lineIndex
  }

  const toggleSyncedLineSelection = lineIndex => {
    if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= syncedLines.value.length) {
      return
    }
    const id = syncedLines.value[lineIndex]?.id
    if (id === undefined) return

    const current = new Set(selectedSyncedLineIds.value)
    if (current.has(id)) {
      current.delete(id)
    } else {
      current.add(id)
    }
    selectedSyncedLineIds.value = Array.from(current)
    if (selectedSyncedLineIds.value.length > 0) {
      const indices = selectedSyncedLineIndices.value
      if (indices.length > 0) selectedSyncedLineIndex.value = indices[0]
    }
  }

  const setSyncedLineEditingState = value => {
    isSyncedLineEditing.value = value
  }

  const initializeLyrics = (content = null) => {
    // Get lyrics content from lyricsfile prop, or empty string if none
    const lyricsfileContent = content ?? lyricsfile.value?.content ?? ''

    console.log(lyricsfileContent)
    const parsed = parseLyricsfile(lyricsfileContent)

    pausePlainSync = true
    // Syllables that were written with "-" are read as syllables, to be saved like that
    const renamed = new Map()
    let converted = 0
    const lines = parsed.syncedLines.map(line => {
      const joined = joinHyphens(line)
      if (joined !== line) converted++
      if (joined.text !== line.text) renamed.set(line.text.trim(), joined.text.trim())
      return normalizeSyncedLine(joined)
    })
    plainLyrics.value = renamed.size
      ? parsed.plainLyrics
          .split('\n')
          .map(text => renamed.get(text.trim()) ?? text)
          .join('\n')
      : parsed.plainLyrics
    syncedLines.value = lines
    isInstrumental.value = parsed.isInstrumental

    lyricsfileDocument.value = parsed.document
    console.log(lyricsfileDocument.value)
    isDirty.value = converted > 0
    isSyncedLineEditing.value = false
    pausePlainSync = false
    if (converted) {
      toast?.info?.(
        `${converted} ${converted === 1 ? 'line' : 'lines'} with "-" now ${converted === 1 ? 'has' : 'have'} syllables. Save to keep them.`
      )
    }
    ensureSelectedSyncedLine()
  }

  const updatePlainLyrics = lyrics => {
    plainLyrics.value = lyrics
    // Plain edits stay on the plain side until the next synced edit, which
    // rebuilds plain lyrics from the synced lines.
    isDirty.value = true
  }

  // Whether MVAA's videos light up the words, or whole lines. LRCGET itself doesn't use it.
  const wordSync = computed(() => lyricsfileDocument.value?.metadata?.word_sync === true)
  const setWordSync = on => {
    const document = lyricsfileDocument.value ?? {}
    lyricsfileDocument.value = { ...document, metadata: { ...document.metadata, word_sync: on } }
    isDirty.value = true
  }

  const updateSyncedLines = lines => {
    // Normalize so bare lines from LRC paste/import paths pick up stable ids.
    syncedLines.value = lines.map(line => normalizeSyncedLine(line))
    isDirty.value = true
    ensureSelectedSyncedLine()
  }

  const addSyncedLineAt = (lineIndex, options = {}) => {
    if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex > syncedLines.value.length) {
      return
    }

    const newLine = createEmptySyncedLine()
    const copyFromIndex = options?.copyTimestampsFrom

    if (Number.isInteger(copyFromIndex)) {
      const sourceLine = syncedLines.value[copyFromIndex]
      if (Number.isFinite(sourceLine?.start_ms)) {
        newLine.start_ms = sourceLine.start_ms
      }
      if (Number.isFinite(sourceLine?.end_ms)) {
        newLine.end_ms = sourceLine.end_ms
      }
    } else {
      // Auto-fill timestamps from sandwich neighbors so a fresh line drops in
      // pre-timed. Insert at index N pushes the previous value at N to N+1, so
      // the neighbor on the "next" side is currently at N.
      const prevLine = lineIndex > 0 ? syncedLines.value[lineIndex - 1] : null
      const nextLine = lineIndex < syncedLines.value.length ? syncedLines.value[lineIndex] : null

      if (prevLine && Number.isFinite(prevLine.end_ms)) {
        newLine.start_ms = prevLine.end_ms
      }
      if (nextLine && Number.isFinite(nextLine.start_ms)) {
        newLine.end_ms = nextLine.start_ms
      }
    }

    const nextLines = [...syncedLines.value]
    nextLines.splice(lineIndex, 0, newLine)

    const sortedLines = sortByStartMs(nextLines)
    syncedLines.value = sortedLines
    const newIdx = sortedLines.findIndex(line => line.id === newLine.id)
    selectedSyncedLineIndex.value = newIdx >= 0 ? newIdx : lineIndex
    clearSyncedLineSelection()
    isDirty.value = true
  }

  const splitSyncedLineAtCaret = (lineIndex, text, caretIndex) => {
    if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= syncedLines.value.length) {
      return null
    }

    const storedLine = syncedLines.value[lineIndex]
    // Text typed before the split is applied first, so word timings follow it.
    const line = storedLine.text === text ? storedLine : withEditedText(storedLine, text)
    const divided = divideSyncedLineAtCaret(line, text, caretIndex)
    if (!divided) {
      return null
    }

    const leftLine = {
      ...line,
      text: divided.leftText,
      words: divided.leftWords,
      ...(Number.isFinite(divided.splitMs) ? { end_ms: divided.splitMs } : {}),
    }
    const rightLine = normalizeSyncedLine({
      text: divided.rightText,
      ...(Number.isFinite(divided.splitMs) ? { start_ms: divided.splitMs } : {}),
      ...(Number.isFinite(line?.end_ms) ? { end_ms: line.end_ms } : {}),
      words: divided.rightWords,
    })

    applyLineMutation(lines => {
      const nextLines = [...lines]
      nextLines.splice(lineIndex, 1, leftLine, rightLine)
      return nextLines
    })

    const rightIndex = syncedLines.value.findIndex(item => item.id === rightLine.id)
    if (rightIndex >= 0) {
      selectedSyncedLineIndex.value = rightIndex
      clearSyncedLineSelection()
    }

    return {
      lineIndex: rightIndex,
      text: divided.rightText,
    }
  }

  // Split at a word-lane separator. `words` are the lane's displayed words
  // (persisted or preview); `keepWords` stores them on both halves.
  // New text for a line, carrying its word timings over when possible.
  const withEditedText = (line, newText) => {
    const remapped = remapWordTimings(line, newText)
    if (!remapped) {
      return { ...line, text: newText, words: [] }
    }

    // A "-" typed in a word cuts it in syllables, and stays as it was typed
    const { words } = joinHyphens(
      { ...line, text: newText, words: remapped.words },
      { keep: true }
    )
    return {
      ...line,
      text: newText,
      words,
      ...(Number.isFinite(remapped.startMs) ? { start_ms: remapped.startMs } : {}),
      ...(Number.isFinite(remapped.endMs) ? { end_ms: remapped.endMs } : {}),
    }
  }

  const splitSyncedLineAtWord = ({ lineIndex, words, wordIndex, keepWords = true }) => {
    if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= syncedLines.value.length) {
      return null
    }

    const line = syncedLines.value[lineIndex]
    const divided = divideSyncedLineAtWord(line, words, wordIndex)
    if (!divided) {
      return null
    }

    const timeFields = (startMs, endMs) => ({
      ...(Number.isFinite(startMs) ? { start_ms: Math.max(0, Math.round(startMs)) } : {}),
      ...(Number.isFinite(endMs) ? { end_ms: Math.max(0, Math.round(endMs)) } : {}),
    })

    const leftLine = {
      ...line,
      text: divided.leftText,
      ...timeFields(divided.leftStartMs, divided.leftEndMs),
      words: keepWords ? divided.leftWords : [],
    }
    const rightLine = normalizeSyncedLine({
      text: divided.rightText,
      ...timeFields(divided.rightStartMs, divided.rightEndMs),
      ...(keepWords ? { words: divided.rightWords } : {}),
    })

    applyLineMutation(lines => {
      const nextLines = [...lines]
      nextLines.splice(lineIndex, 1, leftLine, rightLine)
      return nextLines
    })

    const rightIndex = syncedLines.value.findIndex(item => item.id === rightLine.id)
    if (rightIndex >= 0) {
      selectedSyncedLineIndex.value = rightIndex
      clearSyncedLineSelection()
    }

    return { lineIndex: rightIndex }
  }

  const syncEndToNextLineStart = lineIndex => {
    if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= syncedLines.value.length) {
      return
    }

    const nextLine = syncedLines.value[lineIndex + 1]
    if (!nextLine || !Number.isFinite(nextLine.start_ms)) {
      return
    }

    withUpdatedLine(lineIndex, line => setLineEndMs(line, nextLine.start_ms))
  }

  const fillWhitespaceLineFromNeighbors = (line, prevLine, nextLine) => {
    const fillStartMs = Number.isFinite(prevLine?.end_ms) ? prevLine.end_ms : null
    const fillEndMs = Number.isFinite(nextLine?.start_ms) ? nextLine.start_ms : null

    if (!Number.isFinite(fillStartMs) && !Number.isFinite(fillEndMs)) {
      return line
    }

    if (Number.isFinite(fillStartMs) && Number.isFinite(fillEndMs) && fillEndMs < fillStartMs) {
      return line
    }

    let updated = line
    if (Number.isFinite(fillStartMs)) {
      updated = setLineStartMs(updated, fillStartMs)
    }
    if (Number.isFinite(fillEndMs)) {
      updated = setLineEndMs(updated, fillEndMs)
    }
    return updated
  }

  const expandWhitespaceLineToFillSpace = lineIndex => {
    if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= syncedLines.value.length) {
      return
    }

    const line = syncedLines.value[lineIndex]
    if (!isWhitespaceSyncedLine(line)) {
      return
    }

    withUpdatedLine(lineIndex, current =>
      fillWhitespaceLineFromNeighbors(
        current,
        syncedLines.value[lineIndex - 1],
        syncedLines.value[lineIndex + 1]
      )
    )
  }

  const bulkExpandWhitespaceLinesToFillSpace = indices => {
    if (!Array.isArray(indices) || indices.length === 0) {
      return
    }

    const original = syncedLines.value
    const indexSet = new Set(
      indices.filter(
        index => Number.isInteger(index) && index >= 0 && index < original.length && isWhitespaceSyncedLine(original[index])
      )
    )

    if (indexSet.size === 0) {
      return
    }

    syncedLines.value = original.map((line, index) => {
      if (!indexSet.has(index)) {
        return line
      }

      return fillWhitespaceLineFromNeighbors(line, original[index - 1], original[index + 1])
    })
    isDirty.value = true
  }

  const deleteSyncedLine = lineIndex => {
    if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= syncedLines.value.length) {
      return
    }

    syncedLines.value = syncedLines.value.filter((_, index) => index !== lineIndex)
    isDirty.value = true
    clearSyncedLineSelection()

    if (syncedLines.value.length === 0) {
      selectedSyncedLineIndex.value = -1
      return
    }

    selectedSyncedLineIndex.value = Math.min(lineIndex, syncedLines.value.length - 1)
  }

  const bulkDeleteLines = indices => {
    if (!Array.isArray(indices) || indices.length === 0) {
      return
    }
    const idsToDelete = new Set()
    for (const idx of indices) {
      const id = syncedLines.value[idx]?.id
      if (id !== undefined) idsToDelete.add(id)
    }
    if (idsToDelete.size === 0) return

    syncedLines.value = syncedLines.value.filter(line => !idsToDelete.has(line.id))
    isDirty.value = true
    clearSyncedLineSelection()

    if (syncedLines.value.length === 0) {
      selectedSyncedLineIndex.value = -1
      return
    }

    const firstDeleted = Math.min(...indices)
    selectedSyncedLineIndex.value = Math.min(firstDeleted, syncedLines.value.length - 1)
  }

  const bulkShiftLineTimestamps = (indices, offsetMs) => {
    if (!Array.isArray(indices) || indices.length === 0) {
      return
    }
    // Resolve to ids up front: applyLineMutation re-sorts, so a shifted line
    // may move past its neighbors mid-flight. Identifying by id keeps the
    // mutation hitting the right rows regardless of post-sort positions.
    const idsToShift = new Set()
    for (const idx of indices) {
      const id = syncedLines.value[idx]?.id
      if (id !== undefined) idsToShift.add(id)
    }
    if (idsToShift.size === 0) return

    applyLineMutation(lines =>
      lines.map(line => {
        if (!idsToShift.has(line.id)) return line
        const currentStartMs = line?.start_ms
        const baseStartMs = Number.isFinite(currentStartMs) ? currentStartMs : 0
        const newStartMs = Math.max(0, Math.round(baseStartMs + offsetMs))
        return setLineStartMs(line, newStartMs)
      })
    )
  }

  const bulkRewindLines = indices => {
    bulkShiftLineTimestamps(indices, -100)
  }

  const bulkForwardLines = indices => {
    bulkShiftLineTimestamps(indices, 100)
  }

  const importSyncedLinesFromPlain = () => {
    if (!hasPlainLyrics.value) {
      return
    }

    syncedLines.value = createSyncedLinesFromPlain(plainLyrics.value, [])
    isDirty.value = true
    ensureSelectedSyncedLine()
  }

  const withUpdatedLine = (lineIndex, updater) => {
    if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= syncedLines.value.length) {
      return
    }

    const nextLines = syncedLines.value.map((line, index) => {
      if (index !== lineIndex) {
        return line
      }

      return updater(line)
    })

    syncedLines.value = nextLines
    isDirty.value = true
  }

  const eraseWordTimings = lineIndex => {
    withUpdatedLine(lineIndex, line => ({
      ...line,
      words: [],
    }))
  }

  const syncLineToCurrentProgress = lineIndex => {
    if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= syncedLines.value.length) {
      return
    }

    const newStartMs = Math.max(0, Math.round(progress.value * 1000))

    const prevLineIndex = lineIndex - 1
    const shouldSetPrevEndMs =
      prevLineIndex >= 0 && !Number.isFinite(syncedLines.value[prevLineIndex]?.end_ms)

    // Touch the previous neighbor's end_ms (if needed) BEFORE re-sorting so we
    // close off the cue the user was sitting on, not whichever line happens
    // to land before the moved one after sort.
    applyLineMutation(lines =>
      lines.map((line, index) => {
        if (index === lineIndex) return setLineStartMs(line, newStartMs)
        if (index === prevLineIndex && shouldSetPrevEndMs) return { ...line, end_ms: newStartMs }
        return line
      })
    )
  }

  const shiftLineTimestampBy = (lineIndex, offsetMs) => {
    if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= syncedLines.value.length) {
      return
    }

    const currentStartMs = syncedLines.value[lineIndex]?.start_ms
    const baseStartMs = Number.isFinite(currentStartMs) ? currentStartMs : 0
    const newStartMs = Math.max(0, Math.round(baseStartMs + offsetMs))

    applyLineMutation(lines =>
      lines.map((line, index) =>
        index === lineIndex ? setLineStartMs(line, newStartMs) : line
      )
    )
  }

  const updateLineWords = ({ lineIndex, words, lineStartMs, lineEndMs, preserveWords = false }) => {
    if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= syncedLines.value.length) {
      return
    }

    const nextLineStartMs = Number.isFinite(lineStartMs)
      ? Math.max(0, Math.round(lineStartMs))
      : null
    const nextLineEndMs = Number.isFinite(lineEndMs)
      ? Math.max(0, Math.round(lineEndMs))
      : null

    applyLineMutation(lines =>
      lines.map((line, index) => {
        if (index !== lineIndex) return line
        return {
          ...line,
          ...(nextLineStartMs === null ? {} : { start_ms: nextLineStartMs }),
          ...(nextLineEndMs === null ? {} : { end_ms: nextLineEndMs }),
          ...(preserveWords ? {} : { words }),
        }
      })
    )
  }

  const rewindLineBy100 = lineIndex => {
    shiftLineTimestampBy(lineIndex, -100)
  }

  const forwardLineBy100 = lineIndex => {
    shiftLineTimestampBy(lineIndex, 100)
  }

  const syncEndToCurrentProgress = lineIndex => {
    if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= syncedLines.value.length) {
      return
    }

    const newEndMs = Math.max(0, Math.round(progress.value * 1000))

    withUpdatedLine(lineIndex, line => setLineEndMs(line, newEndMs))
  }

  const shiftEndTimestampBy = (lineIndex, offsetMs) => {
    if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= syncedLines.value.length) {
      return
    }

    const currentEndMs = syncedLines.value[lineIndex]?.end_ms
    const baseEndMs = Number.isFinite(currentEndMs) ? currentEndMs : 0
    const newEndMs = Math.max(0, Math.round(baseEndMs + offsetMs))

    withUpdatedLine(lineIndex, line => setLineEndMs(line, newEndMs))
  }

  const rewindEndBy100 = lineIndex => {
    shiftEndTimestampBy(lineIndex, -100)
  }

  const forwardEndBy100 = lineIndex => {
    shiftEndTimestampBy(lineIndex, 100)
  }

  const updateLineText = (lineIndex, newText) => {
    if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= syncedLines.value.length) {
      return
    }

    const line = syncedLines.value[lineIndex]
    if (!line || line.text === newText) {
      return
    }

    // applyLineMutation re-sorts, since removing the first word can move the start.
    applyLineMutation(lines =>
      lines.map((currentLine, index) => (index === lineIndex ? withEditedText(currentLine, newText) : currentLine))
    )
  }

  const setInstrumental = value => {
    isInstrumental.value = Boolean(value)
    isDirty.value = true
  }

  const writeYamlAtSave = ref(readStoredWriteYamlAtSave())

  watch(writeYamlAtSave, value => {
    persistWriteYamlAtSave(Boolean(value))
  })

  const writeYamlSidecarIfEnabled = async serializedContent => {
    if (!writeYamlAtSave.value) {
      return
    }

    const filePath = audioSource.value?.file_path || null
    const libraryTrackId = trackId?.value !== null && trackId?.value !== undefined ? trackId.value : null

    if (!filePath && libraryTrackId === null) {
      return
    }

    try {
      await invoke('write_lyricsfile_sidecar', {
        trackId: libraryTrackId,
        filePath,
        lyricsfile: serializedContent,
      })
    } catch (error) {
      console.error(error)
      toast.error(`Failed to write YAML sidecar: ${error}`)
    }
  }

  const saveLyrics = async () => {
    const serializedContent = serializedLyricsfile.value

    if (isDirty.value) {
      try {
        // Determine if this is a library track or a standalone lyricsfile
        // trackId is passed separately from audioSource to handle temporary associations
        // where a library track might be used for playback but the lyricsfile should not
        // be associated with the track (e.g., LRCLIB Browser flow)
        const isLibraryTrack = trackId?.value !== null && trackId?.value !== undefined

        if (isLibraryTrack) {
          // Library track: pass track_id (lyricsfile_id can be null if no lyricsfile exists yet)
          await invoke('save_lyrics', {
            trackId: trackId.value,
            lyricsfileId: lyricsfile?.value?.id ?? null,
            lyricsfile: serializedContent,
          })
        } else {
          // Standalone lyricsfile: pass lyricsfile_id (must not be null)
          const standaloneLyricsfileId = lyricsfile?.value?.id
          if (!standaloneLyricsfileId) {
            throw new Error('Standalone lyricsfile must have an ID')
          }
          await invoke('save_lyrics', {
            trackId: null,
            lyricsfileId: standaloneLyricsfileId,
            lyricsfile: serializedContent,
          })
        }

        const parsed = parseLyricsfile(serializedContent)
        // Re-attach the existing line ids by array index so the v-for keys
        // don't churn across save. Keep the plain lyrics that were just written.
        const previousLines = syncedLines.value
        pausePlainSync = true
        syncedLines.value = parsed.syncedLines.map((line, i) => {
          const normalized = normalizeSyncedLine(line)
          if (previousLines[i]?.id !== undefined) {
            normalized.id = previousLines[i].id
          }
          return normalized
        })
        lyricsfileDocument.value = parsed.document
        isDirty.value = false
        pausePlainSync = false
      } catch (error) {
        console.error(error)
        toast.error(error)
        return false
      }
    }

    await writeYamlSidecarIfEnabled(serializedContent)
    return true
  }

  const hasPlainLyrics = computed(() => plainLyrics.value.trim().length > 0)

  // Compute serialized lyricsfile content for export, publish, and debug
  const serializedLyricsfile = computed(() => {
    // Build track data for serialization
    // Prefer existing lyricsfile metadata first, then fall back to audioSource/track data
    const trackData = {
      title: lyricsfileDocument?.value?.metadata?.title ?? audioSource.value?.title ?? null,
      artist_name:
        lyricsfileDocument?.value?.metadata?.artist ?? audioSource.value?.artist_name ?? null,
      album_name:
        lyricsfileDocument?.value?.metadata?.album ?? audioSource.value?.album_name ?? null,
      duration:
        (lyricsfileDocument?.value?.metadata?.duration_ms != null
          ? lyricsfileDocument.value.metadata.duration_ms / 1000
          : null) ??
        audioSource.value?.duration ??
        null,
    }

    console.log(lyricsfileDocument.value)
    console.log(trackData)

    return (
      serializeLyricsfile({
        track: trackData,
        plainLyrics: plainLyrics.value,
        syncedLines: syncedLines.value,
        baseDocument: lyricsfileDocument.value,
        isInstrumental: isInstrumental.value,
      }) || ''
    )
  })

  const selectedLineExists = computed(
    () =>
      Number.isInteger(selectedSyncedLineIndex.value) &&
      selectedSyncedLineIndex.value >= 0 &&
      selectedSyncedLineIndex.value < syncedLines.value.length
  )

  watch(
    syncedLines,
    () => {
      ensureSelectedSyncedLine()
    },
    { deep: true }
  )

  watch(syncedLines, publishPlainLyricsFromSyncedLines, { deep: true, flush: 'sync' })

  return {
    plainLyrics,
    syncedLines,
    lyricsfileDocument,
    wordSync,
    setWordSync,
    isDirty,
    selectedSyncedLineIndex,
    selectedSyncedLineIndices,
    selectedSyncedLineIds,
    isSyncedLineEditing,
    hasPlainLyrics,
    selectedLineExists,
    isInstrumental,
    serializedLyricsfile,
    initializeLyrics,
    updatePlainLyrics,
    updateSyncedLines,
    selectSyncedLine,
    selectSyncedLineRange,
    activateSyncedLine,
    toggleSyncedLineSelection,
    clearSyncedLineSelection,
    setSyncedLineEditingState,
    addSyncedLineAt,
    splitSyncedLineAtCaret,
    splitSyncedLineAtWord,
    deleteSyncedLine,
    bulkDeleteLines,
    bulkRewindLines,
    bulkForwardLines,
    importSyncedLinesFromPlain,
    syncLineToCurrentProgress,
    rewindLineBy100,
    forwardLineBy100,
    syncEndToCurrentProgress,
    rewindEndBy100,
    forwardEndBy100,
    syncEndToNextLineStart,
    expandWhitespaceLineToFillSpace,
    bulkExpandWhitespaceLinesToFillSpace,
    writeYamlAtSave,
    saveLyrics,
    ensureSelectedSyncedLine,
    updateLineText,
    updateLineWords,
    eraseWordTimings,
    setInstrumental,
  }
}
