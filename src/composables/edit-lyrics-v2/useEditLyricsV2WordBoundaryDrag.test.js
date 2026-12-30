import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { useEditLyricsV2WordBoundaryDrag } from './useEditLyricsV2WordBoundaryDrag.js'

// Lane window 10000-13000 ms over a 1000px timeline (3 ms/px); x is clamped to the timeline.
const clientXToTime = clientX => 10000 + Math.max(0, Math.min(1000, clientX)) * 3

const listeners = new Map()
const fakeDocument = {
  addEventListener(type, listener) {
    if (!listeners.has(type)) listeners.set(type, new Set())
    listeners.get(type).add(listener)
  },
  removeEventListener(type, listener) {
    listeners.get(type)?.delete(listener)
  },
}

const fire = (type, clientX) => {
  const registered = listeners.get(type)
  if (!registered) return
  for (const listener of [...registered]) {
    if (registered.has(listener)) listener({ type, clientX, clientY: 0 })
  }
}

beforeEach(() => {
  listeners.clear()
  vi.stubGlobal('document', fakeDocument)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function setup() {
  const onUpdateWords = vi.fn()
  const onUpdateLineEnd = vi.fn()
  const onWordTimingEdited = vi.fn()
  const drag = useEditLyricsV2WordBoundaryDrag({
    isWordSyncAvailable: ref(true),
    words: ref([
      { text: 'hello ', start_ms: 10000 },
      { text: 'brave ', start_ms: 10750 },
      { text: 'new ', start_ms: 11500 },
      { text: 'world', start_ms: 12250, end_ms: 13000 },
    ]),
    lineStartMs: ref(10000),
    timelineStartMs: ref(10000),
    timelineEndMs: ref(13000),
    selectedLineIndex: ref(0),
    onUpdateWords,
    onUpdateLineEnd,
    onWordTimingEdited,
  })

  const press = (rightWordIndex, clientX) =>
    drag.startBoundaryDrag(
      rightWordIndex,
      { clientX, clientY: 0, preventDefault() {}, stopPropagation() {} },
      clientXToTime
    )

  return { press, onUpdateWords, onUpdateLineEnd, onWordTimingEdited }
}

describe('word boundary drag release', () => {
  it('commits an interior boundary where the pointer is released, not where it last moved', () => {
    const { press, onUpdateWords } = setup()
    press(2, 500)
    fire('pointermove', 520)
    fire('pointermove', 540)
    fire('pointerup', 560)

    expect(onUpdateWords).toHaveBeenCalledTimes(1)
    const { words } = onUpdateWords.mock.calls[0][0]
    expect(words[2].start_ms).toBe(11680)
    expect(words[1].end_ms).toBe(11680)
  })

  it('keeps the release position for a line start dropped over the nudge button', () => {
    const { press, onUpdateWords, onWordTimingEdited } = setup()
    press(0, 18)
    fire('pointermove', 40)
    fire('pointerup', 5)

    expect(onUpdateWords).toHaveBeenCalledWith({
      lineIndex: 0,
      words: expect.any(Array),
      lineStartMs: 10015,
    })
    expect(onUpdateWords.mock.calls[0][0].words[0].start_ms).toBe(10015)
    expect(onWordTimingEdited).toHaveBeenCalledWith({ lineIndex: 0, startMs: 10015 })
  })

  it('cancels a line start trim released past the lane edge', () => {
    const { press, onUpdateWords, onWordTimingEdited } = setup()
    press(0, 18)
    fire('pointermove', 40)
    fire('pointerup', -30)

    expect(onUpdateWords).not.toHaveBeenCalled()
    expect(onWordTimingEdited).not.toHaveBeenCalled()
  })

  it('trims the line end to the release position over the nudge button', () => {
    const { press, onUpdateLineEnd } = setup()
    press(4, 982)
    fire('pointermove', 960)
    fire('pointerup', 995)

    expect(onUpdateLineEnd).toHaveBeenCalledWith({ lineIndex: 0, endMs: 12985 })
  })

  it('cancels a line end trim released past the lane edge', () => {
    const { press, onUpdateLineEnd } = setup()
    press(4, 982)
    fire('pointermove', 960)
    fire('pointerup', 1030)

    expect(onUpdateLineEnd).not.toHaveBeenCalled()
  })

  it('ignores a press released within the drag threshold', () => {
    const { press, onUpdateWords, onUpdateLineEnd, onWordTimingEdited } = setup()
    press(0, 18)
    fire('pointermove', 20)
    fire('pointerup', 20)

    expect(onUpdateWords).not.toHaveBeenCalled()
    expect(onUpdateLineEnd).not.toHaveBeenCalled()
    expect(onWordTimingEdited).not.toHaveBeenCalled()
  })

  it('clamps a line start dragged past the next word to just before it', () => {
    const { press, onUpdateWords } = setup()
    press(0, 18)
    fire('pointermove', 400)
    fire('pointerup', 400)

    expect(onUpdateWords.mock.calls[0][0].lineStartMs).toBe(10749)
  })
})
