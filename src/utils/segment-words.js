import { invoke } from '@tauri-apps/api/core'
import { joinJapaneseWords } from '@/utils/japanese-words.js'
import { isJapaneseText } from '@/utils/lyrics-language.js'

/**
 * Default words of a line, shared by the word lane and the romanized line list.
 * Returns null when the backend gives no usable segmentation.
 */
export const segmentWords = async (text, songLanguage) => {
  const result = await invoke('segment_words', { text })
  if (!Array.isArray(result)) {
    return null
  }

  const tokens = result.filter(token => typeof token === 'string' && token.length > 0)
  if (tokens.join('') !== text || !isJapaneseText(text, songLanguage)) {
    return tokens
  }

  try {
    return await joinJapaneseWords(tokens)
  } catch (error) {
    console.error('Japanese word joining failed', error)
    return tokens
  }
}
