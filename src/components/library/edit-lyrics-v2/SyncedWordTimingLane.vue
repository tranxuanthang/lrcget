<template>
  <div
    class="relative z-20 flex flex-col px-2 py-2 rounded-lg overflow-visible transition-[height] duration-200 ease-out"
    :class="[
      hasSelectedLine ? 'bg-neutral-100 dark:bg-neutral-800' : 'bg-white dark:bg-neutral-950',
      laneHeightClass,
    ]"
  >
    <!-- Empty state - no line selected -->
    <div v-if="!hasSelectedLine" class="flex items-center justify-center h-full">
      <span class="text-sm text-neutral-700 dark:text-neutral-400 italic">
        Select a lyric line to edit word timings
      </span>
    </div>

    <!-- Feature not available states -->
    <div v-else-if="!hasLineStartTime" class="flex items-center justify-center h-full">
      <span class="text-sm text-neutral-700 dark:text-neutral-400 italic">
        Sync the line (set start time) to enable word timing
      </span>
    </div>

    <div v-else-if="!hasLineEndTime" class="flex items-center justify-center h-full">
      <span class="text-sm text-neutral-700 dark:text-neutral-400 italic">
        Set the line end timestamp to define the timing window
      </span>
    </div>

    <!-- Word timing timeline -->
    <template v-else-if="isWordSyncAvailable">
      <!-- Header with line info -->
      <div class="flex items-center justify-between mb-2 shrink-0">
        <div class="flex items-center gap-3 text-xs text-neutral-600 dark:text-neutral-400">
          <span class="font-mono bg-neutral-200 dark:bg-neutral-700 text-neutral-800 dark:text-neutral-200 px-2 py-0.5 rounded">
            {{ formatTimestampMs(selectedLine.start_ms) }} -
            {{ formatTimestampMs(actualLineEndMs) }}
          </span>
          <span class="truncate max-w-xs">{{ selectedLine.text || '(empty)' }}</span>
        </div>

        <div class="flex items-center gap-2">
          <button
            v-if="filePath"
            class="button button-normal rounded-full h-6 w-6 flex items-center justify-center"
            :title="spectrogramVisible ? 'Hide spectrogram' : 'Show spectrogram'"
            @click="toggleSpectrogramVisible"
          >
            <Waveform v-if="spectrogramVisible" class="w-3.5 h-3.5" />
            <EyeOff v-else class="w-3.5 h-3.5" />
          </button>
          <button
            class="button button-normal text-xs px-2 py-1 rounded flex items-center gap-1"
            :title="playLineTitle"
            @click="handlePlayLine"
          >
            <Play class="w-3.5 h-3.5" />
            <span>Play</span>
          </button>
          <button
            class="button button-primary text-xs px-2 py-1 rounded flex items-center gap-1"
            :title="syncWordTitle"
            @click="handleSyncWord"
          >
            <Equal class="w-3.5 h-3.5" />
            <span>Sync word</span>
          </button>
          <button
            class="button button-normal text-xs px-2 py-1 rounded flex items-center gap-1"
            :class="{ 'opacity-50': !canCutSyllables }"
            :disabled="!canCutSyllables"
            title="Cut every word in syllables, to time each one. Double-click a word to cut it yourself."
            @click="handleCutSyllables"
          >
            <ContentCut class="w-3.5 h-3.5" />
            <span>Syllables</span>
          </button>
          <button
            class="button button-normal text-xs px-2 py-1 rounded flex items-center gap-1"
            title="Reset word timings to default state"
            @click="handleResetWords"
          >
            <Close class="w-3.5 h-3.5" />
            <span>Reset</span>
          </button>
        </div>
      </div>

      <div class="relative flex flex-col flex-1 min-h-0">
      <SpectrogramPanel
        v-if="filePath && spectrogramVisible"
        :file-path="filePath"
        :start-ms="laneStartMs"
        :end-ms="laneEndMs"
        class="shrink-0 rounded-b-none"
        @seek="handleLaneSeek"
      />

      <!-- Timeline with word segments -->
      <div
        ref="timelineElement"
        class="relative flex-1 bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-600 transition-opacity duration-200 cursor-pointer"
        :class="[
          hasSpectrogramSlot ? 'rounded-b border-t-0' : 'rounded',
          { 'opacity-50': !hasActualWords },
        ]"
        @click="handleTimelineClick"
      >
        <!-- Timeline grid lines (every 500ms) -->
        <!-- <div class="absolute inset-0 pointer-events-none">
          <template v-for="n in gridLinesCount" :key="n">
            <div
              class="absolute top-0 bottom-0 w-px bg-neutral-200 dark:bg-hoa-1100 opacity-50"
              :style="{ left: `${(n / gridLinesCount) * 100}%` }"
            />
          </template>
        </div> -->

        <!-- Context padding (500ms before line start / after line end).
             Grows while dragging the first/last separator so the void stays
             aligned with the spectrogram instead of vanishing on release. -->
        <div
          class="absolute inset-y-0 left-0 pointer-events-none bg-neutral-200/70 dark:bg-black/35"
          :style="{ width: `${Math.max(0, timeToPercent(contextStartMs))}%` }"
        />
        <div
          class="absolute inset-y-0 pointer-events-none bg-neutral-200/70 dark:bg-black/35"
          :style="{ left: `${timeToPercent(contextEndMs)}%`, right: 0 }"
        />

        <!-- Word segments -->
        <SyncedWordTimingSegment
          v-for="(word, index) in displayedWords"
          :key="index"
          :word="word"
          :word-index="index"
          :romanized-word="romanizedWords[index] || ''"
          :next-word-text="displayedWords[index]?.text || ''"
          :next-word-start-ms="displayedWords[index]?.start_ms ?? null"
          :next-word-end-ms="
            index + 1 < displayedWords.length ? getWordEndMs(index + 1) : null
          "
          :start-ms="word.start_ms"
          :end-ms="getWordEndMs(index)"
          :line-start-ms="laneStartMs"
          :line-end-ms="laneEndMs"
          :timeline-width="timelineWidth"
          :progress-ms="progressMs"
          :selected-boundary-index="selectedBoundaryIndex"
          :selected-boundary-indices="selectedBoundaryIndices"
          @split-at="handleSegmentSplitAt"
        />

        <button
          v-for="index in boundaryIndexes"
          :key="`boundary-${index}`"
          type="button"
          class="group absolute top-0 bottom-0 z-30 -ml-2 w-4 cursor-ew-resize bg-transparent"
          :style="{ left: `${timeToPercent(getBoundaryTimeMs(index) ?? actualLineEndMs)}%` }"
          :title="getBoundaryTitle(index)"
          @pointerdown="handleBoundaryPointerDown(index, $event)"
          @click.stop="handleBoundaryClick(index, $event)"
        >
          <span
            class="absolute left-1/2 top-0 bottom-0 w-0.5 -translate-x-1/2 transition-all duration-150 ease-linear bg-neutral-300/70 dark:bg-hoa-1000/70 group-hover:bg-neutral-600 dark:group-hover:bg-neutral-300 group-hover:w-[3px] group-hover:ring-1 group-hover:ring-neutral-500/25"
            :class="getBoundaryLineClass(index)"
          />
        </button>

      </div>

      <!-- Playhead and the drag guide are siblings of the spectrogram + timeline
           so each line crosses both, instead of stopping at the timeline. -->
      <div
        v-if="dragState"
        class="absolute -top-1 bottom-0 z-30 pointer-events-none"
        :style="{ left: `${timeToPercent(dragState.currentStartMs)}%` }"
      >
        <div
          class="absolute inset-y-0 w-px -translate-x-1/2 bg-neutral-600 dark:bg-neutral-300"
        />
        <div
          class="absolute top-1 left-0 -translate-x-1/2 px-[0.4rem] py-0.5 rounded-full text-xs leading-4 whitespace-nowrap text-neutral-800 bg-neutral-200 opacity-50 dark:text-white dark:bg-hoa-1100"
        >
          {{ formatTimestampMs(dragState.currentStartMs) }}
        </div>
      </div>

      <div
        v-if="progressMs >= laneStartMs && progressMs <= laneEndMs"
        class="absolute -top-1 bottom-0 w-px bg-neutral-400 dark:bg-neutral-400 z-20 pointer-events-none"
        :style="{ left: `${playheadPercent}%` }"
      >
        <div
          class="absolute -top-1 -left-[3px] w-0 h-0 border-l-[4px] border-r-[4px] border-t-[6px] border-l-transparent border-r-transparent border-t-neutral-400 dark:border-t-neutral-400"
        />
      </div>
      </div>
    </template>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref, watch, nextTick } from 'vue'
