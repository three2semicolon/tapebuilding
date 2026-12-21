import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { LibraryView } from './LibraryView'
import { api } from '@/services/api'
import { usePlayerStore } from '@/store/usePlayerStore'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: false, refetchOnWindowFocus: false },
  },
})

function renderView() {
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/library']}>
        <LibraryView />
      </MemoryRouter>
    </QueryClientProvider>
  )
}

describe('LibraryView search focus', () => {
  beforeEach(() => {
    vi.spyOn(api, 'getLibrary').mockResolvedValue({
      total: 0,
      rows: [],
      archive_path: '',
      scanning: false,
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('keeps focus on the search input while typing and sends one request after debounce', async () => {
    renderView()

    const input = screen.getByPlaceholderText('artist / album / title / year')

    // Initial request fires on mount with empty query
    expect(api.getLibrary).toHaveBeenCalledTimes(1)
    expect(api.getLibrary).toHaveBeenLastCalledWith(
      expect.objectContaining({ q: undefined })
    )

    // Input is focused by the mount effect
    expect(document.activeElement).toBe(input)

    // Type 10 characters; each keystroke resets the 250 ms debounce
    const user = userEvent.setup()
    await user.type(input, 'aaaaaaaaaa')

    // Focus is retained while typing
    expect(document.activeElement).toBe(input)

    // Only the initial request so far (debounce collapses keystrokes)
    expect(api.getLibrary).toHaveBeenCalledTimes(1)

    // Wait for the 250 ms debounce to commit and trigger a single refetch
    await waitFor(() => {
      expect(api.getLibrary).toHaveBeenCalledTimes(2)
    }, { timeout: 2000 })

    // The second request carries the full typed query
    expect(api.getLibrary).toHaveBeenLastCalledWith(
      expect.objectContaining({ q: 'aaaaaaaaaa' })
    )

    // Focus is still on the input after the request
    expect(document.activeElement).toBe(input)
  })
})

function LocationProbe() {
  const loc = useLocation()
  const navigate = useNavigate()
  return (
    <div>
      <span data-testid="search">{loc.search}</span>
      <button onClick={() => navigate(-1)}>history-back</button>
      <button onClick={() => navigate(1)}>history-forward</button>
    </div>
  )
}

function renderAt(entry: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <LocationProbe />
        <Routes>
          <Route path="/library" element={<LibraryView />} />
          <Route path="/album/:id" element={<LibraryView />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  )
}

describe('LibraryView paging and URL state', () => {
  beforeEach(() => {
    vi.spyOn(api, 'listPlaylists').mockResolvedValue({ playlists: [] } as never)
    vi.spyOn(api, 'getLibrary').mockResolvedValue({
      total: 250,
      rows: [],
      archive_path: '',
      scanning: false,
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('opens a URL with settings in it as that view', async () => {
    renderAt('/library?q=foo&sort=album&dir=desc&page=2&size=50')
    await waitFor(() => expect(api.getLibrary).toHaveBeenCalled())
    expect(api.getLibrary).toHaveBeenLastCalledWith(
      expect.objectContaining({ q: 'foo', sort: 'album', dir: 'desc', offset: 50, limit: 50 })
    )
    expect(screen.getByPlaceholderText('artist / album / title / year')).toHaveValue('foo')
    expect(await screen.findByText(/page 2 of 5/)).toBeInTheDocument()
  })

  it('pages with next/previous and back/forward moves between pages', async () => {
    const user = userEvent.setup()
    renderAt('/library')
    await screen.findByText(/page 1 of 3/)

    await user.click(screen.getByRole('button', { name: 'next' }))
    expect(screen.getByTestId('search')).toHaveTextContent('?page=2')
    await waitFor(() =>
      expect(api.getLibrary).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 100, limit: 100 }))
    )

    await user.click(screen.getByRole('button', { name: 'next' }))
    expect(screen.getByTestId('search')).toHaveTextContent('?page=3')

    await user.click(screen.getByRole('button', { name: 'history-back' }))
    expect(screen.getByTestId('search')).toHaveTextContent('?page=2')
    expect(await screen.findByText(/page 2 of 3/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'history-forward' }))
    expect(await screen.findByText(/page 3 of 3/)).toBeInTheDocument()
  })

  it('a new search goes back to page 1 and back restores the old search and page', async () => {
    const user = userEvent.setup()
    renderAt('/library?page=3')
    await screen.findByText(/page 3 of 3/)

    const input = screen.getByPlaceholderText('artist / album / title / year')
    await user.type(input, 'foo')
    await waitFor(() => expect(screen.getByTestId('search')).toHaveTextContent('?q=foo'), { timeout: 2000 })
    expect(api.getLibrary).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'foo', offset: 0 }))

    await user.click(screen.getByRole('button', { name: 'history-back' }))
    expect(screen.getByTestId('search')).toHaveTextContent('?page=3')
    await waitFor(() => expect(input).toHaveValue(''))
    expect(await screen.findByText(/page 3 of 3/)).toBeInTheDocument()
  })

  it('changing the sort resets to page 1; page size resets too', async () => {
    const user = userEvent.setup()
    renderAt('/library?page=2')
    await screen.findByText(/page 2 of 3/)

    await user.selectOptions(screen.getByLabelText('sort'), 'title')
    expect(screen.getByTestId('search')).toHaveTextContent('?sort=title')
    expect(screen.getByTestId('search')).not.toHaveTextContent('page=')

    await user.click(screen.getByRole('button', { name: 'next' }))
    await user.selectOptions(screen.getByLabelText('per page'), '250')
    expect(screen.getByTestId('search')).toHaveTextContent('size=250')
    expect(screen.getByTestId('search')).not.toHaveTextContent('page=')
    expect(await screen.findByText(/page 1 of 1/)).toBeInTheDocument()
  })

  it('a page past the end is replaced by the last page', async () => {
    renderAt('/library?page=9')
    expect(await screen.findByText(/page 3 of 3/)).toBeInTheDocument()
    expect(screen.getByTestId('search')).toHaveTextContent('?page=3')
  })

  it('editing the artist box on /album/:id leaves for /library with that filter', async () => {
    const user = userEvent.setup()
    renderAt('/album/Foo%7COne')
    await waitFor(() =>
      expect(api.getLibrary).toHaveBeenLastCalledWith(
        expect.objectContaining({ artist: 'Foo', album: 'One' })
      )
    )
    const artist = await screen.findByPlaceholderText('artist contains')
    await user.clear(artist)
    await user.type(artist, 'Bar')
    await waitFor(() => expect(screen.getByTestId('search')).toHaveTextContent('artist=Bar'), { timeout: 2000 })
    expect(api.getLibrary).toHaveBeenLastCalledWith(expect.objectContaining({ artist: 'Bar' }))
  })
})

describe('LibraryView year', () => {
  beforeEach(() => {
    vi.spyOn(api, 'listPlaylists').mockResolvedValue({ playlists: [] } as never)
    vi.spyOn(api, 'getLibrary').mockResolvedValue({
      total: 1,
      rows: [
        {
          path: '/c/a.mp3', crate_rel: 'albums/a.mp3', artist: 'A', albumartist: 'A', album: 'One',
          title: 'x', track: 1, disc: 1, year: 1994, length: 60, url: '/files/a.mp3',
        },
      ],
      archive_path: '',
      scanning: false,
    })
  })
  afterEach(() => vi.restoreAllMocks())

  it('sorts by year, and the sort goes in the URL', async () => {
    const user = userEvent.setup()
    renderAt('/library')
    await user.selectOptions(screen.getByLabelText('sort'), 'year')
    expect(screen.getByTestId('search')).toHaveTextContent('?sort=year')
    await waitFor(() =>
      expect(api.getLibrary).toHaveBeenLastCalledWith(expect.objectContaining({ sort: 'year' }))
    )
  })

  it('a year in the URL opens the filter and is sent to the API', async () => {
    renderAt('/library?year=1990s')
    await waitFor(() =>
      expect(api.getLibrary).toHaveBeenLastCalledWith(expect.objectContaining({ year: '1990s' }))
    )
    expect(await screen.findByPlaceholderText('1994, 1990-1999 or 1990s')).toHaveValue('1990s')
  })

  it('typing a year commits to the URL and shows the year column', async () => {
    const user = userEvent.setup()
    renderAt('/library')
    await user.click(screen.getByRole('button', { name: 'advanced search' }))
    await user.type(screen.getByPlaceholderText('1994, 1990-1999 or 1990s'), '1994')
    await waitFor(() => expect(screen.getByTestId('search')).toHaveTextContent('year=1994'), { timeout: 2000 })
    expect(api.getLibrary).toHaveBeenLastCalledWith(expect.objectContaining({ year: '1994', offset: 0 }))
    expect(screen.getByText('Year')).toBeInTheDocument()
  })
})

describe('LibraryView play all', () => {
  const mk = (i: number) => ({
    path: `/c/${i}.mp3`, crate_rel: `albums/${i}.mp3`, artist: 'A', albumartist: 'A', album: 'One',
    title: `t${i}`, track: i, disc: 1, year: 1994, length: 60, url: `/files/${i}.mp3`,
  })

  beforeEach(() => {
    usePlayerStore.setState({ queue: [], track: null, currentIndex: null, isPlaying: false })
    vi.spyOn(api, 'listPlaylists').mockResolvedValue({ playlists: [] } as never)
    // 5 matching tracks; honours offset/limit like the real endpoint
    vi.spyOn(api, 'getLibrary').mockImplementation(async (p) => {
      const all = Array.from({ length: 5 }, (_, i) => mk(i))
      const off = p?.offset ?? 0
      return { total: 5, rows: all.slice(off, off + (p?.limit ?? 50)), archive_path: '', scanning: false }
    })
  })
  afterEach(() => vi.restoreAllMocks())

  it('queues every matching track, not just the page, and starts playing', async () => {
    const user = userEvent.setup()
    renderAt('/library?q=foo&size=50&sort=album')
    const btn = await screen.findByRole('button', { name: /play all \(5\)/ })
    await waitFor(() => expect(btn).toBeEnabled())
    await user.click(btn)
    await waitFor(() => expect(usePlayerStore.getState().queue).toHaveLength(5))
    const s = usePlayerStore.getState()
    expect(s.isPlaying).toBe(true)
    expect(s.currentIndex).toBe(0)
    expect(s.queue.map((t) => t.title)).toEqual(['t0', 't1', 't2', 't3', 't4'])
    // the walk carried the search and sort, from offset 0 with the big chunk
    expect(api.getLibrary).toHaveBeenCalledWith(
      expect.objectContaining({ q: 'foo', sort: 'album', offset: 0, limit: 2000 })
    )
  })

  it('is disabled when nothing matches', async () => {
    vi.spyOn(api, 'getLibrary').mockResolvedValue({ total: 0, rows: [], archive_path: '', scanning: false })
    renderAt('/library')
    expect(await screen.findByRole('button', { name: /play all \(0\)/ })).toBeDisabled()
  })

  it('queue all appends every matching track after the current queue without interrupting playback', async () => {
    const user = userEvent.setup()
    const existing = { ...mk(99), title: 'already', crateRel: 'albums/99.mp3' } as never
    usePlayerStore.setState({ queue: [existing], track: existing, currentIndex: 0, isPlaying: true })
    renderAt('/library?q=foo&size=50&sort=album')
    const btn = await screen.findByRole('button', { name: /queue all/ })
    await waitFor(() => expect(btn).toBeEnabled())
    await user.click(btn)
    await waitFor(() => expect(usePlayerStore.getState().queue).toHaveLength(6))
    const s = usePlayerStore.getState()
    expect(s.queue.map((t) => t.title)).toEqual(['already', 't0', 't1', 't2', 't3', 't4'])
    expect(s.currentIndex).toBe(0)
    expect(s.isPlaying).toBe(true)
    expect(api.getLibrary).toHaveBeenCalledWith(
      expect.objectContaining({ q: 'foo', sort: 'album', offset: 0, limit: 2000 })
    )
  })

  it('queue all is disabled when nothing matches', async () => {
    vi.spyOn(api, 'getLibrary').mockResolvedValue({ total: 0, rows: [], archive_path: '', scanning: false })
    renderAt('/library')
    expect(await screen.findByRole('button', { name: /queue all/ })).toBeDisabled()
  })
})

describe('LibraryView list/grid choice', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.spyOn(api, 'listPlaylists').mockResolvedValue({ playlists: [] } as never)
    vi.spyOn(api, 'getLibrary').mockResolvedValue({ total: 0, rows: [], archive_path: '', scanning: false })
  })
  afterEach(() => vi.restoreAllMocks())

  it('the toggle writes the URL and is remembered for next time', async () => {
    const user = userEvent.setup()
    const first = renderAt('/library')
    await user.click(await screen.findByRole('button', { name: 'grid' }))
    expect(screen.getByTestId('search')).toHaveTextContent('view=grid')
    expect(localStorage.getItem('libraryView')).toContain('grid')
    first.unmount()

    renderAt('/library') // no view in the URL: the remembered one applies
    expect(await screen.findByRole('button', { name: 'list' })).toBeInTheDocument()
  })

  it('a view in the URL wins over the remembered one', async () => {
    localStorage.setItem('libraryView', JSON.stringify('grid'))
    renderAt('/library?view=list')
    expect(await screen.findByRole('button', { name: 'grid' })).toBeInTheDocument()
  })
})

