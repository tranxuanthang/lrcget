import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'
import { useEditLyricsV2Document } from './useEditLyricsV2Document.js'
import { useEditLyricsV2SyncedHotkeys } from './useEditLyricsV2SyncedHotkeys.js'
import { useEditLyricsV2WordBoundaryDrag } from './useEditLyricsV2WordBoundaryDrag.js'

const keydownListeners = new Set()

beforeEach(() => {
  keydownListeners.clear()
  vi.stubGlobal('HTMLElement', class {})
  vi.stubGlobal('document', {
    addEventListener: (_type, listener) => keydownListeners.add(listener),
    removeEventListener: (_type, listener) => keydownListeners.delete(listener),
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

// One word per letter: timedLine('ab', 10000, [1000, 500]) ends at 11500.
const timedLine = (text, startMs, lengths) => {
  let timeMs = startMs
  const words = lengths.map((length, index) => {
    const word = { text: text[index], start_ms: timeMs, end_ms: timeMs + length }
    timeMs += length
    return word
  })
  return { text, start_ms: startMs, end_ms: timeMs, words }
}

const untimedLine = (text, start_ms, end_ms) => ({ text, start_ms, end_ms, words: [] })

// Wires the real document to the real key handlers.
const openEditor = (lines, selectedIndex = 0) => {
  const progress = ref(0)
  const toast = { error: vi.fn(), warning: vi.fn() }
  const doc = useEditLyricsV2Document({
    audioSource: ref(null),
    lyricsfile: ref(null),
    trackId: ref(null),
    progress,
    toast,
  })
  doc.updateSyncedLines(lines)
  doc.selectSyncedLine(selectedIndex)
  doc.isDirty.value = false

  useEditLyricsV2SyncedHotkeys({
    ...doc,
    activeTab: ref('synced'),
    progressMs: computed(() => Math.round(progress.value * 1000)),
    playLine: vi.fn(),
    playLineAtOffset: vi.fn(),
  }).bindSyncedHotkeys()

  const press = (key, { atMs, shiftKey = false, repeat = false } = {}) => {
    if (atMs !== undefined) progress.value = atMs / 1000
    const modifiers = { shiftKey, ctrlKey: false, metaKey: false, altKey: false }
    for (const listener of keydownListeners) {
      listener({ key, repeat, ...modifiers, preventDefault() {} })
    }
  }

  // Each line as its text, word starts (or line start) and line end.
  const times = () =>
    doc.syncedLines.value.map(({ text, start_ms, end_ms, words }) => [
      text,
      ...(words.length > 0 ? words.map(word => word.start_ms) : [start_ms]),
      end_ms,
    ])

  const selectedText = () => doc.syncedLines.value[doc.selectedSyncedLineIndex.value].text

  return { doc, toast, press, times, selectedText }
}

describe('Enter', () => {
  const song = () => [
    timedLine('pq', 3000, [2000, 2000]),
    timedLine('xy', 7000, [1500, 1500]),
    timedLine('abc', 10000, [1000, 1000, 1000]),
    untimedLine('z', 20000, 23000),
  ]

  it('ends the previous line at the new start and moves on', () => {
    const { press, times, toast, selectedText } = openEditor(song(), 2)
    press('Enter', { atMs: 9500 })

    expect(times().slice(1, 3)).toEqual([
      ['xy', 7000, 8500, 9500],
      ['abc', 9500, 11000, 12000, 13000],
    ])
    expect(selectedText()).toBe('z')
    expect(toast.warning).not.toHaveBeenCalled()
  })

  it('squeezes in words that would start after the previous line ends, and says so', () => {
    const { press, times, toast } = openEditor(song(), 2)
    press('Enter', { atMs: 8200 })

    expect(times().slice(1, 3)).toEqual([
      ['xy', 7000, 8190, 8200],
      ['abc', 8200, 11000, 12000, 13000],
    ])
    expect(toast.warning).toHaveBeenCalledTimes(1)
    expect(toast.warning.mock.calls[0][0]).toContain("the previous line's last words")
  })

  it('ends the line now above it when it moves in front of the previous line', () => {
    const { press, times, toast, selectedText } = openEditor(song(), 2)
    press('Enter', { atMs: 6000 })

    expect(times()).toEqual([
      ['pq', 3000, 5000, 6000],
      ['abc', 6000, 11000, 12000, 13000],
      ['xy', 7000, 8500, 10000],
      ['z', 20000, 23000],
    ])
    expect(selectedText()).toBe('xy')
    expect(toast.warning).not.toHaveBeenCalled()
  })

  it('leaves the old previous line alone when it moves past the next line', () => {
    const { press, times } = openEditor(song(), 2)
    press('Enter', { atMs: 21000 })

    expect(times()).toEqual([
      ['pq', 3000, 5000, 7000],
      ['xy', 7000, 8500, 10000],
      ['z', 20000, 21000],
      ['abc', 21000, 22000, 23000, 24000],
    ])
  })

  it('handles the first line', () => {
    const { press, times } = openEditor(song(), 0)
    press('Enter', { atMs: 3100 })
    expect(times()[0]).toEqual(['pq', 3100, 5000, 7000])
  })
})

describe('other syncs', () => {
  it('shifts the whole line when Space passes the first word', () => {
    const { press, times } = openEditor([timedLine('abc', 10000, [1000, 1000, 1000])])
    press(' ', { atMs: 11500 })
    expect(times()).toEqual([['abc', 11500, 12500, 13500, 14500]])
  })

  it('shifts the whole line when Shift+Space lands before the last word', () => {
    const { press, times } = openEditor([timedLine('abc', 10000, [1000, 1000, 1000])])
    press(' ', { atMs: 11500, shiftKey: true })
    expect(times()).toEqual([['abc', 8500, 9500, 10500, 11500]])
  })

  it('squeezes in words when a line is ended at the next line start', () => {
    const lines = [timedLine('xy', 7000, [2800, 200]), untimedLine('z', 9700, 12000)]
    const { doc, times, toast } = openEditor(lines)
    doc.syncEndToNextLineStart(0)

    expect(times()[0]).toEqual(['xy', 7000, 9690, 9700])
    expect(toast.warning.mock.calls[0][0]).toContain("this line's last words")
  })

  it('gives a previous line without an end one, unless the synced line moves past it', () => {
    const lines = () => [untimedLine('a', 5000), untimedLine('b')]

    const following = openEditor(lines(), 1)
    following.press(' ', { atMs: 8000 })
    expect(following.times()).toEqual([
      ['a', 5000, 8000],
      ['b', 8000, undefined],
    ])

    const passing = openEditor(lines(), 1)
    passing.press(' ', { atMs: 4000 })
    expect(passing.times()).toEqual([
      ['b', 4000, undefined],
      ['a', 5000, undefined],
    ])
  })
})

describe('nudges', () => {
  it.each([
    ['ArrowRight', false, [10900, 11000, 12000, 13000], [11000, 11100, 12000, 13000]],
    ['ArrowLeft', true, [10000, 11000, 12000, 12100], [10000, 11000, 11900, 12000]],
  ])('holding %s stops before it pushes a word', (key, shiftKey, held, pressedAgain) => {
    const { press, times } = openEditor([timedLine('abc', 10000, [1000, 1000, 1000])])

    press(key, { shiftKey })
    for (let i = 0; i < 20; i++) press(key, { shiftKey, repeat: true })
    expect(times()).toEqual([['abc', ...held]])

    press(key, { shiftKey })
    expect(times()).toEqual([['abc', ...pressedAgain]])
  })

  it('ignores a nudge that has no room', () => {
    const { doc, press, times } = openEditor([timedLine('ab', 10000, [50, 50])])
    press('ArrowRight')

    expect(times()).toEqual([['ab', 10000, 10050, 10100]])
    expect(doc.isDirty.value).toBe(false)
  })

  it('skips lines with no room in a bulk forward', () => {
    const { doc, times } = openEditor([
      timedLine('ab', 10000, [50, 50]),
      timedLine('cd', 20000, [1000, 1000]),
    ])
    doc.bulkForwardLines([0, 1])

    expect(times()).toEqual([
      ['ab', 10000, 10050, 10100],
      ['cd', 20100, 21000, 22000],
    ])
  })
})

describe('word edits', () => {
  it('ends a merged word where the next word starts', () => {
    const { doc } = openEditor([timedLine('abc', 10000, [1000, 1000, 1000])])
    const line = computed(() => doc.syncedLines.value[0])
    const drag = useEditLyricsV2WordBoundaryDrag({
      isWordSyncAvailable: ref(true),
      words: computed(() => line.value.words),
      lineStartMs: computed(() => line.value.start_ms),
      timelineStartMs: computed(() => line.value.start_ms),
      timelineEndMs: computed(() => line.value.end_ms),
      selectedLineIndex: doc.selectedSyncedLineIndex,
      onUpdateWords: doc.updateLineWords,
      onUpdateLineEnd: vi.fn(),
      onWordTimingEdited: vi.fn(),
    })
    drag.selectBoundary(1)
    drag.deleteSelectedBoundaries()

    expect(line.value.words).toEqual([
      { text: 'ab', start_ms: 10000, end_ms: 12000 },
      { text: 'c', start_ms: 12000, end_ms: 13000 },
    ])
  })
})
