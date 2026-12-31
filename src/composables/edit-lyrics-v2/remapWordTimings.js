// Carry word timings over to an edited line text instead of discarding them.
//
// The old word text and the new text are diffed character by character. Every
// new character is assigned to an old word: kept characters keep their word,
// inserted characters join a neighbouring word. Then:
// - a typo fix stays inside its word, so the word keeps its time;
// - a space or dash inserted inside a word splits it, and the word's time is
//   divided between the pieces by letter count;
// - deleting the space (or dash) after a word joins it with the next one, and
//   the joined word spans both times;
// - a fully deleted word in the middle gives its time to the next word; a
//   deleted first or last word moves the line start or end instead.
// Words keep their stored format: `end_ms` is written only where the old
// word had one, otherwise the end stays implicit (next start / line end).

const MAX_DIFF_CELLS = 250_000

const isSeparatorChar = char => /\s/.test(char) || char === '-'

// LCS-based alignment. Returns, for each new character, the index of the old
// character it matches, or -1 when it was inserted.
const alignCharacters = (oldChars, newChars) => {
  const n = oldChars.length
  const m = newChars.length
  if ((n + 1) * (m + 1) > MAX_DIFF_CELLS) {
    return null
  }

  const width = m + 1
  const table = new Uint16Array((n + 1) * width)
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i * width + j] =
        oldChars[i] === newChars[j]
          ? table[(i + 1) * width + j + 1] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1])
    }
  }

  const matches = new Array(m).fill(-1)
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (oldChars[i] === newChars[j]) {
      matches[j] = i
      i++
      j++
    } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
      i++
    } else {
      j++
    }
  }

  return matches
}

const fillWordTimes = (words, lineEndMs) => {
  const timed = []
  for (let index = 0; index < words.length; index++) {
    const word = words[index]
    if (!Number.isFinite(word?.start_ms)) {
      return null
    }

    let endMs = word.end_ms
    if (!Number.isFinite(endMs)) {
      endMs = Number.isFinite(words[index + 1]?.start_ms) ? words[index + 1].start_ms : lineEndMs
    }
    if (!Number.isFinite(endMs)) {
      return null
    }

    timed.push({
      text: typeof word.text === 'string' ? word.text : '',
      start_ms: word.start_ms,
      end_ms: endMs,
      hasEnd: Number.isFinite(word.end_ms),
    })
  }
  return timed
}

// Split a group at separators that were introduced by the edit, giving each
// piece a share of the group's time proportional to its letters.
const splitGroup = group => {
  const pieces = []
  let current = null

  for (let index = 0; index < group.chars.length; index++) {
    const char = group.chars[index]
    const previous = group.chars[index - 1]
    const startsPiece =
      current !== null &&
      isSeparatorChar(previous) &&
      !isSeparatorChar(char) &&
      (group.inserted[index - 1] || group.inserted[index])

    if (current === null || startsPiece) {
      current = { text: '', letters: 0 }
      pieces.push(current)
    }

    current.text += char
    if (!isSeparatorChar(char)) {
      current.letters++
    }
  }

  const withEnd = (word, endMs) => (group.hasEnd ? { ...word, end_ms: endMs } : word)

  if (pieces.length <= 1) {
    return [withEnd({ text: pieces[0]?.text ?? '', start_ms: group.start_ms }, group.end_ms)]
  }

  const totalLetters = pieces.reduce((sum, piece) => sum + Math.max(1, piece.letters), 0)
  const duration = group.end_ms - group.start_ms
  let consumed = 0
  let startMs = group.start_ms

  return pieces.map((piece, index) => {
    consumed += Math.max(1, piece.letters)
    const endMs =
      index === pieces.length - 1
        ? group.end_ms
        : Math.round(group.start_ms + (duration * consumed) / totalLetters)
    const word = { text: piece.text, start_ms: startMs }
    startMs = endMs
    return index === pieces.length - 1 ? withEnd(word, endMs) : word
  })
}

/**
 * @returns {{ words: Array, startMs: number|null, endMs: number|null } | null}
 *   null when the timings cannot be carried over (caller should clear them).
 *   startMs / endMs are set only when the first / last word was removed.
 */
