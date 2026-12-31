// The syllables of a word: `syllables: [{ text, start_ms, end_ms }]` in it, one after another.
// Only words with more than one have them, and only when each one was timed.

export const moveSyllables = (word, by) =>
  word.syllables && {
    syllables: word.syllables.map(one => ({
      ...one,
      start_ms: one.start_ms + by,
      end_ms: one.end_ms + by,
    })),
  }

// The word with its syllables as they should be after it was edited: its first one starts and
// its last one ends with it. The ones inside move with the word, stay if only an end of it
// changed, or are shared out again if they don't fit. Without them if its text is another one.
export const fitSyllables = word => {
  const { syllables, ...rest } = word
  if (!Array.isArray(syllables) || syllables.length < 2) return rest
  if (!syllables.every(one => typeof one?.text === 'string' && Number.isFinite(one.start_ms)))
    return rest
  const [text, joined] = [word.text ?? '', syllables.map(one => one.text).join('')]
  if (text.trim() !== joined.trim() || !Number.isFinite(word.start_ms)) return rest

  const last = syllables.length - 1
  const from = syllables[0].start_ms
  const to = syllables[last].end_ms ?? word.end_ms
  const start = Math.round(word.start_ms)
  const end = Math.round(word.end_ms ?? to)
  if (!(to > from) || end - start <= last) return rest
  const fits = starts =>
    starts.every((at, i) => at > (starts[i - 1] ?? start - 1)) && starts[last] < end
  const old = syllables.map(one => one.start_ms)
  const moved = start - from === end - to ? old.map(at => at + start - from) : old
  let starts = [start, ...moved.slice(1).map(Math.round)]
  if (!fits(starts))
    starts = old.map(at => Math.round(start + ((at - from) / (to - from)) * (end - start)))
  if (!fits(starts)) return rest
  return {
    ...rest,
    syllables: syllables.map((one, i) => ({
      text: i
        ? i === last
          ? one.text.trimEnd() + text.slice(text.trimEnd().length)
          : one.text
        : one.text.trimStart(),
      start_ms: starts[i],
      end_ms: starts[i + 1] ?? end,
    })),
  }
}

// A line's words one piece at a time, to edit syllables like words: a word without syllables is
// one piece, and a piece that continues the word before it has `inWord`.
export const toPieces = words =>
  (words ?? []).flatMap(word => {
    const { syllables, ...rest } = fitSyllables(word)
    if (!syllables) return [rest]
    const last = syllables.length - 1
    return syllables.map((one, i) => ({
      text: one.text,
      start_ms: one.start_ms,
      ...(i < last
        ? { end_ms: one.end_ms }
        : Number.isFinite(rest.end_ms)
          ? { end_ms: rest.end_ms }
          : {}),
      ...(i ? { inWord: true } : {}),
    }))
  })

// The words again. A piece ends where the next one starts, or with its line.
export const fromPieces = (pieces, lineEndMs) => {
  const words = []
  pieces.forEach(({ inWord, ...piece }, i) => {
    if (inWord && words.length) words.at(-1).push({ ...piece, next: pieces[i + 1]?.start_ms })
    else words.push([{ ...piece, next: pieces[i + 1]?.start_ms }])
  })
  return words.map(group => {
    const [{ next: _next, ...first }, last] = [group[0], group.at(-1)]
    if (group.length < 2) return first
    const { end_ms: _end, ...word } = first
    return {
      ...word,
      text: group.map(one => one.text).join(''),
      ...(Number.isFinite(last.end_ms) ? { end_ms: last.end_ms } : {}),
      syllables: group.map(one => ({
        text: one.text,
        start_ms: one.start_ms,
        end_ms: one === last ? (one.end_ms ?? one.next ?? lineEndMs) : one.next,
      })),
    }
  })
}

const NO_SPACES =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}ー]/u

// Whether a cut between these two texts is inside a word: not at a space, nor in a language
// that is written without them.
export const cutsWord = (left, right) =>
  /\S$/.test(left) && /^\S/.test(right) && !NO_SPACES.test(left.slice(-1) + right[0])

// Every piece that is a whole word with more than one syllable, divided evenly.
// `divide(text)` gives a word's syllables; `endOf(i)` when piece i ends.
export const cutPieces = (pieces, divide, endOf) =>
  pieces.flatMap((piece, i) => {
    const text = piece.text ?? ''
    if (piece.inWord || pieces[i + 1]?.inWord || /\S\s+\S/.test(text)) return [piece]
    const starts = []
    for (const one of divide(text)) {
      const at = text.indexOf(one, starts.at(-1)?.to ?? 0)
      if (at < 0) return [piece]
      starts.push({ at, to: at + one.length })
    }
    const texts = starts.map(({ at }, n) => text.slice(n ? at : 0, starts[n + 1]?.at))
    const time = endOf(i) - piece.start_ms
    if (texts.length < 2 || !(time >= texts.length)) return [piece]
    if (texts.some((one, n) => n && !cutsWord(texts[n - 1], one))) return [piece]
    const at = n => Math.round(piece.start_ms + (time * n) / texts.length)
    return texts.map((one, n) => ({
      text: one,
      start_ms: at(n),
      ...(n < texts.length - 1
        ? { end_ms: at(n + 1) }
        : Number.isFinite(piece.end_ms)
          ? { end_ms: piece.end_ms }
          : {}),
      ...(n ? { inWord: true } : {}),
    }))
  })
