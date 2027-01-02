<template>
  <BaseModal
    :click-to-close="false"
    :esc-to-close="false"
    content-class="w-full h-[95vh] max-w-screen-lg"
    body-class="grow"
    :title="modalTitle"
    @close="requestClose"
  >
    <template #titleLeft>
      <div class="flex items-center gap-2">
        <button
          class="button text-sm h-8 px-4 rounded-full"
          :class="folder ? 'button-primary' : 'button-disabled'"
          :disabled="!folder"
          :title="folder ? `Save to ${folder} (Ctrl+S)` : 'Choose a cues folder first'"
          @click="save"
        >
          <ContentSave class="mr-1" /> Save<span v-if="dirty">*</span>
        </button>
        <button
          class="button button-normal p-1.5 rounded-full text-sm h-8 w-8"
          :title="
            folder
              ? `Cues folder: ${folder} (click to change)`
              : 'Choose the cues folder (the youtube-music plugin\'s)'
          "
          @click="chooseFolder"
        >
          <FolderMusic class="text-base" :class="{ 'text-amber-500': !folder }" />
        </button>
      </div>
    </template>

    <template #titleRight>
      <div class="flex items-center gap-1">
        <button
          class="button text-sm h-8 px-3 rounded-full"
          :class="previewEnabled ? 'button-primary' : 'button-normal'"
          :title="
            previewEnabled
              ? `Sending the cues to HyperHDR at ${previewTarget} while the song plays (click to stop)`
              : 'Show the cues on HyperHDR while editing'
          "
          @click="previewEnabled = !previewEnabled"
        >
          <LightbulbOn class="mr-1" :class="{ 'text-yellow-300': previewEnabled }" /> HyperHDR
        </button>
        <input
          v-if="previewEnabled"
          v-model.lazy="previewTarget"
          class="h-8 w-36 px-2 rounded-full text-xs font-mono bg-neutral-200 dark:bg-neutral-700 text-neutral-800 dark:text-neutral-200 outline-none"
          title="HyperHDR address and cue port (HYPERHDR_CUE_PORT)"
          spellcheck="false"
        />
        <span
          v-if="previewEnabled && previewStatus"
          class="text-[10px] leading-tight font-mono w-28"
          :class="
            previewStatus.lastError ? 'text-red-500' : 'text-neutral-500 dark:text-neutral-400'
          "
          :title="
            previewStatus.lastError ||
            'UDP packets sent to HyperHDR (sections sent) and the song time being sent'
          "
        >
          <template v-if="previewStatus.lastError">send failed</template>
          <template v-else>
            {{ previewStatus.packets }} pkts · {{ previewStatus.windows }} win<br />
            {{ previewStatus.playing ? '▶' : '⏸' }} {{ previewStatus.time.toFixed(2) }} s
          </template>
        </span>
      </div>
      <button
        v-if="!hasFourStems"
        class="button text-sm h-8 px-4 rounded-full"
        :class="isSeparating ? 'button-disabled' : 'button-normal'"
        :disabled="isSeparating"
        title="Separate the song into drums, bass, vocals and other with Demucs"
        @click="generateStems()"
      >
        <CallSplit class="mr-1" :class="{ 'animate-pulse': isSeparating }" />
        {{ isSeparating ? 'Generating stems…' : 'Generate stems' }}
      </button>
      <button
        v-if="!hasBestStems"
        class="button text-sm h-8 px-4 rounded-full ml-1"
        :class="isSeparating ? 'button-disabled' : 'button-normal'"
        :disabled="isSeparating"
        title="Generate the best quality stems (htdemucs_ft). It's slow: run it while you are AFK"
        @click="generateBest"
      >
        <StarFourPoints class="mr-1" :class="{ 'animate-pulse': isSeparating }" />
        Best stems
      </button>
      <button
        class="button button-normal p-1.5 rounded-full text-sm h-8 w-8 ml-1"
        title="Keyboard shortcuts"
        @click="showShortcuts = !showShortcuts"
      >
        <Keyboard class="text-base" />
      </button>
    </template>

    <div class="grow flex flex-col gap-2 h-full min-h-0">
      <div
        class="toolbar flex items-center bg-neutral-100 dark:bg-neutral-800 rounded-lg border border-neutral-200 dark:border-neutral-700"
      >
        <EditLyricsV2PlayerBar
          class="grow min-w-0"
          :status="isThisSource ? status : 'stopped'"
          :duration="track?.duration || 0"
          :progress="isThisSource ? progress || 0 : 0"
          :playback-speed="playbackSpeed"
          @play-toggle="resumeOrPlay"
          @pause="pause"
          @seek="seekTo"
          @set-playback-speed="setPlaybackSpeed"
        />
        <CueStemButtons
          :model-value="audioStem"
          :stems="availableStems"
          class="shrink-0 pr-4"
          @update:model-value="chooseAudio"
        />
      </div>

      <div
        v-if="showShortcuts"
        class="text-xs text-neutral-600 dark:text-neutral-400 grid grid-cols-2 gap-x-6 gap-y-0.5 px-4 py-2 rounded-lg bg-neutral-50 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700"
      >
        <div v-for="[keys, text] in SHORTCUTS" :key="keys">
          <kbd class="font-mono font-bold">{{ keys }}</kbd> {{ text }}
        </div>
      </div>

      <div class="grow overflow-hidden flex flex-col relative min-h-0">
        <CueRecorder
          class="mt-2"
          :beats="recorded"
          :held="held"
          :sections="sections"
          :plan="shownPlan"
          :settings="recordSettings"
          :can-match="canMatch"
          :is-making="isMaking"
          :duration="track?.duration || 0"
          :progress="now"
          :undo-label="undoLabel"
          :wave="wave"
          :wave-message="waveMessage"
          :marks="marks"
          @press="startRecording()"
          @release="stopRecording"
          @make="makeSections"
          @undo="undoLast"
          @remove-last="removeLastRecorded"
          @clear="clearRecorded"
          @seek="seekTo"
          @update:settings="recordSettings = $event"
        />

        <CueBeatLane
          class="mt-2"
          :section="selectedSection"
          :file-path="spectrogramPath"
          :spectrogram-label="spectrogramLabel"
          :progress="now"
          :selected-beat="selectedBeat"
          :can-generate="canGenerateSelected"
          :generate-title="generateTitle"
          :is-generating="isGenerating"
          :tap-offset-ms="tapOffsetMs"
          :sensitivity="sensitivity"
          :last-color="lastColor"
          :marks="marks"
          :duration="track?.duration || 0"
          :can-align="canAlignSelected"
          :align-title="alignTitle"
          :can-fit="Boolean(selectedSection && fitSection(selectedSection))"
          @seek="seekTo"
          @play="playSection(selectedIndex)"
          @generate="generateBeats(selectedIndex)"
          @align="alignSelected"
          @clear="clearBeats"
          @add-beat="addBeat"
          @add-beat-at-playback="addBeatAtPlayback"
          @move-beat="moveBeat"
          @resize-beat="resizeBeat"
          @select-beat="selectedBeat = $event"
          @split="splitSection"
          @fit="fitSections([selectedSection])"
          @move-edge="moveEdge"
          @edge-drag-end="edgeDragEnd"
          @set-beat-color="setBeatColor"
          @set-all-beat-colors="setAllBeatColors"
          @update:tap-offset-ms="tapOffsetMs = $event"
          @update:sensitivity="sensitivity = $event"
        />

        <div class="flex-1 overflow-y-auto py-4 relative z-0">
          <div
            v-if="!sections.length"
            class="h-full flex flex-col items-center justify-center gap-3 text-sm text-neutral-600 dark:text-neutral-400"
          >
            <p>No sections yet.</p>
            <p class="text-center max-w-md">
              Play the song and hold <kbd class="font-bold">R</kbd> for as long as each light should
              last, then turn what you recorded into sections with <kbd class="font-bold">M</kbd>.
            </p>
            <p class="text-center max-w-md">
              Or press <kbd class="font-bold">Space</kbd> where a part should be emphasized, then
              <kbd class="font-bold">Shift+Space</kbd> where it ends. Choose the beat type, then use
              the wand.
            </p>
            <button
              class="button button-normal text-xs px-3 py-1 rounded-full"
              @click="addSectionAt(now)"
            >
              <Plus class="mr-1" /> Add section at playback
            </button>
          </div>

          <CueSectionRow
            v-for="(section, index) in sections"
            :key="section.id"
            :section="section"
            :index="index"
            :is-active="index === selectedIndex"
            :progress="now"
            :scale="longestSection"
            :suggestion="suggestionFor(section)"
            :is-mixed="isMixed(section)"
            :is-unused="isUnused(marks, section)"
            :can-align="canAlignSection(section) && !isAligning"
            :is-aligned="isAligned(section)"
            :align-title="alignTitleFor(section)"
            @select="selectSection"
            @play="playSection"
            @sync-start="syncStart"
            @sync-end="syncEnd"
            @nudge-start="nudgeStart"
            @nudge-end="nudgeEnd"
            @update-type="setType"
            @accept-suggestion="acceptSuggestion($event)"
            @align="alignSections([sections[$event]])"
            @fit="fitSections([sections[$event]])"
            @delete="deleteSection"
          />

          <div v-if="sections.length" class="flex justify-center gap-2 pt-2">
            <button
              v-if="canMatch"
              class="button button-normal text-xs px-3 py-1 rounded-full"
              title="Move the beats of all the sections to where the sound really starts (Shift+F)"
              @click="alignAll"
            >
              <Magnet class="mr-1" /> Align all
            </button>
            <button
              v-if="sections.some(fitSection)"
              class="button button-normal text-xs px-3 py-1 rounded-full"
              title="Shorten all the sections to their beats (Shift+T)"
              @click="fitSections(sections)"
            >
              <ArrowCollapse class="mr-1" /> Fit all
            </button>
            <button
              v-if="sectionsToFix.length"
              class="button button-normal text-xs px-3 py-1 rounded-full"
              title="Split the sections that mix types and use the suggested types, in all the sections"
              @click="acceptSuggestions(sectionsToFix)"
            >
              <AutoFix class="mr-1" /> Accept {{ sectionsToFix.length }} suggestion{{
                sectionsToFix.length > 1 ? 's' : ''
              }}
            </button>
            <button
              class="button button-normal text-xs px-3 py-1 rounded-full"
              @click="addSectionAt(now)"
            >
              <Plus class="mr-1" /> Add section at playback
            </button>
          </div>
        </div>
      </div>
    </div>
  </BaseModal>
