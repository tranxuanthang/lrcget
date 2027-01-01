<template>
  <div
    class="group flex items-center gap-2 px-4 py-1.5 rounded-md transition-colors h-9 select-none"
    :class="[rowClass, { 'opacity-50': isUnused }]"
    @mouseenter="hovered = true"
    @mouseleave="hovered = false"
    @click="emit('select', index)"
  >
    <div class="flex items-center gap-1 w-[3.5rem]">
      <button
        v-show="controlsVisible"
        class="button p-1 rounded-full text-sm h-6 w-6"
        :class="hasStart ? 'button-normal' : 'button-disabled'"
        :disabled="!hasStart"
        title="Play section (P)"
        @click.stop="emit('play', index)"
      >
        <Play />
      </button>
      <button
        v-show="controlsVisible"
        class="button button-primary p-1 rounded-full text-sm h-6 w-6"
        title="Set start to playback (Space)"
        @click.stop="emit('sync-start', index)"
      >
        <Equal />
      </button>
    </div>

    <div class="relative flex-none">
      <button
        v-show="controlsVisible && hasStart"
        class="button p-0.5 rounded-full text-xs h-5 w-5 bg-hoa-100 dark:bg-hoa-1500 text-hoa-800/70 dark:text-hoa-200/70 absolute -left-1.5 top-1/2 -translate-y-1/2 z-10"
        title="Start -100 ms (←)"
        @click.stop="emit('nudge-start', index, -0.1)"
      >
        <Rewind />
      </button>
      <div
        class="px-3 py-0.5 text-xs font-mono rounded-full bg-hoa-100 dark:bg-hoa-1500 text-hoa-1300 dark:text-hoa-200 min-w-[5.75rem] text-center"
        :class="{ 'font-bold': isPlaying }"
      >
        {{ formatCueTime(section.start) }}
      </div>
      <button
        v-show="controlsVisible && hasStart"
        class="button p-0.5 rounded-full text-xs h-5 w-5 bg-hoa-100 dark:bg-hoa-1500 text-hoa-800/70 dark:text-hoa-200/70 absolute -right-1.5 top-1/2 -translate-y-1/2 z-10"
        title="Start +100 ms (→)"
        @click.stop="emit('nudge-start', index, 0.1)"
      >
        <Forward />
      </button>
    </div>

    <div
      class="grow min-w-0 h-7 flex items-center gap-2 px-2 rounded-md"
      :class="
        isPlaying
          ? 'font-bold text-neutral-900 dark:text-white'
          : 'text-neutral-600 dark:text-neutral-400'
      "
    >
      <CueTypeButtons
        class="shrink-0"
        :model-value="section.source"
        @update:model-value="emit('update-type', index, $event)"
      />

      <!-- always there, so the strips of all the rows are as wide -->
      <div class="shrink-0 w-16 flex justify-center">
        <span
          v-if="isUnused"
          class="shrink-0 px-2 h-5 leading-5 rounded-full text-xs text-white bg-neutral-500 whitespace-nowrap"
          title="MVAA's mix never gets to this part of the song: it needs no cues"
        >
          Not used
        </span>
        <button
          v-else-if="isMixed"
          class="shrink-0 px-2 h-5 rounded-full text-xs text-white bg-hoa-1100 opacity-90 hover:opacity-100"
          title="The beats follow more than one kind of sound: click to split the section by type"
          @click.stop="emit('accept-suggestion', index)"
        >
          Split?
        </button>
        <button
          v-else-if="suggestion"
          class="shrink-0 px-2 h-5 rounded-full text-xs text-white opacity-90 hover:opacity-100"
          :class="cueType(suggestion).color"
          :title="`The beats sound like ${cueType(suggestion).label}: click to use that type`"
          @click.stop="emit('accept-suggestion', index)"
        >
          {{ cueType(suggestion).label }}?
        </button>
      </div>

      <!-- the section's beats with their lengths. All the rows have the same time scale -->
      <div
        class="relative grow h-3.5 min-w-0 rounded-sm bg-neutral-200/60 dark:bg-neutral-700/30 overflow-hidden"
        :title="`This width is ${scale.toFixed(1)} s, the longest section`"
      >
        <div
          v-if="hasEnd"
          class="absolute inset-y-0 left-0 rounded-sm"
          :class="isBlackout(section) ? type.color : 'bg-neutral-300 dark:bg-neutral-700'"
          :style="{ width: `${percent(section.end)}%` }"
        />
        <div
          v-for="(beat, beatIndex) in section.beats"
          :key="beatIndex"
          class="absolute inset-y-0 min-w-[2px] rounded-sm"
          :class="beat.color ? '' : type.color"
          :style="{ ...beatSpan(beatIndex), backgroundColor: beat.color || undefined }"
        />
        <div
          v-if="isPlaying"
          class="absolute inset-y-0 w-px bg-neutral-900 dark:bg-white"
          :style="{ left: `${percent(progress)}%` }"
        />
      </div>
      <span class="shrink-0 text-xs tabular-nums w-14 text-right">
        {{
          isBlackout(section)
            ? 'dark'
            : `${section.beats.length} beat${section.beats.length === 1 ? '' : 's'}`
        }}
      </span>
      <button
        class="shrink-0 h-6 w-6 rounded-full text-sm flex items-center justify-center transition"
        :class="[
          isAligned
            ? 'button-primary'
            : 'bg-neutral-200 dark:bg-neutral-700 text-neutral-500 dark:text-neutral-400',
          canAlign ? 'hover:brightness-125' : 'cursor-not-allowed',
          { 'opacity-30': !canAlign && !isAligned, invisible: isBlackout(section) },
        ]"
        :disabled="!canAlign"
        :aria-pressed="isAligned"
        :title="isAligned ? 'Aligned. Click to align the beats again' : alignTitle"
        @click.stop="emit('align', index)"
      >
        <Magnet />
      </button>
      <button
        class="shrink-0 h-6 w-6 rounded-full text-sm flex items-center justify-center transition"
        :class="[
          isFitted
            ? 'button-primary'
            : 'bg-neutral-200 dark:bg-neutral-700 text-neutral-500 dark:text-neutral-400',
          canFit ? 'hover:brightness-125' : 'cursor-default',
          { 'opacity-30': !canFit && !isFitted, invisible: isBlackout(section) },
        ]"
        :disabled="!canFit"
        :aria-pressed="isFitted"
        :title="fitTitle"
        @click.stop="emit('fit', index)"
      >
        <ArrowCollapse />
      </button>
    </div>

    <div class="flex-none flex gap-3">
      <div class="relative flex items-center">
        <button
          v-show="controlsVisible && hasEnd"
          class="button p-0.5 rounded-full text-xs h-5 w-5 bg-neutral-200 dark:bg-neutral-700 text-neutral-600/70 dark:text-neutral-300/70 absolute -left-1.5 top-1/2 -translate-y-1/2 z-10"
          title="End -100 ms (Shift+←)"
          @click.stop="emit('nudge-end', index, -0.1)"
        >
          <Rewind />
        </button>
        <div
          class="px-3 py-0.5 text-xs font-mono rounded-full min-w-[5.75rem] text-center"
          :class="
            hasEnd
              ? 'bg-neutral-200 dark:bg-neutral-700 text-neutral-700 dark:text-neutral-300'
              : 'bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300'
          "
          :title="hasEnd ? 'Section end' : 'No end yet: Shift+Space sets it'"
        >
          {{ hasEnd ? formatCueTime(section.end) : 'open' }}
        </div>
        <button
          v-show="controlsVisible && hasEnd"
          class="button p-0.5 rounded-full text-xs h-5 w-5 bg-neutral-200 dark:bg-neutral-700 text-neutral-600/70 dark:text-neutral-300/70 absolute -right-1.5 top-1/2 -translate-y-1/2 z-10"
          title="End +100 ms (Shift+→)"
          @click.stop="emit('nudge-end', index, 0.1)"
        >
          <Forward />
        </button>
      </div>

      <div class="h-6 w-6 mr-4 shrink-0">
        <button
          v-show="controlsVisible"
          class="button bg-neutral-200 text-neutral-600 hover:bg-neutral-300 dark:bg-neutral-700 dark:text-neutral-300 hover:dark:bg-neutral-600 p-1 rounded-full text-sm h-6 w-6"
          title="Set end to playback (Shift+Space)"
          @click.stop="emit('sync-end', index)"
        >
          <Equal />
        </button>
      </div>
    </div>

    <div class="flex items-center gap-1 w-[3.5rem] justify-end">
      <button
        v-show="controlsVisible"
        class="button p-1 rounded-full text-sm h-6 w-6 bg-neutral-200 hover:bg-neutral-300 dark:bg-neutral-700 hover:dark:bg-neutral-600 text-red-500 dark:text-red-400"
        title="Delete section (Backspace)"
        @click.stop="emit('delete', index)"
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
import ArrowCollapse from '~icons/mdi/arrow-collapse-horizontal'
import Magnet from '~icons/mdi/magnet'
import Trash from '~icons/mdi/trash-can'
import CueTypeButtons from './CueTypeButtons.vue'
import { beatEnd, cueType, formatCueTime, isBlackout } from './cueTypes.js'
import { fitSection } from './recordedBeats.js'

