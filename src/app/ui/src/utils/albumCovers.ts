import type { LibraryRow, PlaylistEntry } from '@/services/api'

type Row = LibraryRow | PlaylistEntry

const albumKey = (t: Row): string | null => {
  const by = 'albumartist' in t ? t.albumartist : ''
  return by && t.album ? `${by}\u0000${t.album}` : null
}

/**
 * One cover request per album: returns the path whose art a row should show.
 * Every track of an album points at the first one seen, so the browser fetches
 * (and caches) a single image. Rows without an album artist and album keep their own.
 */
export function albumCoverPaths(tracks: readonly Row[]): (track: Row) => string | null {
  const first = new Map<string, string>()
  for (const t of tracks) {
    const key = albumKey(t)
    if (key && t.crate_rel && !first.has(key)) first.set(key, t.crate_rel)
  }
  return (t) => {
    if (!t.crate_rel) return null
    const key = albumKey(t)
    return (key && first.get(key)) || t.crate_rel
  }
}
