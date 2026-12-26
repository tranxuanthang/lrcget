<template>
  <!-- the song around the playhead: it scrolls under it while it plays -->
  <div
    ref="viewEl"
    class="relative h-20 rounded bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-600 overflow-hidden cursor-pointer"
    title="Red: bass. Green: voices and melody. Blue: cymbals. Click to seek, wheel to zoom"
    @click="seek"
    @wheel.prevent="zoom"
  >
    <canvas ref="canvasEl" class="absolute inset-0 w-full h-full" />
    <span
      v-if="!wave"
      class="absolute inset-0 flex items-center justify-center italic text-[11px] opacity-70"
      >{{ message }}</span
    >
    <!-- as wide as the whole song, so what's inside is placed in % of it -->
    <div class="absolute inset-y-0 pointer-events-none" :style="songStyle"><slot /></div>
    <div class="absolute inset-y-0 w-px bg-red-500" :style="{ left: `${PLAYHEAD * 100}%` }" />
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { drawWave } from './cueWave.js'

const PLAYHEAD = 0.3 // where it is in the view: there is more to see of what comes
const MIN_SECONDS = 2
const MAX_SECONDS = 60

const props = defineProps({
  wave: { type: Object, default: null }, // from prepareWave
  message: { type: String, default: '' }, // while there is no wave
  duration: { type: Number, default: 0 },
  progress: { type: Number, default: 0 },
  seconds: { type: Number, required: true }, // how much of the song fits
})
const emit = defineEmits(['seek', 'update:seconds'])

const viewEl = ref(null)
const canvasEl = ref(null)
const from = computed(() => props.progress - props.seconds * PLAYHEAD)
const songStyle = computed(() => ({
  left: `${(-from.value / props.seconds) * 100}%`,
  width: `${(props.duration / props.seconds) * 100}%`,
}))

const draw = () => {
  if (canvasEl.value) drawWave(canvasEl.value, props.wave, from.value, from.value + props.seconds)
}
watch([() => props.wave, from, () => props.seconds], draw, { flush: 'post' })

let observer = null
onMounted(() => {
  observer = new ResizeObserver(draw)
  observer.observe(viewEl.value)
})
onUnmounted(() => observer?.disconnect())

const seek = event => {
  const rect = viewEl.value.getBoundingClientRect()
  const time = from.value + ((event.clientX - rect.left) / rect.width) * props.seconds
  emit('seek', Math.max(0, Math.min(props.duration, time)))
}

const zoom = event => {
  const seconds = props.seconds * Math.pow(1.0015, event.deltaY)
  emit('update:seconds', Math.max(MIN_SECONDS, Math.min(MAX_SECONDS, seconds)))
}
</script>
