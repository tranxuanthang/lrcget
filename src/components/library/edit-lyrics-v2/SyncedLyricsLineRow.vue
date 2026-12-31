<template>
  <div
    ref="rowElement"
    class="group flex items-center gap-2 px-4 py-1.5 rounded-md transition-colors h-9 select-none"
    :class="rowClass"
    @mouseenter="emit('mouseenter', index)"
    @mouseleave="emit('mouseleave')"
    @click="emit('select', index)"
    @mousedown="handleMouseDown"
  >
    <div class="flex items-center gap-1 w-[3.5rem]">
      <button
        v-show="isLineControlsVisible"
        class="button p-1 rounded-full text-sm h-6 w-6"
        :class="line.start_ms ? 'button-normal' : 'button-disabled'"
        :disabled="!line.start_ms"
        title="Play line"
        @click.stop="emit('play-line', index)"
      >
        <Play />
      </button>
      <button
        v-show="isLineControlsVisible"
        class="button button-primary p-1 rounded-full text-sm h-6 w-6"
        :title="syncLineTitle"
        @click.stop="emit('sync-line', index)"
      >
        <Equal />
      </button>
    </div>

    <div class="relative flex-none">
      <button
        v-show="isLineControlsVisible && line.start_ms"
        class="button p-0.5 rounded-full text-xs h-5 w-5 bg-hoa-100 dark:bg-hoa-1500 text-hoa-800/70 dark:text-hoa-200/70 absolute -left-1.5 top-1/2 -translate-y-1/2 z-10"
        :title="rewindLineTitle"
        @click.stop="emit('rewind-line', index)"
      >
        <Rewind />
      </button>
      <div
        class="px-3 py-0.5 text-xs font-mono rounded-full bg-hoa-100 dark:bg-hoa-1500 text-hoa-1300 dark:text-hoa-200 min-w-[5.75rem] text-center"
        :class="{ 'font-bold': isLinePlaying }"
      >
        {{ timestampText }}
      </div>
      <button
        v-show="isLineControlsVisible && line.start_ms"
        class="button p-0.5 rounded-full text-xs h-5 w-5 bg-hoa-100 dark:bg-hoa-1500 text-hoa-800/70 dark:text-hoa-200/70 absolute -right-1.5 top-1/2 -translate-y-1/2 z-10"
        :title="forwardLineTitle"
        @click.stop="emit('forward-line', index)"
      >
        <Forward />
      </button>
    </div>

    <input
      v-if="isEditing"
      :ref="setLineInputRef"
      v-model="editingTextProxy"
      class="grow h-full px-2 rounded-md border border-neutral-300 dark:border-neutral-600 bg-white dark:bg-neutral-900 outline-none"
      :class="{ 'font-bold': isLinePlaying }"
      @blur="emit('save-edit')"
      @keydown.enter.exact.prevent="emit('save-edit')"
      @keydown.alt.enter.stop.prevent="emit('split-edit', $event)"
      @keydown.esc.prevent="emit('cancel-edit')"
    />

    <div
      v-else
      class="grow min-h-7 flex items-center px-2 rounded-md cursor-text"
      :class="isLinePlaying ? 'font-bold text-neutral-900 dark:text-white' : 'text-neutral-600 dark:text-neutral-400'"
      @click="emit('select', index)"
      @dblclick="emit('start-edit', index)"
    >
      <span
        class="mr-2 shrink-0 inline-block w-2 h-2 rounded-full border"
        :class="
          hasSyllableSync
            ? 'bg-sky-500 border-sky-500 dark:bg-sky-400 dark:border-sky-400'
            : hasWordSync
              ? 'bg-emerald-500 border-emerald-500 dark:bg-emerald-400 dark:border-emerald-400'
              : 'bg-neutral-300 border-neutral-400 dark:bg-neutral-600 dark:border-neutral-500'
        "
        :title="syncLabel"
        :aria-label="syncLabel"
      />

      <template v-if="romanizedParts.length > 0 && !isActive">
        <span class="whitespace-pre-wrap">
          <span
            v-for="(part, partIndex) in romanizedParts"
            :key="partIndex"
            :class="{
              'text-yellow-600 dark:text-yellow-300 font-bold':
                currentWordIndex >= part.firstWord && currentWordIndex <= part.lastWord,
            }"
            >{{ part.text }}</span
          >
        </span>
      </template>
      <template v-else-if="hasWordSync">
        <span
          v-for="(piece, pieceIndex) in pieces"
          :key="pieceIndex"
          class="whitespace-pre-wrap"
          :class="{
            'text-yellow-600 dark:text-yellow-300 font-bold': pieceIndex === currentPieceIndex,
          }"
          >{{ piece.text }}</span
        >
      </template>
      <template v-else>
        {{ line.text || ' ' }}
      </template>
    </div>

    <div class="flex-none flex gap-3">
      <div class="relative flex items-center">
        <button
          v-show="isLineControlsVisible && line.end_ms"
          class="button p-0.5 rounded-full text-xs h-5 w-5 bg-neutral-200 dark:bg-neutral-700 text-neutral-600/70 dark:text-neutral-300/70 absolute -left-1.5 top-1/2 -translate-y-1/2 z-10"
          :title="rewindEndTitle"
          @click.stop="emit('rewind-end', index)"
        >
          <Rewind />
        </button>
        <div
          v-show="isLineControlsVisible || hasEndTimestampDiffDirection"
          class="px-3 py-0.5 text-xs font-mono rounded-full min-w-[5.75rem] text-center"
          :class="endTimestampPillClass"
          :title="endTimestampPillTitle"
        >
          {{ endTimestampText }}
        </div>
        <button
          v-show="isLineControlsVisible && line.end_ms"
          class="button p-0.5 rounded-full text-xs h-5 w-5 bg-neutral-200 dark:bg-neutral-700 text-neutral-600/70 dark:text-neutral-300/70 absolute -right-1.5 top-1/2 -translate-y-1/2 z-10"
          :title="forwardEndTitle"
          @click.stop="emit('forward-end', index)"
        >
          <Forward />
        </button>
      </div>

      <div class="h-6 w-6 shrink-0">
        <button
          v-show="isLineControlsVisible"
          class="button bg-neutral-200 text-neutral-600 hover:bg-neutral-300 dark:bg-neutral-700 dark:text-neutral-300 hover:dark:bg-neutral-600 p-1 rounded-full text-sm h-6 w-6"
          :title="syncEndTitle"
          @click.stop="emit('sync-end', index)"
        >
          <Equal />
        </button>
      </div>

      <div class="h-6 w-6 mr-4 shrink-0">
        <button
          v-show="isLineControlsVisible && canSyncEndToNext"
          class="button bg-neutral-200 text-neutral-600 hover:bg-neutral-300 dark:bg-neutral-700 dark:text-neutral-300 hover:dark:bg-neutral-600 p-1 rounded-full text-sm h-6 w-6"
          title="Set end to next line's start"
          @click.stop="emit('sync-end-to-next', index)"
        >
          <ArrowCollapseRight />
        </button>
      </div>
    </div>

    <div class="flex items-center gap-1 w-[3.5rem] justify-end">
      <div class="h-6 w-6 shrink-0">
        <button
          v-show="isLineControlsVisible && canExpandToFillSpace"
          class="button bg-neutral-200 text-neutral-600 hover:bg-neutral-300 dark:bg-neutral-700 dark:text-neutral-300 hover:dark:bg-neutral-600 p-1 rounded-full text-sm h-6 w-6"
          title="Expand empty line to fill the gap"
          @click.stop="emit('expand-to-fill-space', index)"
        >
          <ArrowExpandHorizontal />
        </button>
      </div>
      <button
        v-show="isLineControlsVisible"
        class="button p-1 rounded-full text-sm h-6 w-6 bg-neutral-200 hover:bg-neutral-300 dark:bg-neutral-700 hover:dark:bg-neutral-600 text-red-500 dark:text-red-400"
        title="Delete line"
        @click.stop="emit('delete-line', index)"
      >
        <Trash />
      </button>
    </div>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue'