import Equal from '~icons/mdi/equal'
import Play from '~icons/mdi/play'
import Close from '~icons/mdi/close'
import ContentCut from '~icons/mdi/content-cut'
import Waveform from '~icons/mdi/waveform'
import EyeOff from '~icons/mdi/eye-off'
import { useGlobalState } from '@/composables/global-state.js'
import SpectrogramPanel from '@/components/library/edit-lyrics-v2/SpectrogramPanel.vue'
import SyncedWordTimingSegment from '@/components/library/edit-lyrics-v2/SyncedWordTimingSegment.vue'
import { useEditLyricsV2WordBoundaryDrag } from '@/composables/edit-lyrics-v2/useEditLyricsV2WordBoundaryDrag.js'
import { useEditLyricsV2WordTimingHotkeys } from '@/composables/edit-lyrics-v2/useEditLyricsV2WordTimingHotkeys.js'
import { useRomanization } from '@/composables/edit-lyrics-v2/useRomanization.js'
import { LANE_CONTEXT_MS } from '@/composables/edit-lyrics-v2/useEditLyricsV2Playback.js'
import {
  syncedEditorShortcutBindings,
  wordTimingShortcutBindings,
  withShortcutTitle,
} from '@/composables/edit-lyrics-v2/shortcutRegistry.js'
import { formatTimestampMs } from '@/utils/lyricsfile.js'
import { romanizeWords } from '@/utils/romanize.js'
import { segmentWords } from '@/utils/segment-words.js'
import { cutPieces, cutsWord, fromPieces, toPieces } from '@/utils/wordSyllables.js'
import { isSpanish, syllables } from './sing/tappedLines.js'
import { ensureLineWords, distributeWordTimings, hasValidWords } from '@/utils/word-tokenizer.js'

