/** Case-insensitive word search: over playlist rows, and over the playlists list. */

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
 * Items whose `text(item)` contains every whitespace-separated word of
 * `query`, in any order. The original array is returned untouched for a blank
 * query, so callers can keep referential equality when not filtering.
 */
export function filterBy<T>(items: readonly T[], query: string, text: (item: T) => string): readonly T[] {
  if (isBlankQuery(query)) return items
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return items.filter((item) => {
    const hay = text(item).toLowerCase()
    return words.every((w) => hay.includes(w))
  })
}

/**
 * Rows matching every word of `query` in their title, artist or album (so
 * "radiohead ok computer" matches artist + album).
 */
export function filterRows<T extends Filterable>(rows: readonly T[], query: string): readonly T[] {
  return filterBy(rows, query, (r) => `${r.title ?? ''} ${r.artist ?? ''} ${r.album ?? ''}`)
}

/** Playlists whose name (without `.m3u8`) or kind (local/synced/detached) match every word. */
export function filterPlaylists<T extends { name: string; kind: string }>(
  playlists: readonly T[],
  query: string
): readonly T[] {
  return filterBy(playlists, query, (p) => `${p.name.replace(/\.m3u8?$/i, '')} ${p.kind}`)
}
