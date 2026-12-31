// Which syllable is being tapped, while tapping. Only for the screen: the times come later from
// all the taps together (tappedLines.js), which knows more.

const TOGETHER = [0.3, 0.2] // seconds, or of the first one, that two lines may overlap and still be sung by one
const SAME_VOICE = 0.3 // seconds the next line of the same voice is preferred by
const SOON = 0.6 // seconds before a line that its first tap may come, if the line before is complete
const EARLY = 0.25 // and if it isn't

const next = (state, t, lines, since) => {
  const at = state ? lines.findIndex(line => line.id === state.id) : -1
  const now = lines[at]
  const over = now && now.end - Math.max(TOGETHER[0], TOGETHER[1] * (now.end - now.start))
  let best = null
  let least = Infinity
  for (const line of lines) {
    if (now ? line.start <= now.start || line.start < over : line.start < since) continue
    const away = Math.abs(line.start - t) - (now && line.voice === now.voice ? SAME_VOICE : 0)
    if (away < least) [best, least] = [line, away]
  }
  return best
}

// lines: [{ id, start, end, voice, least, most }] in seconds; least and most are its taps, as in
// `countLine`. state: what the tap before gave, or null for the first one, which is of a line from
// `since` on. Returns { id, count, t, usual, off }; `off`: how many taps too few (under 0) or too
// many the line before had.
export const followTap = (state, t, lines, since = 0) => {
  const coming = next(state, t, lines, since)
  const now = state && lines.find(line => line.id === state.id)
  if (!now) return coming && { id: coming.id, count: 1, t, usual: 0.3, off: 0 }
  const gap = t - state.t
  const usual = gap < 1 ? state.usual * 0.7 + gap * 0.3 : state.usual
  const due = coming && t >= coming.start - EARLY
  const paused = gap > 1.4 * state.usual
  const leaves =
    coming &&
    (state.count >= now.most
      ? gap > 0.6 * state.usual && (coming.start - t < SOON || state.count > now.most)
      : due && (state.count >= now.least || paused || t > coming.start + 0.4))
  if (!leaves) return { ...state, count: state.count + 1, t, usual }
  const off = Math.min(0, state.count - now.least) || Math.max(0, state.count - now.most)
  return { id: coming.id, count: 1, t, usual, off }
}