export const remapWordTimings = (line, newText) => {
  const words = Array.isArray(line?.words) ? line.words : []
  if (words.length === 0 || typeof newText !== 'string' || newText.trim().length === 0) {
    return null
  }

  const timed = fillWordTimes(words, line?.end_ms)
  if (!timed) {
    return null
  }

  const oldChars = []
  const oldWordOf = []
  timed.forEach((word, wordIndex) => {
    for (const char of Array.from(word.text)) {
      oldChars.push(char)
      oldWordOf.push(wordIndex)
    }
  })

  const newChars = Array.from(newText)
  const matches = alignCharacters(oldChars, newChars)
  if (!matches) {
    return null
  }

  // Assign each new character to an old word.
  const owner = matches.map(oldIndex => (oldIndex >= 0 ? oldWordOf[oldIndex] : -1))
  let index = 0
  while (index < newChars.length) {
    if (owner[index] !== -1) {
      index++
      continue
    }

    let runEnd = index
    while (runEnd < newChars.length && owner[runEnd] === -1) {
      runEnd++
    }

    const previousOwner = index > 0 ? owner[index - 1] : -1
    const nextOwner = runEnd < newChars.length ? owner[runEnd] : -1
    const atWordStart = index === 0 || isSeparatorChar(newChars[index - 1])
    const runAbutsNext = !isSeparatorChar(newChars[runEnd - 1])
    const target =
      previousOwner === -1 || (atWordStart && runAbutsNext && nextOwner !== -1)
        ? nextOwner
        : previousOwner
    if (target === -1) {
      return null
    }

    for (let fill = index; fill < runEnd; fill++) {
      owner[fill] = target
    }
    index = runEnd
  }

  // Old words whose trailing separator was deleted join the next word.
  const keptSeparators = new Set()
  matches.forEach(oldIndex => {
    if (oldIndex >= 0 && isSeparatorChar(oldChars[oldIndex])) {
      keptSeparators.add(oldIndex)
    }
  })
  const mergeTarget = timed.map((_, wordIndex) => wordIndex)
  let oldOffset = 0
  timed.forEach((word, wordIndex) => {
    const chars = Array.from(word.text)
    const trailing = []
    for (let charIndex = chars.length - 1; charIndex >= 0 && isSeparatorChar(chars[charIndex]); charIndex--) {
      trailing.push(oldOffset + charIndex)
    }
    const hadNonSeparator = trailing.length < chars.length
    if (hadNonSeparator && trailing.length > 0 && trailing.every(position => !keptSeparators.has(position))) {
      mergeTarget[wordIndex] = -1
    }
    oldOffset += chars.length
  })
  // Resolve chains so a merged word points at the first word of its run.
  const groupOf = timed.map(() => 0)
  timed.forEach((_, wordIndex) => {
    groupOf[wordIndex] = wordIndex > 0 && mergeTarget[wordIndex - 1] === -1 ? groupOf[wordIndex - 1] : wordIndex
  })

  // Build groups in new-text order.
  const groups = []
  newChars.forEach((char, charIndex) => {
    const groupId = groupOf[owner[charIndex]]
    let group = groups.at(-1)
    if (!group || group.id !== groupId) {
      group = { id: groupId, chars: [], inserted: [], members: new Set() }
      groups.push(group)
    }
    group.chars.push(char)
    group.inserted.push(matches[charIndex] < 0)
    group.members.add(owner[charIndex])
  })

  // A removed word between kept words hands its time to the next kept word.
  const usedWords = new Set(owner)
  const firstKept = Math.min(...usedWords)
  const lastKept = Math.max(...usedWords)
  const groupByMember = new Map()
  groups.forEach(group => group.members.forEach(member => groupByMember.set(member, group)))
  for (let wordIndex = lastKept - 1; wordIndex > firstKept; wordIndex--) {
    if (!usedWords.has(wordIndex)) {
      const nextGroup = groupByMember.get(wordIndex + 1)
      nextGroup.members.add(wordIndex)
      groupByMember.set(wordIndex, nextGroup)
    }
  }

  for (const group of groups) {
    const members = [...group.members]
    const lastMember = Math.max(...members)
    group.start_ms = Math.min(...members.map(member => timed[member].start_ms))
    group.end_ms = timed[lastMember].end_ms
    group.hasEnd = timed[lastMember].hasEnd
  }

  const nextWords = groups.flatMap(splitGroup)
  if (nextWords.map(word => word.text).join('') !== newText) {
    return null
  }

  const firstRemoved = firstKept > 0
  const lastRemoved = lastKept < timed.length - 1

  // The words that didn't change keep their syllables
  const syllablesOf = word =>
    words.find(old => old.start_ms === word.start_ms && old.text?.trim() === word.text.trim())
      ?.syllables

  return {
    words: nextWords.map(word =>
      syllablesOf(word) ? { ...word, syllables: syllablesOf(word) } : word
    ),
    startMs: firstRemoved ? nextWords[0].start_ms : null,
    endMs: lastRemoved ? groups.at(-1).end_ms : null,
  }
}
