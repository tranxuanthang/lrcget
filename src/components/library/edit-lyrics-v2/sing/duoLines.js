// The lines that sound together, side by side, as tuna-lyrics does (its layout/blocks.ts):
// the first voice of the song goes left, the other one right.

import { partOf } from './sungLines.js'

// Whose each line is: Map of line id → emoji. One without it goes on with the voice before.
export const voicesOf = lines => {
  const voices = new Map()
  let voice = ''
  for (const line of lines) {
    voice = partOf(line.text) || voice
    voices.set(line.id, voice)
  }
  return voices
}

const endOf = line => (Number.isFinite(line.end_ms) ? line.end_ms : line.start_ms + 1000)

// `lines`: the ones with text and a start, in order.
// Returns [{ left: [line], right: [line], split, start, end }]; if not split, it's all in `left`.
export const buildBlocks = (lines, voices = voicesOf(lines)) => {
  const order = [...new Set(voices.values())].filter(Boolean)
  const blocks = []
  const push = (left, right = []) => {
    const all = [...left, ...right]
    blocks.push({
      left,
      right,
      split: right.length > 0,
      start: Math.min(...all.map(line => line.start_ms)),
      end: Math.max(...all.map(endOf)),
    })
  }
  for (let i = 0; i < lines.length; ) {
    const group = [lines[i++]]
    let end = endOf(group[0])
    while (i < lines.length && lines[i].start_ms < end) {
      end = Math.max(end, endOf(lines[i]))
      group.push(lines[i++])
    }
    const there = new Set(group.map(line => voices.get(line.id)))
    const first = order.find(voice => there.has(voice))
    const left = group.filter(line => voices.get(line.id) === first)
    if (group.length > 1 && there.size > 1 && first)
      push(
        left,
        group.filter(line => voices.get(line.id) !== first)
      )
    else if (group.length > 1 && !first) push([group[0]], group.slice(1))
    else group.forEach(line => push([line]))
  }
  return blocks
}

// What to show at a time (ms): { split, columns: [{ line, next }] }, one column or two.
// `next` rows are { line } or, if what comes is split, { left, right }.
export const promptAt = (blocks, now, voices = new Map()) => {
  const b = blocks.findIndex(block => block.end > now)
  if (b < 0) return { split: false, columns: [] }
  const [block, after] = [blocks[b], blocks[b + 1]]
  const column = lines => {
    const i = lines.findIndex(line => endOf(line) > now)
    return i < 0 ? [null, null] : [lines[i], lines[i + 1] ?? null]
  }
  if (!block.split) {
    const next = !after
      ? null
      : after.split
        ? { left: after.left[0], right: after.right[0] }
        : { line: after.left[0] }
    return { split: false, columns: [{ line: block.left[0], next }] }
  }
  const mine = new Set(block.left.map(line => voices.get(line.id)))
  // a side that is over shows what it sings later
  const later = isLeft => {
    if (!after) return null
    if (after.split) return isLeft ? after.left[0] : after.right[0]
    return mine.has(voices.get(after.left[0].id)) === isLeft ? after.left[0] : null
  }
  const columns = [block.left, block.right].map((lines, side) => {
    const [line, next] = column(lines)
    const upcoming = next ?? later(side === 0)
    return line ? { line, next: upcoming && { line: upcoming } } : { line: upcoming, next: null }
  })
  return { split: true, columns }
}
