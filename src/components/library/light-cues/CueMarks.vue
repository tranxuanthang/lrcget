<template>
  <!-- hatched: never lit in the mix. Soft: only in a transition -->
  <div
    v-for="part in parts"
    :key="`${part.kind}${part.start}`"
    class="absolute inset-y-0 pointer-events-none"
    :class="part.kind"
    :style="{
      left: `${percent(part.start)}%`,
      width: `${percent(part.end) - percent(part.start)}%`,
    }"
  />
  <div
    v-for="line in lines"
    :key="line.color"
    class="absolute inset-y-0 w-0.5 -ml-px pointer-events-none"
    :style="{ left: `${percent(line.t)}%`, backgroundColor: line.color }"
  />
</template>

<script setup>
import { computed } from 'vue'
import { markedParts } from './cueMarks.js'

const props = defineProps({
  marks: { type: Object, default: null }, // from get_cue_marks
  duration: { type: Number, default: 0 },
  // what the parent shows of the song, in seconds
  from: { type: Number, default: 0 },
  to: { type: Number, required: true },
})

const percent = t =>
  Math.max(0, Math.min(100, ((t - props.from) / (props.to - props.from || 1)) * 100))
const parts = computed(() =>
  markedParts(props.marks, props.duration).filter(p => p.end > props.from && p.start < props.to)
)
// the same colors as in MVAA's editor
const lines = computed(() =>
  props.marks
    ? [
        { t: props.marks.full, color: '#4cc38a' },
        { t: props.marks.ends, color: '#f0a04b' },
      ].filter(({ t }) => t >= props.from && t <= props.to)
    : []
)
</script>

<style scoped>
.unused {
  background: repeating-linear-gradient(
    135deg,
    rgb(115 115 115 / 0.75) 0 4px,
    rgb(38 38 38 / 0.75) 4px 8px
  );
}
.fade {
  background: rgb(240 160 75 / 0.18);
}
</style>
