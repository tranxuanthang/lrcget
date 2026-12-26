// The colors of the waveform, as VirtualDJ paints them (the same as in MVAA): red
// is the bass, green the voices and the melody, blue the cymbals.

const WEIGHT = [0.88, 1, 2.04] // how much each one counts: the highs are always quieter
const DARK = 0.22 // of the color with the least...
const LIGHT = 0.88 // ...and with the most

// What `get_cue_waveform` returns, ready to be averaged anywhere
export const prepareWave = ({ per_second: perSecond, peaks, bands }) => {
  const n = peaks.length
  const sums = WEIGHT.map(() => new Float64Array(n + 1))
  for (let i = 0; i < n; i++)
    for (let k = 0; k < 3; k++) sums[k][i + 1] = sums[k][i] + bands[i * 3 + k] * WEIGHT[k]
  return { perSecond, peaks, sums }
}

// The color of the points from a to b; null if nothing sounds. Some 30 ms on each
// side count too, so it flows instead of flickering.
export const waveColor = ({ peaks, sums }, a, b) => {
  const more = Math.max(3, 2 * (b - a))
  const middle = (a + b) / 2
  const from = Math.max(0, Math.min(peaks.length - 1, Math.round(middle - more)))
  const to = Math.min(peaks.length, Math.max(from + 1, Math.round(middle + more)))
  const values = sums.map(sum => sum[to] - sum[from])
  const top = Math.max(...values)
  if (!(top > 0)) return null
  const parts = values.map(v => Math.round(255 * (DARK + ((LIGHT - DARK) * v) / top)))
  return `rgb(${parts.join(',')})`
}

// The bars between two times (they may be outside the song): [{ x, height, color }],
// x in pixels and height 0..1. Each bar always takes the same points, `BAR` pixels
// or more, so they keep their shape while the wave scrolls.
export const BAR = 2
export const waveBars = (wave, from, to, width) => {
  const points = (to - from) * wave.perSecond
  const size = Math.max(1, Math.ceil((points * BAR) / width))
  const bars = []
  const first = Math.max(0, Math.floor((from * wave.perSecond) / size))
  const last = Math.min(wave.peaks.length, to * wave.perSecond)
  for (let i = first * size; i < last; i += size) {
    const end = Math.min(wave.peaks.length, i + size)
    let top = 0
    for (let j = i; j < end; j++) top = Math.max(top, wave.peaks[j])
    bars.push({
      x: ((i / wave.perSecond - from) / (to - from)) * width,
      height: top / 255,
      color: waveColor(wave, i, end),
    })
  }
  return { bars, barWidth: (size / points) * width }
}

export const drawWave = (canvas, wave, from, to) => {
  const width = canvas.clientWidth
  const height = canvas.clientHeight
  const ratio = window.devicePixelRatio || 1
  const [w, h] = [Math.round(width * ratio), Math.round(height * ratio)]
  if (canvas.width !== w) canvas.width = w
  if (canvas.height !== h) canvas.height = h
  const context = canvas.getContext('2d')
  context.clearRect(0, 0, w, h)
  if (!wave || !w || !(to > from)) return
  const { bars, barWidth } = waveBars(wave, from, to, w)
  for (const bar of bars) {
    const x = Math.round(bar.x)
    const tall = Math.max(ratio, bar.height * h * 0.94)
    context.fillStyle = bar.color ?? '#737373'
    context.fillRect(x, (h - tall) / 2, Math.max(1, Math.round(bar.x + barWidth) - x), tall)
  }
}
