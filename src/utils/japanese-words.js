import { getJapaneseTokenizer } from '@/utils/japanese-tokenizer.js'
import { HAN, KANA } from '@/utils/lyrics-language.js'

const JAPANESE_BOUNDARY = new RegExp(`[${KANA}${HAN}][${KANA}${HAN}]`, 'u')

const isVerbEnding = token =>
  token.pos === '助動詞' ||
  token.pos_detail_1 === '接尾' ||
  (token.pos === '動詞' &&
    token.pos_detail_1 === '非自立' &&
    /^(.|[てでちじと].+)$/.test(token.surface_form)) ||
  (token.pos_detail_1 === '接続助詞' && /^[てでばちじ]/.test(token.surface_form))

// 出 + た is one word (deta), and a small っ needs the sound that follows it.
const joinsPrevious = (token, previous) => {
  if (!previous) {
    return false
  }
  if (/[っッ]$/.test(previous.surface_form)) {
    return true
  }
  const followsVerb =
    ['動詞', '形容詞', '助動詞'].includes(previous.pos) || previous.pos_detail_1 === '接続助詞'
  return followsVerb && isVerbEnding(token)
}

/** Morphemes with their position, kana reading, and whether they continue the previous word. */
export const readMorphemes = async text => {
  const tokenizer = await getJapaneseTokenizer()
  let offset = 0
  let previous = null

  return tokenizer.tokenize(text).map(token => {
    const surface = token.surface_form
    const morpheme = {
      start: offset,
      end: offset + surface.length,
      kana: token.pronunciation || token.reading || surface.normalize('NFKC'),
      joined: joinsPrevious(token, previous),
    }
    offset = morpheme.end
    previous = token
    return morpheme
  })
}

/**
 * Join the pieces that the base segmenter cut too finely: verb endings, and cuts
 * inside a dictionary word. Cuts are only removed, never added. When the two
 * disagree about a word's edges (いつ|から|か against いつか|ら|か) the base wins.
 */
export const joinJapaneseWords = async tokens => {
  const text = tokens.join('')
  const morphemes = await readMorphemes(text)

  let offset = 0
  const cuts = new Set([0])
  tokens.forEach(token => {
    offset += token.length
    cuts.add(offset)
  })

  const removed = new Set()
  for (const { start, end, joined } of morphemes) {
    if (joined) {
      removed.add(start)
    }
    if (cuts.has(start) && cuts.has(end)) {
      for (let position = start + 1; position < end; position++) {
        removed.add(position)
      }
    }
  }

  const words = []
  offset = 0
  tokens.forEach(token => {
    const isJapaneseCut = JAPANESE_BOUNDARY.test(text.slice(offset - 1, offset + 1))
    if (offset > 0 && removed.has(offset) && isJapaneseCut) {
      words[words.length - 1] += token
    } else {
      words.push(token)
    }
    offset += token.length
  })
  return words
}
