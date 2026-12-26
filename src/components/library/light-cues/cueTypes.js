// Section types of the light-cue editor: where the beats come from.
// `stem` is the Demucs stem the wand listens to (null = the full song);
// `hz` is the spectrogram range that shows that kind of beat best.
export const CUE_TYPES = {
  kick: { label: 'Kick', icon: '🦶', stem: 'drums', color: 'bg-red-500', hz: [30, 1000] },
  drums: { label: 'Drums', icon: '🥁', stem: 'drums', color: 'bg-orange-500', hz: [30, 12000] },
  bass: { label: 'Bass', icon: '🎸', stem: 'bass', color: 'bg-purple-500', hz: [30, 1000] },
  vocals: { label: 'Vocals', icon: '🎤', stem: 'vocals', color: 'bg-sky-500', hz: [50, 8000] },
  other: { label: 'Other', icon: '🎹', stem: 'other', color: 'bg-emerald-500', hz: [50, 8000] },
  mix: { label: 'Song (low end)', icon: '🎵', stem: null, color: 'bg-yellow-500', hz: [30, 1000] },
  // not known (yet): beats marked by hand. 'manual' is its name in the files
  manual: {
    label: 'Undefined',
    title: 'Undefined: guessed when there are stems',
    icon: '❔',
    stem: undefined,
    color: 'bg-neutral-500',
    hz: [50, 8000],
  },
  // no sound and no beats: the lamps are off from its start to its end
  blackout: {
    label: 'Blackout',
    title: 'Blackout: the lamps are off for the whole section',
    icon: '⬛',
    iconClass: 'rounded-sm ring-1 ring-neutral-400', // black on the dark theme
    stem: undefined,
    color: 'bg-black ring-1 ring-inset ring-neutral-400',
    hz: [50, 8000],
  },
}

export const CUE_TYPE_KEYS = Object.keys(CUE_TYPES)

export const cueType = key => CUE_TYPES[key] ?? CUE_TYPES.manual
export const isBlackout = section => section?.source === 'blackout'

// Stems that can be heard (CueStemButtons.vue), in this order
export const STEM_ICONS = {
  song: '🎵',
  drums: '🥁',
  bass: '🎸',
  vocals: '🎤',
  other: '🎹',
  instrumental: '🎼',
}
export const STEM_LABELS = {
  drums: 'Drums',
  bass: 'Bass',
  vocals: 'Vocals',
  other: 'Other',
  instrumental: 'Instrumental',
}

export const formatCueTime = seconds => {
  if (!Number.isFinite(seconds)) return '--:--.--'
  const s = Math.max(0, seconds)
  const m = Math.floor(s / 60)
  return `${String(m).padStart(2, '0')}:${(s - m * 60).toFixed(2).padStart(5, '0')}`
}

// A beat is { t, color, len }: len (seconds) is how long the lamps stay at full
// brightness before fading; null = a short flash, see beatLength. Blocks always
// leave BEAT_GAP before the next beat.
export const DEFAULT_BEAT_LENGTH = 0.15
// between fast beats the lamps need time to go dark, or they don't strobe
const FLASH_SHARE = 0.65
export const BEAT_GAP = 0.03
export const MIN_BEAT_LENGTH = 0.03

// Seconds a beat is lit. HyperHDR only gives a beat without a length an instant
// that is hard to see, so what is sent and saved is always this.
export const beatLength = (beats, index) => {
  const { t, len } = beats[index]
  if (len) return len
  const room = index + 1 < beats.length ? beats[index + 1].t - t : Infinity
  return Math.round(Math.min(DEFAULT_BEAT_LENGTH, room * FLASH_SHARE) * 1000) / 1000
}

// where a beat's block ends
export const beatEnd = (beats, index, sectionEnd) => {
  const beat = beats[index]
  const next = index + 1 < beats.length ? beats[index + 1].t - BEAT_GAP : Infinity
  const end = beat.t + beatLength(beats, index)
  return Math.max(beat.t, Math.min(end, next, Number.isFinite(sectionEnd) ? sectionEnd : Infinity))
}
