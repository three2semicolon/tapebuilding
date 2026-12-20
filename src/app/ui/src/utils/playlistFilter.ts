/** Case-insensitive title/artist/album search over playlist rows. */

export interface Filterable {
  title?: string | null
  artist?: string | null
  album?: string | null
}

/** True when the query is empty or whitespace only (nothing to filter by). */
export function isBlankQuery(query: string): boolean {
  return query.trim() === ''
}

/**
 * Rows matching every whitespace-separated word of `query` in their title,
 * artist or album (so "radiohead ok computer" matches artist + album). The
 * original array is returned untouched for a blank query, so callers can
 * keep referential equality when not filtering.
 */
export function filterRows<T extends Filterable>(rows: readonly T[], query: string): readonly T[] {
  if (isBlankQuery(query)) return rows
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return rows.filter((r) => {
    const hay = `${r.title ?? ''} ${r.artist ?? ''} ${r.album ?? ''}`.toLowerCase()
    return words.every((w) => hay.includes(w))
  })
}
