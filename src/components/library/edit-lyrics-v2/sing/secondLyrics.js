// The sung lyrics: the times found in the takes, kept apart from the song's own lyrics to be
// compared with them. Each one: { text, was, start, end, words, by, sure, other }, in seconds;
// `was` is where the song's line started when it was sung.

const MOVED = 0.5 // seconds; a line with another text, but this close, is the same one corrected

const far = (line, sung) =>
  Math.min(Math.abs(line.start_ms / 1000 - sung.was), Math.abs(line.start_ms / 1000 - sung.start))

// Which sung line goes with each of the song's lines: Map of line id → index in `sung`.
// A chorus has the same text every time: the closest ones go together.
export const pairSung = (lines, sung) => {
  const pairs = []
  const texts = lines.filter(line => line.text?.trim())
  sung.forEach((entry, i) => {
    for (const line of texts) {
      const away = Number.isFinite(line.start_ms) ? far(line, entry) : 1e6
      const same = line.text.trim() === entry.text.trim()
      if (same || away < MOVED) pairs.push({ id: line.id, i, rank: same ? 0 : 1, away })
    }
  })
  pairs.sort((a, b) => a.rank - b.rank || a.away - b.away)
  const out = new Map()
  const used = new Set()
  for (const { id, i } of pairs) {
    if (out.has(id) || used.has(i)) continue
    out.set(id, i)
    used.add(i)
  }
  return out
}

// The ones of a new take, instead of what there was of the same lines
export const mergeSung = (lines, sung, fresh) => {
  const [old, now] = [pairSung(lines, sung), pairSung(lines, fresh)]
  const replaced = new Set([...now.keys()].map(id => old.get(id)))
  return [...sung.filter((_, i) => !replaced.has(i)), ...fresh].sort((a, b) => a.start - b.start)
}

// The rows to compare: [{ line, sung, index, by }]; `by`: how many seconds later it was sung.
// `line` is null for a sung one whose line isn't in the lyrics anymore.
export const compareRows = (lines, sung, shift = 0) => {
  const pairs = pairSung(lines, sung)
  const rows = lines
    .filter(line => line.text?.trim())
    .map(line => {
      const index = pairs.get(line.id) ?? null
      const entry = index === null ? null : sung[index]
      const by =
        entry && Number.isFinite(line.start_ms) ? entry.start + shift - line.start_ms / 1000 : null
      return { line, sung: entry, index, by }
    })
  const paired = new Set(pairs.values())
  sung.forEach((entry, index) => {
    if (paired.has(index)) return
    const at = rows.findIndex(row => (row.line?.start_ms ?? 0) / 1000 > entry.start)
    rows.splice(at < 0 ? rows.length : at, 0, { line: null, sung: entry, index, by: null })
  })
  return rows
}