const props = defineProps({
  hanLanguage: {
    type: String,
    default: 'zh',
  },
  selectedLine: {
    type: Object,
    default: null,
  },
  hasSelectedLine: {
    type: Boolean,
    default: false,
  },
  progressMs: {
    type: Number,
    default: 0,
  },
  allLines: {
    type: Array,
    default: () => [],
  },
  selectedLineIndex: {
    type: Number,
    default: -1,
  },
  filePath: {
    type: String,
    default: null,
  },
})

const emit = defineEmits([
  'update:words',
  'word-timing-edited',
  'play-line',
  'play-line-at-offset',
  'select-next-line',
  'split-line-at-word',
  'seek'
])

const { spectrogramVisible, toggleSpectrogramVisible } = useGlobalState()

const timelineElement = ref(null)
const timelineWidth = ref(0)
const segmentedTokenTexts = ref(null)
const segmentationRequestId = ref(0)

const playLineTitle = withShortcutTitle(
  'Play line from beginning',
  syncedEditorShortcutBindings,
  'replaySelectedLine'
)

const syncWordTitle = withShortcutTitle(
  'Sync word at current playback position',
  wordTimingShortcutBindings,
  'syncSelectedSeparatorAndAdvance'
)

// Availability checks for word sync feature. Blank lines still open the lane
// so their spectrogram is visible; word segments stay empty until there is text.
const hasLineStartTime = computed(() => {
  return props.selectedLine && Number.isFinite(props.selectedLine.start_ms)
})

const hasLineEndTime = computed(() => {
  return props.selectedLine && Number.isFinite(props.selectedLine.end_ms)
})

