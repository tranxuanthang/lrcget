<template>
  <BaseModal
    :click-to-close="false"
    :esc-to-close="false"
    content-class="w-full h-[95vh] max-w-screen-lg"
    body-class="grow"
    :title="modalTitle"
    @close="handleClose"
  >
    <template #titleLeft>
      <EditLyricsV2HeaderActions
        :is-dirty="isDirty"
        :is-exporting="isExporting"
        :can-separate-vocals="canSeparateVocals"
        :is-separating-vocals="isSeparating"
        :has-vocal-stem="hasVocalStem && hasMusicStem"
        v-model:write-yaml-at-save="writeYamlAtSave"
        @save="saveLyrics"
        @save-and-publish="saveAndPublish"
        @export="exportLyrics"
        @debug="openDebugModal"
        :has-best-stems="hasBestStems"
        @separate-vocals="separateVocals()"
        @separate-best="separateBest"
      />
    </template>

    <template #titleRight>
      <div class="inline-flex gap-0.5">
        <button
          class="button text-sm h-8 px-4 rounded-l-full rounded-r-none"
          :class="audioMode === 'song' ? 'button-primary' : 'button-normal'"
          @click="setAudioMode('song')"
        >
          Song
        </button>
        <button
          class="button text-sm h-8 px-4 rounded-none"
          :class="
            !hasVocalStem
              ? 'button-disabled'
              : audioMode === 'vocals'
                ? 'button-primary'
                : 'button-normal'
          "
          :disabled="!hasVocalStem || isRecording"
          title="Only the voice"
          @click="setAudioMode('vocals')"
        >
          Vocals
        </button>
        <button
          class="button text-sm h-8 px-4 rounded-r-full rounded-l-none"
          :class="
            !hasMusicStem
              ? 'button-disabled'
              : audioMode === 'music'
                ? 'button-primary'
                : 'button-normal'
          "
          :disabled="!hasMusicStem || isRecording"
          title="Only the music: drums, bass and the rest"
          @click="setAudioMode('music')"
        >
          Music
        </button>
      </div>

      <div class="inline-flex gap-0.5">
        <button
          class="button text-sm h-8 w-24 rounded-l-full rounded-r-none"
          :class="
            isInstrumental
              ? 'button-disabled'
              : activeTab === 'plain'
                ? 'button-primary'
                : 'button-normal'
          "
          :disabled="isInstrumental"
          @click="activeTab = 'plain'"
        >
          Plain
        </button>
        <button
          class="button text-sm h-8 w-24 rounded-none"
          :class="
            isInstrumental
              ? 'button-disabled'
              : activeTab === 'synced'
                ? 'button-primary'
                : 'button-normal'
          "
          :disabled="isInstrumental"
          @click="activeTab = 'synced'"
        >
          Synced
        </button>
        <button
          class="button text-sm h-8 w-20 rounded-r-full rounded-l-none"
          :class="
            !canSing ? 'button-disabled' : activeTab === 'sing' ? 'button-primary' : 'button-normal'
          "
          :disabled="!canSing"
          title="Sing the lines to time them"
          @click="activeTab = 'sing'"
        >
          Sing
        </button>
      </div>

      <button
        class="button button-normal p-1.5 rounded-full text-sm h-8 w-8 ml-2"
        title="Keyboard shortcuts"
        @click="openShortcutsModal"
      >
        <Keyboard class="text-base" />
      </button>
    </template>

    <div class="grow flex flex-col gap-2 h-full">
      <div class="toolbar bg-neutral-100 dark:bg-neutral-800 rounded-lg border border-neutral-200 dark:border-neutral-700">
        <EditLyricsV2PlayerBar
          :status="status"
          :duration="duration"
          :progress="progress"
          :playback-speed="playbackSpeed"
          @play-toggle="resumeOrPlay"
          @pause="pause"
          @seek="seek"
          @set-playback-speed="setPlaybackSpeed"
        >
          <label
            v-if="!isInstrumental"
            class="flex-none flex items-center gap-1.5 text-xs whitespace-nowrap"
            :class="hasWords ? 'cursor-pointer' : 'opacity-40'"
            :title="
              hasWords
                ? 'In MVAA\'s videos: on, the words light up one by one; off, whole lines. Save to keep it'
                : 'No line has synced words'
            "
          >
            <input
              type="checkbox"
              :checked="wordSync"
              :disabled="!hasWords"
              @change="setWordSync($event.target.checked)"
            />
            Word sync
          </label>
        </EditLyricsV2PlayerBar>
      </div>

      <!-- Instrumental State -->
      <div v-if="isInstrumental" class="absolute bottom-16 left-1/2 -translate-x-1/2 px-3 z-10">
        <div
          class="w-full max-w-lg rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-5 shadow-lg"
        >
          <h3 class="text-base font-semibold text-neutral-900 dark:text-neutral-200">Track is marked as instrumental</h3>
          <div class="mt-4 flex flex-wrap gap-2">
            <button
              class="button button-normal px-2 py-1 text-xs rounded-full"
              @click="setInstrumental(false)"
            >
              Unmark as instrumental
            </button>
          </div>
        </div>
      </div>

      <PlainLyricsCodeEditor
        v-else-if="activeTab === 'plain'"
        :model-value="plainLyrics"
        :font-size="codemirrorStyle.fontSize"
        :synced-lines="syncedLines"
        @update:model-value="updatePlainLyrics"
        @change-font-size="changeCodemirrorFontSizeBy"
        @reset-font-size="resetCodemirrorFontSize"
        @mark-as-instrumental="setInstrumental(true)"
      />

      <SingPanel
        v-else-if="activeTab === 'sing'"
        :lines="syncedLines"
        :file-path="audioSource.file_path"
        :source="playbackSource"
        :has-vocal-stem="hasVocalStem"
        :dirty="isDirty"
        :selected-line-id="syncedLines[selectedSyncedLineIndex]?.id ?? null"
        @apply="applySungLines"
        @recording="isRecording = $event"
        @select-line="sungLineId = $event"
      />

      <SyncedLyricsEditor
        v-else
        :model-value="syncedLines"
        :can-import-from-plain="hasPlainLyrics"
        :selected-line-index="selectedSyncedLineIndex"
        :selected-line-indices="selectedSyncedLineIndices"
        :progress-ms="progressMs"
        :file-path="spectrogramFilePath"
        @update:model-value="updateSyncedLines"
        @update:selected-line-index="selectSyncedLine"
        @activate-line="activateSyncedLine"
        @update:selected-line-indices="handleUpdateSelectedLineIndices"
        @editing-state-change="setSyncedLineEditingState"
        @play-line="playLine"
        @play-line-at-offset="handlePlayLineAtOffset"
        @sync-line="syncLineToCurrentProgress"
        @rewind-line="rewindLineBy100"
        @forward-line="forwardLineBy100"
        @sync-end="syncEndToCurrentProgress"
        @sync-end-to-next="syncEndToNextLineStart"
        @expand-to-fill-space="expandWhitespaceLineToFillSpace"
        @rewind-end="rewindEndBy100"
        @forward-end="forwardEndBy100"
        @delete-line="deleteSyncedLine"
        @bulk-rewind-lines="bulkRewindLines"
        @bulk-forward-lines="bulkForwardLines"
        @bulk-expand-whitespace-lines="bulkExpandWhitespaceLinesToFillSpace"
        @bulk-delete-lines="bulkDeleteLines"
        @add-line-at="addSyncedLineAt"
        @import-lines-from-plain="importSyncedLinesFromPlain"
        @import-lrc-file="handleImportLrcFile"
        @paste-lrc="handlePasteLrc"
        @update:words="updateLineWords"
        @word-timing-edited="handleWordTimingEdited"
        @update-line-text="handleUpdateLineText"
        @split-line="handleSplitLine"
        @split-line-at-word="splitSyncedLineAtWord"
        @mark-as-instrumental="setInstrumental(true)"
        @seek="seek"
      />

    </div>
  </BaseModal>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref, toRef, watch } from 'vue'
