// Lines timed by tapping a key once per syllable while the song plays.

const VOWELS = 'aeiouáéíóúàèìòùâêîôûäëïöüãõy'
const STRONG = 'aeoáéóàèòâêôäëöãõ'
const isVowel = c => Boolean(c) && VOWELS.includes(c)
const TOGETHER = /^(?:[bcfgp][lr]|[dt]r|ch|ll|rr|qu|gu|[sctpw]h|ck|ñ)$/

export const isSpanish = texts => {
  const words =
    texts
      .join(' ')
      .toLowerCase()
      .match(/[\p{L}']+/gu) ?? []
  const count = list => words.filter(word => list.includes(word)).length
  return (
    /[ñ¿¡]/.test(texts.join('')) ||
    count(['que', 'de', 'la', 'el', 'y', 'en', 'los', 'mi', 'es', 'un', 'por', 'se', 'te']) >
      count(['the', 'you', 'i', 'and', 'to', 'it', 'my', 'in', 'is', 'of', 'that', 'on'])
  )
}

// Where each vowel sound of a word is: [[from, to]]
const nuclei = (word, spanish) => {
  const w = word.toLowerCase()
  const out = []
  for (let i = 0; i < w.length; i++) {
    const c = w[i]
    const next = w[i + 1] ?? ''
    if (!isVowel(c)) continue
    if (c === 'u' && w[i - 1] === 'q' && isVowel(next)) continue // "que"
    if (spanish && c === 'u' && w[i - 1] === 'g' && 'eiéí'.includes(next || '-')) continue // "guitarra"
    if (c === 'y' && isVowel(next)) continue // "ya", "you"
    const last = out[out.length - 1]
    const touches = last && last[1] === i
    const before = w[i - 1]
    const apart =
      spanish &&
      ((STRONG.includes(c) && STRONG.includes(before)) ||
        c === before ||
        'íú'.includes(c) ||
        'íú'.includes(before)) &&
      !(
        ('íú'.includes(c) || 'íú'.includes(before)) &&
        !STRONG.includes(c) &&
        !STRONG.includes(before)
      )
    if (touches && !apart) last[1] = i + 1
    else out.push([i, i + 1])
  }
  if (!spanish && out.length > 1) {
    // "love", "loved"; not "little"
    const [from, to] = out[out.length - 1]
    if (
      to - from === 1 &&
      w[from] === 'e' &&
      !/[^aeiou]le$/.test(w) &&
      /e[sd]?$/.test(w) &&
      !/(?:[td]ed|[sxz]es|[cs]hes|[cg]es)$/.test(w)
    )
      out.pop()
  }
  return out
}

// "pongo" → ["pon", "go"]. A word with nothing to sing gives [].
export const syllables = (word, spanish) => {
  const other = word.match(
    /[\uAC00-\uD7A3]|[\u3040-\u30FF][ゃゅょャュョァィゥェォぁぃぅぇぉー]*|\p{Script=Han}/gu
  )
  if (other) return other
  if (!/[\p{L}\p{N}]/u.test(word)) return []
  const sounds = nuclei(word, spanish)
  const cuts = [0]
  for (let i = 1; i < sounds.length; i++) {
    const [from, to] = [sounds[i - 1][1], sounds[i][0]]
    const between = word.slice(from, to).toLowerCase()
    const keep =
      between.length <= 1
        ? 0
        : TOGETHER.test(between.slice(-2))
          ? between.length - 2
          : between.length - 1
    cuts.push(from + keep)
  }
  return cuts.map((cut, i) => word.slice(cut, cuts[i + 1]))
}

// A line's words, how many syllables come before each, and how many taps it may take: Spanish
// joins the vowels of two words ("que_el"), but not always.
export const countLine = (text, spanish) => {
  const words = (text.match(/\S+/g) ?? []).map(word => syllables(word, spanish))
  let total = 0
  const firsts = words.map(parts => {
    const first = total
    total += parts.length
    return first
  })
  // The syllables that may be sung with the one before
  const letters = (text.match(/\S+/g) ?? []).map(word =>
    (word.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join('')
  )
  const joins = spanish
    ? firsts.filter(
        (_, i) =>
          i &&
          words[i].length &&
          isVowel(letters[i].replace(/^h/, '')[0] ?? '') &&
          !/^y./.test(letters[i]) &&
          isVowel(letters[i - 1].slice(-1))
      )
    : []
  const plain = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
  const joined = spanish
    ? plain.filter(
        (word, i) =>
          i &&
          isVowel(word.replace(/^h/, '')[0] ?? '') &&
          !/^y./.test(word) &&
          isVowel(plain[i - 1].slice(-1))
      ).length
    : 0
  return { words, firsts, joins, most: total, least: Math.max(1, total - joined) }
}

const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0

const WRONG = 1 // each tap a line has more or less than its syllables
const STRAY = 1.5 // each tap that's of no line
const HELD = 0.4 // seconds; a tap this long is on purpose, and costs double to leave out
const SKIPPED = 6 // each line without taps, before others that have them
const OPTIONAL = 0.3 // the same if it overlaps another one: nobody sings both
const PAUSE = 1.2 // a long pause inside a line, or none between two
const FAR = 1.5 // at most, for a line far from where it was

// taps: [{ t, end }] in song seconds, in order. lines: [{ text, start, optional }], `start` in seconds
// or undefined; an optional line is easily left out. Returns, for each line,
// { start, end, clear, words, syllables } or null if it wasn't tapped.
export const matchTaps = (taps, lines, spanish = isSpanish(lines.map(line => line.text))) => {
  const none = lines.map(() => null)
  if (!taps.length || !lines.length) return none
  const counts = lines.map(line => countLine(line.text, spanish))
  const gaps = taps.slice(1).map((tap, i) => tap.t - taps[i].t)
  const usual = Math.max(0.08, median(gaps))
  const length = i => Math.log2(Math.max(0.02, gaps[i]) / usual) // of the gap after tap i; 0 = as usual
  // A long note is held until the next one: only the time without the key down is a pause
  const silence = i =>
    Math.min(gaps[i], Math.max(0, taps[i + 1].t - (taps[i].end ?? taps[i].t)) + usual)
  const paused = i => Math.log2(Math.max(0.02, silence(i)) / usual)
  const inside = [0] // what the pauses up to each tap cost if they are all inside lines
  gaps.forEach((_, i) => inside.push(inside[i] + PAUSE * Math.max(0, paused(i) - 0.7)))
  const border = i =>
    i <= 0 || i >= taps.length ? 0 : PAUSE * Math.max(0, 1 - Math.max(0, length(i - 1)))

  const T = taps.length
  const L = lines.length
  // best[k][t]: the first k lines are done, with the first t taps
  const best = Array.from({ length: L + 1 }, () => new Float64Array(T + 1).fill(Infinity))
  const from = Array.from({ length: L + 1 }, () => new Int32Array(T + 1).fill(-1)) // -2: line skipped, -3: tap left out
  const skip = lines.map(line => (line.optional ? OPTIONAL : SKIPPED))
  best[0][0] = 0
  for (let k = 1; k <= L; k++) best[k][0] = best[k - 1][0] + skip[k - 1]
  for (let k = 0; k <= L; k++) {
    if (k > 0) {
      const { least, most } = counts[k - 1]
      const old = lines[k - 1].start
      for (let t = 1; t <= T; t++) {
        const skipped = best[k - 1][t] + skip[k - 1]
        if (skipped < best[k][t]) {
          best[k][t] = skipped
          from[k][t] = -2
        }
        if (!most) continue
        for (let n = 1; n <= Math.min(t, most * 2 + 2); n++) {
          const a = t - n
          if (best[k - 1][a] === Infinity) continue
          const wrong = WRONG * Math.max(0, least - n, n - most)
          const far = Number.isFinite(old) ? Math.min(FAR, Math.abs(taps[a].t - old) * 0.5) : 0
          const cost = best[k - 1][a] + wrong + inside[t - 1] - inside[a] + border(a) + far
          if (cost < best[k][t]) {
            best[k][t] = cost
            from[k][t] = a
          }
        }
      }
    }
    for (let t = 1; t <= T; t++) {
      const cost = best[k][t - 1] + STRAY * (taps[t - 1].end - taps[t - 1].t >= HELD ? 2 : 1)
      if (cost < best[k][t]) {
        best[k][t] = cost
        from[k][t] = -3
      }
    }
  }
  let k = 0
  for (let i = 1; i <= L; i++) if (best[i][T] < best[k][T]) k = i // and stop after any
  let t = T
  const out = none
  while (k > 0 && t > 0) {
    const a = from[k][t]
    if (a === -3) t--
    else if (a === -2) k--
    else {
      out[k - 1] = timesOf(taps.slice(a, t), counts[k - 1], taps[t], usual)
      t = a
      k--
    }
  }
  return out
}

// When each syllable starts, if the taps tell: one for each, or for each two that may be joined
const eachSyllable = (own, { joins, least, most }, end) => {
  const all = own.length === most
  if (!all && !(own.length === least && joins.length === most - least)) return null
  const shared = all ? [] : joins
  const groups = [] // of the syllables of each tap
  for (let n = 0; n < most; n++)
    shared.includes(n) ? groups[groups.length - 1].push(n) : groups.push([n])
  return groups.flatMap((group, i) => {
    const lasts = (own[i + 1]?.t ?? end) - own[i].t
    return group.map((_, j) => own[i].t + (lasts * j) / group.length)
  })
}

const timesOf = (own, count, next, usual) => {
  const { words, firsts, least, most } = count
  const last = own[own.length - 1]
  const held = last.end - last.t > 0.2 ? last.end : last.t + Math.max(0.3, usual * 1.3)
  const end = Math.min(held, next?.t ?? Infinity)
  // with a tap more or less, nobody knows which one: they are shared out
  const at = n => {
    const x = most > 1 ? (n * (own.length - 1)) / (most - 1) : 0
    const i = Math.min(own.length - 1, Math.floor(x + 1e-6))
    return own[i].t + (x - i > 1e-6 && own[i + 1] ? (own[i + 1].t - own[i].t) * (x - i) : 0)
  }
  const each = eachSyllable(own, count, end)
  const starts = words.map((_, i) => {
    const n = Math.min(firsts[i], most - 1)
    return each ? each[n] : at(n)
  })
  return {
    start: own[0].t,
    end,
    clear: Math.max(
      0,
      1 - Math.max(0, least - own.length, own.length - most) / Math.max(2, most / 2)
    ),
    words: starts.map((start, i) => [start, starts[i + 1] ?? end]),
    // [[text, start]] of each word with more than one, or null
    syllables: words.map((parts, i) =>
      each && parts.length > 1 ? parts.map((text, j) => [text, each[firsts[i] + j]]) : null
    ),
  }
}
