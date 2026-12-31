<template>
  <div class="grow min-h-0 flex flex-col gap-2 text-sm text-neutral-700 dark:text-neutral-300">
    <div class="flex items-center gap-2 flex-wrap">
      <div class="inline-flex gap-0.5">
        <button
          v-for="(choice, i) in WAYS"
          :key="choice.way"
          class="button text-sm h-8 px-3"
          :class="[
            choice.way === way ? 'button-primary' : 'button-normal',
            { 'rounded-l-full': i === 0, 'rounded-r-full': i === WAYS.length - 1 },
          ]"
          :disabled="recording"
          :title="choice.title"
          @click="way = choice.way"
        >
          {{ choice.label }}
        </button>
      </div>
      <button
        class="button text-sm h-9 px-4 rounded-full"
        :class="
          isLeadIn
            ? 'bg-amber-500 text-white'
            : recording
              ? 'bg-red-500 text-white'
              : canRecord
                ? 'button-primary'
                : 'button-disabled'
        "
        :disabled="!recording && !canRecord"
        :title="
          isLeadIn
            ? 'Not recording yet. Press it to cancel'
            : `Records from 3 seconds before the chosen line (${way === 'voice' ? 'Enter or R' : 'Enter'})`
        "
        @click="toggleRecording"
      >
        <Stop v-if="recording" /><Record v-else />
        {{ isLeadIn ? 'Get ready' : recording ? 'Stop' : way === 'taps' ? 'Start' : 'Record' }}
      </button>
      <template v-if="way !== 'taps'">
        <button
          class="button text-sm h-9 w-44 rounded-full tabular-nums"
          :class="canKeep ? 'bg-green-600 hover:bg-green-700 text-white' : 'button-disabled'"
          :disabled="!canKeep"
          title="Keep this recording and time its lines. It does it by itself after 3 seconds, unless you listen to it or choose a line"
          @click="timeFresh"
        >
          <Check />
          {{
            timing ? 'Timing…' : canKeep && fresh.left ? `Save record ${fresh.left}` : 'Save record'
          }}
        </button>
        <button
          class="button text-sm h-9 px-4 rounded-full"
          :class="canKeep ? 'bg-red-600 hover:bg-red-700 text-white' : 'button-disabled'"
          :disabled="!canKeep"
          title="Delete this recording and record again from the same line"
          @click="repeatFresh($event)"
        >
          <Repeat /> Repeat
        </button>
      </template>

      <span class="text-xs">{{
        way === 'taps' ? 'I tap' : way === 'voice' ? 'I sing' : 'I sing and tap'
      }}</span>
      <div class="inline-flex gap-0.5">
        <button
          v-for="(choice, i) in choices"
          :key="String(choice.part)"
          class="button text-sm h-8 px-3 normal-case"
          :class="[
            choice.part === part ? 'button-primary' : 'button-normal',
            { 'rounded-l-full': i === 0, 'rounded-r-full': i === choices.length - 1 },
          ]"
          :disabled="recording"
          :title="choice.title"
          @click="part = choice.part"
        >
          {{ choice.label }} <span class="opacity-60 font-normal">{{ choice.count }}</span>
        </button>
      </div>

      <span
        v-if="way !== 'voice'"
        class="ml-auto text-xs opacity-70"
        title="Press R at every syllable"
        >{{ tapped }} taps<b
          v-if="lastTap?.off"
          class="ml-1 text-amber-600 dark:text-amber-400"
          title="Taps missing or left over in the line before"
        >
          {{ lastTap.off > 0 ? '+' : '−' }}{{ Math.abs(lastTap.off) }}</b
        ></span
      >
      <select
        v-if="way !== 'taps'"
        v-model="microphone"
        class="h-8 px-2 rounded border border-neutral-300 dark:border-neutral-600 bg-white dark:bg-neutral-900 text-xs"
        :class="way === 'voice' ? 'ml-auto max-w-[14rem]' : 'max-w-[8rem]'"
        title="Microphone"
        :disabled="recording"
      >
        <option value="">Default microphone</option>
        <option v-for="name in microphones" :key="name" :value="name">{{ name }}</option>
      </select>
    </div>

    <CueWave
      class="!h-24 shrink-0"
      :wave="wave"
      :message="wavePath in waves ? 'No waveform for this file' : 'Drawing the waveform…'"
      :duration="duration"
      :progress="shownProgress"
      :seconds="seconds"
      @seek="seekWave"
      @update:seconds="seconds = $event"
    />
    <div
      class="relative shrink-0 -mt-1 rounded bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-600 overflow-hidden"
    >
      <canvas
        ref="lanesEl"
        class="block w-full"
        :style="{ height: `${lanesHeight(lanes.length)}px` }"
        title="Pink: the lyrics. Blue: what you sang (orange if it's not sure). Word by word, if they have it"
      />
      <canvas
        ref="mineEl"
        class="block w-full h-10"
        :title="
          way === 'taps'
            ? 'Your taps'
            : way === 'voice'
              ? 'What you sing'
              : 'What you sing, and your taps'
        "
      />
      <div class="absolute inset-y-0 w-px bg-red-500" style="left: 30%" />
    </div>

    <SingPrompt
      :lines="textLines"
      :part="part"
      :now="status === 'playing' || countIn ? shownProgress * 1000 : (startLine?.start_ms ?? 0)"
      :from="recording ? (startLine?.start_ms ?? 0) : null"
      :playing="status === 'playing' || Boolean(countIn)"
      :tapping="way !== 'voice'"
      :spanish="spanish"
      :tap="recording ? lastTap : null"
      :sung="recording ? null : sungOf"
    />

    <p v-if="problem" class="text-xs text-red-500">{{ problem }}</p>

    <form
      v-if="missed && !recording"
      data-own-enter
      class="shrink-0 rounded bg-neutral-100 dark:bg-neutral-800 px-3 py-2 text-sm flex flex-col gap-1.5"
      @submit.prevent="addMissed"
    >
      <div class="flex items-center gap-2">
        <span class="mr-auto">
          <b>Are you singing missed lines?</b>
          <span class="ml-2 text-xs opacity-70">{{
            missed.hearing
              ? 'Listening to the words…'
              : missed.heard
                ? 'These words are a guess: correct them before adding.'
                : 'The words could not be guessed: type them.'
          }}</span>
        </span>
        <button
          type="submit"
          class="button text-xs h-7 px-3 rounded-full"
          :class="canAdd ? 'button-primary' : 'button-disabled'"
          :disabled="!canAdd"
          title="Add these lines to the lyrics, to be saved with Save"
        >
          <Check /> {{ missed.adding ? 'Adding…' : 'Add them' }}
        </button>
        <button
          type="button"
          class="button button-normal text-xs h-7 px-3 rounded-full"
          title="Leave the lyrics as they are"
          @click="missed = null"
        >
          <Close /> No
        </button>
      </div>
      <div class="flex flex-col gap-1 max-h-32 overflow-auto">
        <div v-for="phrase in missed.phrases" :key="phrase.start" class="flex items-center gap-2">
          <input
            v-model="phrase.use"
            type="checkbox"
            :title="phrase.sure ? 'Add this line' : 'The lyrics already have a line here'"
          />
          <button
            type="button"
            class="w-14 shrink-0 h-5 rounded-full tabular-nums text-xs bg-sky-600/40"
            title="Play the song here"
            @click="playSpan(phrase.start, phrase.end)"
          >
            {{ clock(phrase.start, 1) }}
          </button>
          <input
            v-model="phrase.text"
            type="text"
            :placeholder="missed.hearing ? 'Listening…' : 'What it says'"
            :disabled="missed.hearing || missed.adding"
            class="grow min-w-0 h-6 px-2 rounded border border-neutral-300 dark:border-neutral-600 bg-white dark:bg-neutral-900"
            :class="{ 'opacity-40': !phrase.use || missed.hearing || missed.adding }"
          />
        </div>
      </div>
    </form>

    <div class="grow min-h-0 grid grid-cols-[minmax(0,1fr)_17rem] gap-3">
      <div
        class="min-h-0 flex flex-col rounded border border-neutral-200 dark:border-neutral-700"
        data-compare
      >
        <div
          class="flex items-center gap-2 px-2 h-7 text-xs shrink-0 border-b border-neutral-200 dark:border-neutral-700"
        >
          <span class="w-14 text-center">Lyrics</span>
          <span class="w-14 text-center text-sky-600 dark:text-sky-400">Sung</span>
          <span v-if="dirty && toSave" class="text-green-600 dark:text-green-400"
            >{{ toSave }} to save</span
          >
          <label v-if="sung.length" class="flex items-center gap-1 ml-auto">
            <input v-model="onlyDifferent" type="checkbox" /> Only what differs ({{ different }})
          </label>
          <button
            v-if="before.length"
            class="button button-normal text-xs h-5 px-2 rounded-full"
            title="Put back the times the line had"
            @click="undo"
          >
            Undo
          </button>
        </div>
        <div class="min-h-0 overflow-auto">
          <div
            v-for="row in shownRows"
            :key="row.line ? row.line.id : `sung ${row.index}`"
            :ref="el => row.line && (rowEls[row.line.id] = el)"
            class="flex items-center gap-2 px-2 py-0.5 hover:bg-neutral-200 dark:hover:bg-neutral-700"
            :class="{ 'bg-hoa-1100/20': row.line && row.line.id === startId }"
          >
            <button
              class="w-14 shrink-0 h-5 rounded-full tabular-nums text-xs text-center"
              :class="
                isNow(row.line && row.line.start_ms / 1000, row.line && row.line.end_ms / 1000)
                  ? 'bg-hoa-1100 text-white'
                  : 'bg-hoa-1100/25'
              "
              :disabled="recording || !row.line"
              title="Play it with the lyrics' times"
              @click="playSpan(row.line.start_ms / 1000, row.line.end_ms / 1000)"
            >
              {{ row.line ? clock(row.line.start_ms / 1000, 1) : '' }}
            </button>
            <button
              class="w-14 shrink-0 h-5 rounded-full tabular-nums text-xs text-center"
              :class="
                !row.sung
                  ? 'opacity-30'
                  : isNow(row.sung.start + by, row.sung.end + by)
                    ? 'bg-sky-500 text-white'
                    : 'bg-sky-500/25'
              "
              :disabled="recording || !row.sung"
              :title="
                row.sung ? `Play it with the sung times. ${sungTitle(row.sung)}` : 'Not sung yet'
              "
              @click="playSpan(row.sung.start + by, row.sung.end + by)"
            >
              {{ row.sung ? clock(row.sung.start + by, 1) : '–' }}
            </button>
            <span
              class="w-11 shrink-0 tabular-nums text-xs text-right"
              :class="
                row.sung && isFar(row)
                  ? 'text-amber-600 dark:text-amber-400 font-bold'
                  : 'opacity-50'
              "
              title="Seconds from the lyrics to the sung line"
              >{{
                row.by === null ? '' : `${row.by < 0 ? '−' : '+'}${Math.abs(row.by).toFixed(2)}`
              }}</span
            >
            <span
              class="w-2 h-2 shrink-0 rounded-full"
              :class="
                row.line && lyricWords(row.line)
                  ? row.line.words.some(word => word.syllables?.length > 1)
                    ? 'bg-sky-500 dark:bg-sky-400'
                    : 'bg-hoa-1100'
                  : 'border border-neutral-400 dark:border-neutral-500'
              "
              :title="
                row.line && lyricWords(row.line)
                  ? row.line.words.some(word => word.syllables?.length > 1)
                    ? 'The lyrics have its syllables synced'
                    : 'The lyrics have its words synced'
                  : 'Only the line is synced, not its words'
              "
            />
            <button
              class="grow min-w-0 truncate text-left"
              :class="{ 'opacity-40': row.line && !isInPart(row.line, part) }"
              :disabled="recording || !row.line"
              :title="
                row.line
                  ? 'Play from here, and start the take here'
                  : 'This line is not in the lyrics'
              "
              @click="chooseStart(row.line)"
            >
              {{ row.line ? row.line.text : row.sung.text }}
              <span v-if="row.sung && !row.sung.sure" class="text-amber-600 dark:text-amber-400"
                >?</span
              >
            </button>
            <button
              v-if="row.line && !row.sung && Number.isFinite(row.line.start_ms)"
              class="button text-xs h-5 px-2 rounded-full shrink-0"
              :class="canUseStem(row.line) ? 'button-normal' : 'button-disabled'"
              :disabled="!canUseStem(row.line)"
              :title="
                hasVocalStem
                  ? 'Time this line by the song\'s own voice, as if you had sung it'
                  : 'Separate the vocals first'
              "
              @click="timeByStem(row.line)"
            >
              {{ byStem.includes(row.line.id) ? 'Timing…' : 'Vocals' }}
            </button>
            <template v-if="row.sung">
              <span
                v-if="row.line && used.has(row.line.id)"
                class="text-xs shrink-0 text-green-600 dark:text-green-400"
                :title="
                  dirty ? 'Press Save to write it in the lyrics' : 'The lyrics have these times'
                "
              >
                ✓
                {{
                  dirty && prepared.has(row.line.id)
                    ? 'To save'
                    : withoutWords.has(row.line.id)
                      ? 'Line'
                      : 'Same'
                }}
              </span>
              <button
                v-if="row.line && withoutWords.has(row.line.id)"
                class="button button-normal text-xs h-5 px-2 rounded-full shrink-0"
                :disabled="recording"
                title="The words are still at their old times: get the sung ones ready to save"
                @click="useSung(row, true)"
              >
                Use words
              </button>
              <button
                v-if="row.line && !used.has(row.line.id)"
                class="button button-normal text-xs h-5 px-2 rounded-full shrink-0"
                :disabled="recording"
                :title="`Get the sung ${withWords ? 'line and words' : 'start and end'} ready to save`"
                @click="useSung(row)"
              >
                Use
              </button>
              <button
                class="shrink-0 opacity-50 hover:opacity-100"
                :disabled="recording"
                title="Remove it from the sung lyrics"
                @click="saveSung(sung.filter((_, i) => i !== row.index))"
              >
                <Close />
              </button>
            </template>
          </div>
        </div>
      </div>

      <div data-own-enter class="min-h-0 overflow-auto flex flex-col gap-2">
        <div v-if="found" class="text-xs opacity-80">
          {{ found.count }} {{ found.count === 1 ? 'line' : 'lines' }} saved in the sung lyrics;
          yours are as they were.
          {{
            found.measured
              ? `You ${found.taps ? 'tapped' : 'were'} ${Math.abs(Math.round(found.delay * 1000))} ms ${found.delay < 0 ? 'before' : 'behind'} the song's voice; that is taken off.`
              : `Your delay could not be measured: the usual ${Math.round(found.delay * 1000)} ms were taken off.${hasVocalStem ? '' : ' Separate the vocals to measure it.'}`
          }}
          {{
            found.missing
              ? `Not in the take: ${found.missing}. Sing the other voice of a duo in another take.`
              : ''
          }}
        </div>
        <div v-if="sung.length" class="flex items-center gap-2 text-xs">
          <label
            class="flex items-center gap-1"
            title="Moves all the sung lines. Under 0 is earlier"
          >
            Move
            <input
              v-model.number="shift"
              type="number"
              step="10"
              class="w-14 h-6 px-1 rounded border border-neutral-300 dark:border-neutral-600 bg-white dark:bg-neutral-900"
            />
            ms
          </label>
          <label
            class="flex items-center gap-1"
            title="“Use” also copies when each word was sung, and each syllable if it was tapped"
          >
            <input v-model="withWords" type="checkbox" /> Words too
          </label>
          <button
            class="button text-xs h-6 px-2 rounded-full ml-auto"
            :class="clearing ? 'bg-red-500 text-white' : 'button-normal'"
            title="Delete the sung lyrics. The takes stay"
            @blur="clearing = false"
            @click="clearSung"
          >
            {{ clearing ? 'Delete them?' : 'Clear' }}
          </button>
        </div>

        <div v-if="!takes.length && !sung.length" class="text-xs opacity-70 p-1">
          <template v-if="way === 'taps'">
            Choose the line to start at and press Enter. Tap R at every syllable, as your mouth
            moves (hold the last one of a long note), and press Enter again to stop. A tap more or
            less doesn't matter: every line is matched on its own.
          </template>
          <template v-else-if="way === 'both'">
            Put headphones on, choose the line to start at and press Enter. Sing, and tap R at every
            syllable; press Enter again to stop. Your voice and your taps check each other: a line
            where they agree is sure, even if one of them wasn't clear. Keep the microphone away
            from the keyboard.
          </template>
          <template v-else>
            Put headphones on, choose the line to start at and press Record. The song plays and only
            your voice is recorded. The times go to the sung lyrics, not to yours, to compare them.
            The takes stay on this computer.
          </template>
        </div>
        <div
          v-for="take in [...takes].reverse()"
          :key="take.id"
          class="flex items-center gap-1.5 rounded bg-neutral-100 dark:bg-neutral-800 px-2 py-1 text-xs"
        >
          <button
            class="button button-normal p-1 rounded-full"
            title="Listen to the take"
            @click="listenTo(take)"
          >
            <Stop v-if="listening === take.id" /><Play v-else />
          </button>
          <span class="tabular-nums"
            >{{ clock(take.from) }}–{{ clock(take.from + take.seconds * take.speed) }}</span
          >
          <span>{{ partLabel(take.part) }}</span>
          <button
            class="button text-xs h-6 px-2 rounded-full ml-auto"
            :class="timing ? 'button-disabled' : 'button-normal'"
            :disabled="Boolean(timing) || recording"
            @click="timeLines(take)"
          >
            {{ timing === take.id ? 'Timing…' : 'Time the lines' }}
          </button>
          <button
            class="button text-xs h-6 px-2 rounded-full"
            :class="deleting === take.id ? 'bg-red-500 text-white' : 'button-normal'"
            :disabled="recording || timing === take.id"
            title="Delete the take"
            @blur="deleting = null"
            @click="remove(take)"
          >
            <span v-if="deleting === take.id">Delete it?</span><Delete v-else />
          </button>
        </div>
      </div>
    </div>
    <audio ref="audioEl" @ended="listening = null" />
  </div>