import { useToast } from 'vue-toastification'
import { useModal } from 'vue-final-modal'
import BaseModal from '@/components/common/BaseModal.vue'
import ConfirmModal from '@/components/common/ConfirmModal.vue'
import EditLyricsV2DebugModal from '@/components/library/edit-lyrics-v2/EditLyricsV2DebugModal.vue'
import EditLyricsV2HeaderActions from '@/components/library/edit-lyrics-v2/EditLyricsV2HeaderActions.vue'
import EditLyricsV2PlayerBar from '@/components/library/edit-lyrics-v2/EditLyricsV2PlayerBar.vue'
import PlainLyricsCodeEditor from '@/components/library/edit-lyrics-v2/PlainLyricsCodeEditor.vue'
import SyncedLyricsEditor from '@/components/library/edit-lyrics-v2/SyncedLyricsEditor.vue'
import SingPanel from '@/components/library/edit-lyrics-v2/sing/SingPanel.vue'
import KeyboardShortcutsModal from '@/components/library/edit-lyrics-v2/KeyboardShortcutsModal.vue'
import Keyboard from '~icons/mdi/keyboard'
import { useEditLyricsV2Document } from '@/composables/edit-lyrics-v2/useEditLyricsV2Document.js'
import { useEditLyricsV2Hotkeys } from '@/composables/edit-lyrics-v2/useEditLyricsV2Hotkeys.js'
import { useEditLyricsV2Publish } from '@/composables/edit-lyrics-v2/useEditLyricsV2Publish.js'
import { useEditLyricsV2Playback } from '@/composables/edit-lyrics-v2/useEditLyricsV2Playback.js'
import { useEditLyricsV2Export } from '@/composables/edit-lyrics-v2/useEditLyricsV2Export.js'
import { useEditLyricsV2SyncedHotkeys } from '@/composables/edit-lyrics-v2/useEditLyricsV2SyncedHotkeys.js'
import { useEditLyricsV2VocalStem } from '@/composables/edit-lyrics-v2/useEditLyricsV2VocalStem.js'
import { useGlobalState } from '@/composables/global-state.js'
import { usePlayer } from '@/composables/player.js'
import { open } from '@tauri-apps/plugin-dialog'
import { readText } from '@tauri-apps/plugin-clipboard-manager'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { parseLrcLines } from '@/utils/lyricsfile.js'

