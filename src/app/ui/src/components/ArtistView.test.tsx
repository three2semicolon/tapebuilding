import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { ArtistView } from './ArtistView'
import { albumPath } from './AlbumView'
import { api, type ArtistAlbum, type ArtistPage, type LibraryRow } from '@/services/api'
import { usePlayerStore } from '@/store/usePlayerStore'

// the virtualizer needs layout, which jsdom doesn't have
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count, estimateSize }: { count: number; estimateSize: () => number }) => ({
    getTotalSize: () => count * estimateSize(),
    getVirtualItems: () =>
      Array.from({ length: count }, (_, index) => ({
        index,
        key: index,
        start: index * estimateSize(),
        size: estimateSize(),
      })),
  }),
}))

const row = (id: string, title: string, album: string, over: Partial<LibraryRow> = {}): LibraryRow =>
  ({
    path: `/crate/${id}.mp3`,
    crate_rel: `a/${id}.mp3`,
    artist: 'Foo',
    albumartist: 'Foo',
    album,
    title,
    track: 1,
    disc: 1,
    year: 2000,
    length: 60,
    url: `/files/a/${id}.mp3`,
    playlists: [],
    ...over,
  }) as LibraryRow

const block = (id: string, name: string, tracks: LibraryRow[], artist = 'Foo'): ArtistAlbum => ({
  id,
  name,
  artist,
  year: 2000,
  track_count: tracks.length,
  cover: tracks[0]?.crate_rel ?? '',
  tracks,
})

function page(over: Partial<ArtistPage> = {}): ArtistPage {
  const one = block('One', 'First LP', [row('a1', 'Alpha', 'First LP'), row('a2', 'Beta', 'First LP', { track: 2 })])
  const two = block('Two', 'Second LP', [row('b1', 'Gamma', 'Second LP'), row('b2', 'Delta', 'Second LP', { track: 2 })])
  const singles = [row('s1', 'Loose', '')]
  return {
    name: 'Foo',
    track_count: 5,
    album_count: 2,
    albums: [one, two],
    singles,
    appears_on: [
      block('Mix', 'The Mix', [row('v1', 'Guest Spot', 'The Mix', { artist: 'Foo', albumartist: 'Various' })], 'Various'),
    ],
    ...over,
  }
}

function Where() {
  const loc = useLocation()
  return <div data-testid="where">{loc.pathname}</div>
}

function renderAt(entry: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/artist/:name" element={<ArtistView />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  )
}

describe('ArtistView', () => {
  beforeEach(() => {
    localStorage.clear()
    usePlayerStore.setState({ queue: [], currentIndex: null })
    vi.spyOn(api, 'listPlaylists').mockResolvedValue({ playlists: [] } as never)
    vi.spyOn(api, 'getArtist').mockResolvedValue(page())
  })
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('shows albums, singles and appears-on, and sets the tab title', async () => {
    renderAt('/artist/Foo')
    expect(await screen.findByRole('heading', { name: 'Foo' })).toBeInTheDocument()
    expect(screen.getByText('First LP')).toBeInTheDocument()
    expect(screen.getByText('Second LP')).toBeInTheDocument()
    expect(screen.getByText('Alpha')).toBeInTheDocument()
    expect(screen.getByText('Loose')).toBeInTheDocument()
    expect(screen.getByText('appears on')).toBeInTheDocument()
    expect(screen.getByText('The Mix')).toBeInTheDocument()
    expect(document.title).toBe('foo · the crate')
  })

  it('asks the backend for the decoded name when it contains a slash', async () => {
    renderAt('/artist/AC%2FDC')
    await waitFor(() => expect(api.getArtist).toHaveBeenCalledWith('AC/DC'))
  })

  it('collapses albums by default for an artist with more than three, and remembers a toggle', async () => {
    const many = ['1', '2', '3', '4'].map((n) => block(`L${n}`, `LP ${n}`, [row(`l${n}`, `Song ${n}`, `LP ${n}`), row(`m${n}`, `More ${n}`, `LP ${n}`)]))
    vi.mocked(api.getArtist).mockResolvedValue(page({ albums: many, singles: [], appears_on: [] }))
    renderAt('/artist/Foo')
    expect(await screen.findByText('LP 1')).toBeInTheDocument()
    expect(screen.queryByText('Song 1')).not.toBeInTheDocument()

    fireEvent.click(screen.getAllByRole('button', { name: 'Expand' })[0])
    expect(screen.getByText('Song 1')).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('artistSections') ?? '{}')).toEqual({ 'album:L1': true })

    // a remount reads the stored choice
    cleanup()
    renderAt('/artist/Foo')
    expect(await screen.findByText('Song 1')).toBeInTheDocument()
    expect(screen.queryByText('Song 2')).not.toBeInTheDocument()
  })

  it('collapse all / expand all flip every album block', async () => {
    renderAt('/artist/Foo')
    await screen.findByText('Alpha')
    fireEvent.click(screen.getByRole('button', { name: 'collapse all' }))
    expect(screen.queryByText('Alpha')).not.toBeInTheDocument()
    expect(screen.queryByText('Guest Spot')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'expand all' }))
    expect(screen.getByText('Alpha')).toBeInTheDocument()
  })

  it('play all queues the albums in order, then the singles, but not appears-on', async () => {
    renderAt('/artist/Foo')
    fireEvent.click(await screen.findByRole('button', { name: /play all/ }))
    expect(usePlayerStore.getState().queue.map((t) => t.title)).toEqual(['Alpha', 'Beta', 'Gamma', 'Delta', 'Loose'])
  })

  it('clicking a track plays its own album from that track', async () => {
    renderAt('/artist/Foo')
    fireEvent.click((await screen.findByText('Delta')).closest('.track-row') as HTMLElement)
    const s = usePlayerStore.getState()
    expect(s.queue.map((t) => t.title)).toEqual(['Gamma', 'Delta'])
    expect(s.queue[s.currentIndex ?? 0].title).toBe('Delta')
  })

  it('an album title opens the album page', async () => {
    renderAt('/artist/Foo')
    fireEvent.click(await screen.findByText('First LP'))
    expect(screen.getByTestId('where').textContent).toBe(albumPath('Foo', 'First LP'))
  })

  it('says so when the artist has nothing', async () => {
    vi.mocked(api.getArtist).mockResolvedValue(page({ albums: [], singles: [], appears_on: [], track_count: 0, album_count: 0 }))
    renderAt('/artist/Nobody')
    expect(await screen.findByText(/artist not found/)).toBeInTheDocument()
  })
})
