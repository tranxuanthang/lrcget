<template>
  <div class="flex items-center gap-0.5" role="group" aria-label="Where the beats come from">
    <button
      v-for="key in CUE_TYPE_KEYS"
      :key="key"
      class="h-6 w-6 rounded-full text-sm leading-none flex items-center justify-center transition"
      :class="
        key === modelValue
          ? CUE_TYPES[key].color
          : 'opacity-40 grayscale hover:opacity-100 hover:grayscale-0 hover:bg-neutral-200 dark:hover:bg-neutral-700'
      "
      :title="CUE_TYPES[key].title ?? CUE_TYPES[key].label"
      :aria-label="CUE_TYPES[key].label"
      :aria-pressed="key === modelValue"
      @click.stop="emit('update:modelValue', key)"
    >
      <span :class="CUE_TYPES[key].iconClass">{{ CUE_TYPES[key].icon }}</span>
    </button>
  </div>
</template>

<script setup>
import { CUE_TYPES, CUE_TYPE_KEYS } from './cueTypes.js'

defineProps({
  modelValue: { type: String, required: true }, // a key of CUE_TYPES
})
const emit = defineEmits(['update:modelValue'])
</script>
