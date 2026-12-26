<template>
  <div class="flex items-center gap-1" role="group" aria-label="What to play">
    <button
      v-for="[key, label] in choices"
      :key="key"
      class="button rounded-full text-base leading-none h-8 w-8"
      :class="key === modelValue ? 'button-primary' : 'button-normal'"
      :title="key === 'song' ? 'Hear and see the whole song' : `Hear and see only: ${label}`"
      :aria-label="label"
      :aria-pressed="key === modelValue"
      @click="emit('update:modelValue', key)"
    >
      {{ STEM_ICONS[key] }}
    </button>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { STEM_ICONS } from './cueTypes.js'

const props = defineProps({
  modelValue: { type: String, required: true }, // 'song' or a stem
  stems: { type: Object, default: () => ({}) }, // { stem: label } of the available ones
})
const emit = defineEmits(['update:modelValue'])

const choices = computed(() => [['song', 'Song'], ...Object.entries(props.stems)])
</script>
