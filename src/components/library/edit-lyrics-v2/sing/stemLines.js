// Timing one line by the song's own voice (its vocal stem), as if it was a take.

const AROUND = 1 // seconds a line may be away from its time
const MARGIN = 0.3 // seconds into the lines beside it, whose times may be wrong too

// Where to look for a line, in seconds: { text, start, from, to }. Up to the lines beside it, so
// that the end of the last one or the start of the next isn't taken for this one.
export const lookAround = (line, lines) => {
  const start = line.start_ms / 1000
  const end = Math.max(start + 0.5, (line.end_ms ?? line.start_ms + 3000) / 1000)
  const others = lines
    .filter(l => l.id !== line.id && l.text?.trim() && Number.isFinite(l.start_ms))
    .sort((a, b) => a.start_ms - b.start_ms)
  const before = others.findLast(l => l.start_ms / 1000 < start - MARGIN)
  const after = others.find(l => l.start_ms / 1000 > start + MARGIN)
  let [from, to] = [start - AROUND, end + AROUND]
  if (before) from = Math.max(from, Math.min((before.end_ms ?? 0) / 1000, start) - MARGIN)
  if (after) to = Math.min(to, Math.max(after.start_ms / 1000, end) + MARGIN)
  return { text: line.text, start, from: Math.max(0, from), to }
}
