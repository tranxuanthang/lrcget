// The part of the song that MVAA's party mix uses (`get_cue_marks`): whole from
// `full` to `ends`. Between `from` and `full`, and `ends` and `to`, is the most a
// transition can light; the lamps never follow this song outside of `from`-`to`.

/** What the mix does with the song at `t`: 'unused', 'fade' or 'full'. No marks: 'full'. */
export const partAt = (marks, t) => {
  if (!marks) return 'full'
  if (t < marks.from || t >= marks.to) return 'unused'
  return t < marks.full || t >= marks.ends ? 'fade' : 'full'
}

/** The parts that aren't whole in the mix: [{ kind, start, end }], in order. */
export const markedParts = (marks, duration) => {
  if (!marks) return []
  return [
    { kind: 'unused', start: 0, end: marks.from },
    { kind: 'fade', start: marks.from, end: marks.full },
    { kind: 'fade', start: marks.ends, end: marks.to },
    { kind: 'unused', start: marks.to, end: duration },
  ].filter(({ start, end }) => end - start > 0.01)
}

/** Is all of the section outside of what the mix uses? */
export const isUnused = (marks, { start, end }) =>
  Boolean(marks) && (start >= marks.to || (Number.isFinite(end) && end <= marks.from))