const isWordSyncAvailable = computed(() => {
  return hasLineStartTime.value && hasLineEndTime.value
})

const hasSpectrogramSlot = computed(
  () => !!props.filePath && isWordSyncAvailable.value && spectrogramVisible.value
)

// Three-way lane height so collapsing the spectrogram doesn't squash the
// word-timing timeline: tall with spectrogram, mid-tall in word-sync without
// spectrogram (preserves timeline size), compact otherwise.
const laneHeightClass = computed(() => {
  if (hasSpectrogramSlot.value) return 'h-[13rem]'
  if (isWordSyncAvailable.value) return 'h-[7rem]'
  return 'h-[5rem]'
})

// Check if the line has actual saved words (not auto-generated)
const hasActualWords = computed(() => {
  return hasValidWords(props.selectedLine)
})

const actualLineEndMs = computed(() => {
  if (!props.selectedLine) return 0

  // Use the line's own end_ms if available
  if (Number.isFinite(props.selectedLine.end_ms)) {
    return props.selectedLine.end_ms
  }

  // Fallback: start_ms + 2000ms
  if (Number.isFinite(props.selectedLine.start_ms)) {
    return props.selectedLine.start_ms + 2000
  }

  return 2000
})

const lineStartMs = computed(() => {
  return Number.isFinite(props.selectedLine?.start_ms) ? props.selectedLine.start_ms : 0
})

// Shared time window for the spectrogram and the word lane. Extra context on
// both sides lets miss-synced lyrics be compared against neighboring audio,
// and keeps a visible gap when dragging the first/last separator instead of
// snapping the line flush to the lane edge on release.
const laneStartMs = computed(() => {
  if (!props.hasSelectedLine || !props.selectedLine) {
    return 0
  }

  return Math.max(0, lineStartMs.value - LANE_CONTEXT_MS)
})

const laneEndMs = computed(() => {
  if (!props.hasSelectedLine || !props.selectedLine) {
    return 0
  }

  return actualLineEndMs.value + LANE_CONTEXT_MS
})

// The lane edits a word's syllables like words: see `toPieces`
const words = computed(() => {
  if (!isWordSyncAvailable.value) return []

  if (!hasActualWords.value) {
    const lineText = props.selectedLine?.text || ''
    const charabiaTokens = segmentedTokenTexts.value

    if (
      Array.isArray(charabiaTokens) &&
      charabiaTokens.length > 0 &&
      charabiaTokens.join('') === lineText
    ) {
      return distributeWordTimings(
        charabiaTokens.map(text => ({ text })),
        lineStartMs.value,
        actualLineEndMs.value
      )
    }
  }

  const lineWithWords = ensureLineWords(props.selectedLine, props.allLines, props.selectedLineIndex)

  return toPieces(lineWithWords.words)
})

const updateWords = payload =>
  emit('update:words', {
    ...payload,
    ...(payload.words
      ? { words: fromPieces(payload.words, payload.lineEndMs ?? actualLineEndMs.value) }
      : {}),
  })

const {
  dragState,
  displayedWords,
  boundaryIndexes,
  getBoundaryTimeMs,
  getSeparatorPlayStartMs,
  consumeRecentBoundaryDrag,
  selectedBoundaryIndex,
  selectedBoundaryIndices,
  isDraggingBoundary,
  startBoundaryDrag,
  selectBoundary,
  isBoundarySelected,
  selectPreviousBoundary,
  selectNextBoundary,
  syncSelectedBoundary,
  shiftSelectedBoundaryBy,
  deleteSelectedBoundaries,
  resetBoundarySelection,
  cancelBoundaryInteraction,
} = useEditLyricsV2WordBoundaryDrag({
  isWordSyncAvailable,
  words,
  lineStartMs,
  lineEndMs: actualLineEndMs,
  timelineStartMs: laneStartMs,
  timelineEndMs: laneEndMs,
  selectedLineIndex: computed(() => props.selectedLineIndex),
  hasPersistedWords: hasActualWords,
  onUpdateWords: updateWords,
  onWordTimingEdited: payload => emit('word-timing-edited', payload),
})

