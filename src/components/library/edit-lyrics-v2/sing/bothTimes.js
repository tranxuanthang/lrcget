// The times of a take that was sung and tapped at once: each one checks the other.

export const UNCLEAR = 0.2 // of the voice; under this it hardly sounded like the words
export const UNEVEN = 0.6 // of the taps; under this the line may be another one
const AGREE = 0.3 // seconds between the two starts of a line
const NEAR = 0.6 // seconds; more than this is not a late finger, but another line
const ENOUGH = 3 // lines to know how late the finger is

// How many seconds the taps are behind the voice's times, or null if too few lines tell it
export const tapsBehind = (voice, tapped) => {
  const late = voice
    .map((time, i) =>
      time && tapped[i] && time.clear >= UNCLEAR ? tapped[i].start - time.start : NaN
    )
    .filter(by => Math.abs(by) < NEAR)
    .sort((a, b) => a - b)
  return late.length < ENOUGH ? null : late[late.length >> 1]
}

export const earlier = (time, by) =>
  time && {
    ...time,
    start: Math.max(0, time.start - by),
    end: time.end - by,
    words: time.words.map(([a, b]) => [Math.max(0, a - by), b - by]),
    ...(time.syllables && {
      syllables: time.syllables.map(
        parts => parts && parts.map(([text, at]) => [text, Math.max(0, at - by)])
      ),
    }),
  }

// The tapped syllables in the words the voice timed: null in a word where they don't fit
const inWords = (syllables, { start, words }) =>
  syllables?.length === words.length
    ? syllables.map((parts, i) => {
        if (!parts) return null
        const [from, to] = [
          i ? words[i][0] : start,
          Math.min(words[i][1], words[i + 1]?.[0] ?? Infinity),
        ]
        const inside = parts.map(([text, at], j) => [text, j ? at : from])
        return inside.every(([, at], j) => !j || (at > inside[j - 1][1] && at < to)) ? inside : null
      })
    : null

// Both with their delay already taken off. For each line, null or its time with `by`: 'both',
// 'voice' or 'taps'; `sure`; and `other`, the start the other one gave if they don't agree.
export const joinTimes = (voice, tapped) =>
  voice.map((sung, i) => {
    const taps = tapped[i]
    const clear = sung?.clear >= UNCLEAR
    const even = taps?.clear >= UNEVEN
    if (!sung && !taps) return null
    if (!taps) return { ...sung, by: 'voice', sure: clear }
    if (!sung) return { ...taps, by: 'taps', sure: even }
    // the voice is the more exact one of the two
    if (Math.abs(sung.start - taps.start) <= AGREE)
      return { ...sung, by: 'both', sure: true, syllables: inWords(taps.syllables, sung) }
    if (even && !clear) return { ...taps, by: 'taps', sure: true, other: sung.start }
    return { ...sung, by: 'voice', sure: clear && !even, other: taps.start }
  })
