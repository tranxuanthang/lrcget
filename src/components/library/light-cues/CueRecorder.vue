<template>
  <div
    class="flex flex-col gap-1.5 px-2 py-2 rounded-lg bg-neutral-100 dark:bg-neutral-800 shrink-0 text-xs text-neutral-600 dark:text-neutral-400"
  >
    <div class="flex items-center gap-2">
      <button
        class="button text-xs h-7 px-3 rounded-full select-none"
        :class="held ? 'bg-red-500 text-white' : 'button-normal'"
        title="While the song plays, hold R (or this button) for as long as each light should last. A quick tap records a short flash."
        @pointerdown="press"
        @pointerup="emit('release')"
        @pointercancel="emit('release')"
      >
        <Record class="mr-1" :class="{ 'text-red-500': !held }" /> Hold R
      </button>

      <!-- the whole song: sections, and the recorded beats in the groups they would make -->
      <div
        ref="stripEl"
        class="relative grow h-7 min-w-0 rounded bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-600 overflow-hidden cursor-pointer"
        title="Recorded beats, whole song (click to seek)"
        @click="seek"
      >
        <canvas ref="overviewEl" class="absolute inset-0 w-full h-full" />
        <!-- what has no section yet is dimmed, and each section has the color of its type -->
        <div
          v-for="gap in gaps"
          :key="gap.start"
          class="absolute inset-y-0 bg-white/75 dark:bg-neutral-900/75"
          :style="span(gap.start, gap.end)"
        />
        <div
          v-for="section in finished"
          :key="section.id"
          class="absolute inset-y-0 min-w-[3px] border-x border-neutral-800 dark:border-white"
          :style="span(section.start, section.end)"
        >
          <div class="absolute inset-x-0 bottom-0 h-1.5" :class="cueType(section.source).color" />
        </div>
        <div
          v-for="group in groups"
          :key="group.start"
          class="absolute top-0 bottom-0 bg-hoa-1000/20 border-x border-hoa-1000"
          :style="span(group.start, group.end)"
        />
        <div
          v-for="beat in beats"
          :key="beat.t"
          class="absolute top-1.5 bottom-1.5 min-w-[2px] rounded-sm"
          :class="color"
          :style="span(beat.t, recordedEnd(beat))"
        />
        <div
          v-if="held"
          class="absolute top-0.5 bottom-0.5 min-w-[3px] bg-red-500"
          :style="span(held.start, Math.max(held.start, progress))"
        />
        <CueMarks :marks="marks" :duration="duration" :to="duration" />
        <div
          class="absolute top-0 bottom-0 w-px bg-red-500"
          :style="{ left: `${percent(progress)}%` }"
        />
      </div>
      <span class="shrink-0 tabular-nums w-20 text-right">{{ beats.length }} recorded</span>
    </div>

    <CueWave
      :wave="wave"
      :message="waveMessage"
      :duration="duration"
      :progress="progress"
      :seconds="waveSeconds"
      @seek="emit('seek', $event)"
      @update:seconds="waveSeconds = $event"
    >
      <template v-for="section in finished" :key="section.id">
        <div
          class="absolute inset-y-0 border-x border-neutral-400/60"
          :class="isBlackout(section) ? 'bg-black/80' : 'bg-neutral-500/20'"
          :style="span(section.start, section.end)"
        />
        <div
          v-for="(beat, i) in section.beats"
          :key="i"
          class="absolute bottom-0 h-2.5 min-w-[2px] rounded-sm"
          :class="beat.color ? '' : cueType(section.source).color"
          :style="{
            ...span(beat.t, beatEnd(section.beats, i, section.end)),
            backgroundColor: beat.color || undefined,
          }"
        />
      </template>
      <div
        v-for="group in groups"
        :key="group.start"
        class="absolute inset-y-0 bg-hoa-1000/10 border-x border-hoa-1000"
        :style="span(group.start, group.end)"
      />
      <div
        v-for="beat in beats"
        :key="beat.t"
        class="absolute bottom-0 h-4 min-w-[2px] rounded-sm ring-1 ring-black/40"
        :class="color"
        :style="span(beat.t, recordedEnd(beat))"
      />
      <div
        v-if="held"
        class="absolute bottom-0 h-4 min-w-[3px] bg-red-500"
        :style="span(held.start, Math.max(held.start, progress))"
      />
      <CueMarks :marks="marks" :duration="duration" :to="duration" />
    </CueWave>

    <!-- always there, so nothing jumps while the song plays -->
    <div
      v-if="marks"
      class="flex items-center gap-2"
      title="From the song's marks in MVAA's player"
    >
      <span>
        In the mix: whole from
        <b class="font-mono" style="color: #4cc38a">{{ formatCueTime(marks.full) }}</b> to
        <b class="font-mono" style="color: #f0a04b">{{ formatCueTime(marks.ends) }}</b>
      </span>
      <span
        v-if="part !== 'full'"
        class="px-2 rounded-full text-white"
        :class="part === 'unused' ? 'bg-red-600 font-bold' : 'bg-amber-600'"
      >
        {{
          part === 'unused'
            ? 'This part is not used: no cues needed'
            : 'Transition: only lit up to the half of it'
        }}
      </span>
    </div>

    <div v-if="beats.length || undoLabel" class="flex items-center gap-3">
      <template v-if="beats.length">
        <button
          class="button text-xs px-3 py-1 rounded-full"
          :class="isMaking ? 'button-disabled' : 'button-primary'"
          :disabled="isMaking"
          title="Turn the recorded beats into sections (M)"
          @click="emit('make')"
        >
          <CallSplit class="mr-1" /> {{ makeLabel }}
        </button>
        <label
          v-for="field in fields"
          :key="field.key"
          class="flex items-center gap-1"
          :title="field.title"
        >
          {{ field.label }}
          <input
            :value="settings[field.key]"
            type="number"
            min="0"
            :max="field.max"
            :step="field.step"
            class="w-14 h-6 px-1 rounded border border-neutral-300 dark:border-neutral-600 bg-white dark:bg-neutral-900 text-xs"
            @input="setNumber(field, $event.target)"
            @keydown.enter="$event.target.blur()"
          />
          s
        </label>
        <label
          class="flex items-center gap-1"
          title="Beat type of the new sections. Auto listens to the stems and picks it for each one; without stems they stay undefined until there are"
        >
          Type
          <select
            :value="type"
            class="bg-transparent outline-none cursor-pointer"
            @change="pickType"
          >
            <option value="auto">Auto</option>
            <option v-for="key in CUE_TYPE_KEYS" :key="key" :value="key">
              {{ CUE_TYPES[key].label }}
            </option>
          </select>
        </label>
        <label
          class="flex items-center gap-1"
          :class="{ 'opacity-50': !canMatch }"
          :title="
            canMatch
              ? 'Move the recorded beats to where the sound really starts'
              : 'Needs the stems: use &quot;Generate stems&quot;'
          "
        >
          <input
            type="checkbox"
            :checked="canMatch && settings.align"
            :disabled="!canMatch"
            @change="setFlag('align', $event)"
          />
          Align
        </label>
        <label
          class="flex items-center gap-1"
          title="Make each section only as long as its beats, 0.1 s around them. Off: choose how long before and after"
        >
          <input type="checkbox" :checked="settings.fit" @change="setFlag('fit', $event)" />
          Fit
        </label>
      </template>
      <div class="grow" />
      <button
        v-if="undoLabel"
        class="button button-normal text-xs px-2 py-1 rounded"
        title="Go back to how it was before"
        @click="emit('undo')"
      >
        <Undo class="mr-1" /> {{ undoLabel }}
      </button>
      <template v-if="beats.length">
        <button
          class="button button-normal text-xs px-2 py-1 rounded"
          title="Remove the beat recorded last (Shift+R)"
          @click="emit('remove-last')"
        >
          <Undo class="mr-1" /> Last
        </button>
        <button
          class="button button-normal text-xs px-2 py-1 rounded"
          title="Remove all recorded beats"
          @click="emit('clear')"
        >
          <Close class="mr-1" /> Clear
        </button>
      </template>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import CallSplit from '~icons/mdi/call-split'
