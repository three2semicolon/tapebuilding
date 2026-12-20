import { useCallback, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'

/**
 * The library's search, sort, paging and view settings, kept in the URL
 * (`/library?q=foo&sort=album&page=3`) so back/forward and a copied link
 * restore them. Defaults are left out of the URL, and anything unreadable
 * falls back to its default, so a hand-edited URL can't break the page.
 *
 * Route-param modes (`/album/:id`, `/artist/:name`) keep their artist/album in
 * the path; they use the same hook for everything else.
 */

export const PAGE_SIZES = [50, 100, 250, 500] as const
export const DEFAULT_PAGE_SIZE = 100

export const SORT_KEYS = ['artist', 'album', 'title', 'path', 'year'] as const
export type LibrarySort = (typeof SORT_KEYS)[number]

export interface LibraryUrlState {
  q: string
  sort: LibrarySort
  dir: 'asc' | 'desc'
  /** 1-based */
  page: number
  size: number
  artist: string
  album: string
  playlist: string
  /** "1994", "1990-1999" or "1990s"; sent to the backend as typed */
  year: string
  /** '' = not in the URL: use the remembered choice (see LibraryView) */
  view: '' | 'list' | 'grid'
}

export const LIBRARY_DEFAULTS: LibraryUrlState = {
  q: '',
  sort: 'artist',
  dir: 'asc',
  page: 1,
  size: DEFAULT_PAGE_SIZE,
  artist: '',
  album: '',
  playlist: '',
  year: '',
  view: '',
}

const KEYS = ['q', 'sort', 'dir', 'page', 'size', 'artist', 'album', 'playlist', 'year', 'view'] as const

export function parseLibrarySearch(sp: URLSearchParams): LibraryUrlState {
  const sort = sp.get('sort')
  const dir = sp.get('dir')
  const size = Number(sp.get('size'))
  const page = Number(sp.get('page'))
  const view = sp.get('view')
  return {
    q: sp.get('q') ?? '',
    sort: (SORT_KEYS as readonly string[]).includes(sort ?? '') ? (sort as LibrarySort) : LIBRARY_DEFAULTS.sort,
    dir: dir === 'desc' ? 'desc' : 'asc',
    page: Number.isInteger(page) && page >= 1 ? page : 1,
    size: (PAGE_SIZES as readonly number[]).includes(size) ? size : DEFAULT_PAGE_SIZE,
    artist: sp.get('artist') ?? '',
    album: sp.get('album') ?? '',
    playlist: sp.get('playlist') ?? '',
    year: sp.get('year') ?? '',
    view: view === 'grid' || view === 'list' ? view : '',
  }
}

/** Write `state` into a copy of `base`, leaving other params alone and omitting defaults. */
export function buildLibrarySearch(
  state: LibraryUrlState,
  base: URLSearchParams = new URLSearchParams()
): URLSearchParams {
  const next = new URLSearchParams(base)
  for (const k of KEYS) next.delete(k)
  for (const k of KEYS) {
    const v = state[k]
    if (v !== LIBRARY_DEFAULTS[k] && v !== '') next.set(k, String(v))
  }
  return next
}

export interface SetLibraryOptions {
  /** Replace the current history entry instead of adding one. */
  replace?: boolean
}

export function useLibraryUrlState() {
  const [searchParams, setSearchParams] = useSearchParams()
  const raw = searchParams.toString()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const state = useMemo(() => parseLibrarySearch(searchParams), [raw])

  const update = useCallback(
    (patch: Partial<LibraryUrlState>, opts: SetLibraryOptions = {}) => {
      setSearchParams(
        (prev) => buildLibrarySearch({ ...parseLibrarySearch(prev), ...patch }, prev),
        { replace: opts.replace ?? false }
      )
    },
    [setSearchParams]
  )

  return { state, update }
}