const romanizedWords = useRomanization(
  () => [displayedWords.value.map(word => word?.text || ''), props.hanLanguage],
  romanizeWords,
  []
)

const contextStartMs = computed(() => {
  const firstBoundaryMs = getBoundaryTimeMs(0)
  return Number.isFinite(firstBoundaryMs) ? firstBoundaryMs : lineStartMs.value
})

const contextEndMs = computed(() => {
  const endBoundaryMs = getBoundaryTimeMs(displayedWords.value.length)
  return Number.isFinite(endBoundaryMs) ? endBoundaryMs : actualLineEndMs.value
})

const playheadPercent = computed(() => {
  if (!isWordSyncAvailable.value) return 0

  const duration = laneEndMs.value - laneStartMs.value
  if (duration <= 0) return 0

  const elapsed = props.progressMs - laneStartMs.value
  return Math.max(0, Math.min(100, (elapsed / duration) * 100))
})

const updateTimelineWidth = () => {
  if (timelineElement.value) {
    timelineWidth.value = timelineElement.value.clientWidth
  }
}

const timeToPercent = timeMs => {
  if (!isWordSyncAvailable.value) return 0

  const duration = laneEndMs.value - laneStartMs.value
  if (duration <= 0) return 0

  const elapsed = timeMs - laneStartMs.value
  return Math.max(0, Math.min(100, (elapsed / duration) * 100))
}

const clientXToTime = clientX => {
  if (!timelineElement.value || !isWordSyncAvailable.value) {
    return laneStartMs.value
  }

  if (laneEndMs.value <= laneStartMs.value) {
    return laneStartMs.value
  }

  const rect = timelineElement.value.getBoundingClientRect()
  const width = rect.width
  if (width <= 0) {
    return laneStartMs.value
  }

  const clampedX = Math.max(0, Math.min(width, clientX - rect.left))
  const duration = laneEndMs.value - laneStartMs.value
  return Math.round(laneStartMs.value + (clampedX / width) * duration)
}

const getWordEndMs = index => {
  if (index >= displayedWords.value.length - 1) {
    const lastWord = displayedWords.value[displayedWords.value.length - 1]
    if (Number.isFinite(lastWord?.end_ms)) {
      return lastWord.end_ms
    }
    return actualLineEndMs.value
  }

  const nextWordStart = displayedWords.value[index + 1]?.start_ms
  return Number.isFinite(nextWordStart) ? nextWordStart : actualLineEndMs.value
}

const getBoundaryTitle = index => {
  if (index < displayedWords.value.length) {
    const wordText = displayedWords.value[index]?.text || 'word'
    return `Adjust start of ${wordText.trim()}${displayedWords.value[index]?.inWord ? ' (syllable)' : ''}`
  }

  const lastWord = displayedWords.value[displayedWords.value.length - 1]
  return lastWord ? `Adjust end of ${lastWord.text}` : 'Adjust line end'
}

const handleBoundaryPointerDown = (rightWordIndex, event) => {
  startBoundaryDrag(rightWordIndex, event, clientXToTime)
}

const handleBoundaryClick = (index, event) => {
  const dragged = isDraggingBoundary.value
  const releasedDrag = consumeRecentBoundaryDrag()
  selectBoundary(index, event)
  if (dragged || releasedDrag || event.shiftKey || event.ctrlKey || event.metaKey) {
    return
  }

  playFromSeparatorMs(getSeparatorPlayStartMs(index))
}

const getBoundaryLineClass = index => {
  const isActive =
    dragState.value?.rightWordIndex === index ||
    (!dragState.value && selectedBoundaryIndex.value === index)
  const isSelected = !dragState.value && isBoundarySelected(index)

  if (isSelected) {
    return 'bg-hoa-1000 dark:bg-neutral-300 w-[3px] ring-2 ring-neutral-300/35'
  }

  if (isActive) {
    return 'bg-neutral-600 dark:bg-neutral-300 w-[3px] ring-1 ring-neutral-500/25'
  }

  return displayedWords.value[index]?.inWord ? '!bg-sky-500 dark:!bg-sky-400' : ''
}

