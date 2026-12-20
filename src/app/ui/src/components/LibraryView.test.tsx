import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { LibraryView } from './LibraryView'
import { api } from '@/services/api'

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
          <Route path="/artist/:name" element={<LibraryView />} />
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

  it('editing the artist box on /artist/:name leaves for /library with that filter', async () => {
    const user = userEvent.setup()
    renderAt('/artist/Foo')
    await waitFor(() =>
      expect(api.getLibrary).toHaveBeenLastCalledWith(expect.objectContaining({ artist: 'Foo' }))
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