import Play from '~icons/mdi/play'
import Equal from '~icons/mdi/equal'
import Rewind from '~icons/mdi/rewind'
import Forward from '~icons/mdi/fast-forward'
import Close from '~icons/mdi/close'
import Trash from '~icons/mdi/trash-can'
import ArrowCollapseRight from '~icons/mdi/arrow-collapse-right'
import ArrowExpandHorizontal from '~icons/mdi/arrow-expand-horizontal'
import {
  syncedEditorShortcutBindings,
  withShortcutTitle,
} from '@/composables/edit-lyrics-v2/shortcutRegistry.js'
import { useRomanization } from '@/composables/edit-lyrics-v2/useRomanization.js'
import { romanizeLine } from '@/utils/romanize.js'
import { toPieces } from '@/utils/wordSyllables.js'

const props = defineProps({
  hanLanguage: {
    type: String,
    default: 'zh',
  },
  index: {
    type: Number,
    required: true,
  },
  line: {
    type: Object,
    required: true,
  },
  rowClass: {
    type: String,
    default: 'bg-transparent',
  },
  isLineControlsVisible: {
    type: Boolean,
    default: false,
  },
  endTimestampDiffDirection: {
    type: String,
    default: '',
  },
  isEditing: {
    type: Boolean,
    default: false,
  },
  isActive: {
    type: Boolean,
    default: false,
  },
  editingText: {
    type: String,
    default: '',
  },
  timestampText: {
    type: String,
    default: '',
  },
  endTimestampText: {
    type: String,
    default: '',
  },
  setLineInputRef: {
    type: Function,
    required: true,
  },
  progressMs: {
    type: Number,
    default: 0,
  },
  nextLineStartMs: {
    type: Number,
    default: null,
  },
  canExpandToFillSpace: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits([
  'mouseenter',
  'mouseleave',
  'select',
  'mousedown-line',
  'play-line',
  'sync-line',
  'rewind-line',
  'forward-line',
  'delete-line',
  'start-edit',
  'save-edit',
  'split-edit',
  'cancel-edit',
  'update:editing-text',
  'sync-end',
  'sync-end-to-next',
  'expand-to-fill-space',
  'rewind-end',
  'forward-end',
])

const canSyncEndToNext = computed(() => Number.isFinite(props.nextLineStartMs))

const rowElement = ref(null)

const handleMouseDown = event => {
  // Ignore mousedown on interactive elements (buttons, inputs) so they
  // can handle their own click events without starting a drag selection.
  if (event.target.closest('button, input')) {
    return
  }
  emit('mousedown-line', props.index, event)
}

// Determine if this line is currently playing based on its own time range
const isLinePlaying = computed(() => {
  if (!Number.isFinite(props.line?.start_ms)) {
    return false
  }

  const startMs = props.line.start_ms
  const endMs = props.line?.end_ms

  // If end_ms is set, check if progress is within [start_ms, end_ms)
  if (Number.isFinite(endMs)) {
    return props.progressMs >= startMs && props.progressMs < endMs
  }

  // If no end_ms, use the old behavior: playing if progress >= start_ms
  // (This handles the case where end_ms hasn't been set yet)
  return props.progressMs >= startMs
})

const editingTextProxy = computed({
  get: () => props.editingText,
  set: value => emit('update:editing-text', value),
})

const syncLineTitle = withShortcutTitle(
  'Sync line to current playback',
  syncedEditorShortcutBindings,
  'syncLineToPlayback'
)

const rewindLineTitle = withShortcutTitle('Rewind line by 100ms', syncedEditorShortcutBindings, 'rewindLine')

const forwardLineTitle = withShortcutTitle(
  'Forward line by 100ms',
  syncedEditorShortcutBindings,
  'forwardLine'
)

const syncEndTitle = withShortcutTitle(
  'Sync end timestamp to current playback',
  syncedEditorShortcutBindings,
  'syncLineEndToPlayback'
)

const rewindEndTitle = withShortcutTitle(
  'Rewind end timestamp by 100ms',
  syncedEditorShortcutBindings,
  'rewindLineEnd'
)

const forwardEndTitle = withShortcutTitle(
  'Forward end timestamp by 100ms',
  syncedEditorShortcutBindings,
  'forwardLineEnd'
)

const hasEndTimestampDiffDirection = computed(() => {
  return props.endTimestampDiffDirection === 'before' || props.endTimestampDiffDirection === 'after'
})

const endTimestampPillClass = computed(() => ({
  'bg-neutral-200 dark:bg-neutral-700 text-neutral-600 dark:text-neutral-300':
    !hasEndTimestampDiffDirection.value,
  'bg-amber-100 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300':
    props.endTimestampDiffDirection === 'before',
  'bg-rose-100 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300':
    props.endTimestampDiffDirection === 'after',
  'opacity-50': !props.line?.end_ms,
}))

const endTimestampPillTitle = computed(() => {
  if (props.endTimestampDiffDirection === 'before') {
    return 'End timestamp is before next line start (gap)'
  }

  if (props.endTimestampDiffDirection === 'after') {
    return 'End timestamp is after next line start (overlap)'
  }

  return 'End timestamp'
})

// Check if line has word-by-word synced data
const hasWordSync = computed(() => {
  return props.line?.words && Array.isArray(props.line.words) && props.line.words.length > 0
})

const hasSyllableSync = computed(
  () => hasWordSync.value && props.line.words.some(word => word?.syllables?.length > 1)
)

const syncLabel = computed(() =>
  hasSyllableSync.value
    ? 'Syllable synced'
    : hasWordSync.value
      ? 'Word synced'
      : 'Word not synced'
)

const pieces = computed(() => (hasWordSync.value ? toPieces(props.line.words) : []))

const displayedWords = computed(() => {
  if (hasWordSync.value) {
    return props.line.words.map(word => word?.text || '')
  }

  return [props.line?.text || '']
})

const romanizedParts = useRomanization(() => [displayedWords.value, props.hanLanguage], romanizeLine, [])

// Which of these words, or pieces of them, is playing at progressMs
const playingIndex = words => {
  if (!hasWordSync.value || !isLinePlaying.value) {
    return -1
  }

  const lineEndMs = props.line?.end_ms

  for (let i = 0; i < words.length; i++) {
    const word = words[i]
    const nextWord = words[i + 1]

    // Check if current time falls within this word's time window
    const wordStart = word.start_ms
    // Use next word's start_ms, or line's end_ms, or Infinity as fallback
    const wordEnd = nextWord ? nextWord.start_ms : Number.isFinite(lineEndMs) ? lineEndMs : Infinity

    if (props.progressMs >= wordStart && props.progressMs < wordEnd) {
      return i
    }
  }

  return -1
}

const currentWordIndex = computed(() => playingIndex(props.line.words))
const currentPieceIndex = computed(() => playingIndex(pieces.value))

defineExpose({
  rowElement,
})
</script>
