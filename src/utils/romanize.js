// Latin readings for Japanese, Korean, Chinese, Thai, Bengali and Hindi lyrics.
//
// Text is cut into runs of one script, and each run into units (a morpheme, a
// character or a word) that remember their position. A line label joins every
// unit; a word label picks the units inside that word, so a kanji word is read
// in the context of its whole line.
import { romanize as romanizeHangul } from 'es-hangul'
import { readMorphemes } from '@/utils/japanese-words.js'
import { HAN, HANGUL, KANA, isJapaneseText, resolveHanLanguage } from '@/utils/lyrics-language.js'
import { segmentWords } from '@/utils/segment-words.js'

const ROMANIZABLE_PATTERN = new RegExp(
  `[${KANA}${HANGUL}${HAN}\\u0E00-\\u0E7F\\u0980-\\u09FF\\u0900-\\u097F]`,
  'u'
)

const runPattern = hanLanguage => {
  const han = language => (hanLanguage === language ? HAN : '')
  return new RegExp(
    [
      `(?<ja>[${KANA}${han('ja')}]+)`,
      `(?<ko>[${HANGUL}${han('ko')}]+)`,
      ...(hanLanguage === 'zh' ? [`(?<zh>${HAN}+)`] : []),
      '(?<th>[\\u0E00-\\u0E7F]+)',
      '(?<bn>[\\u0980-\\u09FF]+)',
      '(?<hi>[\\u0900-\\u097F]+)',
    ].join('|'),
    'gu'
  )
}

const RUN_PATTERNS = { ja: runPattern('ja'), ko: runPattern('ko'), zh: runPattern('zh') }

// Scripts written without spaces between words, so the label has to add them.
const UNSPACED_LANGUAGES = new Set(['ja', 'zh', 'th'])

const PUNCTUATION = {
  '　': ' ',
  '、': ', ',
  '，': ', ',
  '。': '. ',
  '．': '. ',
  '・': ' ',
  '？': '?',
  '！': '!',
  '：': ':',
  '；': ';',
  '（': '(',
  '）': ')',
  '「': '"',
  '」': '"',
  '『': '"',
  '』': '"',
  '〜': '~',
  '～': '~',
}
const PUNCTUATION_PATTERN = new RegExp(`[${Object.keys(PUNCTUATION).join('')}]`, 'g')

const moduleDefault = module => module.default?.default ?? module.default ?? module

const stripAccents = text => text.normalize('NFD').replace(/[̀-ͯ]/g, '')

const chineseUnits = async text => {
  const { pinyin } = await import('pinyin-pro')
  const characters = Array.from(text)
  const readings = pinyin(text, { type: 'array' })
  if (readings.length !== characters.length) {
    return [{ start: 0, end: text.length, latin: pinyin(text) }]
  }

  let offset = 0
  return characters.map((character, index) => {
    const start = offset
    offset += character.length
    return { start, end: offset, latin: readings[index] }
  })
}

const koreanUnits = async text => {
  let hangul = text
  if (/\p{Script=Han}/u.test(text)) {
    const hanja = moduleDefault(await import('hanja'))
    hangul = hanja.translate(text, 'SUBSTITUTION')
  }
  return [{ start: 0, end: text.length, latin: romanizeHangul(hangul) }]
}

const thaiUnits = async text => {
  const { romanize } = await import('@dehoist/romanize-thai')
  if (typeof Intl.Segmenter !== 'function') {
    return [{ start: 0, end: text.length, latin: romanize(text) }]
  }

  const segmenter = new Intl.Segmenter('th', { granularity: 'word' })
  return Array.from(segmenter.segment(text), ({ segment, index }) => ({
    start: index,
    end: index + segment.length,
    latin: romanize(segment),
  }))
}

const indicUnits = scheme => async text => {
  const sanscript = moduleDefault(await import('@indic-transliteration/sanscript'))
  const latin = stripAccents(sanscript.t(text, scheme, 'iast')).replace(/[^\p{Script=Latin}\d|]/gu, '')
  return [{ start: 0, end: text.length, latin }]
}