</template>

<script setup>
import { computed, markRaw, onMounted, onUnmounted, ref, watch } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { open, ask } from '@tauri-apps/plugin-dialog'
import { useToast } from 'vue-toastification'
import BaseModal from '@/components/common/BaseModal.vue'
import EditLyricsV2PlayerBar from '@/components/library/edit-lyrics-v2/EditLyricsV2PlayerBar.vue'
import { notifyLightCuesChanged } from '@/composables/light-cue-status.js'
import CueBeatLane from '@/components/library/light-cues/CueBeatLane.vue'
import CueRecorder from '@/components/library/light-cues/CueRecorder.vue'
import CueSectionRow from '@/components/library/light-cues/CueSectionRow.vue'
import {
  BEAT_GAP,
  CUE_TYPES,
  MIN_BEAT_LENGTH,
  STEM_ICONS,
  STEM_LABELS,
  beatEnd,
  beatLength,
  cueType,
  isBlackout,
} from '@/components/library/light-cues/cueTypes.js'
import {
  alignSection,
  alignmentKey,
  splitAtCuts,
  suggestedType,
} from '@/components/library/light-cues/matchedBeats.js'
import { isUnused } from '@/components/library/light-cues/cueMarks.js'
import { prepareWave } from '@/components/library/light-cues/cueWave.js'
import {
  fitSection,
  groupBeats,
  heldBeat,
  recordBeat,
} from '@/components/library/light-cues/recordedBeats.js'
import { areBest, confirmBest } from '@/utils/bestStems.js'
import { usePlayer } from '@/composables/player.js'
import { useGlobalState } from '@/composables/global-state.js'
import CueStemButtons from '@/components/library/light-cues/CueStemButtons.vue'
import ContentSave from '~icons/mdi/content-save'
import FolderMusic from '~icons/mdi/folder-music'
import CallSplit from '~icons/mdi/call-split'
import StarFourPoints from '~icons/mdi/star-four-points'
import Keyboard from '~icons/mdi/keyboard'
import AutoFix from '~icons/mdi/auto-fix'
import Magnet from '~icons/mdi/magnet'
import ArrowCollapse from '~icons/mdi/arrow-collapse-horizontal'
import Plus from '~icons/mdi/plus'
import LightbulbOn from '~icons/mdi/lightbulb-on'

const props = defineProps({ track: { type: Object, default: null } })
const emit = defineEmits(['close'])

const SHORTCUTS = [
  ['R (hold)', 'Record a beat as long as the key is held (tap: short flash)'],
  ['Shift+R', 'Remove the beat recorded last'],
  ['M', 'Make sections from the recorded beats'],
  ['F / Shift+F', 'Align the beats of the section / of all with the sound'],
  ['Space', "Start a section at playback (or move the open one's start)"],
  ['Shift+Space', 'End the selected section at playback'],
  ['Enter', 'End the selected section and start the next one here'],
  ['↑ / ↓', 'Previous / next section'],
  ['← / →', 'Start -/+ 100 ms'],
  ['Shift+← / →', 'End -/+ 100 ms'],
  ['P', 'Play the selected section'],
  ['Q', 'Play from 1 s before the section'],
  ['Backspace', 'Delete the selected section'],
  ['G', "Wand: detect the section's beats"],
  ['S', 'Add a beat at playback'],
  ['A / D', 'Previous / next beat'],
  ['J / L', 'Move the selected beat -/+ 10 ms'],
  ['I', 'Play from just before the selected beat'],
  ['Delete', 'Remove the selected beat'],
  ['X', 'Remove all beats of the section'],
  ['K', 'Split the section at the playhead'],
  ['T / Shift+T', 'Shorten the section / all of them to their beats'],
  ['C', 'Color the selected beat, or all if none is, with the last color'],
  ['Shift+C', "Clear the selected beat's color, or all if none is"],
  ['Ctrl+Space', 'Play / pause'],
  ['Ctrl+S', 'Save'],
]

const toast = useToast()
const {
  playingTrack,
  status,
  progress,
  playbackSpeed,
  playTrack,
  pause,
  resume,
  seek,
  setPlaybackSpeed,
} = usePlayer()
const { disableHotkey, enableHotkey } = useGlobalState()

