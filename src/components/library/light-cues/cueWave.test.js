import { describe, expect, it } from 'vitest'
import { prepareWave, waveBars, waveColor } from './cueWave.js'

// a second each of bass, voices and cymbals
const wave = prepareWave({
  per_second: 100,
  peaks: Array.from({ length: 300 }, (_, i) => (i === 150 ? 255 : 100)),
  bands: Array.from({ length: 300 }, (_, i) =>
    [0, 1, 2].map(k => (k === Math.floor(i / 100) ? 500 : 0))
  ).flat(),
})
const rgb = color => color.match(/\d+/g).map(Number)
const strongest = color => rgb(color).indexOf(Math.max(...rgb(color)))

describe('waveColor', () => {
  it('is red for the bass, green for the voices and blue for the cymbals', () => {
    expect([50, 150, 250].map(i => strongest(waveColor(wave, i, i + 1)))).toEqual([0, 1, 2])
  })

  it('has no color for silence', () => {
    const silence = prepareWave({ per_second: 100, peaks: [0, 0], bands: [0, 0, 0, 0, 0, 0] })
    expect(waveColor(silence, 0, 1)).toBe(null)
  })
})

describe('waveBars', () => {
  it('puts each bar at its time, also when the view starts before the song', () => {
    const { bars, barWidth } = waveBars(wave, -1, 4, 1000)
    expect(barWidth).toBe(2)
    expect(bars).toHaveLength(300)
    expect(bars[0].x).toBe(200)
    const loudest = bars.find(bar => bar.height === 1)
    expect(loudest.x).toBeCloseTo(500)
  })

  it('takes the same points for each bar while it scrolls', () => {
    const heights = from => waveBars(wave, from, from + 3, 100).bars.map(bar => bar.height)
    expect(heights(0.013).slice(0, 40)).toEqual(heights(0).slice(0, 40))
  })

  it('never loses a peak when far away', () => {
    expect(waveBars(wave, 0, 3, 40).bars.some(bar => bar.height === 1)).toBe(true)
  })
})