const props = defineProps({
  // Audio source for playback (library track or file-based track)
  // Format: { type: 'library'|'file', id?, file_path?, duration?, title?, artist_name?, album_name?, ... }
  audioSource: {
    type: Object,
    required: true,
  },
  // Lyricsfile object for editing operations (save, debug, publish)
  // Format: { id?, content, metadata?: { title, artist, album, duration_ms } }
  // For library tracks, id is null and content comes from track.lyricsfile
  // For standalone lyricsfiles, id is the lyricsfiles table record ID
  lyricsfile: {
    type: Object,
    default: null,
  },
  // Track ID for save operations. Set for library tracks, null for temporary associations
  // This is separate from audioSource to handle the case where a library track is temporarily
  // associated with a standalone lyricsfile (e.g., LRCLIB Browser flow)
  trackId: {
    type: Number,
    default: null,
  },
})

const emit = defineEmits(['close'])
let unlistenYaml = null

const { disableHotkey, enableHotkey } = useGlobalState()
const {
  status,
  duration,
  progress,
  playbackSpeed,
  playingTrack,
  playTrack,
  pause,
  resume,
  seek,
  setPlaybackSpeed,
} = usePlayer()
const toast = useToast()

// Convert props to refs for composables
const audioSourceRef = toRef(props, 'audioSource')
const lyricsfileRef = toRef(props, 'lyricsfile')
const trackIdRef = toRef(props, 'trackId')

const progressMs = computed(() => Math.max(0, Math.round(progress.value * 1000)))

const activeTab = ref('plain')
const {
  plainLyrics,
  syncedLines,
  lyricsfileDocument,
  wordSync,
  setWordSync,
  isDirty,
  selectedSyncedLineIndex,
  selectedSyncedLineIndices,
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
  rewindLineBy100: rewindLineTimestampBy100,
  forwardLineBy100: forwardLineTimestampBy100,
  syncEndToCurrentProgress,
  rewindEndBy100,
  forwardEndBy100,
  syncEndToNextLineStart,
  expandWhitespaceLineToFillSpace,
  bulkExpandWhitespaceLinesToFillSpace,
  saveLyrics,
  writeYamlAtSave,
  ensureSelectedSyncedLine,
  updateLineText,
  updateLineWords,
  setInstrumental,
} = useEditLyricsV2Document({
  audioSource: audioSourceRef,
  lyricsfile: lyricsfileRef,
  trackId: trackIdRef,
  progress,
  toast,
})

const codemirrorStyle = ref({
  fontSize: 1.0,
})

const { saveAndPublish } = useEditLyricsV2Publish({
  audioSource: audioSourceRef,
  lyricsfileDocument: lyricsfileDocument,
  serializedLyricsfile,
  saveLyrics,
})

const { exportLyrics, isExporting } = useEditLyricsV2Export({
  audioSource: audioSourceRef,
  saveLyrics,
  serializedLyricsfile,
  toast,
})