</template>

<script>
// the lines to save, kept while another tab is open
let toSaveIn = { path: null, ids: new Set() }
</script>

<script setup>
import { computed, markRaw, onMounted, onUnmounted, ref, watch } from 'vue'
import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import Check from '~icons/mdi/check'
import Close from '~icons/mdi/close'
import Delete from '~icons/mdi/delete-outline'
import Play from '~icons/mdi/play'
import Record from '~icons/mdi/record'
import Repeat from '~icons/mdi/replay'
import Stop from '~icons/mdi/stop'
import CueWave from '@/components/library/light-cues/CueWave.vue'
import { prepareWave } from '@/components/library/light-cues/cueWave.js'
import { usePlayer } from '@/composables/player.js'
import { UNCLEAR, UNEVEN, earlier, joinTimes, tapsBehind } from './bothTimes.js'
import { countLine, isSpanish, matchTaps } from './tappedLines.js'
import { buildBlocks, voicesOf } from './duoLines.js'
import { drawLanes, isUsed, lanesHeight, lyricWords, sungWords, wordsApart } from './wordLanes.js'
import { followTap } from './followTaps.js'
import SingPrompt from './SingPrompt.vue'
import { lookAround } from './stemLines.js'
import { addLines, findMissed } from './missedLines.js'
import { compareRows, mergeSung } from './secondLyrics.js'
import { applyTimes, isInPart, isOverlapped, linesToSing, partsOf } from './sungLines.js'

