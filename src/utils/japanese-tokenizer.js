// Kuromoji morphological analyzer, loaded the first time Japanese text is
// romanized. The dictionary is bundled with the app (see `kuromojiDictionary`
// in vite.config.js), so it works offline.

const DICTIONARY_PATH = `${import.meta.env.BASE_URL}kuromoji/`

const isGzip = bytes => bytes[0] === 0x1f && bytes[1] === 0x8b

const loadDictionaryFile = async url => {
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`Failed to load ${url}: ${response.status}`)
  }

  const buffer = await response.arrayBuffer()
  if (!isGzip(new Uint8Array(buffer, 0, 2))) {
    return buffer
  }

  const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Response(stream).arrayBuffer()
}

const createTokenizer = async () => {
  const [{ default: kuromoji }, { default: DictionaryLoader }] = await Promise.all([
    import('kuromoji'),
    import('kuromoji/src/loader/BrowserDictionaryLoader.js'),
  ])

  // Kuromoji's own loader unzips in JavaScript and blocks the UI meanwhile.
  if (typeof DecompressionStream === 'function') {
    DictionaryLoader.prototype.loadArrayBuffer = (url, callback) => {
      loadDictionaryFile(url).then(
        buffer => callback(null, buffer),
        error => callback(error, null)
      )
    }
  }

  return new Promise((resolve, reject) => {
    kuromoji
      .builder({ dicPath: DICTIONARY_PATH })
      .build((error, tokenizer) => (error ? reject(error) : resolve(tokenizer)))
  })
}

let tokenizerPromise = null

export const getJapaneseTokenizer = () => {
  tokenizerPromise ??= createTokenizer()
  return tokenizerPromise
}