const UNIT_READERS = {
  ja: readMorphemes,
  ko: koreanUnits,
  zh: chineseUnits,
  th: thaiUnits,
  bn: indicUnits('bengali'),
  hi: indicUnits('devanagari'),
}

const splitRuns = (text, hanLanguage) => {
  const runs = []
  let offset = 0
  for (const match of text.matchAll(RUN_PATTERNS[hanLanguage])) {
    if (match.index > offset) {
      runs.push({ language: null, start: offset, text: text.slice(offset, match.index) })
    }
    const [language] = Object.entries(match.groups).find(([, value]) => value !== undefined)
    runs.push({ language, start: match.index, text: match[0] })
    offset = match.index + match[0].length
  }
  if (offset < text.length) {
    runs.push({ language: null, start: offset, text: text.slice(offset) })
  }
  return runs
}

const readUnits = async (text, hanLanguage) => {
  const runs = splitRuns(text, hanLanguage)
  const units = await Promise.all(
    runs.map(async run => {
      if (!run.language) {
        return [{ language: null, start: run.start, end: run.start + run.text.length, latin: run.text }]
      }
      const runUnits = await UNIT_READERS[run.language](run.text)
      return runUnits.map(unit => ({
        ...unit,
        language: run.language,
        start: run.start + unit.start,
        end: run.start + unit.end,
      }))
    })
  )
  return units.flat()
}

