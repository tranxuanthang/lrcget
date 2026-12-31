import { describe, expect, it } from 'vitest'
import { buildBlocks, promptAt, voicesOf } from './duoLines.js'

const line = (id, text, start, end) => ({ id, text, start_ms: start, end_ms: end })
const song = [
  line(1, '🐼Yo sé', 1000, 8000),
  line(2, 'Y que me manejo', 8800, 14400),
  line(3, '🗣️Sé que quieres', 12700, 15200),
  line(4, '🐼Sí, te voy', 14700, 20000),
  line(5, '🗣️Te pongo a sudar', 15400, 18000),
  line(6, 'Prometo', 32000, 35000),
]
const voices = voicesOf(song)
const blocks = buildBlocks(song, voices)
const ids = ({ split, columns }) => [
  split,
  ...columns.map(({ line, next }) => [
    line?.id ?? null,
    next && (next.line?.id ?? [next.left.id, next.right.id]),
  ]),
]

describe('two voices', () => {
  it('go to the two sides, and a line without an emoji goes on with the voice before', () => {
    expect(blocks.map(b => [b.split, b.left.map(l => l.id), b.right.map(l => l.id)])).toEqual([
      [false, [1], []],
      [true, [2, 4], [3, 5]],
      [false, [6], []],
    ])
  })

  it('without emojis, the first one goes left', () => {
    const [block] = buildBlocks([line(1, 'a', 0, 5000), line(2, 'b', 3000, 6000)])
    expect([block.split, block.left[0].id, block.right[0].id]).toEqual([true, 1, 2])
    // the same voice twice isn't a duo
    expect(
      buildBlocks([line(1, '🐼a', 0, 5000), line(2, 'b', 3000, 6000)]).map(b => b.split)
    ).toEqual([false, false])
  })

  it('are shown with what comes next', () => {
    const at = now => ids(promptAt(blocks, now, voices))
    expect(at(0)).toEqual([false, [1, [2, 3]]])
    expect(at(9000)).toEqual([true, [2, 4], [3, 5]])
    expect(at(15000)).toEqual([true, [4, null], [3, 5]])
    expect(at(19000)).toEqual([true, [4, null], [6, null]]) // the last voice before "Prometo" was 🗣️
    expect(at(25000)).toEqual([false, [6, null]])
    expect(at(99000)).toEqual([false])
  })
})
