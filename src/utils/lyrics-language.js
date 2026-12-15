// Script detection for lyrics. Chinese characters are shared by Japanese,
// Korean and Chinese: their language follows the kana or Hangul in the same
// line, and otherwise the rest of the song.

export const KANA = '\\u3041-\\u3096\\u309D-\\u309F\\u30A1-\\u30FA\\u30FC-\\u30FF\\uFF66-\\uFF9F'
export const HANGUL = '\\u1100-\\u11FF\\u3131-\\u318E\\uAC00-\\uD7A3'
export const HAN = '\\p{Script=Han}'

const KANA_PATTERN = new RegExp(`[${KANA}]`, 'u')
const HANGUL_PATTERN = new RegExp(`[${HANGUL}]`, 'u')
const HAN_PATTERN = new RegExp(HAN, 'u')
const HAN_LANGUAGES = ['ja', 'ko', 'zh']

/** How to read Chinese characters in lines that have no kana or Hangul. */
export const detectHanLanguage = texts => {
  let kanaLines = 0
  let hangulLines = 0
  for (const text of texts) {
    if (KANA_PATTERN.test(text)) kanaLines++
    if (HANGUL_PATTERN.test(text)) hangulLines++
  }

  if (kanaLines === 0 && hangulLines === 0) return 'zh'
  return kanaLines >= hangulLines ? 'ja' : 'ko'
}

/** How to read Chinese characters in this line. */
export const resolveHanLanguage = (text, songLanguage) => {
  if (KANA_PATTERN.test(text)) return 'ja'
  if (HANGUL_PATTERN.test(text)) return 'ko'
  return HAN_LANGUAGES.includes(songLanguage) ? songLanguage : 'zh'
}

export const isJapaneseText = (text, songLanguage) =>
  KANA_PATTERN.test(text) || (HAN_PATTERN.test(text) && resolveHanLanguage(text, songLanguage) === 'ja')