const folder = ref(null)
const sections = ref([])
const extra = ref({}) // fields of a loaded file this editor doesn't edit (videoIds, offset...)
const selectedIndex = ref(-1)
const selectedBeat = ref(-1)
const dirty = ref(false)
const showShortcuts = ref(false)
const stems = ref({}) // name -> path
const audioStem = ref('song')
// The stem in the spectrogram: that of the open section's type, until another is
// chosen to hear it
const spectrogramStem = ref('song')
const isSeparating = ref(false)
const isGenerating = ref(false)
const tapOffsetMs = ref(Number(localStorage.getItem('lightCues.tapOffsetMs') ?? 60))
const sensitivity = ref(Number(localStorage.getItem('lightCues.sensitivity') ?? 0.5))
const lastType = ref(localStorage.getItem('lightCues.lastType') || 'kick')
const lastColor = ref(localStorage.getItem('lightCues.customColor') || '#ffff00')
watch(lastColor, v => localStorage.setItem('lightCues.customColor', v))
watch(tapOffsetMs, v => localStorage.setItem('lightCues.tapOffsetMs', String(v)))
watch(sensitivity, v => localStorage.setItem('lightCues.sensitivity', String(v)))
watch(lastType, v => localStorage.setItem('lightCues.lastType', v))

let nextId = 1
const touch = () => {
  dirty.value = true
}
const round = t => Math.round(t * 1000) / 1000

const modalTitle = computed(() => (props.track ? `Light cues: ${props.track.title}` : 'Light cues'))
// the rows draw their beats on this scale, so they can be compared
const longestSection = computed(() =>
  Math.max(1, ...sections.value.filter(s => Number.isFinite(s.end)).map(s => s.end - s.start))
)
const selectedSection = computed(() => sections.value[selectedIndex.value] ?? null)

// ---------------------------------------------------------------- stems & playback source

const availableStems = computed(() => {
  const result = {}
  for (const [key, label] of Object.entries(STEM_LABELS)) {
    if (stems.value[key]) result[key] = label
  }
  return result
})
const hasFourStems = computed(() => ['drums', 'bass', 'other'].every(name => stems.value[name]))
const hasBestStems = computed(() => areBest(stems.value))

const playbackSource = computed(() => {
  const track = props.track
  if (!track) return null
  const path = audioStem.value !== 'song' ? stems.value[audioStem.value] : null
  if (!path) return track
  return {
    type: 'file',
    file_path: path,
    title: track.title,
    album_name: track.album_name,
    artist_name: track.artist_name,
    album_artist_name: track.album_artist_name,
    duration: track.duration,
  }
})
const spectrogramPath = computed(
  () => stems.value[spectrogramStem.value] ?? props.track?.file_path ?? null
)
const spectrogramLabel = computed(() => {
  const stem = stems.value[spectrogramStem.value] ? spectrogramStem.value : 'song'
  return `${STEM_ICONS[stem]} ${STEM_LABELS[stem] ?? 'Song'}`
})
const chooseAudio = stem => {
  audioStem.value = stem
  spectrogramStem.value = stem
}

// The waveform of what is heard; it needs no stems
const waves = ref({}) // by file; null = it could not be read
const wavePath = computed(() => playbackSource.value?.file_path ?? null)
const wave = computed(() => waves.value[wavePath.value] ?? null)
const waveMessage = computed(() =>
  waves.value[wavePath.value] === null ? 'No waveform for this file' : 'Drawing the waveform…'
)
watch(
  wavePath,
  async path => {
    if (!path || waves.value[path]) return
    try {
      const read = await invoke('get_cue_waveform', { filePath: path })
      waves.value[path] = markRaw(prepareWave(read))
    } catch (error) {
      console.error(error)
      waves.value[path] = null
    }
  },
  { immediate: true }
)

const isThisSource = computed(() => {
  const source = playbackSource.value
  if (!source || !playingTrack.value) return false
  return source.type === 'file'
    ? playingTrack.value.file_path === source.file_path && playingTrack.value.id == null
    : playingTrack.value.id === source.id
})

const refreshStems = async () => {
  if (!props.track?.file_path) return
  try {
    stems.value = await invoke('get_cue_stems', { filePath: props.track.file_path })
  } catch (error) {
    console.error(error)
    stems.value = {}
  }
  if (audioStem.value !== 'song' && !stems.value[audioStem.value]) audioStem.value = 'song'
}

const generateStems = async ({ best = false } = {}) => {
  if (!props.track?.file_path || isSeparating.value) return
  isSeparating.value = true
  const toastId = toast.info(
    best
      ? 'Generating the best quality stems… this takes a while. You can go AFK.'
      : 'Generating stems with Demucs… this can take several minutes.',
    { timeout: false }
  )
  try {
    stems.value = await invoke('separate_cue_stems', { filePath: props.track.file_path, best })
    guessWhenHeard = true
    toast.success('Stems ready')
  } catch (error) {
    toast.error(String(error))
  } finally {
    toast.dismiss(toastId)
    isSeparating.value = false
  }
}

const generateBest = async () => {
  if (await confirmBest()) await generateStems({ best: true })
}

