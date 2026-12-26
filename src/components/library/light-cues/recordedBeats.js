// Beats recorded by holding a key while the song plays, and how they are cut
// into sections. Beats are { t, color, len } like everywhere in the editor.
import { DEFAULT_BEAT_LENGTH, beatEnd } from './cueTypes.js'

const EPSILON = 1e-6
const round = t => Math.round(t * 1000) / 1000

// a key held for less than this is a tap: the default short flash
export const TAP_SECONDS = 0.15

export const recordedEnd = beat => beat.t + (beat.len ?? DEFAULT_BEAT_LENGTH)

// Taps closer than this are the same beat recorded again. Shorter than their
// flash: fast beats come every 100 ms or so, and each one counts.
const SAME_TAP = 0.08
const coveredEnd = beat => beat.t + (beat.len ?? SAME_TAP)
const overlaps = (a, b) => a.t < coveredEnd(b) && coveredEnd(a) > b.t

// `added` replace the beats they overlap, so a part can be recorded again on
// top, but never each other
export const putBeats = (beats, added) =>
  [...beats.filter(other => !added.some(beat => overlaps(other, beat))), ...added].sort(
    (a, b) => a.t - b.t
  )

// The times in `order` (as they were recorded) that belong to the same take as a
// beat at `t`: going back in the song starts another take.
export const currentTake = (order, t) => {
  let from = order.length
  let next = t
  while (from > 0 && order[from - 1] < next) next = order[--from]
  return order.slice(from)
}

// Adds a beat that was just recorded. It replaces beats of earlier takes; one of
// its own take at most gets shorter, however fast they follow each other.
export const recordBeat = (beats, beat, order) => {
  const take = new Set(currentTake(order, beat.t))
  const own = beats
    .filter(other => take.has(other.t))
    .map(other =>
      other.len && other.t + other.len > beat.t ? { ...other, len: round(beat.t - other.t) } : other
    )
  const earlier = beats.filter(other => !take.has(other.t))
  return [...putBeats(earlier, [beat]), ...own].sort((a, b) => a.t - b.t)
}

// The beat of a key held from `start` to `end` (song time)
export const heldBeat = (start, end) => {
  const held = end - start
  return { t: round(start), color: null, len: held >= TAP_SECONDS ? round(held) : null }
}

// Where the section before a pause ends and the next one starts. When the pause
// is too short for both margins they share it, and touch.
export const shareRoom = (from, to, { before, after }) => {
  const room = Math.max(0, to - from)
  const wanted = before + after
  if (room >= wanted) return [from + after, to - before]
  const border = from + (room * after) / wanted
  return [border, border]
}

// How far from its beats a fitted section starts and ends
export const FIT_MARGIN = 0.1

// The start and end of a section without the empty parts around its beats. It only
// gets shorter; null if there is nothing to cut.
export const fitSection = ({ start, end, beats }) => {
  if (!beats.length || !Number.isFinite(end)) return null
  const last = beatEnd(beats, beats.length - 1, end)
  const fitted = {
    start: round(Math.max(start, beats[0].t - FIT_MARGIN)),
    end: round(Math.min(end, last + FIT_MARGIN)),
  }
  return fitted.start > start || fitted.end < end ? fitted : null
}

// Cuts the recorded beats where there are more than `gap` seconds between the
// end of one and the start of the next. Each section starts `before` seconds
// before its first beat and ends `after` seconds after its last one ends; when
// two sections don't have room for both, they share what there is and touch.
//
// They are also cut before the beats at the times in `cuts`, where the type of
// the beats changes.
//
// Beats inside an existing finished section are added to it instead (its end
// moves if they need more room), and new sections never run over existing ones.
//
// Returns { created: [{ start, end, beats }], extended: [{ index, end, beats }] },
// `index` being the section's place in `sections`.
export const groupBeats = (recorded, sections, { gap, before, after, duration, cuts = [] }) => {
  const limit = duration > 0 ? duration : Infinity
  const taken = sections
    .map((section, index) => ({ ...section, index }))
    .filter(section => Number.isFinite(section.end) && section.end > section.start)
    .sort((a, b) => a.start - b.start)

  const inside = new Map()
  const free = []
  for (const beat of [...recorded].sort((a, b) => a.t - b.t)) {
    const section = taken.find(s => beat.t >= s.start && beat.t < s.end)
    if (!section) free.push(beat)
    else inside.set(section, [...(inside.get(section) ?? []), beat])
  }

  const groups = []
  for (const beat of free) {
    const group = groups[groups.length - 1]
    const last = group?.[group.length - 1]
    const separated =
      !last ||
      beat.t - recordedEnd(last) > gap + EPSILON ||
      cuts.includes(beat.t) ||
      taken.some(s => s.start >= last.t && s.start < beat.t)
    if (separated) groups.push([beat])
    else group.push(beat)
  }

  const extended = [...inside].map(([section, beats]) => {
    const next = Math.min(limit, ...taken.filter(s => s.start >= section.end).map(s => s.start))
    const nextBeat = Math.min(Infinity, ...free.filter(b => b.t >= section.end).map(b => b.t))
    const wanted = recordedEnd(beats[beats.length - 1])
    // only a beat that sticks out needs a later end
    const end = wanted > section.end ? Math.min(wanted + after, next, nextBeat) : section.end
    return {
      index: section.index,
      end: round(Math.max(section.end, end)),
      beats: putBeats(section.beats, beats),
    }
  })
  const endOf = section => extended.find(e => e.index === section.index)?.end ?? section.end

  const created = groups.map((beats, i) => {
    const first = beats[0].t
    const last = recordedEnd(beats[beats.length - 1])
    const previous = groups[i - 1]
    const next = groups[i + 1]
    const margins = { before, after }
    // a flash may last longer than the time to the next fast beat
    let start = previous
      ? Math.min(first, shareRoom(recordedEnd(previous[previous.length - 1]), first, margins)[1])
      : Math.max(0, first - before)
    let end = Math.min(limit, last + after)
    if (next) end = Math.min(shareRoom(last, next[0].t, margins)[0], next[0].t)
    for (const section of taken) {
      if (section.start <= first) start = Math.max(start, Math.min(first, endOf(section)))
      else end = Math.min(end, section.start)
    }
    return { start: round(start), end: round(end), beats }
  })

  return { created, extended }
}