const TAP_DELAY = 0.08 // seconds a tap is late, when it can't be measured
const LEAD = 3 // seconds before the first line, to catch the tempo and in case the line starts too late
const WAIT = 3 // seconds to delete a new take before its lines are timed
const PLAYHEAD = 0.3 // as in CueWave
const MICROPHONE_KEY = 'lrcget.sing.microphone'
const WAY_KEY = 'lrcget.sing.way'
const SHIFT_KEY = 'lrcget.sing.move'
const WORDS_KEY = 'lrcget.sing.words'
const WAYS = [
  { way: 'voice', label: 'Voice', title: 'Sing the lines into the microphone' },
  { way: 'taps', label: 'Taps', title: 'Press R at every syllable' },
  {
    way: 'both',
    label: 'Both',
    title: 'Sing and press R at every syllable: they check each other',
  },
]

const props = defineProps({
  lines: { type: Array, required: true },
  filePath: { type: String, default: null }, // the song's
  source: { type: Object, default: null }, // what is heard: the song or its voice
  hasVocalStem: { type: Boolean, default: false },
  dirty: { type: Boolean, default: false }, // there's something to save
  selectedLineId: { type: Number, default: null },
})
const emit = defineEmits(['apply', 'recording', 'select-line'])

const {
  status,
  duration: playerDuration,
  progress,
  playbackSpeed,
  playingTrack,
  playTrack,
  pause,
  resume,
  seek,
} = usePlayer()
const duration = computed(() => playerDuration.value || props.source?.duration || 0)