const handleSyncWord = () => {
  const selectedBoundaryBeforeSync = selectedBoundaryIndex.value
  const synced = syncSelectedBoundary(props.progressMs)

  if (
    synced &&
    selectedBoundaryBeforeSync === words.value.length &&
    props.selectedLineIndex < props.allLines.length - 1
  ) {
    emit('select-next-line')
  }
}

const handleSyncWordNoAdvance = () => {
  syncSelectedBoundary(props.progressMs, { advance: false })
}

const handlePlayLine = () => {
  if (!isWordSyncAvailable.value) return
  emit('play-line', props.selectedLineIndex)
}

const playFromSeparatorMs = separatorStartMs => {
  const currentLineStartMs = lineStartMs.value

  if (!Number.isFinite(separatorStartMs) || !Number.isFinite(currentLineStartMs)) {
    return
  }

  emit('play-line-at-offset', {
    lineIndex: props.selectedLineIndex,
    offsetMs: separatorStartMs - currentLineStartMs,
  })
}

const handleReplaySelectedSeparator = () => {
  if (!isWordSyncAvailable.value) {
    return
  }

  playFromSeparatorMs(getBoundaryTimeMs(selectedBoundaryIndex.value))
}

const handleReplayPreviousSeparator = stepsBack => {
  if (!isWordSyncAvailable.value || !Number.isInteger(stepsBack) || stepsBack < 1) {
    return
  }

  const selectedIndex = selectedBoundaryIndex.value
  if (!Number.isInteger(selectedIndex)) {
    return
  }

  const targetIndex = Math.max(0, selectedIndex - stepsBack)
  playFromSeparatorMs(getBoundaryTimeMs(targetIndex))
}

const handleRewindSelectedWord = () => {
  if (!isWordSyncAvailable.value) {
    return
  }

  const nextStartMs = shiftSelectedBoundaryBy(-10)
  playFromSeparatorMs(nextStartMs ?? getBoundaryTimeMs(selectedBoundaryIndex.value))
}

const handleForwardSelectedWord = () => {
  if (!isWordSyncAvailable.value) {
    return
  }

  const nextStartMs = shiftSelectedBoundaryBy(10)
  playFromSeparatorMs(nextStartMs ?? getBoundaryTimeMs(selectedBoundaryIndex.value))
}

const splitTextByGrapheme = text => {
  if (!text || typeof text !== 'string') {
    return []
  }

  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const segmenter = new Intl.Segmenter('und', { granularity: 'grapheme' })
    return Array.from(segmenter.segment(text), item => item.segment)
  }

  return Array.from(text)
}

const getWordEndMsFromList = (wordsList, index) => {
  if (index >= wordsList.length - 1) {
    const lastWord = wordsList[wordsList.length - 1]
    if (Number.isFinite(lastWord?.end_ms)) {
      return lastWord.end_ms
    }
    return actualLineEndMs.value
  }

  const nextWordStart = wordsList[index + 1]?.start_ms
  return Number.isFinite(nextWordStart) ? nextWordStart : actualLineEndMs.value
}

const handleDeleteSelectedBoundaries = () => {
  if (!isWordSyncAvailable.value) return
  deleteSelectedBoundaries()
}