// switching the audio keeps the position (like the lyrics editor's "Only vocals")
let isSwitching = false
watch(audioStem, async () => {
  // the switch being made goes on to the latest choice
  if (isSwitching || !playbackSource.value) return
  if (!playingTrack.value || status.value === 'stopped') return
  const position = progress.value ?? 0
  const wasPlaying = status.value === 'playing'
  isSwitching = true
  try {
    let played
    do {
      played = audioStem.value
      await playTrack(playbackSource.value)
      await invoke('seek_track', { position, keepPaused: true })
      await arrived(position)
    } while (played !== audioStem.value)
    // only now: a sound paused before it starts ignores the seek
    if (!wasPlaying) await invoke('pause_track')
  } finally {
    isSwitching = false
  }
})
// The new audio says it is at 0 until the seek is done, and another switch would
// keep that. Doesn't wait for long, nor when something else has been chosen.
const arrived = position =>
  new Promise(resolve => {
    const finish = () => {
      unwatch()
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(finish, 1500)
    const unwatch = watch([progress, audioStem], ([at], [, previousStem]) => {
      if (audioStem.value !== previousStem || Math.abs((at ?? 0) - position) < 1) finish()
    })
  })

// ---------------------------------------------------------------- clock

// progress arrives every ~40 ms; extrapolate in between so key presses get ms precision
let anchorProgress = 0
let anchorAt = performance.now()
watch(progress, value => {
  anchorProgress = value ?? 0
  anchorAt = performance.now()
})
const songTime = () => {
  if (!isThisSource.value) return 0
  if (status.value !== 'playing') return progress.value ?? 0
  return anchorProgress + ((performance.now() - anchorAt) / 1000) * (playbackSpeed.value || 1)
}
// key presses land late while playing; when paused the position is exact
const tapTime = () => {
  const playing = isThisSource.value && status.value === 'playing'
  // the delay is real time: at half speed it's half as much of the song
  const offset = playing ? (tapOffsetMs.value / 1000) * (playbackSpeed.value || 1) : 0
  return round(Math.max(0, songTime() - offset))
}

const now = ref(0)
let frame = null
const animate = () => {
  now.value = songTime()
  frame = requestAnimationFrame(animate)
}

const ensureLoaded = async () => {
  if (!isThisSource.value || status.value === 'stopped') {
    await playTrack(playbackSource.value)
  }
}
const resumeOrPlay = async () => {
  if (isThisSource.value && status.value === 'paused') {
    resume()
    return
  }
  await ensureLoaded()
}
const togglePlay = () =>
  isThisSource.value && status.value === 'playing' ? pause() : resumeOrPlay()
// play from a position (play buttons, P/Q/I)
const playAt = async seconds => {
  cancelRecording()
  await ensureLoaded()
  if (status.value === 'paused') resume()
  await seek(Math.max(0, seconds))
}

// move the position without changing play/pause (clicks on the timeline,
// the spectrogram, a beat or the player bar)
const seekTo = async seconds => {
  cancelRecording()
  const position = Math.max(0, seconds)
  if (isThisSource.value && status.value !== 'stopped') {
    // the player resumes on seek unless told otherwise
    await invoke('seek_track', { position, keepPaused: true })
    return
  }
  // not loaded yet: loading starts playback, so pause right after
  await ensureLoaded()
  await invoke('seek_track', { position, keepPaused: true })
  pause()
}

// ---------------------------------------------------------------- sections

const sortSections = () => {
  const current = selectedSection.value
  sections.value.sort((a, b) => a.start - b.start)
  selectedIndex.value = current ? sections.value.indexOf(current) : -1
}

const selectSection = index => {
  if (index === selectedIndex.value) return
  selectedIndex.value = index
  selectedBeat.value = -1
}

const addSectionAt = time => {
  const section = { id: nextId++, start: round(time), end: null, source: lastType.value, beats: [] }
  sections.value.push(section)
  sortSections()
  selectedIndex.value = sections.value.indexOf(section)
  selectedBeat.value = -1
  touch()
  return section
}

const keepBeatsInside = section => {
  if (Number.isFinite(section.end)) {
    section.beats = section.beats.filter(b => b.t >= section.start && b.t < section.end)
  }
}

const syncStart = (index = selectedIndex.value) => {
  const section = sections.value[index]
  if (!section) return
  section.start = tapTime()
  if (Number.isFinite(section.end) && section.end <= section.start) section.end = null
  keepBeatsInside(section)
  sortSections()
  touch()
}

const syncEnd = (index = selectedIndex.value) => {
  const section = sections.value[index]
  if (!section) return
  const t = tapTime()
  if (t <= section.start) {
    toast.info('The end must be after the start')
    return
  }
  section.end = t
  keepBeatsInside(section)
  touch()
}

const nudgeStart = (index, delta) => {
  const section = sections.value[index]
  if (!section) return
  section.start = round(Math.max(0, section.start + delta))
  if (Number.isFinite(section.end))
    section.start = Math.min(section.start, round(section.end - 0.05))
  keepBeatsInside(section)
  sortSections()
  touch()
  playSection(selectedIndex.value)
}

const nudgeEnd = (index, delta) => {
  const section = sections.value[index]
  if (!section || !Number.isFinite(section.end)) return
  section.end = round(Math.max(section.start + 0.05, section.end + delta))
  keepBeatsInside(section)
  touch()
}

// dragging an edge in the beat lane: beats outside are only dropped on release
const moveEdge = (edge, time) => {
  const section = selectedSection.value
  if (!section) return
  const index = selectedIndex.value
  const previous = sections.value[index - 1]
  const next = sections.value[index + 1]
  if (edge === 'start') {
    const min = previous && Number.isFinite(previous.end) ? previous.end : 0
    section.start = round(Math.max(min, Math.min(time, section.end - 0.05)))
  } else {
    const max = next ? next.start : (props.track?.duration ?? Infinity)
    section.end = round(Math.min(max, Math.max(time, section.start + 0.05)))
  }
  touch()
}

const edgeDragEnd = edge => {
  const section = selectedSection.value
  if (!section) return
  keepBeatsInside(section)
  selectedBeat.value = Math.min(selectedBeat.value, section.beats.length - 1)
  // hear the result, like dragging a lyrics separator
  playAt(edge === 'start' ? section.start : section.end - 1)
}

const setType = (index, type) => {
  const section = sections.value[index]
  if (!section || !CUE_TYPES[type]) return
  // a blackout has no beats; they come back if the type is changed again
  if (type === 'blackout') {
    if (section.beats.length) section.hiddenBeats = section.beats
    section.beats = []
    selectSection(index)
    selectedBeat.value = -1
  } else if (section.hiddenBeats) {
    section.beats = section.hiddenBeats
    delete section.hiddenBeats
    keepBeatsInside(section)
  }
  section.source = type
  // the next section is hardly ever another blackout
  if (!isBlackout(section)) lastType.value = type
  showType(index)
  touch()
}

// The stem of the open section's type in the spectrogram; what plays stays. With
// no type yet, what is heard.
const showSelectedType = () => {
  const section = selectedSection.value
  const { stem } = cueType(section?.source)
  spectrogramStem.value = stem === undefined ? audioStem.value : (stem ?? 'song')
}
// also when the type was guessed, or another section is opened
watch([() => selectedSection.value?.id, () => selectedSection.value?.source], showSelectedType)

const showType = index => {
  selectSection(index)
  showSelectedType()
}

// split the selected section at the playhead; the second part gets selected,
// so a long section can be cut left to right
const splitSection = () => {
  const section = selectedSection.value
  if (!section || !Number.isFinite(section.end)) return
  const t = tapTime()
  if (t <= section.start + 0.05 || t >= section.end - 0.05) {
    toast.info('Put the playhead inside the section to split it')
    return
  }
  const second = {
    id: nextId++,
    start: t,
    end: section.end,
    source: section.source,
    beats: section.beats.filter(b => b.t >= t),
  }
  section.end = t
  section.beats = section.beats.filter(b => b.t < t)
  sections.value.splice(selectedIndex.value + 1, 0, second)
  selectedIndex.value += 1
  selectedBeat.value = -1
  touch()
}

// Without the empty parts before the first beat and after the last one
const fitSections = list => {
  const fitted = list.map(section => [section, fitSection(section)]).filter(([, fit]) => fit)
  if (!fitted.length) {
    toast.info('Nothing to shorten: the sections already fit their beats')
    return
  }
  const before = snapshot()
  fitted.forEach(([section, fit]) => Object.assign(section, fit))
  undo.value = { label: 'Undo fit', sections: before, recorded: null, made: snapshot() }
  touch()
}

const deleteSection = index => {
  if (!sections.value[index]) return
  sections.value.splice(index, 1)
  selectedIndex.value = Math.min(selectedIndex.value, sections.value.length - 1)
  selectedBeat.value = -1
  touch()
}

const playSection = (index, leadIn = 0) => {
  const section = sections.value[index]
  if (!section) return
  selectSection(index) // what is heard is what the editor shows
  if (Number.isFinite(section.start)) playAt(section.start - leadIn)
}

// ---------------------------------------------------------------- beats

const canGenerate = section => {
  if (!section || !Number.isFinite(section.end)) return false
  const { stem } = cueType(section.source)
  if (stem === undefined) return false // manual
  return stem === null || Boolean(stems.value[stem])
}
const canGenerateSelected = computed(() => canGenerate(selectedSection.value))
const generateTitle = computed(() => {
  const section = selectedSection.value
  if (!section) return ''
  const type = cueType(section.source)
  if (isBlackout(section)) return 'A blackout has no beats: the lamps are off'
  if (type.stem === undefined)
    return 'Undefined sections have no wand: choose a type, or add beats with S or double-click'
  if (!Number.isFinite(section.end)) return 'Set the section end first'
  if (type.stem && !stems.value[type.stem])
    return `Needs the ${type.stem} stem: use "Generate stems"`
  return `Detect the beats from ${type.stem ?? 'the song'} (G)`
})

const generateBeats = async index => {
  const section = sections.value[index]
  if (!canGenerate(section) || isGenerating.value) return
  isGenerating.value = true
  try {
    // a regenerated beat keeps the color of an old beat at (almost) the same time
    const previous = section.beats
    const times = await invoke('generate_cue_beats', {
      filePath: props.track.file_path,
      source: section.source,
      start: section.start,
      end: section.end,
      sensitivity: sensitivity.value,
    })
    section.beats = times.map(t => ({
      t,
      color: previous.find(b => b.color && Math.abs(b.t - t) < 0.05)?.color ?? null,
      len: previous.find(b => b.len && Math.abs(b.t - t) < 0.05)?.len ?? null,
    }))
    selectedBeat.value = -1
    touch()
    if (!section.beats.length) toast.info('No beats found: try a higher sensitivity')
  } catch (error) {
    toast.error(String(error))
  } finally {
    isGenerating.value = false
  }
}

const insertBeat = (section, time) => {
  if (isBlackout(section)) {
    toast.info('A blackout has no beats: the lamps are off for the whole section')
    return -1
  }
  const t = round(time)
  if (t < section.start || (Number.isFinite(section.end) && t >= section.end)) return -1
  if (section.beats.some(b => Math.abs(b.t - t) < 0.02)) return -1
  const beat = { t, color: null, len: null }
  section.beats.push(beat)
  section.beats.sort((a, b) => a.t - b.t)
  touch()
  return section.beats.indexOf(beat)
}

const addBeat = time => {
  const section = selectedSection.value
  if (!section) return
  const index = insertBeat(section, time)
  if (index >= 0) selectedBeat.value = index
}

const addBeatAtPlayback = () => {
  const t = tapTime()
  // the selected section if the beat falls in it, else the one being played
  let section = selectedSection.value
  if (!section || t < section.start || (Number.isFinite(section.end) && t >= section.end)) {
    const index = sections.value.findIndex(
      s => t >= s.start && (!Number.isFinite(s.end) || t < s.end)
    )
    if (index < 0) return
    selectSection(index)
    section = sections.value[index]
  }
  const index = insertBeat(section, t)
  if (index >= 0) selectedBeat.value = index
}

// beats keep their order: a dragged beat stays between its neighbours
// a moved beat keeps its length and stays between its neighbours' blocks
const moveBeat = (index, time) => {
  const section = selectedSection.value
  if (!section || index < 0 || index >= section.beats.length) return
  const beats = section.beats
  const min = index > 0 ? beatEnd(beats, index - 1, section.end) + BEAT_GAP : section.start
  const length = beatLength(beats, index)
  const limit = index + 1 < beats.length ? beats[index + 1].t - BEAT_GAP : (section.end ?? Infinity)
  const max = Math.max(min, limit - Math.min(length, MIN_BEAT_LENGTH * 2))
  beats[index].t = round(Math.min(max, Math.max(min, time)))
  touch()
}

// like word sync: dragging a block's start or end edge changes the beat's length
const resizeBeat = (index, edge, time) => {
  const section = selectedSection.value
  if (!section || index < 0 || index >= section.beats.length) return
  const beats = section.beats
  const beat = beats[index]
  const end = beatEnd(beats, index, section.end)
  if (edge === 'start') {
    const min = index > 0 ? beatEnd(beats, index - 1, section.end) + BEAT_GAP : section.start
    const start = round(Math.min(end - MIN_BEAT_LENGTH, Math.max(min, time)))
    beat.len = round(end - start)
    beat.t = start
  } else {
    const max = Math.min(
      index + 1 < beats.length ? beats[index + 1].t - BEAT_GAP : Infinity,
      section.end ?? Infinity
    )
    beat.len = round(Math.min(max, Math.max(beat.t + MIN_BEAT_LENGTH, time)) - beat.t)
  }
  touch()
}

const removeSelectedBeat = () => {
  const section = selectedSection.value
  if (!section || selectedBeat.value < 0) return
  section.beats.splice(selectedBeat.value, 1)
  selectedBeat.value = Math.min(selectedBeat.value, section.beats.length - 1)
  touch()
}

// color: '#rrggbb' or null (follow the music's color cycle). With no beat selected, all of them
const setBeatColor = color => {
  const beat = selectedSection.value?.beats[selectedBeat.value]
  if (!beat) return setAllBeatColors(color)
  beat.color = color
  if (color) lastColor.value = color
  touch()
}

const setAllBeatColors = color => {
  const section = selectedSection.value
  if (!section) return
  if (color) lastColor.value = color
  section.beats.forEach(beat => {
    beat.color = color
  })
  touch()
}

const clearBeats = () => {
  if (!selectedSection.value) return
  selectedSection.value.beats = []
  selectedBeat.value = -1
  touch()
}

// ---------------------------------------------------------------- recording

// Beats recorded by holding R while the song plays. They wait here, outside
// any section, until makeSections cuts them into sections.
const recorded = ref([])
const held = ref(null) // { start, key } while a beat is being recorded
let recordOrder = [] // times of the recorded beats, latest recorded last

const recordSettings = ref({
  gap: 2,
  before: 0.5,
  after: 0.5,
  type: 'auto',
  align: true,
  fit: true,
})
try {
  Object.assign(recordSettings.value, JSON.parse(localStorage.getItem('lightCues.record') || '{}'))
} catch {
  // keep the defaults
}
watch(recordSettings, v => localStorage.setItem('lightCues.record', JSON.stringify(v)))

// Fitted sections get some room first: aligning may move their beats
const ROOM = { before: 0.5, after: 0.5 }
const margins = computed(() => (recordSettings.value.fit ? ROOM : recordSettings.value))

const planSections = cuts =>
  groupBeats(recorded.value, sections.value, {
    ...recordSettings.value,
    ...margins.value,
    duration: props.track?.duration,
    cuts,
  })

// Times of the recorded beats where the type changes. Only looked for with the
// type on Auto: a chosen type is for all of them.
const typeCuts = ref([])
const findTypeCuts = async () => {
  if (recordSettings.value.type !== 'auto') return []
  const groups = planSections([]).created.filter(group => group.beats.length > 3)
  if (!groups.length) return []
  const found = await matchBeats(groups.map(({ beats }) => ({ source: 'manual', beats })))
  return groups.flatMap(({ beats }, i) => found[i].cuts.map(cut => beats[cut].t))
}
const recordPlan = computed(() => planSections(typeCuts.value))
// the sections as they would be made, for the recorder to show
const shownPlan = computed(() => {
  const plan = recordPlan.value
  if (!recordSettings.value.fit) return plan
  return { ...plan, created: plan.created.map(s => ({ ...s, ...fitSection(s) })) }
})

const startRecording = (key = null) => {
  if (held.value) return
  if (!isThisSource.value || status.value !== 'playing') {
    toast.info('Play the song to record beats')
    return
  }
  held.value = { start: tapTime(), key }
}

const stopRecording = () => {
  if (!held.value) return
  const { start } = held.value
  held.value = null
  const beat = heldBeat(start, tapTime())
  recorded.value = recordBeat(recorded.value, beat, recordOrder)
  recordOrder.push(beat.t)
  touch()
}

// a seek or a change of audio while the key is held: that beat has no real end
const cancelRecording = () => {
  held.value = null
}

const removeLastRecorded = () => {
  while (recordOrder.length) {
    const t = recordOrder.pop()
    const index = recorded.value.findIndex(b => b.t === t)
    if (index < 0) continue // replaced by a later one
    recorded.value.splice(index, 1)
    touch()
    return
  }
}

const clearRecorded = () => {
  recorded.value = []
  recordOrder = []
  touch()
}

// what there was before the last big change, while nothing else has changed
const undo = ref(null) // { label, sections, recorded, order, made }
const snapshot = () => JSON.stringify(sections.value)
const undoLabel = computed(() => {
  if (!undo.value || undo.value.made !== snapshot()) return null
  return undo.value.recorded && recorded.value.length ? null : undo.value.label
})

const undoLast = () => {
  if (!undoLabel.value) return
  const before = undo.value
  const selected = selectedSection.value?.id
  sections.value = JSON.parse(before.sections)
  if (before.recorded) {
    recorded.value = before.recorded
    recordOrder = before.order
  }
  undo.value = null
  selectedIndex.value = sections.value.findIndex(s => s.id === selected)
  selectedBeat.value = -1
  touch()
}

// Fits sections that were just made, once their beats are in place
const fitNew = made =>
  made.forEach(({ id }) => {
    const section = sections.value.find(s => s.id === id)
    if (section) Object.assign(section, fitSection(section))
  })

const isMaking = ref(false)
const makeSections = async () => {
  stopRecording()
  if (!recorded.value.length || isMaking.value) return
  const taken = recorded.value
  const isTaken = beat => taken.some(b => b.t === beat.t)
  const { type, align, fit } = recordSettings.value
  const auto = type === 'auto' && canMatch.value

  isMaking.value = true
  try {
    typeCuts.value = await findTypeCuts()
  } catch (error) {
    typeCuts.value = []
    toast.error(`Could not listen to the stems: ${error}`)
  }
  // only what was recorded when the button was pressed
  const later = recorded.value.filter(beat => !isTaken(beat))
  recorded.value = taken
  const plan = recordPlan.value
  const added = plan.created.map(section => ({
    ...section,
    id: nextId++,
    // without stems there is nothing to go by: guessed when they are made
    source: type === 'auto' ? 'manual' : type,
  }))
  // sections may change while the stems are being listened to: go by id
  const extended = plan.extended.map(({ index, ...change }) => ({
    ...change,
    id: sections.value[index].id,
    source: sections.value[index].source,
  }))

  let found = []
  try {
    if (canMatch.value && (auto || align)) {
      found = [
        ...(await (auto ? matchNew(added) : matchBeats(added))),
        ...(await matchBeats(extended)),
      ]
    }
  } catch (error) {
    toast.error(`Could not listen to the stems: ${error}`)
  } finally {
    isMaking.value = false
  }

  const before = { sections: snapshot(), recorded: taken, order: recordOrder }
  added.forEach((section, i) => {
    if (auto) section.source = found[i]?.source ?? 'manual'
  })
  for (const { id, end, beats } of extended) {
    const section = sections.value.find(s => s.id === id)
    if (section) Object.assign(section, { end, beats })
  }
  sections.value.push(...added)
  sortSections()
  if (align) {
    ;[...added, ...extended].forEach(({ id }, i) => applyMatch(id, found[i], isTaken))
  }
  if (fit) fitNew(added)
  sections.value.filter(isBlackout).forEach(section => {
    section.beats = []
  })
  // the first one made
  selectedIndex.value = sections.value.findIndex(s => s.id === (added[0] ?? extended[0]).id)
  selectedBeat.value = -1
  recorded.value = [...later, ...recorded.value.filter(beat => !isTaken(beat))]
  recordOrder = recorded.value.map(b => b.t)
  undo.value = { ...before, label: 'Undo sections', made: snapshot() }
  touch()
}

// ---------------------------------------------------------------- listening to the stems

// Where the beats really are and what they sound like, from the stems
const canMatch = computed(() => hasFourStems.value && Boolean(stems.value.vocals))

const matchBeats = list =>
  invoke('match_cue_beats', {
    filePath: props.track.file_path,
    sections: list.map(({ source, beats }) => ({
      source,
      beats: beats.map(b => b.t),
      lengths: beats.map(b => b.len ?? null),
    })),
  })

// The same for sections without a type yet. Loose beats can look like the wrong
// sound, so they are listened to again once they are in place.
const matchNew = async list => {
  const parts = list.map(({ beats }) => ({ source: 'manual', beats }))
  const first = await matchBeats(parts)
  const second = await matchBeats(
    parts.map(({ source, beats }, i) => ({
      source,
      beats: beats.map((beat, j) => ({ ...beat, t: first[i].beats[j] })),
    }))
  )
  return first.map((match, i) =>
    match.source && suggestedType(match.source, second[i].suggestions) ? second[i] : match
  )
}

// The sections that were aligned, by id, as Align left them: a beat moved, added or
// removed later, or another type, and they no longer are
const alignedKeys = ref({})
const isAligned = section =>
  Boolean(section.beats.length) && alignedKeys.value[section.id] === alignmentKey(section)

// Moves the beats of a section to the hits found; returns how many moved
const applyMatch = (id, match, only) => {
  const index = sections.value.findIndex(s => s.id === id)
  const section = sections.value[index]
  if (!section || !match?.source || match.beats.length !== section.beats.length) return 0
  const { moved, ...aligned } = alignSection(section, match.beats, {
    min: sections.value[index - 1]?.end ?? 0,
    max: sections.value[index + 1]?.start ?? props.track?.duration ?? Infinity,
    only,
  })
  const isWhole = !only || section.beats.every(only)
  Object.assign(section, aligned)
  if (match.matched && isWhole && !isAligned(section)) {
    alignedKeys.value[id] = alignmentKey(section)
    touch() // it is saved, too
  }
  return moved
}

const isAligning = ref(false)
const canAlignSection = section =>
  Boolean(section?.beats.length) &&
  (section.source === 'mix' ||
    (section.source === 'manual'
      ? canMatch.value
      : Boolean(stems.value[cueType(section.source).stem])))
const canAlignSelected = computed(() => canAlignSection(selectedSection.value) && !isAligning.value)
const alignTitleFor = section => {
  if (isBlackout(section)) return 'A blackout has no beats to align'
  if (section && !section.beats.length) return 'No beats to align yet'
  if (section && !canAlignSection(section)) return 'Needs the stems: use "Generate stems"'
  return 'Move the beats to where the sound really starts (F; Shift+F for all the sections)'
}
const alignTitle = computed(() => alignTitleFor(selectedSection.value))

const alignSections = async list => {
  const targets = list.filter(canAlignSection)
  if (!targets.length) {
    toast.info('Nothing to align: it needs beats and the stems')
    return
  }
  if (isAligning.value) return
  isAligning.value = true
  try {
    const sent = targets.map(({ id, source, beats }) => ({ id, source, beats: [...beats] }))
    const found = await matchBeats(sent)
    const before = snapshot()
    // a section edited meanwhile isn't what was listened to any more
    const same = ({ id, beats }) => {
      const current = sections.value.find(s => s.id === id)?.beats
      return current?.length === beats.length && current.every((b, i) => b.t === beats[i].t)
    }
    let moved = 0
    sent.forEach((section, i) => {
      if (same(section)) moved += applyMatch(section.id, found[i])
    })
    const total = sent.reduce((sum, s) => sum + s.beats.length, 0)
    const matched = found.reduce((sum, m) => sum + m.matched, 0)
    if (!moved) {
      toast.info(matched ? 'The beats were already in place' : 'No sound found near the beats')
      return
    }
    undo.value = { label: 'Undo align', sections: before, recorded: null, made: snapshot() }
    touch()
    const names = [...new Set(found.map(m => m.source).filter(Boolean))]
    toast.success(
      `${matched} of ${total} beats found in ${names.map(n => cueType(n).label.toLowerCase()).join(', ')}`
    )
  } catch (error) {
    toast.error(`Could not align the beats: ${error}`)
  } finally {
    isAligning.value = false
  }
}
const alignSelected = () => selectedSection.value && alignSections([selectedSection.value])
const alignAll = () => alignSections(sections.value)

// suggested types, by section id, looked up again a moment after every change
const matches = ref({})
let suggestTimer = null
let suggestRequest = 0
let guessWhenHeard = false // the stems were just made
const suggest = async () => {
  const request = ++suggestRequest
  // without stems there are still the changes from held to tapped beats
  const list = sections.value.filter(s => s.beats.length)
  try {
    const found = list.length ? await matchBeats(list) : []
    if (request !== suggestRequest) return
    matches.value = Object.fromEntries(list.map((s, i) => [s.id, found[i]]))
    if (guessWhenHeard && canMatch.value) {
      guessWhenHeard = false
      await guessTypes()
    }
  } catch (error) {
    console.error(error)
  }
}
watch(
  [sections, canMatch],
  () => {
    clearTimeout(suggestTimer)
    suggestTimer = setTimeout(suggest, 400)
  },
  { deep: true }
)

const suggestionFor = section =>
  suggestedType(section.source, matches.value[section.id]?.suggestions)
// the cuts are indices: they only hold for the beats that were listened to
const isMixed = section =>
  Boolean(matches.value[section.id]?.cuts.length) &&
  Number.isFinite(section.end) &&
  matches.value[section.id].beats.length === section.beats.length
const sectionsToFix = computed(() =>
  sections.value.filter(section => isMixed(section) || suggestionFor(section))
)

// Splits the sections that mix types, gives each its suggested type, and
// aligns the parts of the split ones, that had the wrong sound to follow
const isAccepting = ref(false)
const acceptSuggestions = async (list, { relisten = false } = {}) => {
  if (isAccepting.value) return
  isAccepting.value = true
  try {
    const mixed = list.filter(isMixed)
    const whole = list.filter(s => !isMixed(s))
    const sent = snapshot()
    const splits = mixed.map(section =>
      splitAtCuts(section, matches.value[section.id].cuts, margins.value).map(part => ({
        ...part,
        id: nextId++,
        source: 'manual',
      }))
    )
    const parts = splits.flat()
    const found = parts.length ? await matchNew(parts) : []
    const heard = relisten && whole.length ? await matchNew(whole) : []
    const types = whole.map((s, i) => ({ id: s.id, type: heard[i]?.source ?? suggestionFor(s) }))
    if (snapshot() !== sent) return // edited meanwhile: the suggestions are being renewed

    const selected = selectedSection.value?.id
    for (const { id, type } of types) {
      const section = sections.value.find(s => s.id === id)
      if (section && type) section.source = type
    }
    mixed.forEach((section, i) => {
      // the first part takes the place of the section
      splits[i][0].id = section.id
      const index = sections.value.findIndex(s => s.id === section.id)
      sections.value.splice(index, 1, ...splits[i])
    })
    parts.forEach((part, i) => {
      const section = sections.value.find(s => s.id === part.id)
      // without stems there is nothing better than the type it had
      const original = JSON.parse(sent).find(s => s.id === part.id)?.source
      section.source = found[i].source ?? original ?? 'manual'
      if (recordSettings.value.align) applyMatch(part.id, found[i])
    })
    if (recordSettings.value.fit) fitNew(parts)
    selectedIndex.value = sections.value.findIndex(s => s.id === selected)
    selectedBeat.value = -1
    undo.value = { label: 'Undo suggestions', sections: sent, recorded: null, made: snapshot() }
    touch()
  } catch (error) {
    toast.error(`Could not apply the suggestions: ${error}`)
  } finally {
    isAccepting.value = false
  }
}

const acceptSuggestion = async index => {
  const { id } = sections.value[index]
  await acceptSuggestions([sections.value[index]])
  const now = sections.value.findIndex(s => s.id === id)
  if (now >= 0) showType(now)
}

// Once there are stems, the types of the sections that were waiting for them
const guessTypes = async () => {
  const waiting = sections.value.filter(s => s.source === 'manual' && s.beats.length)
  if (!waiting.length) return
  const ids = new Set(waiting.map(s => s.id))
  await acceptSuggestions(waiting, { relisten: true })
  const guessed = sections.value.filter(s => ids.has(s.id) && s.source !== 'manual').length
  if (guessed) toast.success(`Guessed the type of ${guessed} of ${ids.size} sections`)
  else toast.info('No type fits the undefined sections well enough')
}

// the strip shows the sections as they would be made
let cutsTimer = null
watch([recorded, recordSettings, sections, canMatch], () => {
  clearTimeout(cutsTimer)
  cutsTimer = setTimeout(async () => {
    const beats = recorded.value
    try {
      const cuts = await findTypeCuts()
      if (beats === recorded.value) typeCuts.value = cuts
    } catch (error) {
      console.error(error)
    }
  }, 300)
})

// pausing ends the beat being held
watch([status, audioStem], ([nextStatus], [, previousStem]) => {
  if (audioStem.value !== previousStem) cancelRecording()
  else if (nextStatus !== 'playing') stopRecording()
})

// ---------------------------------------------------------------- keyboard

const isTyping = event => {
  const tag = event.target?.tagName
  return (
    tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || event.target?.isContentEditable
  )
}

const onKeyDown = event => {
  const ctrl = event.ctrlKey || event.metaKey
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key

  if (ctrl && key === 's') {
    event.preventDefault()
    save()
    return
  }
  if (isTyping(event) || event.altKey) return
  if (ctrl && key === ' ') {
    event.preventDefault()
    togglePlay()
    return
  }
  if (ctrl) return

  const section = selectedSection.value
  const beats = section?.beats ?? []
  const shift = event.shiftKey

  switch (key) {
    case ' ':
      if (event.repeat) break
      if (shift) syncEnd()
      else if (section && !Number.isFinite(section.end)) syncStart()
      else addSectionAt(tapTime())
      break
    case 'Enter': {
      const t = tapTime()
      if (section && t > section.start) {
        section.end = t
        keepBeatsInside(section)
      }
      addSectionAt(t)
      break
    }
    case 'ArrowUp':
      if (selectedIndex.value > 0) selectSection(selectedIndex.value - 1)
      break
    case 'ArrowDown':
      if (selectedIndex.value < sections.value.length - 1) selectSection(selectedIndex.value + 1)
      break
    case 'ArrowLeft':
      if (shift) nudgeEnd(selectedIndex.value, -0.1)
      else nudgeStart(selectedIndex.value, -0.1)
      break
    case 'ArrowRight':
      if (shift) nudgeEnd(selectedIndex.value, 0.1)
      else nudgeStart(selectedIndex.value, 0.1)
      break
    case 'p':
      playSection(selectedIndex.value)
      break
    case 'q':
      playSection(selectedIndex.value, 1)
      break
    case 'Backspace':
      deleteSection(selectedIndex.value)
      break
    case 'g':
      generateBeats(selectedIndex.value)
      break
    case 's':
      if (!event.repeat) addBeatAtPlayback()
      break
    case 'r':
      if (event.repeat) break
      if (shift) removeLastRecorded()
      else startRecording(event.code)
      break
    case 'f':
      if (event.repeat) break
      if (shift) alignAll()
      else alignSelected()
      break
    case 'm':
      if (!event.repeat) makeSections()
      break
    case 'a':
      if (beats.length) selectedBeat.value = Math.max(0, selectedBeat.value - 1)
      break
    case 'd':
      if (beats.length) selectedBeat.value = Math.min(beats.length - 1, selectedBeat.value + 1)
      break
    case 'j':
      if (selectedBeat.value >= 0) moveBeat(selectedBeat.value, beats[selectedBeat.value].t - 0.01)
      break
    case 'l':
      if (selectedBeat.value >= 0) moveBeat(selectedBeat.value, beats[selectedBeat.value].t + 0.01)
      break
    case 'i':
      if (selectedBeat.value >= 0) playAt(beats[selectedBeat.value].t - 0.5)
      break
    case 'Delete':
      removeSelectedBeat()
      break
    case 'x':
      clearBeats()
      break
    case 'k':
      splitSection()
      break
    case 't':
      if (shift) fitSections(sections.value)
      else if (selectedSection.value) fitSections([selectedSection.value])
      break
    case 'c':
      setBeatColor(shift ? null : lastColor.value)
      break
    default:
      return
  }
  event.preventDefault()
}

const onKeyUp = event => {
  if (held.value?.key && event.code === held.value.key) stopRecording()
}

// ---------------------------------------------------------------- live preview on HyperHDR

const previewEnabled = ref(localStorage.getItem('lightCues.preview') === 'true')
const previewTarget = ref(localStorage.getItem('lightCues.previewTarget') || '127.0.0.1:19446')
watch(previewEnabled, v => localStorage.setItem('lightCues.preview', String(v)))
watch(previewTarget, v => localStorage.setItem('lightCues.previewTarget', v.trim()))

const parseTarget = () => {
  const text = previewTarget.value.trim()
  const colon = text.lastIndexOf(':')
  const host = (colon > 0 ? text.slice(0, colon) : text) || '127.0.0.1'
  const port = colon > 0 ? Number(text.slice(colon + 1)) : 19446
  return { host, port: Number.isInteger(port) && port > 0 && port < 65536 ? port : 19446 }
}

// what HyperHDR gets: finished sections, beats sorted, colors only if any
const previewSections = () =>
  sections.value
    .filter(s => Number.isFinite(s.end) && s.end > s.start)
    .map(s => {
      const beats = s.beats.filter(b => b.t >= s.start && b.t < s.end)
      return {
        start: s.start,
        end: s.end,
        beats: beats.map(b => b.t),
        colors: beats.some(b => b.color) ? beats.map(b => b.color ?? null) : null,
        lengths: beats.map((_, i) => beatLength(beats, i)),
        blackout: isBlackout(s),
      }
    })

const pushPreview = async enabled => {
  const { host, port } = parseTarget()
  try {
    await invoke('set_cue_preview', {
      enabled,
      host,
      port,
      sections: enabled ? previewSections() : [],
    })
  } catch (error) {
    toast.error(`HyperHDR preview: ${error}`)
  }
}

// status line: is anything actually being sent?
const previewStatus = ref(null)
let statusTimer = null
const pollStatus = async () => {
  try {
    previewStatus.value = await invoke('get_cue_preview_status')
  } catch {
    previewStatus.value = null
  }
}

let previewTimer = null
watch(
  [previewEnabled, previewTarget, sections],
  () => {
    clearTimeout(previewTimer)
    previewTimer = setTimeout(() => pushPreview(previewEnabled.value), 150)
  },
  { deep: true }
)

// ---------------------------------------------------------------- load / save

const load = async () => {
  folder.value = await invoke('get_light_cues_folder')
  sections.value = []
  extra.value = {}
  recorded.value = []
  recordOrder = []
  undo.value = null
  selectedIndex.value = -1
  if (!folder.value || !props.track) return

  try {
    const text = await invoke('load_light_cues', {
      artist: props.track.artist_name,
      title: props.track.title,
    })
    if (!text) return
    const { sections: loaded, recorded: pending, ...rest } = JSON.parse(text)
    extra.value = rest
    recorded.value = (pending ?? []).map(({ t, len }) => ({ t, color: null, len: len ?? null }))
    recordOrder = recorded.value.map(b => b.t)
    sections.value = (loaded ?? []).map(section => ({
      id: nextId++,
      start: section.start,
      end: section.end,
      source: CUE_TYPES[section.source] ? section.source : 'manual',
      // beats are numbers; colors (optional) is a list of the same length
      beats: (isBlackout(section) ? [] : (section.beats ?? []))
        .map((t, i) => ({
          t,
          color: section.colors?.[i] ?? null,
          len: section.lengths?.[i] ?? null,
        }))
        .sort((a, b) => a.t - b.t),
    }))
    alignedKeys.value = Object.fromEntries(
      sections.value.filter((_, i) => loaded[i].aligned).map(s => [s.id, alignmentKey(s)])
    )
    sortSections()
    selectedIndex.value = sections.value.length ? 0 : -1
  } catch (error) {
    toast.error(`Could not load the cue file: ${error}`)
  }
}

// The part of the song MVAA's mix uses; null for songs that aren't MVAA's. Read again
// when the window gets the focus: the marks may have been moved in the player meanwhile
const marks = ref(null)
const loadMarks = async () => {
  if (!props.track?.file_path) return
  try {
    marks.value = await invoke('get_cue_marks', { filePath: props.track.file_path })
  } catch (error) {
    console.error(error) // the ones from before stay
  }
}

const chooseFolder = async () => {
  const chosen = await open({
    directory: true,
    multiple: false,
    defaultPath: folder.value || undefined,
  })
  if (!chosen) return
  await invoke('set_light_cues_folder', { folder: chosen })
  notifyLightCuesChanged()
  if (dirty.value || sections.value.length || recorded.value.length) {
    folder.value = chosen // keep what's being edited
  } else {
    await load()
  }
}

const save = async () => {
  if (!props.track || !folder.value) return
  sortSections()
  const unfinished = sections.value.filter(s => !Number.isFinite(s.end))
  if (unfinished.length)
    toast.warning(`${unfinished.length} section(s) without an end were not saved`)

  const data = {
    ...extra.value,
    version: 1,
    artist: props.track.artist_name,
    title: props.track.title,
    album: props.track.album_name || undefined,
    duration: props.track.duration,
    // not in a section yet: only this editor reads them
    recorded: recorded.value.length ? recorded.value.map(({ t, len }) => ({ t, len })) : undefined,
    sections: sections.value
      .filter(s => Number.isFinite(s.end) && s.end > s.start)
      .map(s => {
        const beats = s.beats.filter(b => b.t >= s.start && b.t < s.end)
        const out = {
          start: round(s.start),
          end: round(s.end),
          source: s.source,
          beats: beats.map(b => round(b.t)),
        }
        if (beats.some(b => b.color)) out.colors = beats.map(b => b.color ?? null)
        out.lengths = beats.map((_, i) => round(beatLength(beats, i)))
        if (isAligned(s)) out.aligned = true // only this editor reads it
        return out
      }),
  }
  try {
    const path = await invoke('save_light_cues', {
      artist: props.track.artist_name,
      title: props.track.title,
      content: JSON.stringify(data),
    })
    dirty.value = false
    notifyLightCuesChanged()
    toast.success(`Saved ${path}`)
  } catch (error) {
    toast.error(String(error))
  }
}

const requestClose = async () => {
  if (dirty.value) {
    const discard = await ask('Close without saving the light cues?', {
      title: 'Unsaved changes',
      kind: 'warning',
    })
    if (!discard) return
  }
  emit('close')
}

onMounted(async () => {
  disableHotkey()
  document.addEventListener('keydown', onKeyDown)
  document.addEventListener('keyup', onKeyUp)
  window.addEventListener('blur', stopRecording)
  window.addEventListener('focus', loadMarks)
  frame = requestAnimationFrame(animate)
  await Promise.all([load(), refreshStems(), loadMarks()])
  if (previewEnabled.value) pushPreview(true)
  statusTimer = setInterval(() => previewEnabled.value && pollStatus(), 500)
})

onUnmounted(() => {
  clearTimeout(previewTimer)
  clearTimeout(suggestTimer)
  clearTimeout(cutsTimer)
  clearInterval(statusTimer)
  pushPreview(false)
  enableHotkey()
  document.removeEventListener('keydown', onKeyDown)
  document.removeEventListener('keyup', onKeyUp)
  window.removeEventListener('blur', stopRecording)
  window.removeEventListener('focus', loadMarks)
  if (frame) cancelAnimationFrame(frame)
})
</script>
