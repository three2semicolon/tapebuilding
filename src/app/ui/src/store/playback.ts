/**
 * Helpers for starting playback from a list of table rows (library, album,
 * playlist). Everything goes through the single global player (PlayerBar).
 */

import { type LibraryRow, type PlaylistEntry } from '@/services/api'
import { usePlayerStore, type PlayerTrack } from './usePlayerStore'

export type PlayableRow = LibraryRow | PlaylistEntry

/** Crate-relative path used for /files/ URLs and now-playing highlighting.
 *  Playlist entries also carry `rel` (playlist-relative) and `path` (absolute);
 *  neither is valid for /files/, so only `crate_rel` is used. */
function relOf(row: PlayableRow): string | null {
  return row.crate_rel || null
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
    albumartist: row.albumartist || row.artist,
    duration: row.length,
  }
}

function playableTracks(rows: readonly PlayableRow[]): PlayerTrack[] {
  return rows.map(toPlayerTrack).filter((t): t is PlayerTrack => t !== null)
}

/** Insert `rows` right after the current track (in the given order). Returns how many were playable. */
export function playRowsNext(rows: readonly PlayableRow[]): number {
  const tracks = playableTracks(rows)
  usePlayerStore.getState().playNext(tracks)
  return tracks.length
}

/** Add `rows` to the end of the queue. Returns how many were playable. */
export function queueRows(rows: readonly PlayableRow[]): number {
  const tracks = playableTracks(rows)
  usePlayerStore.getState().addManyToQueue(tracks)
  return tracks.length
}

/** Replace the queue with `rows` and start playing at a random track, shuffle on. */
export function shuffleRows(rows: readonly PlayableRow[]): void {
  usePlayerStore.getState().playShuffled(playableTracks(rows))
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