const needsSpace = (previous, next) => {
  if (!UNSPACED_LANGUAGES.has(previous.language) && !UNSPACED_LANGUAGES.has(next.language)) {
    return false
  }
  return /[\p{L}\p{M}\p{N},.!?)\]:;]$/u.test(previous.latin) && /^[\p{L}\p{N}(["]/u.test(next.latin)
}

const toLatinPunctuation = text => text.replace(PUNCTUATION_PATTERN, mark => PUNCTUATION[mark])

// Resolve units to Latin, reading joined morphemes together.
const readPieces = async units => {
  let kanaToRomaji = null
  if (units.some(unit => unit.kana)) {
    const kuroshiro = moduleDefault(await import('kuroshiro'))
    // A っ with nothing after it is a cut-off sound, not "tsu".
    kanaToRomaji = kana => kuroshiro.Util.kanaToRomaji(kana.replace(/[っッ]+$/, ''), 'hepburn')
  }

  const pieces = []
  units.forEach((unit, index) => {
    const last = pieces.at(-1)
    if (unit.joined && index > 0 && last?.kana) {
      last.kana += unit.kana
    } else {
      pieces.push({ ...unit })
    }
  })

  return pieces.map(piece => ({
    language: piece.language,
    latin: toLatinPunctuation(piece.kana ? kanaToRomaji(piece.kana) : piece.latin),
  }))
}

const joinLabels = pieces => {
  let label = ''
  let previous = null
  for (const piece of pieces) {
    if (previous && needsSpace(previous, piece)) {
      label += ' '
    }
    label += piece.latin
    previous = piece
  }

  return label.replace(/\s+/g, ' ').trim()
}

export const needsRomanization = text => typeof text === 'string' && ROMANIZABLE_PATTERN.test(text)

const readLabel = async (text, hanLanguage) => joinLabels(await readPieces(await readUnits(text, hanLanguage)))

const wordStarts = words => {
  let offset = 0
  return words.map(word => {
    const start = offset
    offset += word.length
    return start
  })
}

// Where the line label may be cut. Japanese has no spaces, so it is cut and
// spaced by the line's default words; other languages by their units.
const readLineCuts = async (text, songLanguage) => {
  if (isJapaneseText(text, songLanguage)) {
    try {
      const words = await segmentWords(text, songLanguage)
      if (words?.join('') === text) {
        return wordStarts(words).map(start => ({ start, language: 'ja' }))
      }
    } catch (error) {
      console.error('Japanese segmentation failed', error)
    }
  }

  const units = await readUnits(text, resolveHanLanguage(text, songLanguage))
  return units.filter(unit => !unit.joined || unit.start === 0)
}

const sliceAt = (text, starts) => starts.map((start, index) => text.slice(start, starts[index + 1]))

// Labels of consecutive slices of a line, keeping the spaces between them.
const readSlices = async (slices, songLanguage) => {
  const labels = await romanizeWords(slices, songLanguage)
  return slices.map((slice, index) =>
    labels[index] ? labels[index] + slice.match(/\s*$/)[0] : toLatinPunctuation(slice)
  )
}

const collapseSpaces = parts => {
  const result = []
  for (const part of parts) {
    const text = part.text.replace(/\s+/g, ' ')
    const isAfterSpace = !result.length || result.at(-1).text.endsWith(' ')
    const collapsed = isAfterSpace ? text.trimStart() : text
    if (collapsed) result.push({ ...part, text: collapsed })
  }
  if (result.length) result.at(-1).text = result.at(-1).text.trimEnd()
  return result
}

/**
 * Latin reading of a line, or [] when the line is already readable. `words` are
 * the line's synced words, or its whole text. The reading comes in parts that
 * say which words (`firstWord` to `lastWord`) they belong to. How the words are
 * cut never changes the reading itself.
 */
export const romanizeLine = async (words, songLanguage) => {
  const text = words.join('')
  if (!needsRomanization(text)) {
    return []
  }

  const cuts = await readLineCuts(text, songLanguage)
  const chunkStarts = cuts.map(cut => cut.start)
  const starts = wordStarts(words)
  const sliceStarts = [...new Set([...chunkStarts, ...starts])]
    .filter(start => start < text.length)
    .sort((a, b) => a - b)
  const [chunkLabels, sliceLabels] = await Promise.all([
    readSlices(sliceAt(text, chunkStarts), songLanguage),
    readSlices(sliceAt(text, sliceStarts), songLanguage),
  ])

  const wordAt = position => starts.findLastIndex(start => start <= position)
  const parts = []
  let previous = null
  cuts.forEach((cut, index) => {
    const end = chunkStarts[index + 1] ?? text.length
    const label = chunkLabels[index]
    const chunk = { language: needsRomanization(text.slice(cut.start, end)) ? cut.language : null, latin: label }
    if (previous && needsSpace(previous, chunk)) {
      parts.at(-1).text += ' '
    }
    previous = chunk

    const slices = sliceStarts
      .map((start, slice) => ({ start, text: sliceLabels[slice] }))
      .filter(slice => slice.start >= cut.start && slice.start < end)
    if (slices.map(slice => slice.text).join('') === label) {
      slices.forEach(slice => {
        const word = wordAt(slice.start)
        parts.push({ text: slice.text, firstWord: word, lastWord: word })
      })
    } else {
      // Read apart, the pieces sound different (言っ + て is not "itte"), so the
      // reading stays whole and belongs to all of them.
      parts.push({ text: label, firstWord: wordAt(cut.start), lastWord: wordAt(end - 1) })
    }
  })

  return collapseSpaces(parts)
}

/** Latin reading of each word of a line, '' for words that need none. */
export const romanizeWords = async (words, songLanguage) => {
  const text = words.join('')
  if (!needsRomanization(text)) {
    return words.map(() => '')
  }

  const hanLanguage = resolveHanLanguage(text, songLanguage)
  const units = await readUnits(text, hanLanguage)
  let offset = 0

  return Promise.all(
    words.map(async word => {
      const start = offset
      const end = start + word.length
      offset = end
      if (!needsRomanization(word)) {
        return ''
      }

      const inside = units.filter(unit => unit.end > start && unit.start < end)
      const isCut = inside.some(unit => unit.language && (unit.start < start || unit.end > end))
      if (isCut) {
        // The separator falls inside a unit, so this piece is read on its own.
        return readLabel(word, hanLanguage)
      }

      const pieces = await readPieces(
        inside.map(unit =>
          unit.language
            ? unit
            : { ...unit, latin: text.slice(Math.max(start, unit.start), Math.min(end, unit.end)) }
        )
      )
      return joinLabels(pieces)
    })
  )
}
