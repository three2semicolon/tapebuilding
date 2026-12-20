/**
 * Drag-reorder mapping for playlist rows.
 *
 * The table shows only on-disk entries, but the `move` op works on the FULL
 * file list, ghosts included, and an entry's `id` is its index in that full
 * list. So a drop position in the displayed list is not a valid `to`.
 *
 * `to` is "the final index of the moved item after it has been popped", and
 * dropping on row T means the item takes row T's place. In both directions
 * that is exactly the dropped-on entry's own `id`:
 *   - moving down: after the pop the target sits at id-1, and the item goes
 *     right after it, at id;
 *   - moving up: the target keeps index id, and the item goes right before it.
 */
export interface HasId {
  id: number
}

export function moveOpForDrop(
  entries: readonly HasId[],
  fromIndex: number,
  toIndex: number
): { ids: number[]; to: number } | null {
  const moving = entries[fromIndex]
  const target = entries[toIndex]
  if (!moving || !target || fromIndex === toIndex) return null
  if (moving.id == null || target.id == null) return null
  return { ids: [moving.id], to: target.id }
}

/** Same move applied to the displayed list (for the optimistic update). */
export function moveInDisplay<T>(entries: readonly T[], fromIndex: number, toIndex: number): T[] {
  const next = [...entries]
  const [moved] = next.splice(fromIndex, 1)
  next.splice(toIndex, 0, moved)
  return next
}