const handleSegmentSplitAt = ({ wordIndex, splitIndex, splitRatio }) => {
  if (!isWordSyncAvailable.value) {
    return
  }

  if (!Number.isInteger(wordIndex) || wordIndex < 0 || wordIndex >= displayedWords.value.length) {
    return
  }

  const currentWord = displayedWords.value[wordIndex]
  const graphemes = splitTextByGrapheme(currentWord?.text || '')
  if (graphemes.length <= 1) {
    return
  }

  const fallbackSplitIndex = Math.max(1, Math.min(graphemes.length - 1, Math.floor(graphemes.length / 2)))
  const normalizedSplitIndex = Number.isInteger(splitIndex)
    ? Math.max(1, Math.min(graphemes.length - 1, splitIndex))
    : fallbackSplitIndex

  const leftText = graphemes.slice(0, normalizedSplitIndex).join('')
  const rightText = graphemes.slice(normalizedSplitIndex).join('')

  const wordStartMs = Number.isFinite(currentWord?.start_ms) ? currentWord.start_ms : lineStartMs.value
  const wordEndMs = getWordEndMsFromList(displayedWords.value, wordIndex)
  const normalizedSplitRatio = Number.isFinite(splitRatio)
    ? Math.max(0, Math.min(1, splitRatio))
    : normalizedSplitIndex / graphemes.length
  const splitTimeMs = Math.max(
    wordStartMs + 1,
    Math.min(wordEndMs - 1, Math.round(wordStartMs + (wordEndMs - wordStartMs) * normalizedSplitRatio))
  )

  const leftWord = {
    text: leftText,
    start_ms: wordStartMs,
    end_ms: splitTimeMs,
    ...(currentWord?.inWord ? { inWord: true } : {}),
  }
  const rightWord = {
    text: rightText,
    start_ms: splitTimeMs,
    ...(cutsWord(leftText, rightText) ? { inWord: true } : {}),
  }
  if (Number.isFinite(currentWord?.end_ms)) {
    rightWord.end_ms = currentWord.end_ms
  } else if (wordIndex >= displayedWords.value.length - 1) {
    rightWord.end_ms = wordEndMs
  }

  const updatedWords = [
    ...displayedWords.value.slice(0, wordIndex),
    leftWord,
    rightWord,
    ...displayedWords.value.slice(wordIndex + 1),
  ]

  updateWords({
    lineIndex: props.selectedLineIndex,
    words: updatedWords,
  })

  selectBoundary(Math.min(updatedWords.length - 1, wordIndex + 1))
}

const inSyllables = computed(() => {
  const spanish = isSpanish(props.allLines.map(line => line.text ?? ''))
  return cutPieces(words.value, text => syllables(text, spanish), getWordEndMs)
})
const canCutSyllables = computed(() => inSyllables.value.length > words.value.length)

const handleCutSyllables = () => {
  if (!isWordSyncAvailable.value || !canCutSyllables.value) return
  cancelBoundaryInteraction()
  updateWords({ lineIndex: props.selectedLineIndex, words: inSyllables.value })
  resetBoundarySelection()
}

const loadDefaultSegmentation = async ({ force = false } = {}) => {
  if (!isWordSyncAvailable.value) {
    segmentedTokenTexts.value = null
    return
  }

  if (!force && hasActualWords.value) {
    segmentedTokenTexts.value = null
    return
  }

  const lineText = props.selectedLine?.text || ''
  if (!lineText) {
    segmentedTokenTexts.value = []
    return
  }

  const requestId = ++segmentationRequestId.value

  try {
    const tokens = await segmentWords(lineText, props.hanLanguage)

    if (requestId !== segmentationRequestId.value) {
      return
    }

    segmentedTokenTexts.value = tokens
  } catch (error) {
    if (requestId !== segmentationRequestId.value) {
      return
    }

    segmentedTokenTexts.value = null
    console.error(error)
  }
}

const { bindWordTimingHotkeys, unbindWordTimingHotkeys } = useEditLyricsV2WordTimingHotkeys({
  isWordSyncAvailable,
  selectedBoundaryIndex,
  words,
  syncSelectedBoundaryAtProgress: () => handleSyncWord(),
  syncSelectedBoundaryAtProgressNoAdvance: () => handleSyncWordNoAdvance(),
  rewindSelectedWord: () => handleRewindSelectedWord(),
  forwardSelectedWord: () => handleForwardSelectedWord(),
  replaySelectedSeparator: () => handleReplaySelectedSeparator(),
  replayPreviousSeparator: stepsBack => handleReplayPreviousSeparator(stepsBack),
  selectPreviousBoundary: () => selectPreviousBoundary(),
  selectNextBoundary: () => selectNextBoundary(),
  resetBoundarySelection: () => resetBoundarySelection(),
  deleteSelectedBoundaries: () => handleDeleteSelectedBoundaries(),
  splitLineAtSelectedBoundary: () => handleSplitLineAtSelectedBoundary(),
})

