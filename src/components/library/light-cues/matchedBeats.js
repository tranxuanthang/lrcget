// What `match_cue_beats` found in the stems, applied to the editor's sections.

import { recordedEnd, shareRoom } from './recordedBeats.js'

// Hits of several instruments often fall together, so another type is only
// suggested when the section's own one fits less than this much of it. A kick
// is also part of the drums: those two need more to be told apart.
const WORSE = 0.9
const WORSE_DRUMS = 0.4
const isDrums = source => source === 'kick' || source === 'drums'

const round = t => Math.round(t * 1000) / 1000

// The type to suggest for a section of type `source`, or null
export const suggestedType = (source, suggestions) => {
  const best = suggestions?.[0]
  if (!best || best.source === source || source === 'blackout') return null
  if (source === 'manual') return best.source
  const own = suggestions.find(s => s.source === source)?.score ?? 0
  const worse = isDrums(source) && isDrums(best.source) ? WORSE_DRUMS : WORSE
  return own < best.score * worse ? best.source : null
}

// The parts of a section that mixes types, cut before the beats at the indices
// `cuts`: [{ start, end, beats }]. The outer edges stay.
export const splitAtCuts = (section, cuts, margins) => {
  const edges = [0, ...cuts, section.beats.length]
  const parts = edges.slice(1).map((to, i) => ({ beats: section.beats.slice(edges[i], to) }))
  parts[0].start = section.start
  parts[parts.length - 1].end = section.end
  for (let i = 1; i < parts.length; i++) {
    const last = parts[i - 1].beats[parts[i - 1].beats.length - 1]
    const [end, start] = shareRoom(recordedEnd(last), parts[i].beats[0].t, margins)
    parts[i - 1].end = round(Math.min(end, parts[i].beats[0].t))
    parts[i].start = round(Math.min(start, parts[i].beats[0].t))
  }
  return parts
}

// What an alignment depends on: with another type or other beats, the section
// has to be aligned again
export const alignmentKey = ({ source, beats }) =>
  [source, ...beats.map(b => round(b.t).toFixed(3))].join(' ')

// Moves the beats of a section to `times` (one per beat). `only` picks the
// beats that may move. The section grows if a beat ends up outside, up to the
// neighbouring sections (`min`, `max`); a beat that doesn't fit there stays.
export const alignSection = (section, times, { min = 0, max = Infinity, only = () => true }) => {
  let { start, end } = section
  let moved = 0
  const beats = section.beats
    .map((beat, i) => {
      const t = round(times[i])
      if (!only(beat) || t === beat.t || t < min || t + 0.02 > max) return beat
      moved += 1
      start = Math.min(start, t)
      if (Number.isFinite(end)) end = Math.max(end, round(t + 0.02))
      return { ...beat, t }
    })
    .sort((a, b) => a.t - b.t)
  return { start, end, beats, moved }
}
