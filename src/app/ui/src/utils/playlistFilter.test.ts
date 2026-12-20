import { describe, it, expect } from 'vitest'
import { filterRows, isBlankQuery } from './playlistFilter'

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
