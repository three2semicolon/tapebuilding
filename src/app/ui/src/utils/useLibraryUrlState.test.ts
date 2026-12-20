import { describe, it, expect } from 'vitest'
import {
  buildLibrarySearch,
  LIBRARY_DEFAULTS,
  parseLibrarySearch,
  type LibraryUrlState,
} from './useLibraryUrlState'

const parse = (s: string) => parseLibrarySearch(new URLSearchParams(s))

describe('library URL state', () => {
  it('an empty URL gives the defaults', () => {
    expect(parse('')).toEqual(LIBRARY_DEFAULTS)
  })

  it('defaults are left out of the URL', () => {
    expect(buildLibrarySearch(LIBRARY_DEFAULTS).toString()).toBe('')
    expect(buildLibrarySearch({ ...LIBRARY_DEFAULTS, q: 'foo', page: 3 }).toString()).toBe('q=foo&page=3')
  })

  it('round-trips every field', () => {
    const state: LibraryUrlState = {
      q: 'a & b',
      sort: 'album',
      dir: 'desc',
      page: 4,
      size: 250,
      artist: 'AC/DC',
      album: 'Back in Black',
      playlist: 'none',
      year: '1990s',
      view: 'grid',
    }
    expect(parse(buildLibrarySearch(state).toString())).toEqual(state)
  })

  it('falls back to defaults for unreadable values', () => {
    const s = parse('sort=bogus&dir=up&page=0&size=7&view=cards')
    expect(s.sort).toBe('artist')
    expect(s.dir).toBe('asc')
    expect(s.page).toBe(1)
    expect(s.size).toBe(100)
    expect(s.view).toBe('')
    expect(parse('view=list').view).toBe('list')
    expect(parse('page=2.5').page).toBe(1)
    expect(parse('page=abc').page).toBe(1)
    expect(parse('sort=year').sort).toBe('year')
  })

  it('keeps params it does not own', () => {
    const out = buildLibrarySearch({ ...LIBRARY_DEFAULTS, q: 'x' }, new URLSearchParams('other=1&page=9'))
    expect(out.get('other')).toBe('1')
    expect(out.get('q')).toBe('x')
    expect(out.has('page')).toBe(false)
  })
})