const textLines = computed(() => props.lines.filter(line => line.text?.trim()))
const part = ref(null)
const startId = ref(null)
watch(startId, id => emit('select-line', id))
const problem = ref('')
const seconds = ref(8)

const partLabel = value => (value === null ? 'All' : value || 'No mark')
const choices = computed(() => {
  const parts = partsOf(props.lines)
  return [
    { part: null, label: 'All', count: textLines.value.length, title: 'Every line' },
    ...(parts.length > 1
      ? parts.map(p => ({
          ...p,
          label: partLabel(p.part),
          title: p.part ? `The lines that start with ${p.part}` : 'The lines without an emoji',
        }))
      : []),
  ]
})
watch(choices, all => {
  if (!all.some(choice => choice.part === part.value)) part.value = null
})
const startLine = computed(
  () =>
    textLines.value.find(line => line.id === startId.value && isInPart(line, part.value)) ??
    textLines.value.find(
      line =>
        isInPart(line, part.value) &&
        line.start_ms >= (textLines.value.find(l => l.id === startId.value)?.start_ms ?? 0)
    )
)
const canRecord = computed(() =>
  Boolean(
    props.filePath && startLine.value && Number.isFinite(startLine.value.start_ms) && !timing.value
  )
)

const clock = (time, digits = 0) => {
  if (!Number.isFinite(time)) return '--:--'
  const t = Math.max(0, time)
  const rest = (t % 60).toFixed(digits)
  return `${Math.floor(t / 60)}:${rest.padStart(digits ? 3 + digits : 2, '0')}`
}

// --- the song's position between two answers of the player
const shownProgress = ref(progress.value ?? 0)
let anchor = [progress.value ?? 0, performance.now()]
watch(progress, value => (anchor = [value ?? 0, performance.now()]))
let frame = 0
const countIn = ref(0) // when the song will start by itself (performance.now()), 0 if it isn't waiting
const animate = () => {
  if (countIn.value) {
    // before the song: under 0
    anchor = [0, performance.now()]
    shownProgress.value = Math.min(0, (performance.now() - countIn.value) / 1000)
    const late = performance.now() - countIn.value
    if (late > 1000 || (late > -50 && status.value === 'playing')) countIn.value = 0
    drawMine()
    frame = requestAnimationFrame(animate)
    return
  }
  const passed =
    status.value === 'playing' ? Math.min(0.2, (performance.now() - anchor[1]) / 1000) : 0
  shownProgress.value = anchor[0] + passed * (playbackSpeed.value || 1)
  drawMine()
  frame = requestAnimationFrame(animate)
}

// --- the waveforms
const waves = ref({}) // by file; null = it could not be read
const wavePath = computed(() => props.source?.file_path ?? '')
const wave = computed(() => waves.value[wavePath.value] ?? null)
const readWave = async path => {
  if (!path || path in waves.value) return
  try {
    waves.value[path] = markRaw(prepareWave(await invoke('get_cue_waveform', { filePath: path })))
  } catch (error) {
    console.error(error)
    waves.value[path] = null
  }
}
watch(wavePath, readWave, { immediate: true })

// The lyrics and, under them, the sung lyrics. Two voices at once go in their own pair of lanes.
const PINK = '#db2777'
const BLUE = '#0284c7'
const lanes = computed(() => {
  const timed = textLines.value.filter(line => Number.isFinite(line.start_ms))
  const blocks = buildBlocks([...timed].sort((a, b) => a.start_ms - b.start_ms))
  const second = new Set(blocks.flatMap(block => block.right.map(line => line.id)))
  const out = [PINK, BLUE, ...(second.size ? [PINK, BLUE] : [])].map(color => ({
    color,
    items: [],
  }))
  for (const { line, sung: entry } of rows.value) {
    const pair = line && second.has(line.id) ? 2 : 0
    const dim = Boolean(line) && !isInPart(line, part.value)
    if (Number.isFinite(line?.start_ms))
      out[pair].items.push({
        text: line.text,
        start: line.start_ms / 1000,
        end: (line.end_ms ?? line.start_ms + 1000) / 1000,
        words: lyricWords(line),
        dim,
      })
    if (entry)
      out[pair + 1].items.push({
        text: line?.text ?? entry.text,
        start: entry.start + by.value,
        end: entry.end + by.value,
        words: sungWords(entry, by.value, line?.text),
        unsure: !entry.sure,
        dim,
      })
  }
  return out
})
const lanesEl = ref(null)

