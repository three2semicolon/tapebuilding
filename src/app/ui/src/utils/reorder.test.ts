import { describe, it, expect } from 'vitest'
import { moveInDisplay, moveOpForDrop } from './reorder'

/** Mirror of the backend `move` op on the full file list. */
function applyMove(file: string[], ids: number[], to: number): string[] {
  const list = [...file]
  const moved: string[] = []
  for (const i of [...ids].sort((a, b) => b - a)) moved.push(list.splice(i, 1)[0])
  moved.reverse()
  const t = Math.max(0, Math.min(to, list.length))
  list.splice(t, 0, ...moved)
  return list
}

describe('moveOpForDrop', () => {
  // file order: t0, GHOST1, t2, GHOST3, t4, t5   (ghosts start with "G")
  const file = ['t0', 'G1', 't2', 'G3', 't4', 't5']
  const entries = file.map((name, id) => ({ id, name })).filter((e) => !e.name.startsWith('G'))

  const display = (f: string[]) => f.filter((n) => !n.startsWith('G'))

  for (let from = 0; from < entries.length; from++) {
    for (let to = 0; to < entries.length; to++) {
      if (from === to) continue
      it(`drag display row ${from} onto row ${to} lands there with ghosts above`, () => {
        const op = moveOpForDrop(entries, from, to)!
        const result = display(applyMove(file, op.ids, op.to))
        expect(result).toEqual(moveInDisplay(entries.map((e) => e.name), from, to))
      })
    }
  }

  it('the old mapping (to = display index) lands wrong when a ghost is above', () => {
    const result = display(applyMove(file, [0], 2))
    expect(result).not.toEqual(moveInDisplay(entries.map((e) => e.name), 0, 2))
  })

  it('returns null for a no-op or out-of-range drop', () => {
    expect(moveOpForDrop(entries, 1, 1)).toBeNull()
    expect(moveOpForDrop(entries, 0, 99)).toBeNull()
  })
})