// Watch the selected line's identity AND its timestamps so that the lane window refreshes on deletions and changes.
watch(
  [
    () => props.selectedLineIndex,
    () => props.selectedLine?.start_ms,
    () => props.selectedLine?.end_ms,
  ],
  ([newIndex], [oldIndex] = []) => {
    cancelBoundaryInteraction()
    // Only reset boundary index when actually moving to a different line.
    if (newIndex !== oldIndex) {
      resetBoundarySelection()
    }
    segmentedTokenTexts.value = null
    void loadDefaultSegmentation()
    nextTick(() => {
      updateTimelineWidth()
    })
  },
  { immediate: true }
)

// Split the line at the selected separator. The first and line-end separators
// have no word on one side, so they do nothing.
const handleSplitLineAtSelectedBoundary = () => {
  const wordIndex = selectedBoundaryIndex.value
  const currentWords = displayedWords.value
  if (!Number.isInteger(wordIndex) || wordIndex <= 0 || wordIndex >= currentWords.length) {
    return
  }
  if (currentWords[wordIndex].inWord) {
    return
  }

  cancelBoundaryInteraction()
  emit('split-line-at-word', {
    lineIndex: props.selectedLineIndex,
    words: fromPieces(currentWords, actualLineEndMs.value),
    wordIndex: currentWords.slice(0, wordIndex).filter(word => !word.inWord).length,
    keepWords: hasActualWords.value,
  })
}

const handleResetWords = async () => {
  if (!isWordSyncAvailable.value) return

  // Clear the words object entirely - this removes persisted word timings.
  emit('update:words', {
    lineIndex: props.selectedLineIndex,
    words: undefined,
  })

  // Reset selected boundary after clearing.
  resetBoundarySelection()

  // Wait for parent state to apply, then force segmentation so first reset is reliable.
  await nextTick()
  await loadDefaultSegmentation({ force: true })
}

const handleLaneSeek = timeSeconds => {
  if (consumeRecentBoundaryDrag()) {
    return
  }

  emit('seek', timeSeconds)
}

const handleTimelineClick = event => {
  event.stopPropagation()
  if (consumeRecentBoundaryDrag()) return
  if (laneEndMs.value <= laneStartMs.value) return
  const rect = timelineElement.value?.getBoundingClientRect()
  if (!rect || rect.width <= 0) return
  const fraction = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
  const timeMs = laneStartMs.value + fraction * (laneEndMs.value - laneStartMs.value)
  emit('seek', timeMs / 1000)
}

watch(
  () => props.hasSelectedLine,
  hasLine => {
    if (hasLine) {
      nextTick(() => {
        updateTimelineWidth()
      })
    }
  },
  { immediate: true }
)

watch(isWordSyncAvailable, (available, wasAvailable) => {
  if (!available) {
    cancelBoundaryInteraction()
    segmentedTokenTexts.value = null
    return
  }

  if (!wasAvailable) {
    segmentedTokenTexts.value = null
    void loadDefaultSegmentation()
  }
})

watch(hasActualWords, (hasWords, hadWords) => {
  if (hadWords && !hasWords && isWordSyncAvailable.value) {
    segmentedTokenTexts.value = null
    void loadDefaultSegmentation()
  }
})

watch(
  () => props.selectedLine?.text,
  () => {
    segmentedTokenTexts.value = null
    if (isWordSyncAvailable.value) {
      void loadDefaultSegmentation()
    }
  }
)

watch(
  () => props.allLines,
  () => {
    if (dragState.value) {
      cancelBoundaryInteraction()
    }
  },
  { deep: true }
)

onMounted(() => {
  window.addEventListener('resize', updateTimelineWidth)
  bindWordTimingHotkeys()
})

onUnmounted(() => {
  cancelBoundaryInteraction()
  window.removeEventListener('resize', updateTimelineWidth)
  unbindWordTimingHotkeys()
})
</script>