// --- what the microphone hears, and the other takes
const mineEl = ref(null)
let live = [] // [[song time, peak]]
const drawMine = () => {
  const view = {
    from: shownProgress.value - seconds.value * PLAYHEAD,
    seconds: seconds.value,
    now: shownProgress.value,
  }
  if (lanesEl.value) drawLanes(lanesEl.value, lanes.value, view)
  const canvas = mineEl.value
  if (!canvas) return
  const ratio = window.devicePixelRatio || 1
  const [w, h] = [Math.round(canvas.clientWidth * ratio), Math.round(canvas.clientHeight * ratio)]
  if (canvas.width !== w) canvas.width = w
  if (canvas.height !== h) canvas.height = h
  const context = canvas.getContext('2d')
  context.clearRect(0, 0, w, h)
  const from = shownProgress.value - seconds.value * PLAYHEAD
  const x = time => ((time - from) / seconds.value) * w
  const bar = (time, step, level, color) => {
    const tall = Math.max(ratio, level * h * 0.94)
    context.fillStyle = color
    context.fillRect(x(time), (h - tall) / 2, Math.max(1, (step / seconds.value) * w), tall)
  }
  for (const take of recording.value ? [] : takes.value) {
    const its = waves.value[take.path]
    if (!its) continue
    const step = take.speed / its.perSecond
    const first = Math.max(0, Math.floor((from - take.from) / step))
    const last = Math.min(its.peaks.length, Math.ceil((from + seconds.value - take.from) / step))
    const color = take.part === part.value ? '#38bdf8' : '#38bdf866'
    for (let i = first; i < last; i++) bar(take.from + i * step, step, its.peaks[i] / 255, color)
  }
  for (const tap of taps) {
    const lasts = Math.max(0.03, (tap.end ?? shownProgress.value) - tap.t)
    bar(
      tap.t,
      lasts,
      way.value === 'both' ? 1 : 0.7,
      way.value === 'both' ? '#f5b04199' : '#ef4444'
    )
  }
  if (!live.length) return
  const loudest = live.reduce((top, [, level]) => Math.max(top, level), 0.02)
  for (const [time, level, step] of live) {
    if (time < from || time > from + seconds.value) continue
    bar(time, step, level / loudest, '#ef4444')
  }
}

// --- tapping
const way = ref(WAYS.find(({ way }) => way === localStorage.getItem(WAY_KEY))?.way ?? 'voice')
watch(way, value => localStorage.setItem(WAY_KEY, value))
const spanish = computed(() => isSpanish(textLines.value.map(line => line.text)))
let taps = [] // [{ t, end }] in song seconds; `end` is undefined while the key is down
const tapped = ref(0)
// the lines that may be tapped, and where the last tap is in them
const tapLines = computed(() => {
  const voices = voicesOf(textLines.value)
  return textLines.value
    .filter(line => isInPart(line, part.value) && Number.isFinite(line.start_ms))
    .map(line => {
      const { least, most } = countLine(line.text, spanish.value)
      const [start, end] = [line.start_ms / 1000, (line.end_ms ?? line.start_ms + 1000) / 1000]
      return { id: line.id, start, end, voice: voices.get(line.id), least, most }
    })
    .filter(line => line.most)
    .sort((a, b) => a.start - b.start)
})
const lastTap = ref(null)

const press = () => {
  if (status.value !== 'playing' || isLeadIn.value) return
  release()
  const t = shownProgress.value
  // right after Start the player may still say where it was before
  if (taps.length && t < taps[taps.length - 1].t) {
    taps = []
    lastTap.value = null
  }
  taps.push({ t, end: undefined })
  tapped.value = taps.length
  const tap = followTap(lastTap.value, t, tapLines.value, startLine.value.start_ms / 1000 - 0.01)
  lastTap.value = tap && { ...tap, most: tapLines.value.find(line => line.id === tap.id).most }
}
const release = () => {
  const last = taps[taps.length - 1]
  if (last && last.end === undefined) last.end = Math.max(last.t, shownProgress.value)
}

// --- the lead-in: the song from LEAD seconds before the line, and silence if there's less of it
const planTake = () => {
  const first = startLine.value.start_ms / 1000
  const from = Math.max(0, first - LEAD)
  return { from, keep: from, wait: Math.max(0, LEAD - first), first, text: startLine.value.text }
}
const startCountIn = wait => (countIn.value = performance.now() + wait * 1000)
const isLeadIn = computed(() => recording.value && Boolean(countIn.value))
let attempt = 0 // a cancelled one must not start later

const startTaps = async () => {
  if (busy || recording.value || !canRecord.value) return
  busy = true
  problem.value = ''
  found.value = null
  missed.value = null
  dropFresh()
  stopListening()
  live = []
  taps = []
  tapped.value = 0
  lastTap.value = null
  try {
    await load()
    recording.value = true
    const { from, wait } = planTake()
    await invoke('cue_track', { position: from })
    if (wait) {
      startCountIn(wait)
      busy = false // it can be cancelled
      const mine = ++attempt
      await new Promise(done => setTimeout(done, wait * 1000))
      if (mine !== attempt) return
      busy = true
    }
    resume()
    // until it plays, being paused doesn't mean that the song ended
    for (let i = 0; i < 40 && !(status.value === 'playing' && progress.value > from); i++) {
      await new Promise(done => setTimeout(done, 50))
    }
  } catch (error) {
    problem.value = String(error)
  } finally {
    busy = false
  }
}

const asked = line => ({
  text: line.text,
  start: Number.isFinite(line.start_ms) ? line.start_ms / 1000 : null,
  optional: isOverlapped(line, textLines.value),
})
const matchLines = (taps, lines) => matchTaps(taps, lines.map(asked), spanish.value)
const measureTaps = taps =>
  invoke('measure_tap_delay', { filePath: props.filePath, taps: taps.map(tap => tap.t) })