const props = defineProps({
  section: { type: Object, required: true },
  index: { type: Number, required: true },
  isActive: { type: Boolean, default: false },
  progress: { type: Number, default: 0 }, // seconds
  scale: { type: Number, required: true }, // seconds that fit in the strip of beats
  isMixed: { type: Boolean, default: false }, // it should be split by type
  isUnused: { type: Boolean, default: false }, // outside of what MVAA's mix uses
  canAlign: { type: Boolean, default: false },
  isAligned: { type: Boolean, default: false }, // its beats are where Align left them
  alignTitle: { type: String, default: '' },
  suggestion: { type: String, default: null }, // a type that fits its beats better
})

const emit = defineEmits([
  'select',
  'play',
  'sync-start',
  'sync-end',
  'nudge-start',
  'nudge-end',
  'update-type',
  'accept-suggestion',
  'align',
  'fit',
  'delete',
])

const hovered = ref(false)
const type = computed(() => cueType(props.section.source))
const hasStart = computed(() => Number.isFinite(props.section.start))
const hasEnd = computed(() => Number.isFinite(props.section.end))
const canFit = computed(() => Boolean(fitSection(props.section)))
const isFitted = computed(() => hasEnd.value && props.section.beats.length > 0 && !canFit.value)
const fitTitle = computed(() => {
  if (canFit.value) return 'Shorten the section to its beats (T)'
  if (isFitted.value) return 'The section fits its beats'
  return hasEnd.value ? 'No beats to fit' : 'The section has no end yet'
})
const controlsVisible = computed(() => hovered.value || props.isActive)
const isPlaying = computed(
  () =>
    hasStart.value &&
    hasEnd.value &&
    props.progress >= props.section.start &&
    props.progress < props.section.end
)

const rowClass = computed(() => {
  if (props.isActive) return 'bg-neutral-100 dark:bg-neutral-800'
  if (hovered.value) return 'bg-neutral-50 dark:bg-neutral-800/50'
  return 'bg-transparent'
})

// where a time is in the strip
const percent = t =>
  hasStart.value && props.scale > 0
    ? Math.max(0, Math.min(100, ((t - props.section.start) / props.scale) * 100))
    : 0
const beatSpan = index => {
  const { beats, end } = props.section
  const left = percent(beats[index].t)
  return { left: `${left}%`, width: `${percent(beatEnd(beats, index, end)) - left}%` }
}
</script>