const {
  audioMode,
  isSeparating,
  canSeparateVocals,
  hasVocalStem,
  hasMusicStem,
  hasBestStems,
  playbackSource,
  spectrogramFilePath,
  refreshVocalStem,
  separateVocals,
  separateBest,
  setAudioMode,
} = useEditLyricsV2VocalStem({
  audioSource: audioSourceRef,
  toast,
})

const { playLine, playLineAtOffset, resumeOrPlay } = useEditLyricsV2Playback({
  audioSource: playbackSource,
  syncedLines,
  progress,
  playingTrack,
  status,
  playTrack,
  resume,
  seek,
})

const canSing = computed(
  () => !isInstrumental.value && Boolean(props.audioSource?.file_path) && syncedLines.value.length > 0
)
const isRecording = ref(false)
const hasWords = computed(() => syncedLines.value.some(line => line.words?.length))
// The line chosen in the Sing tab is the selected one in the others too. By id: its place may change
// when it's timed.
const sungLineId = ref(null)
watch(activeTab, (_, before) => {
  if (before !== 'sing') return
  selectSyncedLine(syncedLines.value.findIndex(line => line.id === sungLineId.value))
})
const applySungLines = lines => {
  updateSyncedLines(lines)
  // timed by hand: MVAA's `retime` leaves it alone
  const document = lyricsfileDocument.value ?? {}
  lyricsfileDocument.value = { ...document, metadata: { ...document.metadata, retime: false } }
}

const handlePlayLineAtOffset = ({ lineIndex, offsetMs }) => {
  return playLineAtOffset(lineIndex, offsetMs)
}

const rewindLineBy100 = lineIndex => {
  rewindLineTimestampBy100(lineIndex)
  void playLine(lineIndex)
}

const forwardLineBy100 = lineIndex => {
  forwardLineTimestampBy100(lineIndex)
  void playLine(lineIndex)
}

const handleUpdateLineText = (lineIndex, newText) => {
  updateLineText(lineIndex, newText)
}

const handleSplitLine = (payload, done) => {
  const result = splitSyncedLineAtCaret(payload?.lineIndex, payload?.text, payload?.caretIndex)
  done?.(result)
}

const handleUpdateSelectedLineIndices = payload => {
  if (payload?.clear) {
    clearSyncedLineSelection()
    return
  }
  if (typeof payload === 'number') {
    // Ctrl/Cmd toggle
    toggleSyncedLineSelection(payload)
    return
  }
  if (Number.isInteger(payload?.start) && Number.isInteger(payload?.end)) {
    selectSyncedLineRange(payload.start, payload.end)
  }
}

