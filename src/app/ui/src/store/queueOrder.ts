/**
 * Shuffle order helpers. A shuffled queue keeps its tracks where they are and
 * carries an `order`: a permutation of queue indices that says what plays when.
 */

/**
 * A random permutation of `0..n-1`. With `first` set (a valid index) that index
 * leads and the rest follow shuffled; with `first` null everything is shuffled.
 */
export function shuffledOrder(n: number, first: number | null, rand: () => number = Math.random): number[] {
  const lead = first != null && first >= 0 && first < n ? first : null
  const rest: number[] = []
  for (let i = 0; i < n; i++) if (i !== lead) rest.push(i)
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[rest[i], rest[j]] = [rest[j], rest[i]]
  }
  return lead == null ? rest : [lead, ...rest]
}

/** `[from, from+1, ... to-1]` */
export function range(from: number, to: number): number[] {
  const out: number[] = []
  for (let i = from; i < to; i++) out.push(i)
  return out
}

/**
 * The play order after `count` tracks were spliced into the queue at index `at`
 * (so old indices >= `at` moved up by `count`). The new indices go into the
 * order right after queue index `after`, or at the end when `after` is null or
 * not in the order.
 */
export function orderAfterInsert(order: number[], at: number, count: number, after: number | null): number[] {
  const shifted = order.map((i) => (i >= at ? i + count : i))
  const added = range(at, at + count)
  const pos = after == null ? -1 : shifted.indexOf(after)
  if (pos < 0) return [...shifted, ...added]
  return [...shifted.slice(0, pos + 1), ...added, ...shifted.slice(pos + 1)]
}

/** The play order after queue index `index` was removed (later indices move down by one). */
export function orderAfterRemove(order: number[], index: number): number[] {
  return order.filter((i) => i !== index).map((i) => (i > index ? i - 1 : i))
}

/** A copy of `arr` with the item at `from` moved so it ends up at index `to`. */
export function arrayMove<T>(arr: readonly T[], from: number, to: number): T[] {
  const out = [...arr]
  const [item] = out.splice(from, 1)
  out.splice(to, 0, item)
  return out
}

/** Where the item that sat at index `i` ends up after `arrayMove(arr, from, to)`. */
export function indexAfterMove(i: number, from: number, to: number): number {
  if (i === from) return to
  if (from < i && i <= to) return i - 1
  if (to <= i && i < from) return i + 1
  return i
}