import Close from '~icons/mdi/close'
import Record from '~icons/mdi/record'
import Undo from '~icons/mdi/undo'
import CueMarks from './CueMarks.vue'
import CueWave from './CueWave.vue'
import { partAt } from './cueMarks.js'
import {
  CUE_TYPES,
  CUE_TYPE_KEYS,
  beatEnd,
  cueType,
  formatCueTime,
  isBlackout,
} from './cueTypes.js'
import { drawWave } from './cueWave.js'
import { recordedEnd } from './recordedBeats.js'

const FIELDS = [
  {
    key: 'gap',
    label: 'Pause',
    max: 30,
    step: 0.25,
    title: 'A new section starts after a pause longer than this',
  },
  {
    key: 'before',
    label: 'Before',
    max: 5,
    step: 0.1,
    title:
      'How long before its first beat a section starts (the lamps rest, so the beat stands out)',
  },
  {
    key: 'after',
    label: 'After',
    max: 5,
    step: 0.1,
    title: 'How long after its last beat a section ends',
  },
]

const props = defineProps({
  beats: { type: Array, required: true },
  held: { type: Object, default: null }, // { start } while a beat is being recorded
  sections: { type: Array, required: true },
  plan: { type: Object, required: true }, // what groupBeats would do now
  settings: { type: Object, required: true }, // { gap, before, after } seconds, type, align, fit
  canMatch: { type: Boolean, default: false }, // the stems are there
  isMaking: { type: Boolean, default: false },
  duration: { type: Number, default: 0 },
  progress: { type: Number, default: 0 },
  undoLabel: { type: String, default: null },
  wave: { type: Object, default: null }, // from prepareWave
  waveMessage: { type: String, default: '' }, // while there is no wave
  marks: { type: Object, default: null }, // the part of the song MVAA's mix uses
})

