<template>
  <div
    class="relative z-20 flex flex-col px-2 py-2 rounded-lg overflow-visible transition-[height] duration-200 ease-out shrink-0"
    :class="[
      section ? 'bg-neutral-100 dark:bg-neutral-800' : 'bg-white dark:bg-neutral-950',
      heightClass,
    ]"
  >
    <div v-if="!section" class="flex items-center justify-center h-full">
      <span class="text-sm text-neutral-700 dark:text-neutral-400 italic"
        >Select a section to edit its beats</span
      >
    </div>

    <div v-else-if="!hasRange" class="flex items-center justify-center h-full">
      <span class="text-sm text-neutral-700 dark:text-neutral-400 italic">
        Set the section end (Shift+Space) to edit its beats
      </span>
    </div>

    <template v-else>
      <div class="flex flex-wrap items-center justify-between mb-2 shrink-0 gap-x-3 gap-y-1.5">
        <div
          class="flex items-center gap-3 text-xs text-neutral-600 dark:text-neutral-400 whitespace-nowrap"
        >
          <span
            class="font-mono bg-neutral-200 dark:bg-neutral-700 text-neutral-800 dark:text-neutral-200 px-2 py-0.5 rounded"
          >
            {{ formatCueTime(section.start) }} - {{ formatCueTime(section.end) }}
          </span>
          <span class="flex items-center gap-1">
            <span class="inline-block w-2 h-2 rounded-full" :class="type.color" />
            {{ type.label }}
          </span>
          <span v-if="!isBlackout(section)">{{ section.beats.length }} beats</span>

          <!-- color of the selected beat, or of all of them when none is
               (for songs that sing about colors) -->
          <span
            v-if="!isBlackout(section) && section.beats.length"
            class="flex items-center gap-1"
            :title="selectedBeatObject ? 'Color of the selected beat' : 'Color of all the beats'"
          >
            <span v-if="!selectedBeatObject" class="italic mr-1">All beats:</span>
            <button
              v-for="preset in COLOR_PRESETS"
              :key="preset.label"
              class="w-4 h-4 rounded-full border border-neutral-400 dark:border-neutral-500 shrink-0"
              :class="{
                'ring-2 ring-offset-1 ring-neutral-900 dark:ring-white dark:ring-offset-neutral-800':
                  shownColor === preset.value,
              }"
              :style="preset.value ? { backgroundColor: preset.value } : {}"
              :title="preset.label"
              @click="emit('set-beat-color', preset.value)"
            >
              <Cancel v-if="!preset.value" class="w-full h-full text-neutral-500" />
            </button>
            <!-- applied at once, not when the picker closes: by then a redraw may have
                 put the old color back, and the color it opens with counts too -->
            <input
              type="color"
              class="w-5 h-5 p-0 border-0 bg-transparent cursor-pointer"
              :value="shownColor || lastColor"
              title="Any color"
              @click="shownColor === null && emit('set-beat-color', $event.target.value)"
              @input="emit('set-beat-color', $event.target.value)"
              @change="$event.target.blur()"
            />
            <button
              v-if="selectedBeatObject"
              class="button button-normal text-[10px] px-1.5 py-0.5 rounded"
              :title="
                selectedBeatObject.color
                  ? 'Give every beat of the section this color'
                  : 'Remove the color of every beat of the section'
              "
              @click="emit('set-all-beat-colors', selectedBeatObject.color ?? null)"
            >
              All
            </button>
          </span>
          <span v-else class="italic">{{
            isBlackout(section)
              ? 'The lamps are off for the whole section'
              : 'Add beats to color them'
          }}</span>
        </div>

        <div class="flex items-center gap-2 shrink-0 ml-auto">
          <label
            class="flex items-center gap-1 text-xs text-neutral-600 dark:text-neutral-400"
            title="Your key presses land this late; added beats are moved earlier by this much"
          >
            Tap offset
            <input
              :value="tapOffsetMs"
              type="number"
              min="0"
              max="300"
              step="5"
              class="w-14 h-6 px-1 rounded border border-neutral-300 dark:border-neutral-600 bg-white dark:bg-neutral-900 text-xs"
              @change="emit('update:tap-offset-ms', Number($event.target.value) || 0)"
            />
            ms
          </label>
          <label
            class="flex items-center gap-1 text-xs text-neutral-600 dark:text-neutral-400"
            title="Wand sensitivity: higher finds more (quieter) beats"
          >
            <AutoFix class="w-3.5 h-3.5" />
            <input
              :value="sensitivity"
              type="range"
              min="0"
              max="1"
              step="0.05"
              class="w-16"
              @input="emit('update:sensitivity', Number($event.target.value))"
            />
          </label>
          <button
            v-if="filePath"
            class="button button-normal rounded-full h-6 w-6 flex items-center justify-center"
            :title="`${spectrogramVisible ? 'Hide' : 'Show'} spectrogram (${spectrogramLabel})`"
            @click="toggleSpectrogramVisible"
          >
            <Waveform v-if="spectrogramVisible" class="w-3.5 h-3.5" />
            <EyeOff v-else class="w-3.5 h-3.5" />
          </button>
          <button
            class="button button-normal text-xs px-2 py-1 rounded flex items-center gap-1"
            title="Play section (P)"
            @click="emit('play')"
          >
            <Play class="w-3.5 h-3.5" />
            <span>Play</span>
          </button>
          <button
            class="button text-xs px-2 py-1 rounded flex items-center gap-1"
            :class="canGenerate && !isGenerating ? 'button-primary' : 'button-disabled'"
            :disabled="!canGenerate || isGenerating"
            :title="generateTitle"
            @click="emit('generate')"
          >
            <AutoFix class="w-3.5 h-3.5" :class="{ 'animate-pulse': isGenerating }" />
            <span>{{ isGenerating ? 'Detecting…' : 'Beats' }}</span>
          </button>
          <button
            class="button text-xs px-2 py-1 rounded flex items-center gap-1"
            :class="canAlign ? 'button-normal' : 'button-disabled'"
            :disabled="!canAlign"
            :title="alignTitle"
            @click="emit('align')"
          >
            <Magnet class="w-3.5 h-3.5" />
            <span>Align</span>
          </button>
          <button
            class="button button-normal text-xs px-2 py-1 rounded flex items-center gap-1"
            title="Add a beat at the playback position (S)"
            @click="emit('add-beat-at-playback')"
          >
            <Equal class="w-3.5 h-3.5" />
            <span>Beat</span>
          </button>
          <button
            class="button text-xs px-2 py-1 rounded flex items-center gap-1"
            :class="canSplit ? 'button-normal' : 'button-disabled'"
            :disabled="!canSplit"
            :title="
              canSplit
                ? `Split the section at the playhead, ${formatCueTime(progress)} (K)`
                : 'Put the playhead inside the section to split it there (K)'
            "
            @click="emit('split')"
          >
            <ContentCut class="w-3.5 h-3.5" />
            <span>Split</span>
          </button>
          <button
            class="button text-xs px-2 py-1 rounded flex items-center gap-1"
            :class="canFit ? 'button-normal' : 'button-disabled'"
            :disabled="!canFit"
            title="Shorten the section to its beats (T)"
            @click="emit('fit')"
          >
            <ArrowCollapse class="w-3.5 h-3.5" />
            <span>Fit</span>
          </button>
          <button
            class="button button-normal text-xs px-2 py-1 rounded flex items-center gap-1"
            title="Remove all beats (X)"
            @click="emit('clear')"
          >
            <Close class="w-3.5 h-3.5" />
            <span>Clear</span>
          </button>
        </div>
      </div>

      <div
        class="relative flex flex-col flex-1 min-h-0"
        @mousemove="handleHover"
        @mouseleave="hoverTime = null"
      >
        <SpectrogramPanel
          v-if="filePath && spectrogramVisible"
          :file-path="filePath"
          :start-ms="laneStart * 1000"
          :end-ms="laneEnd * 1000"
          :min-hz="type.hz[0]"
          :max-hz="type.hz[1]"
          class="shrink-0 rounded-b-none"
          @seek="emit('seek', $event)"
        />
        <!-- may be another stem than the one that plays -->
        <span
          v-if="filePath && spectrogramVisible"
          class="absolute left-1.5 top-1.5 z-10 px-1.5 py-0.5 rounded text-xs text-white bg-black/60 pointer-events-none"
          >{{ spectrogramLabel }}</span
        >

        <div
          ref="timelineEl"
          class="relative flex-1 bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-600 cursor-pointer select-none"
          :class="filePath && spectrogramVisible ? 'rounded-b border-t-0' : 'rounded'"
          title="Click to seek, double-click to add a beat"
          @click="handleTimelineClick"
          @dblclick="handleTimelineDoubleClick"
        >
          <!-- context outside the section -->
          <div
            class="absolute inset-y-0 left-0 pointer-events-none bg-neutral-200/70 dark:bg-black/35"
            :style="{ width: `${toPercent(section.start)}%` }"
          />
          <div
            class="absolute inset-y-0 pointer-events-none bg-neutral-200/70 dark:bg-black/35"
            :style="{ left: `${toPercent(section.end)}%`, right: 0 }"
          />

          <CueMarks :marks="marks" :duration="duration" :from="laneStart" :to="laneEnd" />

          <div
            v-if="isBlackout(section)"
            class="absolute top-1 bottom-1 pointer-events-none flex items-center justify-center text-xs text-neutral-300 overflow-hidden"
            :class="type.color"
            :style="{
              left: `${toPercent(section.start)}%`,
              width: `${toPercent(section.end) - toPercent(section.start)}%`,
            }"
          >
            Lamps off
          </div>

          <!-- beats: one block per beat (its flash), with gaps between them.
               Only the middle of a block grabs the beat; clicks near its edges
               go through to the timeline (seek / place the cursor). -->
          <div
            v-for="(block, index) in blocks"
            :key="index"
            class="absolute top-1 bottom-1 rounded-sm transition-opacity pointer-events-none"
            :class="[
              block.color ? '' : type.color,
              index === selectedBeat ? 'ring-2 ring-neutral-900 dark:ring-white z-10' : '',
              block.isFlashing || index === hoveredBeat ? 'opacity-100' : 'opacity-70',
            ]"
            :style="{
              backgroundColor: block.color || undefined,
              left: `${toPercent(block.start)}%`,
              width: `max(3px, ${toPercent(block.end) - toPercent(block.start)}%)`,
            }"
          >
            <!-- like word sync: edges resize, the middle moves -->
            <div
              v-for="zone in ['start', 'move', 'end']"
              :key="zone"
              class="absolute inset-y-0 w-1/3 min-w-[3px] pointer-events-auto"
              :class="{
                'left-0 cursor-col-resize': zone === 'start',
                'left-1/3 cursor-grab active:cursor-grabbing': zone === 'move',
                'right-0 cursor-col-resize': zone === 'end',
              }"
              :title="`${formatCueTime(block.time)} - ${formatCueTime(block.end)}${block.color ? ' ' + block.color : ''} — ${
                zone === 'move' ? 'drag to move' : `drag to resize the ${zone}`
              }, Delete removes`"
              @mouseenter="hoveredBeat = index"
              @mouseleave="hoveredBeat = -1"
              @mousedown.stop="startDrag(index, zone, $event)"
              @click.stop
              @dblclick.stop
            />
          </div>

          <!-- section start / end: drag to move (the view stays put while dragging) -->
          <div
            v-for="edge in ['start', 'end']"
            :key="edge"
            class="absolute top-0 bottom-0 w-3 -ml-1.5 z-30 cursor-col-resize group"
            :style="{ left: `${toPercent(section[edge])}%` }"
            :title="`Drag the section ${edge} (${formatCueTime(section[edge])})`"
            @mousedown.stop="startEdgeDrag(edge, $event)"
            @click.stop
            @dblclick.stop
          >
            <div
              class="mx-auto w-[3px] h-full rounded-full"
              :class="
                edgeDrag?.edge === edge
                  ? 'bg-hoa-1100'
                  : 'bg-neutral-500/70 dark:bg-neutral-300/70 group-hover:bg-hoa-1100'
              "
            />
          </div>
        </div>

        <!-- playhead and mouse cursor, across the spectrogram and the beats -->
        <div
          v-if="progress >= laneStart && progress <= laneEnd"
          class="absolute top-0 bottom-0 w-0.5 bg-red-500 pointer-events-none z-30"
          :style="{ left: `${toPercent(progress)}%` }"
        />
        <template v-if="hoverTime !== null">
          <div
            class="absolute top-0 bottom-0 w-px bg-white/80 mix-blend-difference pointer-events-none z-30"
            :style="{ left: `${toPercent(hoverTime)}%` }"
          />
          <div
            class="absolute top-0.5 z-40 px-1 rounded text-[10px] font-mono bg-black/70 text-white pointer-events-none -translate-x-1/2"
            :style="{ left: `${toPercent(hoverTime)}%` }"
          >
            {{ formatCueTime(hoverTime) }}
          </div>
        </template>
      </div>
    </template>
  </div>
</template>

<script setup>
import { computed, onUnmounted, ref } from 'vue'
import Play from '~icons/mdi/play'
import Equal from '~icons/mdi/equal'
import Close from '~icons/mdi/close'
import AutoFix from '~icons/mdi/auto-fix'
import Waveform from '~icons/mdi/waveform'
import EyeOff from '~icons/mdi/eye-off-outline'
import Cancel from '~icons/mdi/cancel'
import Magnet from '~icons/mdi/magnet'
import ArrowCollapse from '~icons/mdi/arrow-collapse-horizontal'
import ContentCut from '~icons/mdi/content-cut'
import SpectrogramPanel from '@/components/library/edit-lyrics-v2/SpectrogramPanel.vue'
import { useGlobalState } from '@/composables/global-state.js'
import CueMarks from './CueMarks.vue'
import { beatEnd, cueType, formatCueTime, isBlackout } from './cueTypes.js'

const CONTEXT = 0.5 // seconds shown around the section

const props = defineProps({
  section: { type: Object, default: null },
  filePath: { type: String, default: null },
  spectrogramLabel: { type: String, default: '' },
  progress: { type: Number, default: 0 }, // seconds
  selectedBeat: { type: Number, default: -1 },
  canGenerate: { type: Boolean, default: false },
  generateTitle: { type: String, default: '' },
  canAlign: { type: Boolean, default: false },
  canFit: { type: Boolean, default: false },
  alignTitle: { type: String, default: '' },
  isGenerating: { type: Boolean, default: false },
  tapOffsetMs: { type: Number, default: 60 },
  sensitivity: { type: Number, default: 0.5 },
  lastColor: { type: String, default: '#ffff00' },
  marks: { type: Object, default: null }, // the part of the song MVAA's mix uses
  duration: { type: Number, default: 0 }, // the song's
})

const emit = defineEmits([
  'seek',
  'play',
  'generate',
  'align',
  'clear',
  'add-beat',
  'add-beat-at-playback',
  'move-beat',
  'resize-beat',
  'select-beat',
  'split',
  'fit',
  'move-edge',
  'edge-drag-end',
  'set-beat-color',
  'set-all-beat-colors',
  'update:tap-offset-ms',
  'update:sensitivity',
])

const { spectrogramVisible, toggleSpectrogramVisible } = useGlobalState()

const timelineEl = ref(null)
const hoveredBeat = ref(-1)

const COLOR_PRESETS = [
  { label: 'No color (follow the music)', value: null },
  { label: 'Yellow', value: '#ffff00' },
  { label: 'Orange / fire', value: '#ff8000' },
  { label: 'Red', value: '#ff0000' },
  { label: 'Green', value: '#00ff00' },
  { label: 'Blue', value: '#0000ff' },
  { label: 'Purple', value: '#ff00ff' },
  { label: 'White', value: '#ffffff' },
]

const selectedBeatObject = computed(() => props.section?.beats?.[props.selectedBeat] ?? null)

// the color the buttons show as chosen: null for none, undefined when the beats have different ones
const shownColor = computed(() => {
  if (selectedBeatObject.value) return selectedBeatObject.value.color ?? null
  const colors = new Set(props.section?.beats?.map(beat => beat.color ?? null))
  return colors.size === 1 ? [...colors][0] : undefined
})

const type = computed(() => cueType(props.section?.source))
const hasRange = computed(
  () =>
    props.section &&
    Number.isFinite(props.section.start) &&
    Number.isFinite(props.section.end) &&
    props.section.end > props.section.start
)
const heightClass = computed(() => {
  if (!hasRange.value) return 'h-[5.5rem]'
  return props.filePath && spectrogramVisible.value ? 'h-[13rem]' : 'h-[7rem]'
})

// while an edge is dragged the view is frozen, only growing if the edge leaves it
const frozenView = ref(null)
const laneStart = computed(() => {
  const start = Math.max(0, (props.section?.start ?? 0) - CONTEXT)
  return frozenView.value ? Math.min(frozenView.value.from, start) : start
})
const laneEnd = computed(() => {
  const end = (props.section?.end ?? 0) + CONTEXT
  return frozenView.value ? Math.max(frozenView.value.to, end) : end
})
const toPercent = t => ((t - laneStart.value) / (laneEnd.value - laneStart.value)) * 100

const blocks = computed(() => {
  const beats = props.section?.beats ?? []
  return beats.map(({ t: time, color }, index) => {
    const end = beatEnd(beats, index, props.section.end)
    return {
      time,
      color,
      start: time,
      end,
      isFlashing: props.progress >= time && props.progress < end,
    }
  })
})

const timeAt = event => {
  const rect = timelineEl.value.getBoundingClientRect()
  const fraction = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
  return laneStart.value + fraction * (laneEnd.value - laneStart.value)
}

// mouse cursor (shown over the spectrogram and the beats)
const hoverTime = ref(null)
const handleHover = event => {
  if (!timelineEl.value) return
  hoverTime.value = timeAt(event)
}

const canSplit = computed(
  () =>
    hasRange.value &&
    props.progress > props.section.start + 0.05 &&
    props.progress < props.section.end - 0.05
)

const handleTimelineClick = event => {
  emit('select-beat', -1)
  emit('seek', timeAt(event))
}

const handleTimelineDoubleClick = event => {
  emit('add-beat', timeAt(event))
}

// dragging a beat
let drag = null
const onDragMove = event => {
  if (!drag) return
  drag.moved = true
  const delta = timeAt(event) - drag.grabTime // keeps the grab point under the mouse
  if (drag.zone === 'move') emit('move-beat', drag.index, drag.start + delta)
  else if (drag.zone === 'start') emit('resize-beat', drag.index, 'start', drag.start + delta)
  else emit('resize-beat', drag.index, 'end', drag.end + delta)
}
const onDragEnd = () => {
  if (drag && !drag.moved) emit('seek', props.section.beats[drag.index].t)
  drag = null
  window.removeEventListener('mousemove', onDragMove)
  window.removeEventListener('mouseup', onDragEnd)
}
const startDrag = (index, zone, event) => {
  if (event.button !== 0) return
  emit('select-beat', index)
  const block = blocks.value[index]
  drag = { index, zone, moved: false, grabTime: timeAt(event), start: block.start, end: block.end }
  window.addEventListener('mousemove', onDragMove)
  window.addEventListener('mouseup', onDragEnd)
}
onUnmounted(onDragEnd)

// dragging the section start or end
const edgeDrag = ref(null)
const onEdgeMove = event => {
  if (!edgeDrag.value) return
  edgeDrag.value.moved = true
  emit('move-edge', edgeDrag.value.edge, timeAt(event))
}
const onEdgeUp = () => {
  const drag = edgeDrag.value
  edgeDrag.value = null
  frozenView.value = null
  window.removeEventListener('mousemove', onEdgeMove)
  window.removeEventListener('mouseup', onEdgeUp)
  if (drag?.moved) emit('edge-drag-end', drag.edge)
}
const startEdgeDrag = (edge, event) => {
  if (event.button !== 0) return
  frozenView.value = { from: laneStart.value, to: laneEnd.value }
  edgeDrag.value = { edge, moved: false }
  window.addEventListener('mousemove', onEdgeMove)
  window.addEventListener('mouseup', onEdgeUp)
}
onUnmounted(onEdgeUp)
</script>
