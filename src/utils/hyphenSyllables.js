import { fitSyllables } from './wordSyllables.js'

// Before words could have syllables, they were written as words that end in "-":
// "sa-", "te-", "llites". This makes them one word with syllables: "satellites".

const CUT = /[\p{L}\p{N}]-$/u
const STARTS = /^[\p{L}\p{N}]/u
const SOUNDS = /^(?:[uw]?o+h*|[uw]*oah|u+h+|a+h*|e+h*|h[ue]h|hey|ye+a+h|ching)$/

// Whether the "-" is how it's written, not only a cut: "oh-oh", "to-to-todo", "ka-ching", "B-I-G"
const isWritten = texts => {
  const plain = texts.map(text => (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(''))
  const [first, ...rest] = plain
  return (
    rest.every(text => SOUNDS.test(text)) ||
    (plain.slice(0, -1).every(text => text === first) && plain.at(-1).startsWith(first)) ||
    plain.slice(0, -1).some(text => /^[b-df-hj-np-tv-xz]+$/.test(text))
  )
}

// The line with those words joined, or the same line if it has none. `keep` leaves every "-".
export const joinHyphens = (line, { keep = false } = {}) => {
  const words = Array.isArray(line?.words) ? line.words : []
  if (!words.some(word => CUT.test(word?.text ?? ''))) return line
  if (words.map(word => word?.text ?? '').join('').trim() !== (line.text ?? '').trim()) return line

  const out = []
  for (let i = 0; i < words.length; i++) {
    let to = i
    while (CUT.test(words[to].text ?? '') && STARTS.test(words[to + 1]?.text ?? '')) to++
    const group = words.slice(i, to + 1)
    const last = group.at(-1)
    const end = last.end_ms ?? words[to + 1]?.start_ms ?? line.end_ms
    if (group.length < 2 || !group.every(word => Number.isFinite(word.start_ms))) {
      out.push(words[i])
      continue
    }
    const texts = group.map(word => word.text)
    const cut =
      keep || isWritten(texts)
        ? texts
        : texts.map((text, n) => (n < texts.length - 1 ? text.slice(0, -1) : text))
    const joined = fitSyllables({
      text: cut.join(''),
      start_ms: group[0].start_ms,
      ...(Number.isFinite(last.end_ms) ? { end_ms: last.end_ms } : {}),
      syllables: group.map((word, n) => ({
        text: cut[n],
        start_ms: word.start_ms,
        end_ms: group[n + 1]?.start_ms ?? end,
      })),
    })
    if (!joined.syllables) {
      out.push(words[i])
      continue
    }
    out.push(joined)
    i = to
  }
  if (out.length === words.length) return line

  const whole = out.map(word => word.text).join('')
  const [space] = line.text.match(/^\s*/)
  const text = space + whole.trim() + (line.text.trim() ? line.text.match(/\s*$/)[0] : '')
  return { ...line, text, words: out }
}
