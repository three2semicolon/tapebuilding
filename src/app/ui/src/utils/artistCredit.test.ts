import { describe, expect, it } from 'vitest'
import { SLASH_CREDIT_ALLOWLIST, artistPath, firstArtist, splitSlashCredit } from './artistCredit'

describe('splitSlashCredit', () => {
  it('splits a shared credit on "/"', () => {
    expect(splitSlashCredit('A/B')).toEqual(['A', 'B'])
    expect(splitSlashCredit(' A / B / C ')).toEqual(['A', 'B', 'C'])
  })

  it('keeps allowlisted credits whole, also inside a longer credit', () => {
    expect(splitSlashCredit('AC/DC')).toEqual(['AC/DC'])
    expect(splitSlashCredit('AC/DC/Someone')).toEqual(['AC/DC', 'Someone'])
    expect(splitSlashCredit('Someone/AC/DC')).toEqual(['Someone', 'AC/DC'])
    expect(splitSlashCredit('A/T/O/S')).toEqual(['A/T/O/S'])
  })

  it('does not split on commas, ampersands or spaced slashes of an allowlisted name', () => {
    expect(splitSlashCredit('Simon & Garfunkel')).toEqual(['Simon & Garfunkel'])
    expect(splitSlashCredit('Crosby, Stills')).toEqual(['Crosby, Stills'])
    // the allowlist only matches when written exactly, as on the backend
    expect(splitSlashCredit('AC / DC')).toEqual(['AC', 'DC'])
  })

  it('returns [] for an empty credit and drops empty parts', () => {
    expect(splitSlashCredit('')).toEqual([])
    expect(splitSlashCredit(null)).toEqual([])
    expect(splitSlashCredit('A//B/')).toEqual(['A', 'B'])
  })

  it('matches the backend allowlist (see tests/app/test_artists.py)', () => {
    expect([...SLASH_CREDIT_ALLOWLIST].sort()).toEqual(['30/70', 'A/T/O/S', 'AC/DC', 'Mono/Poly'])
  })
})

describe('artistPath / firstArtist', () => {
  it('encodes the name as one path segment', () => {
    expect(artistPath('AC/DC')).toBe('/artist/AC%2FDC')
    expect(artistPath('  Mr. X ')).toBe('/artist/Mr.%20X')
  })

  it('goes to the first artist of a shared credit', () => {
    expect(firstArtist('A/B')).toBe('A')
    expect(firstArtist('AC/DC')).toBe('AC/DC')
    expect(firstArtist('')).toBe('')
  })
})
