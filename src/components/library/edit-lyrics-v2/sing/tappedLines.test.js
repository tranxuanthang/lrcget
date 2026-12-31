import { describe, expect, it } from 'vitest'
import { countLine, matchTaps, syllables } from './tappedLines.js'

const split = (text, spanish = true) =>
  text
    .split(' ')
    .map(word => syllables(word, spanish).join('·'))
    .join(' ')

describe('syllables', () => {
  it('of Spanish', () => {
    expect(split('Quizás mañana un día se volverán a juntar')).toBe(
      'Qui·zás ma·ña·na un dí·a se vol·ve·rán a jun·tar'
    )
    expect(split('Prometo ciudad poeta guitarra agua lluvia Navolato perro río aún')).toBe(
      'Pro·me·to ciu·dad po·e·ta gui·ta·rra a·gua llu·via Na·vo·la·to pe·rro rí·o a·ún'
    )
    expect(syllables('🐼Yo', true)).toHaveLength(1)
    expect(syllables('🐼', true)).toEqual([])
  })
  it('of other languages', () => {
    expect(
      'love baby little you rocking wanted the party'
        .split(' ')
        .map(w => syllables(w, false).length)
    ).toEqual([1, 2, 2, 1, 2, 2, 1, 2])
    expect(syllables('무의', false)).toHaveLength(2)
    expect(syllables('きょう', false)).toHaveLength(2)
  })
  it('may join the vowels of two words', () => {
    expect(countLine('Que tu cuerpo es alegría', true)).toMatchObject({ least: 8, most: 9 })
  })
})

const RAP = [
  'Él es como un Dios, ella es como una virgen',
  'Y los dioses les enseñaron a no estar triste',
  'Ella es como la luna',
  'Él es como el mar',
  'Quizás mañana un día se volverán a juntar',
  'Con Rayito Colombiano vamos a gozar',
  'Con esta triste canción de amor',
  'Para ti, mi hermano, ven a gozar',
  'Prometo no hablarte de amor',
  'Me quieres tener',
]

// Somebody tapping: uneven, with some taps missing and some twice
const tapping = ({ seed = 1, uneven = 0.02, missed = 0, twice = 0, pause = 0.45 }) => {
  let state = seed
  const random = () => (state = (state * 16807) % 2147483647) / 2147483647
  const taps = []
  const truth = []
  let t = 125
  for (const text of RAP) {
    const { least, most } = countLine(text, true)
    const n = least + Math.round(random() * (most - least))
    truth.push(t)
    for (let i = 0; i < n; i++) {
      const at = t + (random() - 0.5) * 2 * uneven
      if (!(i && random() < missed)) taps.push({ t: at, end: at + 0.06 })
      if (random() < twice) taps.push({ t: at + 0.07, end: at + 0.1 })
      t += 0.16
    }
    t += pause * (0.6 + 0.8 * random())
  }
  return { taps, truth }
}
const wrongLines = (options, lines) => {
  let wrong = 0
  for (let seed = 1; seed <= 20; seed++) {
    const { taps, truth } = tapping({ ...options, seed: seed * 7919 })
    const out = matchTaps(taps, lines ?? RAP.map(text => ({ text })))
    truth.forEach((start, i) => {
      if (!out[i] || Math.abs(out[i].start - start) > 0.12) wrong++
    })
  }
  return wrong / (20 * RAP.length)
}

describe('taps', () => {
  it('find their lines', () => {
    expect(wrongLines({})).toBe(0)
    expect(wrongLines({ uneven: 0.04 })).toBeLessThan(0.02)
  })
  it('find them with missed and extra taps, even if the lines were 40 s away', () => {
    const lines = RAP.map((text, i) => ({ text, start: 165 + i * 6 }))
    expect(wrongLines({ uneven: 0.03, missed: 0.06, twice: 0.03 }, lines)).toBeLessThan(0.05)
  })
  it('find most of them with hardly any pause between lines', () => {
    expect(wrongLines({ uneven: 0.03, missed: 0.04, pause: 0.12 })).toBeLessThan(0.25)
  })
  it('leave out the lines after the last tap, and the ones of another singer', () => {
    const { taps, truth } = tapping({})
    const some = taps.filter(tap => tap.t > truth[2] - 0.1 && tap.t < truth[6] - 0.1)
    const lines = RAP.map((text, i) => ({ text, start: truth[i] })).slice(2)
    expect(matchTaps(some, lines).map(Boolean)).toEqual([
      true,
      true,
      true,
      true,
      false,
      false,
      false,
      false,
    ])
    lines.splice(1, 0, {
      text: 'Te pongo a sudar y lo finges bien',
      start: truth[2] + 0.5,
      optional: true,
    })
    expect(matchTaps(some, lines).map(Boolean)).toEqual([
      true,
      false,
      true,
      true,
      true,
      false,
      false,
      false,
      false,
    ])
    expect(matchTaps([], [{ text: 'a' }])).toEqual([null])
  })
  it('keep a long note: it is held, not a pause', () => {
    // real taps of "Ah, tu nombre olvidé yo preguntar": the "Ah" lasts 1.6 s
    const real = [
      [49.05, 50.62],
      [50.77, 50.84],
      [50.93, 51.01],
      [51.12, 51.16],
      [51.28, 51.63],
      [51.72, 51.81],
      [51.89, 52.63],
      [52.81, 53.48],
      [53.59, 54.19],
      [54.29, 54.82],
      [54.94, 56.37],
    ].map(([t, end]) => ({ t, end }))
    const ah = '🐼Ah, tu nombre olvidé yo preguntar'
    const after = { text: '¿Dónde vives y cómo te gusta más?', start: 56.8 }
    // wherever the line was before
    for (const start of [47, 48.9, 50.7, 52]) {
      const [line, next] = matchTaps(real, [{ text: ah, start }, after])
      expect(line).toMatchObject({ start: 49.05, end: 56.37, clear: 1 })
      expect(line.words.slice(0, 2).map(([a]) => a)).toEqual([49.05, 50.77])
      expect(next).toBe(null)
    }
    // the same after another line, and in the middle of one
    const before = [46, 46.2, 46.4, 46.6, 46.8].map(t => ({ t, end: t + 0.06 }))
    const both = matchTaps(
      [...before, ...real],
      [{ text: 'Me quieres tener', start: 46 }, { text: ah, start: 50.7 }, after]
    )
    expect(both.map(line => line?.start)).toEqual([46, 49.05, undefined])
    const inside = [
      [10, 10.1],
      [10.2, 12],
      [12.1, 12.2],
      [12.3, 12.4],
      [12.5, 12.6],
    ].map(([t, end]) => ({ t, end }))
    const one = matchTaps(inside, [{ text: 'Me quieres tener', start: 10 }, after], true)
    expect(one[0]).toMatchObject({ start: 10, clear: 1 })
  })
  it('leave out a short stray tap long before the line', () => {
    const taps = [8, 10, 10.2, 10.4, 10.6, 10.8].map(t => ({ t, end: t + 0.06 }))
    expect(matchTaps(taps, [{ text: 'Me quieres tener', start: 10 }], true)[0].start).toBe(10)
  })
  it('time the words, and a held last tap is the end', () => {
    const at = [1, 1.2, 1.4, 1.6, 1.8].map(t => ({ t, end: t + 0.05 }))
    at[4].end = 3
    const [line] = matchTaps(at, [{ text: 'Me quieres tener' }], true)
    expect(line).toMatchObject({ start: 1, end: 3, clear: 1 })
    expect(line.words.map(([a]) => +a.toFixed(3))).toEqual([1, 1.2, 1.6])
  })
})
