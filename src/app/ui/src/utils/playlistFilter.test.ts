import { describe, it, expect } from 'vitest'
import { filterRows, isBlankQuery, filterPlaylists } from './playlistFilter'

const rows = [
  { title: 'Paranoid Android', artist: 'Radiohead', album: 'OK Computer' },
  { title: 'Karma Police', artist: 'Radiohead', album: 'OK Computer' },
  { title: 'Blue Monday', artist: 'New Order', album: 'Power, Corruption & Lies' },
  { title: 'Nothing', artist: null, album: undefined },
]

describe('filterRows', () => {
  it('returns the same array for a blank query', () => {
    expect(filterRows(rows, '')).toBe(rows)
    expect(filterRows(rows, '   ')).toBe(rows)
    expect(isBlankQuery('  ')).toBe(true)
  })
  it('matches title, artist and album, case-insensitively', () => {
    expect(filterRows(rows, 'karma')).toEqual([rows[1]])
    expect(filterRows(rows, 'NEW ORDER')).toEqual([rows[2]])
    expect(filterRows(rows, 'ok computer')).toEqual([rows[0], rows[1]])
  })
  it('requires every word, across fields', () => {
    expect(filterRows(rows, 'radiohead karma')).toEqual([rows[1]])
    expect(filterRows(rows, 'radiohead monday')).toEqual([])
  })
  it('tolerates missing fields', () => {
    expect(filterRows(rows, 'nothing')).toEqual([rows[3]])
  })
})

describe('filterBy / filterPlaylists', () => {
  const pls = [
    { name: 'Road Trip.m3u8', kind: 'local' },
    { name: 'Discover Weekly.m3u8', kind: 'synced' },
    { name: 'Old Road Mix.m3u8', kind: 'detached' },
  ]
  it('returns the same array for a blank query', () => {
    expect(filterPlaylists(pls, '')).toBe(pls)
  })
  it('matches the name case-insensitively, without the extension', () => {
    expect(filterPlaylists(pls, 'road')).toEqual([pls[0], pls[2]])
    expect(filterPlaylists(pls, 'm3u8')).toEqual([])
  })
  it('requires every word, in any order', () => {
    expect(filterPlaylists(pls, 'mix old')).toEqual([pls[2]])
    expect(filterPlaylists(pls, 'road weekly')).toEqual([])
  })
  it('also matches the kind', () => {
    expect(filterPlaylists(pls, 'synced')).toEqual([pls[1]])
    expect(filterPlaylists(pls, 'road local')).toEqual([pls[0]])
  })
})
