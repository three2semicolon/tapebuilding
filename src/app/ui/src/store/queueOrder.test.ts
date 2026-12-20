import { describe, it, expect } from 'vitest'
import { arrayMove, indexAfterMove, orderAfterInsert, orderAfterRemove, range, shuffledOrder } from './queueOrder'

const sorted = (a: number[]) => [...a].sort((x, y) => x - y)

describe('shuffledOrder', () => {
  it('is a permutation of 0..n-1', () => {
    expect(sorted(shuffledOrder(20, null))).toEqual(range(0, 20))
  })

  it('leads with `first` when given, and ignores an invalid one', () => {
    const o = shuffledOrder(10, 7)
    expect(o[0]).toBe(7)
    expect(sorted(o)).toEqual(range(0, 10))
    expect(sorted(shuffledOrder(5, 9))).toEqual(range(0, 5))
    expect(sorted(shuffledOrder(5, -1))).toEqual(range(0, 5))
  })

  it('handles empty and single queues', () => {
    expect(shuffledOrder(0, null)).toEqual([])
    expect(shuffledOrder(1, 0)).toEqual([0])
  })

  it('uses the supplied random source', () => {
    expect(shuffledOrder(4, null, () => 0)).toEqual(shuffledOrder(4, null, () => 0))
  })
})

describe('orderAfterInsert', () => {
  it('shifts later indices and places the new ones right after `after`', () => {
    // order [2,0,3,1]; two tracks spliced in at queue index 2 -> old 2,3 become 4,5
    expect(orderAfterInsert([2, 0, 3, 1], 2, 2, 1)).toEqual([4, 0, 5, 1, 2, 3])
  })

  it('puts the new index straight after the anchor, ahead of what followed it', () => {
    // order [1,2,0]; one track spliced in at 2 -> old 2 becomes 3; anchor is 1
    expect(orderAfterInsert([1, 2, 0], 2, 1, 1)).toEqual([1, 2, 3, 0])
  })

  it('appends when there is no anchor', () => {
    expect(orderAfterInsert([1, 0], 2, 2, null)).toEqual([1, 0, 2, 3])
  })
})

describe('orderAfterRemove', () => {
  it('drops the index and closes the gap', () => {
    expect(orderAfterRemove([2, 0, 3, 1], 1)).toEqual([1, 0, 2])
  })
})

describe('arrayMove / indexAfterMove', () => {
  it('moves down and up without touching the input', () => {
    const a = ['a', 'b', 'c', 'd']
    expect(arrayMove(a, 0, 2)).toEqual(['b', 'c', 'a', 'd'])
    expect(arrayMove(a, 3, 1)).toEqual(['a', 'd', 'b', 'c'])
    expect(a).toEqual(['a', 'b', 'c', 'd'])
  })

  it('indexAfterMove agrees with arrayMove for every item and every move', () => {
    const items = [0, 1, 2, 3, 4]
    for (let from = 0; from < 5; from++)
      for (let to = 0; to < 5; to++) {
        const moved = arrayMove(items, from, to)
        for (const i of items) expect(moved[indexAfterMove(i, from, to)]).toBe(i)
      }
  })
})