const finishTaps = async () => {
  if (busy || !recording.value) return
  busy = true
  attempt++
  countIn.value = 0
  release()
  pause()
  recording.value = false
  const lines = linesToSing(props.lines, part.value, {
    first: startLine.value?.start_ms / 1000,
    text: startLine.value?.text,
  })
  try {
    if (!taps.length) return
    const measured = await measureTaps(taps)
    const delay = measured ?? TAP_DELAY
    const times = matchLines(taps, lines).map(time => earlier(time, delay))
    keepSung(lines, times, { delay, measured: measured !== null, taps: true })
  } catch (error) {
    problem.value = String(error)
  } finally {
    busy = false
  }
}
// the song ended by itself
watch(status, value => {
  if (way.value !== 'taps' || !recording.value || busy || countIn.value) return
  if (value !== 'playing') void finishTaps()
})

// --- recording
const microphones = ref([])
const microphone = ref(localStorage.getItem(MICROPHONE_KEY) ?? '')
watch(microphone, name => localStorage.setItem(MICROPHONE_KEY, name))
const takes = ref([])
const recording = ref(false)
watch(recording, value => emit('recording', value))
let busy = false

const isLoaded = () =>
  props.source?.type === 'library'
    ? playingTrack.value?.id === props.source.id
    : playingTrack.value?.file_path === props.source?.file_path

const load = async () => {
  if (isLoaded() && status.value !== 'stopped') return
  await playTrack(props.source)
  pause()
}

const start = async () => {
  if (busy || recording.value || !canRecord.value) return
  busy = true
  problem.value = ''
  found.value = null
  missed.value = null
  dropFresh()
  stopListening()
  live = []
  taps = []
  tapped.value = 0
  lastTap.value = null
  try {
    await load()
    const plan = planTake()
    if (plan.wait) pause()
    recording.value = true
    await invoke('start_take', {
      filePath: props.filePath,
      microphone: microphone.value || null,
      part: part.value,
      plan,
    })
    // the microphone is open now
    if (plan.wait) startCountIn(plan.wait)
  } catch (error) {
    recording.value = false
    problem.value = String(error)
  } finally {
    busy = false
  }
}

const finish = async () => {
  if (busy || !recording.value) return
  busy = true
  countIn.value = 0
  try {
    release()
    const take = await invoke('stop_take', { taps: taps.map(tap => [tap.t, tap.end]) })
    if (take) {
      takes.value = [...takes.value, take]
      live = []
      void readWave(take.path)
      if (take.peak < 0.01 && !take.taps.length)
        problem.value = 'The microphone heard almost nothing. Is it the right one, and not muted?'
      else keepFresh(take)
    }
  } catch (error) {
    problem.value = String(error)
  } finally {
    recording.value = false
    busy = false
  }
}
const toggleRecording = () => {
  if (way.value === 'taps') return recording.value ? finishTaps() : startTaps()
  return recording.value ? finish() : start()
}

// --- a new take waits, as it may not be a good one
const fresh = ref(null) // { take, left }: seconds left, 0 when it waits for a button
let counting = 0
const holdFresh = () => {
  clearInterval(counting)
  if (fresh.value) fresh.value.left = 0
}
const dropFresh = () => {
  clearInterval(counting)
  fresh.value = null
}
const keepFresh = take => {
  dropFresh()
  fresh.value = { take, left: WAIT }
  counting = setInterval(() => {
    fresh.value.left--
    if (!fresh.value.left) timeFresh()
  }, 1000)
}
const timeFresh = () => {
  const { take } = fresh.value
  dropFresh()
  void timeLines(take)
}
const canKeep = computed(() => Boolean(fresh.value) && !recording.value && !timing.value)
const repeatFresh = async event => {
  event.currentTarget.blur() // Enter is to stop
  if (await deleteTake(fresh.value.take)) await start()
}

// --- the lines' times
const timing = ref(null)
const found = ref(null) // about the last take that was timed
const shift = ref(Number(localStorage.getItem(SHIFT_KEY)) || 0)
watch(shift, value => localStorage.setItem(SHIFT_KEY, String(Number(value) || 0)))
const by = computed(() => (Number(shift.value) || 0) / 1000)
const withWords = ref(localStorage.getItem(WORDS_KEY) !== 'false')
watch(withWords, value => localStorage.setItem(WORDS_KEY, String(value)))

const sung = ref([]) // the sung lyrics, as in secondLyrics.js
const saveSung = async entries => {
  sung.value = entries
  try {
    await invoke('save_sung_lyrics', { filePath: props.filePath, lines: entries })
  } catch (error) {
    problem.value = String(error)
  }
}
const clearing = ref(false)
const clearSung = () => {
  if (clearing.value) void saveSung([])
  clearing.value = !clearing.value
}

const BY = {
  both: 'Your voice and your taps agree',
  voice: 'From your voice',
  taps: 'From your taps',
  stem: "From the song's own voice",
}
const sungTitle = entry => {
  const other = Number.isFinite(entry.other)
    ? `, but your ${entry.by === 'taps' ? 'voice' : 'taps'} said ${clock(entry.other + by.value, 1)}`
    : ''
  return `${BY[entry.by]}${other}${entry.sure ? '' : '. Not sure: listen to it'}`
}

const keepSung = (lines, times, { delay, measured, taps = false }) => {
  const fresh = lines
    .map((line, i) => ({ line, time: times[i] }))
    .filter(({ time }) => time)
    .map(({ line, time }) => ({
      text: line.text,
      was: (line.start_ms ?? time.start * 1000) / 1000,
      start: time.start,
      end: time.end,
      words: time.words,
      syllables: time.syllables?.some(Boolean) ? time.syllables : null,
      by: time.by ?? (taps ? 'taps' : 'voice'),
      sure: time.sure ?? time.clear >= (taps ? UNEVEN : UNCLEAR),
      other: time.other ?? null,
    }))
  if (!fresh.length) {
    problem.value = taps
      ? 'The taps fit none of the lines.'
      : 'None of the lines were recognized. Listen to the take: is only your voice in it, and clear?'
    return
  }
  const last = times.findLastIndex(Boolean)
  found.value = { count: fresh.length, delay, measured, taps, missing: last + 1 - fresh.length }
  void saveSung(mergeSung(props.lines, sung.value, fresh))
}