const emit = defineEmits([
  'press',
  'release',
  'make',
  'undo',
  'remove-last',
  'clear',
  'seek',
  'update:settings',
])

const stripEl = ref(null)
const overviewEl = ref(null)
const waveSeconds = ref(8)

const drawOverview = () => {
  if (overviewEl.value) drawWave(overviewEl.value, props.wave, 0, props.duration)
}
watch([() => props.wave, () => props.duration], drawOverview, { flush: 'post' })
let observer = null
onMounted(() => {
  observer = new ResizeObserver(drawOverview)
  observer.observe(stripEl.value)
})
onUnmounted(() => observer?.disconnect())

const part = computed(() => partAt(props.marks, props.progress))
const type = computed(() => props.settings.type)
// fitted sections have no margins to choose
const fields = computed(() => FIELDS.filter(({ key }) => key === 'gap' || !props.settings.fit))
const color = computed(() => cueType(type.value).color)
const groups = computed(() => props.plan.created)
const finished = computed(() => props.sections.filter(s => Number.isFinite(s.end)))
// the parts of the song between sections; none while there are no sections
const gaps = computed(() => {
  if (!finished.value.length) return []
  const list = []
  let at = 0
  for (const { start, end } of [...finished.value].sort((a, b) => a.start - b.start)) {
    if (start > at) list.push({ start: at, end: start })
    at = Math.max(at, end)
  }
  if (at < props.duration) list.push({ start: at, end: props.duration })
  return list
})
const makeLabel = computed(() => {
  const { created, extended } = props.plan
  const parts = []
  if (created.length) parts.push(`make ${created.length} section${created.length > 1 ? 's' : ''}`)
  if (extended.length) parts.push(`add to ${extended.length}`)
  const text = parts.join(', ')
  return text.charAt(0).toUpperCase() + text.slice(1)
})

const percent = t => (props.duration > 0 ? Math.min(100, (t / props.duration) * 100) : 0)
const span = (start, end) => ({
  left: `${percent(start)}%`,
  width: `${percent(end) - percent(start)}%`,
})

const press = event => {
  if (event.button !== 0) return
  // keeps the release even if the mouse leaves the button meanwhile
  event.currentTarget.setPointerCapture(event.pointerId)
  emit('press')
}

const seek = event => {
  const rect = stripEl.value.getBoundingClientRect()
  emit('seek', ((event.clientX - rect.left) / rect.width) * props.duration)
}

const setNumber = (field, input) => {
  const value = Number(input.value)
  if (input.value === '' || !(value >= 0)) return
  emit('update:settings', { ...props.settings, [field.key]: Math.min(field.max, value) })
}

// the shortcuts don't work while the list has the focus
const pickType = event => {
  emit('update:settings', { ...props.settings, type: event.target.value })
  event.target.blur()
}

const setFlag = (key, event) => {
  emit('update:settings', { ...props.settings, [key]: event.target.checked })
  event.target.blur()
}
</script>