describe('LibraryView selection bar', () => {
  const mk = (i: number) => ({
    path: `/c/${i}.mp3`, crate_rel: `albums/${i}.mp3`, artist: 'A', albumartist: 'A', album: 'One',
    title: `t${i}`, track: i, disc: 1, year: 1994, length: 60, url: `/files/${i}.mp3`,
  })
  beforeEach(() => {
    usePlayerStore.setState({ queue: [], track: null, currentIndex: null, isPlaying: false })
    vi.spyOn(api, 'listPlaylists').mockResolvedValue({ playlists: [] } as never)
    vi.spyOn(api, 'getLibrary').mockResolvedValue({
      total: 3, rows: [0, 1, 2].map(mk), archive_path: '', scanning: false,
    } as never)
  })
  afterEach(() => vi.restoreAllMocks())

  it('Ctrl+A selects the page, the bar plays the selection, Esc clears it', async () => {
    const user = userEvent.setup()
    renderAt('/library')
    await screen.findByText('t0')
    expect(screen.queryByRole('toolbar')).not.toBeInTheDocument()
    await user.keyboard('{Control>}a{/Control}')
    expect(await screen.findByText('3 selected')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /select page/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Play selected' }))
    await waitFor(() => expect(usePlayerStore.getState().queue).toHaveLength(3))
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('toolbar')).not.toBeInTheDocument())
  })

  it('Ctrl+A takes every matching track across pages, and the selection survives paging', async () => {
    const user = userEvent.setup()
    // 5 matches, but a normal page request only returns the first 2
    vi.spyOn(api, 'getLibrary').mockImplementation(async (p) => {
      const all = [0, 1, 2, 3, 4].map(mk)
      const off = p?.offset ?? 0
      const lim = (p?.limit ?? 50) >= 2000 ? 2000 : 2
      return { total: 5, rows: all.slice(off, off + lim), archive_path: '', scanning: false } as never
    })
    renderAt('/library?size=50')
    await screen.findByText('t0')
    await user.keyboard('{Control>}a{/Control}')
    expect(await screen.findByText('5 selected')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Play selected' }))
    await waitFor(() => expect(usePlayerStore.getState().queue.map((t) => t.title)).toEqual(['t0', 't1', 't2', 't3', 't4']))
  })

  it('a new search drops the selection', async () => {
    const user = userEvent.setup()
    renderAt('/library')
    await screen.findByText('t0')
    await user.keyboard('{Control>}a{/Control}')
    expect(await screen.findByText('3 selected')).toBeInTheDocument()
    await user.type(screen.getByPlaceholderText('artist / album / title / year'), 'zz')
    await waitFor(() => expect(screen.queryByRole('toolbar')).not.toBeInTheDocument(), { timeout: 2000 })
  })
})

describe('LibraryView tab title', () => {
  beforeEach(() => {
    vi.spyOn(api, 'listPlaylists').mockResolvedValue({ playlists: [] } as never)
    vi.spyOn(api, 'getLibrary').mockResolvedValue({ total: 0, rows: [], archive_path: '', scanning: false })
  })
  afterEach(() => vi.restoreAllMocks())

  it('says library, then the search in quotes once there is one', async () => {
    renderAt('/library')
    await waitFor(() => expect(document.title).toBe('library · the crate'))
    cleanup()
    renderAt('/library?q=foo')
    await waitFor(() => expect(document.title).toBe('"foo" · library · the crate'))
  })
})