// --- what was sung and isn't in the lyrics
const missed = ref(null) // { take, delay, phrases: [{ start, end, sure, use, text }], hearing, heard, adding }
const canAdd = computed(
  () =>
    Boolean(missed.value) &&
    !missed.value.hearing &&
    !missed.value.adding &&
    !timing.value &&
    missed.value.phrases.some(({ use, text }) => use && text.trim())
)
const askMissed = async (take, { voice, delay }, times) => {
  const spans = times.filter(Boolean).map(({ start, end }) => [start, end])
  const phrases = findMissed(voice, spans, props.lines)
  if (!phrases.length) return
  if (!spans.length) problem.value = '' // the question says it
  missed.value = {
    take,
    delay,
    phrases: phrases.map(phrase => ({ ...phrase, use: phrase.sure, text: '' })),
    hearing: true,
    heard: false,
    adding: false,
  }
  const mine = missed.value
  try {
    const texts = await invoke('hear_sung_phrases', {
      filePath: props.filePath,
      id: take.id,
      phrases: phrases.map(({ start, end }) => [start, end]),
      delay,
      lines: textLines.value.map(line => line.text),
    })
    mine.phrases.forEach((phrase, i) => {
      if (!phrase.text && texts[i]) phrase.text = (take.part ?? '') + texts[i]
    })
    mine.heard = texts.some(Boolean)
  } catch (error) {
    console.error(error)
  } finally {
    mine.hearing = false
  }
}
const addMissed = async () => {
  if (!canAdd.value) return
  const mine = missed.value
  mine.adding = true
  problem.value = ''
  const chosen = mine.phrases
    .filter(({ use, text }) => use && text.trim())
    .map(({ start, end, text }) => ({ start, end, text: text.trim() }))
  let timed = null
  try {
    // again, with the words they have now
    timed = await invoke('time_sung_lines', {
      filePath: props.filePath,
      id: mine.take.id,
      lines: chosen.map(({ text, start }) => ({ text, start, optional: false })),
    })
  } catch (error) {
    console.error(error)
  }
  if (missed.value !== mine) return
  const times = chosen.map((phrase, i) => {
    const time = timed?.lines[i]
    const near = time && Math.abs(time.start - phrase.start) < 1
    return near ? { ...phrase, ...time } : { ...phrase, words: [], clear: 0 }
  })
  const { lines, ids } = addLines(props.lines, times)
  const entries = times.map(({ text, start, end, words, clear }) => ({
    text,
    was: start,
    start,
    end,
    words,
    syllables: null,
    by: 'voice',
    sure: clear >= UNCLEAR,
    other: null,
  }))
  before.value = [...before.value, { lines: props.lines, added: entries }]
  prepared.value = new Set([...prepared.value, ...ids])
  emit('apply', lines)
  void saveSung(mergeSung(lines, sung.value, entries))
  missed.value = null
}

// --- a line timed by the song's own voice
const byStem = ref([]) // the ids of the lines that wait for it
const canUseStem = line => props.hasVocalStem && !recording.value && !byStem.value.includes(line.id)
let stemBusy = false
const timeByStem = async line => {
  byStem.value = [...byStem.value, line.id]
  if (stemBusy) return // it goes with the next ones
  stemBusy = true
  problem.value = ''
  while (byStem.value.length) {
    const ids = byStem.value
    const lines = props.lines.filter(line => ids.includes(line.id) && line.text?.trim())
    try {
      const times = await invoke('time_lines_by_stem', {
        filePath: props.filePath,
        lines: lines.map(line => lookAround(line, props.lines)),
      })
      const entries = lines
        .map((line, i) => ({ line, time: times[i] }))
        .filter(({ time }) => time)
        .map(({ line, time: { start, end, words, clear } }) => ({
          text: line.text,
          was: line.start_ms / 1000,
          start,
          end,
          words,
          syllables: null,
          by: 'stem',
          sure: clear >= UNCLEAR,
          other: null,
        }))
      if (entries.length < lines.length) problem.value = 'Nobody sings there in the vocals.'
      if (entries.length) await saveSung(mergeSung(props.lines, sung.value, entries))
    } catch (error) {
      problem.value = String(error)
    }
    byStem.value = byStem.value.filter(id => !ids.includes(id))
  }
  stemBusy = false
}

// --- comparing them with the lyrics
const DIFFERENT = 0.3 // seconds
const onlyDifferent = ref(false)
const rows = computed(() => compareRows(props.lines, sung.value, by.value))
const isFar = row => row.by === null || Math.abs(row.by) >= DIFFERENT
const isDifferent = row =>
  Boolean(row.sung) &&
  (isFar(row) || (row.line && wordsApart(row.line, row.sung, by.value) >= DIFFERENT))
const different = computed(() => rows.value.filter(isDifferent).length)
const shownRows = computed(() =>
  onlyDifferent.value && sung.value.length ? rows.value.filter(isDifferent) : rows.value
)
const isNow = (start, end) =>
  status.value === 'playing' && shownProgress.value >= start && shownProgress.value < end

const sungOf = computed(
  () =>
    new Map(
      rows.value
        .filter(row => row.line && row.sung)
        .map(row => [
          row.line.id,
          {
            ...row.sung,
            start: row.sung.start + by.value,
            end: row.sung.end + by.value,
            spans: sungWords(row.sung, by.value, row.line.text),
          },
        ])
    )
)
// the lines that have the sung times, and the ones that got them since the last save
const used = computed(
  () =>
    new Set(
      rows.value
        .filter(
          row => row.line && row.sung && isUsed(row.line, row.sung, by.value, withWords.value)
        )
        .map(row => row.line.id)
    )
)
// the ones that only have the sung start and end: their words are at other times
const withoutWords = computed(
  () =>
    new Set(
      rows.value
        .filter(
          row =>
            row.line && used.value.has(row.line.id) && !isUsed(row.line, row.sung, by.value, true)
        )
        .map(row => row.line.id)
    )
)
const prepared = ref(props.dirty && toSaveIn.path === props.filePath ? toSaveIn.ids : new Set())
watch(prepared, ids => (toSaveIn = { path: props.filePath, ids }))
const toSave = computed(() => [...prepared.value].filter(id => used.value.has(id)).length)
watch(
  () => props.dirty,
  dirty => {
    if (!dirty) prepared.value = new Set()
  }
)

