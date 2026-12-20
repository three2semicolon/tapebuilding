import { describe, it, expect, beforeEach } from 'vitest'
import { playRowsNext, queueRows, toPlayerTrack } from './playback'
import { usePlayerStore } from './usePlayerStore'
import { type PlaylistEntry } from '@/services/api'

function entry(over: Partial<PlaylistEntry> = {}): PlaylistEntry {
  return {
    id: 0,
    track_id: '',
    artist: 'A',
    title: 'T',
    album: 'Alb',
    length: 100,
    path: '/music/crate/singles/x.mp3',
    rel: '../singles/x.mp3',
    crate_rel: 'singles/x.mp3',
    exists: true,
    local: false,
    extinf: null,
    ...over,
  }
}

describe('toPlayerTrack with playlist entries', () => {
  it('uses crate_rel, never the playlist-relative rel', () => {
    const t = toPlayerTrack(entry())
    expect(t?.path).toBe('singles/x.mp3')
    expect(t?.crateRel).toBe('singles/x.mp3')
    expect(t?.path).not.toContain('..')
  })

  it('returns null when crate_rel is missing, rather than falling back to rel/path', () => {
    expect(toPlayerTrack(entry({ crate_rel: '' }))).toBeNull()
    expect(toPlayerTrack(entry({ crate_rel: undefined }))).toBeNull()
  })

  it('returns null for ghosts', () => {
    expect(toPlayerTrack(entry({ exists: false, crate_rel: '' }))).toBeNull()
  })

  it('carries the album artist, falling back to the artist', () => {
    expect(toPlayerTrack(entry({ albumartist: 'Various' }))?.albumartist).toBe('Various')
    expect(toPlayerTrack(entry())?.albumartist).toBe('A')
  })
})

describe('queueing rows', () => {
  beforeEach(() => {
    usePlayerStore.setState({ track: null, isPlaying: false, queue: [], currentIndex: null, shuffle: false, order: null })
  })

  const rows = [
    entry({ crate_rel: 'x/1.mp3', title: 'One' }),
    entry({ exists: false, crate_rel: '', title: 'Ghost' }),
    entry({ crate_rel: 'x/3.mp3', title: 'Three' }),
  ]

  it('queueRows appends the playable rows only and reports how many', () => {
    expect(queueRows(rows)).toBe(2)
    expect(usePlayerStore.getState().queue.map((q) => q.title)).toEqual(['One', 'Three'])
  })

  it('playRowsNext inserts after the current track and skips ghosts', () => {
    usePlayerStore.getState().playQueue([toPlayerTrack(entry({ title: 'Now' }))!, toPlayerTrack(entry({ title: 'Later' }))!], 0)
    expect(playRowsNext(rows)).toBe(2)
    expect(usePlayerStore.getState().queue.map((q) => q.title)).toEqual(['Now', 'One', 'Three', 'Later'])
  })

  it('reports 0 and leaves the queue alone when nothing is playable', () => {
    expect(queueRows([rows[1]])).toBe(0)
    expect(playRowsNext([rows[1]])).toBe(0)
    expect(usePlayerStore.getState().queue).toEqual([])
  })
})