const handleImportLrcFile = async () => {
  try {
    const filePath = await open({
      multiple: false,
      directory: false,
      filters: [
        { name: 'LRC Files', extensions: ['lrc'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    })

    if (!filePath) {
      return
    }

    const content = await invoke('read_text_file', { filePath })
    const parsedLines = parseLrcLines(content)

    if (parsedLines.length === 0) {
      toast.error('No valid synced lines found in the selected file')
      return
    }

    updateSyncedLines(parsedLines)
    toast.success(`Imported ${parsedLines.length} synced lines`)
  } catch (error) {
    console.error(error)
    toast.error(error?.toString?.() || 'Failed to import LRC file')
  }
}

const handlePasteLrc = async () => {
  try {
    const text = await readText()
    if (!text || !text.trim()) {
      toast.error('Clipboard is empty')
      return
    }

    const parsedLines = parseLrcLines(text)

    if (parsedLines.length === 0) {
      toast.error('No valid synced lines found in clipboard')
      return
    }

    updateSyncedLines(parsedLines)
    toast.success(`Imported ${parsedLines.length} synced lines`)
  } catch (error) {
    console.error(error)
    toast.error(error?.toString?.() || 'Failed to paste LRC from clipboard')
  }
}

const handleWordTimingEdited = async ({ startMs }) => {
  // Seek to the replay point chosen by the separator drag.
  const seekTo = Number.isFinite(startMs) ? startMs / 1000 : progress.value
  const source = playbackSource.value

  // Ensure we're playing the correct audio source
  const isPlayingCorrectTrack =
    source?.type === 'library'
      ? playingTrack.value?.id === source.id
      : playingTrack.value?.file_path === source?.file_path

  if (!playingTrack.value || !isPlayingCorrectTrack) {
    await playTrack(source)
  } else if (status.value === 'paused') {
    resume()
  }

  seek(seekTo)
}

watch(audioMode, async (nextMode, previousMode) => {
  if (nextMode === previousMode) {
    return
  }

  const source = playbackSource.value
  if (!source) {
    return
  }

  const position = progress.value ?? 0
  const wasPlaying = status.value === 'playing'
  await playTrack(source)
  if (Number.isFinite(position) && position > 0) {
    seek(position)
  }
  if (!wasPlaying) {
    pause()
  }
})

watch(activeTab, value => {
  if (value !== 'synced') {
    isSyncedLineEditing.value = false
    return
  }

  ensureSelectedSyncedLine()
})

const { bindSyncedHotkeys, unbindSyncedHotkeys } = useEditLyricsV2SyncedHotkeys({
  activeTab,
  isSyncedLineEditing,
  selectedLineExists,
  selectedSyncedLineIndex,
  selectedSyncedLineIndices,
  syncedLines,
  progressMs,
  selectSyncedLine,
  clearSyncedLineSelection,
  syncLineToCurrentProgress,
  syncEndToCurrentProgress,
  deleteSyncedLine,
  rewindLineBy100: rewindLineTimestampBy100,
  forwardLineBy100: forwardLineTimestampBy100,
  rewindEndBy100,
  forwardEndBy100,
  playLineAtOffset,
  playLine,
})

const changeCodemirrorFontSizeBy = offset => {
  const nextFontSize = Math.max(0.4, codemirrorStyle.value.fontSize + offset * 0.1)
  codemirrorStyle.value.fontSize = +nextFontSize.toFixed(2)
}

const resetCodemirrorFontSize = () => {
  codemirrorStyle.value.fontSize = 1.0
}

const debugModalContent = computed(() => {
  return serializedLyricsfile.value || ''
})

const { open: openDebugModal, close: closeDebugModal } = useModal({
  component: EditLyricsV2DebugModal,
  attrs: {
    content: debugModalContent,
    onClose() {
      closeDebugModal()
    },
  },
})

const { open: openShortcutsModal, close: closeShortcutsModal } = useModal({
  component: KeyboardShortcutsModal,
  attrs: {
    activeTab,
    onClose() {
      closeShortcutsModal()
    },
  },
})

const { open: openConfirmModal, close: closeConfirmModal } = useModal({
  component: ConfirmModal,
  attrs: {
    title: 'Unsaved Changes',
    message: 'You have unsaved changes. Are you sure you want to close?',
    confirmText: 'Discard Changes',
    cancelText: 'Cancel',
    onConfirm() {
      closeConfirmModal()
      emit('close')
    },
    onCancel() {
      closeConfirmModal()
    },
  },
})

const handleClose = () => {
  if (isRecording.value) return
  if (isDirty.value) {
    openConfirmModal()
  } else {
    emit('close')
  }
}

const modalTitle = computed(() => {
  const title =
    audioSourceRef.value?.title || lyricsfileRef.value?.metadata?.title || 'Unknown Title'
  const artist =
    audioSourceRef.value?.artist_name || lyricsfileRef.value?.metadata?.artist || 'Unknown Artist'
  return `${title} - ${artist}`
})

const { bindHotkeys, unbindHotkeys } = useEditLyricsV2Hotkeys({
  activeTab,
  saveLyrics,
  changeFontSizeBy: changeCodemirrorFontSizeBy,
  resetFontSize: resetCodemirrorFontSize,
  openShortcutsModal,
})

onMounted(() => {
  disableHotkey()

  // Initialize lyrics from props
  initializeLyrics()
  void refreshVocalStem()

  // Handle playback - ensure correct audio source is loaded
  const source = playbackSource.value
  const isPlayingCorrectTrack =
    source?.type === 'library'
      ? playingTrack.value?.id === source?.id
      : playingTrack.value?.file_path === source?.file_path

  if (!playingTrack.value || !isPlayingCorrectTrack) {
    playTrack(source)
    pause()
  }

  bindHotkeys()
  bindSyncedHotkeys()

  unlistenYaml = listen('yaml-lyrics-changed', async event => {
    if (props.trackId === null || event.payload !== props.trackId) return
    if (isDirty.value) {
      toast.warning('This YAML was changed in another program. Saving here will replace it.')
      return
    }
    const track = await invoke('get_track', { trackId: props.trackId })
    if (!isDirty.value) initializeLyrics(track.lyricsfile ?? '')
  })
})

onUnmounted(() => {
  unbindSyncedHotkeys()
  unbindHotkeys()
  enableHotkey()
  void unlistenYaml?.then(stop => stop())
})
</script>
