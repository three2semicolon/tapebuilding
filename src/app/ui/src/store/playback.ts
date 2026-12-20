/**
 * Helpers for starting playback from a list of table rows (library, album,
 * playlist). Everything goes through the single global player (PlayerBar).
 */

import { type LibraryRow, type PlaylistEntry } from '@/services/api'
import { usePlayerStore, type PlayerTrack } from './usePlayerStore'

export type PlayableRow = LibraryRow | PlaylistEntry

/** Crate-relative path used for /files/ URLs and now-playing highlighting. */
function relOf(row: PlayableRow): string | null {
  return 'rel' in row ? row.rel || row.path || null : row.crate_rel || row.path || null
}

export function toPlayerTrack(row: PlayableRow): PlayerTrack | null {
  if ('exists' in row && row.exists === false) return null
  const rel = relOf(row)
  if (!rel) return null
  return {
    path: rel,
    crateRel: rel,
    title: row.title,
    artist: row.artist,
    album: row.album,
    duration: row.length,
  }
}

/** Replace the queue with `rows` and start playing at a random track, shuffle on. */
export function shuffleRows(rows: readonly PlayableRow[]): void {
  const tracks = rows.map(toPlayerTrack).filter((t): t is PlayerTrack => t !== null)
  usePlayerStore.getState().playShuffled(tracks)
}

/** Replace the queue with `rows` and start playing at `start`. */
export function playRows(rows: readonly PlayableRow[], start: PlayableRow): void {
  const items: { row: PlayableRow; track: PlayerTrack }[] = []
  for (const row of rows) {
    const track = toPlayerTrack(row)
    if (track) items.push({ row, track })
  }
  if (items.length === 0) return
  const i = items.findIndex((it) => it.row === start)
  usePlayerStore.getState().playQueue(
    items.map((it) => it.track),
    i >= 0 ? i : 0
  )
}
