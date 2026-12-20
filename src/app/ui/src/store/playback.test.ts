import { describe, it, expect } from 'vitest'
import { toPlayerTrack } from './playback'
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
