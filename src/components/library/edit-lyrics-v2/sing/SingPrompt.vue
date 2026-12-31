<template>
  <div
    class="grid gap-x-4 text-center leading-tight min-h-[5.5rem] shrink-0 items-center"
    :class="
      prompt.split
        ? 'grid-cols-2 divide-x divide-neutral-300 dark:divide-neutral-700'
        : 'grid-cols-1'
    "
    data-prompt
  >
    <div v-if="!prompt.columns.length" class="text-2xl opacity-50">—</div>
    <div v-for="(column, i) in prompt.columns" :key="i" class="min-w-0 px-2">
      <div
        v-if="column.line && inWords(column.line)"
        :class="[
          sung.has(column.line.id)
            ? prompt.split
              ? 'text-lg'
              : 'text-xl'
            : prompt.split
              ? 'text-xl'
              : 'text-2xl',
          { 'opacity-40': !isMine(column.line) },
        ]"
      >
        <div
          v-for="row in versions(column.line)"
          :key="row.name"
          class="font-bold"
          :title="row.title"
        >
          <template v-for="(word, w) in row.words" :key="w">
            <span
              v-for="(one, s) in word.syllables ?? [word]"
              :key="s"
              class="rounded"
              :class="[wordLook(one, row), { 'px-0.5': !word.syllables }]"
              >{{ one.text }}</span
            >{{ ' ' }}
          </template>
          <span
            v-if="row.name === 'lyrics' && countdown(column.line)"
            class="ml-2 text-red-500 tabular-nums"
            >{{ countdown(column.line) }}</span
          >
        </div>
      </div>
      <div
        v-else
        class="font-bold text-neutral-900 dark:text-white"
        :class="[
          prompt.split ? 'text-xl' : 'text-2xl',
          { 'opacity-40': column.line && !isMine(column.line) },
        ]"
      >
        <template v-if="column.line">
          <span v-for="(piece, p) in pieces(column.line)" :key="p" :class="piece.look">{{
            piece.text
          }}</span>
          <span v-if="countdown(column.line)" class="ml-2 text-red-500 tabular-nums">
            {{ countdown(column.line) }}</span
          >
        </template>
      </div>
      <div class="mt-0.5" :class="prompt.split ? 'text-sm' : 'text-base'">
        <div
          v-if="column.next?.line"
          :class="isMine(column.next.line) ? 'opacity-60' : 'opacity-30'"
        >
          {{ inSyllables(column.next.line.text) }}
        </div>
        <div v-else-if="column.next" class="grid grid-cols-2 gap-x-4">
          <span
            v-for="line in [column.next.left, column.next.right]"
            :key="line.id"
            :class="isMine(line) ? 'opacity-60' : 'opacity-30'"
            >{{ inSyllables(line.text) }}</span
          >
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { buildBlocks, promptAt, voicesOf } from './duoLines.js'
import { isInPart } from './sungLines.js'
import { syllables } from './tappedLines.js'
import { lyricWords } from './wordLanes.js'

const LATE = 700 // ms a line stays after its end, if some syllables weren't tapped yet

const props = defineProps({
  lines: { type: Array, required: true }, // the ones with text
  part: { type: String, default: null }, // the one that is sung; null: all
  now: { type: Number, required: true }, // ms
  from: { type: Number, default: null }, // ms; in a take, where it starts: before it, that line is shown
  playing: { type: Boolean, default: false },
  tapping: { type: Boolean, default: false }, // show the syllables
  spanish: { type: Boolean, default: false },
  // what was sung of each line: Map of id → { start, end, spans }, to compare it with the lyrics
  sung: { type: Object, default: null },
  // the last tap: { id, count, most }, as in followTaps.js
  tap: { type: Object, default: null },
})

const timed = computed(() =>
  props.lines.filter(line => Number.isFinite(line.start_ms)).sort((a, b) => a.start_ms - b.start_ms)
)
const voices = computed(() => voicesOf(timed.value))
const blocks = computed(() => buildBlocks(timed.value, voices.value))
const isMine = line => isInPart(line, props.part)

// The line being tapped is shown even if its time in the lyrics is not right
const at = computed(() => {
  const line = props.tap && timed.value.find(line => line.id === props.tap.id)
  if (!line) return Math.max(props.now, props.from ?? -Infinity)
  if (line.start_ms > props.now) return line.start_ms
  const unfinished = props.tap.count < props.tap.most && props.now < line.end_ms + LATE
  return unfinished && line.end_ms <= props.now ? line.end_ms - 1 : props.now
})
const prompt = computed(() => promptAt(blocks.value, at.value, voices.value))

const split = text =>
  text
    .match(/\s+|\S+/g)
    ?.map(word =>
      word.trim() ? { word, parts: syllables(word, props.spanish) } : { word, parts: [] }
    ) ?? []
const inSyllables = text =>
  props.tapping
    ? split(text)
        .map(({ word, parts }) => parts.join('·') || word)
        .join('')
    : text

// Yellow: the syllable of the last tap. Grey: not tapped yet.
const pieces = line => {
  if (!props.tapping) return [{ text: line.text, look: '' }]
  const count = props.tap?.id === line.id ? Math.min(props.tap.count, props.tap.most) : null
  const out = []
  let n = 0
  for (const { word, parts } of split(line.text)) {
    if (!parts.length) out.push({ text: word, look: '' })
    parts.forEach((part, i) => {
      n++
      if (i) out.push({ text: '·', look: 'opacity-40' })
      const look =
        count === null
          ? ''
          : n === count
            ? 'text-yellow-500 dark:text-yellow-300'
            : n > count
              ? 'opacity-50'
              : ''
      out.push({ text: part, look })
    })
  }
  return out
}

// Outside a take: a line with word times, or that was sung, lights up word by word.
// One in white has neither.
const inWords = line => Boolean(props.sung && (props.sung.has(line.id) || lyricWords(line)))
// The lyrics' words over the sung ones, if any, each lighting up at its own time
const versions = line => {
  const entry = props.sung.get(line.id)
  const whole = (start, end) => [{ text: line.text, start, end }]
  const words = lyricWords(line)
  const rows = [
    {
      name: 'lyrics',
      title: words ? 'The words of the lyrics' : 'The lyrics have no word times in this line',
      now: 'bg-hoa-1100 text-white',
      past: 'text-hoa-1100',
      words: words ?? whole(line.start_ms / 1000, line.end_ms / 1000),
    },
  ]
  if (entry)
    rows.push({
      name: 'sung',
      title: 'The words you sang',
      now: 'bg-sky-500 text-white',
      past: 'text-sky-600 dark:text-sky-400',
      words: entry.spans ?? whole(entry.start, entry.end),
    })
  return rows
}
const wordLook = ({ start, end }, row) => {
  const now = props.now / 1000
  if (!props.playing || now < start) return `${row.past} opacity-60`
  return now < end ? row.now : row.past
}

const countdown = line => {
  const wait = (line.start_ms - props.now) / 1000
  return props.playing && isMine(line) && props.tap?.id !== line.id && wait > 0.3 && wait < 10
    ? Math.ceil(wait)
    : 0
}
</script>
