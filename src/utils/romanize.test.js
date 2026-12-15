import { describe, expect, it, vi } from 'vitest'
import { detectHanLanguage } from './lyrics-language.js'
import { romanizeLine, romanizeWords } from './romanize.js'
import { segmentWords } from './segment-words.js'

// What the backend segmenter (Charabia) returns for these lines.
const BACKEND_WORDS = [
  'いつ|から|か',
  '言っ|て|い|た|君|の|永遠|まで',
  '出|た|木|の|分|だけ',
  '何|が|見える？',
  'きらめく|成功',
  '切な|さ|を|抱い|て',
  '笑え|なく|て|行こう',
  '食べ|られ|ない',
  '走り|出し|た|夜|に',
  '会い|たかっ|た',
  'で|は|また|愛し|てる、|ずっと',
  'くだら|ない|嘘|で|も',
  '君|じゃ|ない',
  '永|遠',
  '君|と |dance |する',
]

vi.mock('@tauri-apps/api/core', () => ({
  invoke: async (_, { text }) =>
    BACKEND_WORDS.map(line => line.split('|')).find(words => words.join('') === text) ?? [text],
}))

// Same analyzer and dictionary as the app, read from disk instead of fetched.
vi.mock('@/utils/japanese-tokenizer.js', async () => {
  const { default: kuromoji } = await import('kuromoji')
  const tokenizer = new Promise((resolve, reject) => {
    kuromoji
      .builder({ dicPath: 'node_modules/kuromoji/dict/' })
      .build((error, built) => (error ? reject(error) : resolve(built)))
  })
  return { getJapaneseTokenizer: () => tokenizer }
})

const readLine = async (text, language) =>
  (await romanizeLine([text], language)).map(part => part.text).join('')

describe('detectHanLanguage', () => {
  it('reads Chinese characters by the other scripts in the song', () => {
    expect(detectHanLanguage(['永遠', '何が見える', 'anymore'])).toBe('ja')
    expect(detectHanLanguage(['永遠', '사랑해'])).toBe('ko')
    expect(detectHanLanguage(['我爱你', '永远'])).toBe('zh')
  })
})

describe('romanizeLine', () => {
  it.each([
    ['いつからか', 'itsu kara ka'],
    ['言っていた君の永遠まで', 'itteita kimi no eien made'],
    ['出た木の分だけ', 'deta ki no bun dake'],
    ['何が見える？', 'nani ga mieru?'],
    ['きらめく成功', 'kirameku seikō'],
    ['切なさを抱いて', 'setsunasa o daite'],
    ['ではまた愛してる、ずっと', 'dewa mata aishiteru, zutto'],
    ['永遠', 'eien'],
    ['君と dance する', 'kimi to dance suru'],
  ])('reads Japanese %s', async (text, expected) => {
    expect(await readLine(text, 'ja')).toBe(expected)
  })

  it('reads Korean, with hanja, and keeps its spacing', async () => {
    expect(await readLine('뭘 좋아하는지? 나는 어떤지?', 'ko')).toBe('mwol joahaneunji? naneun eotteonji?')
    expect(await readLine('大韓民國 만세', 'ko')).toBe('daehanminguk manse')
  })

  it('reads Chinese as pinyin', async () => {
    expect(await readLine('我爱你，银行', 'zh')).toBe('wǒ ài nǐ, yín háng')
  })

  it('reads Thai, Bengali and Hindi in Latin letters', async () => {
    for (const text of ['ฉันรักเธอ', 'আমি তোমাকে ভালোবাসি', 'मैं तुमसे प्यार करता हूँ']) {
      expect(await readLine(text, 'zh')).toMatch(/^[a-zA-Z ]+$/)
    }
  })

  it('returns nothing for text that is already Latin', async () => {
    expect(await readLine("I don't say anymore", 'ja')).toBe('')
  })
})

describe('romanizeLine parts', () => {
  // Text lit while each word plays, as the line list shows it.
  const litText = async (words, language) => {
    const parts = await romanizeLine(words, language)
    return words.map((_, index) =>
      parts
        .filter(part => index >= part.firstWord && index <= part.lastWord)
        .map(part => part.text)
        .join('')
        .trim()
    )
  }

  it.each([
    ['ja', 'いつ|から|か', 'itsu|kara|ka'],
    ['ja', 'い|つ|からか', 'i|tsu|kara ka'],
    ['ja', '言っ|て|い|た|君|の|永遠|まで', 'itteita|itteita|itteita|itteita|kimi|no|eien|made'],
    ['ja', '君|と |dance |する', 'kimi|to|dance|suru'],
    ['ko', '사|랑 |해', 'sa|rang|hae'],
    ['zh', '我|爱你，|银行', 'wǒ|ài nǐ,|yín háng'],
  ])('follows %s words %s', async (language, words, expected) => {
    expect((await litText(words.split('|'), language)).join('|')).toBe(expected)
  })

  it.each([
    ['ja', '言っ|て|い|た|君|の|永|遠|まで'],
    ['ja', 'い|つか|らか'],
    ['ko', '좋|아하는|지? 나|는'],
    ['th', 'ฉั|นรัก|เธอ'],
  ])('reads %s %s the same however it is cut', async (language, words) => {
    const parts = await romanizeLine(words.split('|'), language)
    expect(parts.map(part => part.text).join('')).toBe(await readLine(words.replaceAll('|', ''), language))
  })
})

describe('romanizeWords', () => {
  it('labels each Japanese word', async () => {
    expect(await romanizeWords(['いつ', 'から', 'か'], 'ja')).toEqual(['itsu', 'kara', 'ka'])
  })

  it('reads particles from the line and skips Latin words', async () => {
    expect(await romanizeWords(['私', 'は ', 'baby ', '言っ', 'て'], 'ja')).toEqual(['watashi', 'wa', '', 'i', 'te'])
  })

  it('reads the pieces of a word that was split', async () => {
    expect(await romanizeWords(['사', '랑 ', '해'], 'ko')).toEqual(['sa', 'rang', 'hae'])
  })
})

describe('segmentWords', () => {
  it.each([
    'いつ|から|か',
    '言っていた|君|の|永遠|まで',
    '笑えなくて|行こう',
    '食べられない',
    '走り出した|夜|に',
    '会いたかった',
    'くだらない|嘘|で|も',
    '君|と |dance |する',
  ])('splits into %s', async expected => {
    expect((await segmentWords(expected.replaceAll('|', ''), 'ja')).join('|')).toBe(expected)
  })

  it('keeps a kanji-only word whole only in a Japanese song', async () => {
    expect(await segmentWords('永遠', 'ja')).toEqual(['永遠'])
    expect(await segmentWords('永遠', 'zh')).toEqual(['永', '遠'])
  })
})