const before = ref([]) // { lines, added }: the lyrics before each "Use", and the missed lines that were added
const useSung = ({ line, sung: entry }, words = withWords.value) => {
  before.value = [...before.value, { lines: props.lines, added: [] }]
  const time = {
    id: line.id,
    start: entry.start + by.value,
    end: entry.end + by.value,
    words: entry.words.map(([a, b]) => [a + by.value, b + by.value]),
    syllables: entry.syllables?.map(
      parts => parts && parts.map(([text, at]) => [text, at + by.value])
    ),
  }
  prepared.value = new Set([...prepared.value, line.id])
  emit('apply', applyTimes(props.lines, [time], { withWords: words }))
}
const undo = () => {
  const { lines, added } = before.value[before.value.length - 1]
  emit('apply', lines)
  before.value = before.value.slice(0, -1)
  const isAdded = entry =>
    added.some(({ text, start }) => text === entry.text && start === entry.start)
  if (added.length) void saveSung(sung.value.filter(entry => !isAdded(entry)))
}

let stopAt = null // song seconds
let stopLater = 0
const playFrom = async start => {
  stopListening()
  clearTimeout(stopLater)
  stopAt = null
  await load()
  await invoke('cue_track', { position: Math.max(0, start) })
  resume()
}
const playSpan = async (start, end) => {
  await playFrom(start)
  // after the player says it's there
  clearTimeout(stopLater)
  stopLater = setTimeout(() => (stopAt = (Number.isFinite(end) ? end : start + 3) + 0.3), 300)
}
watch(progress, at => {
  if (stopAt === null || recording.value || status.value !== 'playing' || at < stopAt) return
  if (at < stopAt + 1) pause()
  stopAt = null
})

const timeLines = async take => {
  const lines = linesToSing(props.lines, take.part, take)
  if (!lines.length || timing.value) return
  dropFresh()
  missed.value = null
  timing.value = take.id
  problem.value = ''
  try {
    const sung = invoke('time_sung_lines', {
      filePath: props.filePath,
      id: take.id,
      lines: lines.map(asked),
    })
    if (!take.taps?.length) {
      const timed = await sung
      keepSung(lines, timed.lines, timed)
      return void askMissed(take, timed, timed.lines)
    }
    const its = take.taps.map(([t, end]) => ({ t, end }))
    const tapped = matchLines(its, lines)
    let timed = null
    try {
      timed = await sung
    } catch (error) {
      problem.value = `Only the taps were used: ${error}`
    }
    const voice = timed?.lines ?? lines.map(() => null)
    const measured = tapsBehind(voice, tapped) ?? (await measureTaps(its))
    const late = measured ?? TAP_DELAY
    const times = joinTimes(
      voice,
      tapped.map(time => earlier(time, late))
    )
    const heard = voice.some(Boolean)
    keepSung(lines, times, {
      delay: heard ? timed.delay : late,
      measured: heard ? timed.measured : measured !== null,
      taps: !heard,
    })
    if (timed) void askMissed(take, timed, times)
  } catch (error) {
    problem.value = String(error)
  } finally {
    timing.value = null
  }
}
// --- the takes
const audioEl = ref(null)
const listening = ref(null)
const stopListening = () => {
  audioEl.value?.pause()
  listening.value = null
}
const listenTo = take => {
  if (listening.value === take.id) return stopListening()
  holdFresh()
  pause()
  audioEl.value.src = convertFileSrc(take.path)
  listening.value = take.id
  audioEl.value.play().catch(error => {
    listening.value = null
    problem.value = `The take can't be played: ${error}`
  })
}
const deleting = ref(null)
const remove = async take => {
  if (deleting.value !== take.id) {
    deleting.value = take.id
    return
  }
  deleting.value = null
  await deleteTake(take)
}
const deleteTake = async take => {
  if (fresh.value?.take.id === take.id) dropFresh()
  if (missed.value?.take.id === take.id) missed.value = null
  if (listening.value === take.id) stopListening()
  try {
    await invoke('delete_take', { filePath: props.filePath, id: take.id })
    takes.value = takes.value.filter(t => t.id !== take.id)
    return true
  } catch (error) {
    problem.value = String(error)
    return false
  }
}

const rowEls = {}
const seekWave = time => {
  if (!recording.value) void seek(time)
}
const chooseStart = async line => {
  startId.value = line.id
  holdFresh()
  if (Number.isFinite(line.start_ms)) await playFrom(line.start_ms / 1000)
}

const onKey = event => {
  if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return
  if (event.target.closest?.('input:not([type=checkbox]), select, textarea')) return
  const isEnter = event.code === 'Enter' || event.code === 'NumpadEnter'
  if (event.code !== 'KeyR' && !isEnter) return
  // Enter on what was found, or on a take, is for that button
  if (isEnter && !recording.value && event.target.closest?.('[data-own-enter]')) return
  event.preventDefault()
  if (way.value !== 'voice' && !isEnter) {
    if (recording.value) press()
    return
  }
  void toggleRecording()
}
const onKeyUp = event => {
  if (event.code === 'KeyR') release()
}

const unlisten = []
onMounted(async () => {
  startId.value = props.selectedLineId ?? textLines.value[0]?.id ?? null
  window.addEventListener('keydown', onKey)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('blur', release)
  frame = requestAnimationFrame(animate)
  unlisten.push(
    listen('take-level', ({ payload }) => {
      payload.peaks.forEach((level, i) =>
        live.push([payload.from + i * payload.step, level, payload.step])
      )
    }),
    // the song ended, or was paused or moved
    listen('take-ended', () => way.value !== 'taps' && void finish())
  )
  rowEls[startId.value]?.scrollIntoView?.({ block: 'center' })
  try {
    microphones.value = await invoke('list_microphones')
    if (microphone.value && !microphones.value.includes(microphone.value)) microphone.value = ''
    if (props.filePath) sung.value = await invoke('get_sung_lyrics', { filePath: props.filePath })
    if (props.filePath) takes.value = await invoke('list_takes', { filePath: props.filePath })
    takes.value.forEach(take => void readWave(take.path))
  } catch (error) {
    problem.value = String(error)
  }
})
onUnmounted(() => {
  attempt++
  dropFresh()
  cancelAnimationFrame(frame)
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('keyup', onKeyUp)
  window.removeEventListener('blur', release)
  unlisten.forEach(promise => promise.then(stop => stop()))
  stopListening()
  if (recording.value && way.value !== 'taps') void invoke('stop_take')
})
</script>
