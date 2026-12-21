import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom'
import { PlaylistDetailView } from './PlaylistDetailView'
import { api, type PlaylistEntry } from '@/services/api'
import { usePlayerStore } from '@/store/usePlayerStore'

function Nav() {
  const navigate = useNavigate()
  return (
    <>
      <button onClick={() => navigate('/playlist/One.m3u8')}>go one</button>
      <button onClick={() => navigate('/playlist/Two.m3u8')}>go two</button>
    </>
  )
}

beforeAll(() => {
  // The track table is virtualized; jsdom has no layout, so give elements a size
  // or no rows render.
  for (const prop of ['offsetHeight', 'clientHeight']) {
    Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, value: 800 })
  }
  for (const prop of ['offsetWidth', 'clientWidth']) {
    Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, value: 1000 })
  }
  Element.prototype.getBoundingClientRect = function () {
    return { x: 0, y: 0, top: 0, left: 0, right: 1000, bottom: 800, width: 1000, height: 800, toJSON() {} } as DOMRect
  }
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})

afterEach(() => vi.restoreAllMocks())

describe('PlaylistDetailView title', () => {
  it('follows the route when switching playlists, and drops a half-done rename', async () => {
    vi.spyOn(api, 'getPlaylist').mockImplementation((async (name: string) => ({
      name,
      kind: 'local',
      source_id: null,
      cover: null,
      etag: 'e',
      edited: false,
      entries: [],
      ghosts: [],
      duration: 0,
    })) as never)
    const user = userEvent.setup()

    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/playlist/One.m3u8']}>
          <Nav />
          <Routes>
            <Route path="/playlist/:name" element={<PlaylistDetailView />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )

    const heading = () => screen.getByRole('heading', { level: 2 })
    await waitFor(() => expect(heading()).toHaveTextContent('One'))
    expect(heading()).not.toHaveTextContent('.m3u8')
    expect(document.title).toBe('one · the crate')

    // start a rename, then switch playlists from the sidebar
    await user.click(screen.getByRole('button', { name: 'rename' }))
    expect(screen.getByRole('textbox')).toHaveValue('One')
    await user.click(screen.getByRole('button', { name: 'go two' }))

    await waitFor(() => expect(heading()).toHaveTextContent('Two'))
    expect(document.title).toBe('two · the crate')
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'go one' }))
    await waitFor(() => expect(heading()).toHaveTextContent('One'))
  })
  it('renames with the extension put back, while the box shows the name without it', async () => {
    vi.spyOn(api, 'getPlaylist').mockResolvedValue({
      name: 'Mix.m3u8', kind: 'local', source_id: null, cover: null, etag: 'e',
      edited: false, entries: [], ghosts: [], duration: 0,
    } as never)
    const rename = vi.spyOn(api, 'renamePlaylist').mockResolvedValue({ ok: true, name: 'Best.m3u8' })
    const user = userEvent.setup()

    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/playlist/Mix.m3u8']}>
          <Routes>
            <Route path="/playlist/:name" element={<PlaylistDetailView />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )
    await waitFor(() => expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Mix'))
    await user.click(screen.getByRole('button', { name: 'rename' }))
    const box = screen.getByRole('textbox')
    await user.clear(box)
    await user.type(box, 'Best')
    await user.click(screen.getByRole('button', { name: 'save' }))

    await waitFor(() => expect(rename).toHaveBeenCalledWith('Mix.m3u8', 'Best.m3u8'))
  })
  it('filters rows by title/artist/album, hints that reordering is off, and plays the filtered list', async () => {
    const e = (id: number, artist: string, title: string, album: string, exists = true): PlaylistEntry => ({
      id,
      track_id: '',
      artist,
      title,
      album,
      length: 100,
      path: `/crate/${id}.mp3`,
      rel: `../${id}.mp3`,
      crate_rel: exists ? `${id}.mp3` : '',
      exists,
      local: false,
      extinf: null,
    })
    vi.spyOn(api, 'getPlaylist').mockResolvedValue({
      name: 'Mix.m3u8',
      kind: 'local',
      source_id: null,
      cover: null,
      etag: 'e',
      edited: false,
      entries: [e(0, 'Radiohead', 'Karma Police', 'OK Computer'), e(1, 'New Order', 'Blue Monday', 'Power'), e(2, 'Radiohead', 'Airbag', 'OK Computer')],
      ghosts: [e(3, 'Radiohead', 'Gone Track', 'The Bends', false), e(4, 'Other', 'Missing', 'Nope', false)],
      duration: 300,
    } as never)
    usePlayerStore.getState().playQueue([], 0)
    const user = userEvent.setup()

    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/playlist/Mix.m3u8']}>
          <Routes>
            <Route path="/playlist/:name" element={<PlaylistDetailView />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )
    await waitFor(() => screen.getByText('Blue Monday'))
    expect(screen.getByRole('heading', { level: 3, name: '3 tracks' })).toBeInTheDocument()
    expect(screen.queryByText(/reordering is off/)).not.toBeInTheDocument()

    await user.type(screen.getByLabelText('Search this playlist'), 'radiohead')

    expect(screen.queryByText('Blue Monday')).not.toBeInTheDocument()
    expect(screen.getByText('Karma Police')).toBeInTheDocument()
    expect(screen.getByText('Airbag')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 3, name: '2 of 3 tracks' })).toBeInTheDocument()
    expect(screen.getByText(/reordering is off while searching/)).toBeInTheDocument()
    // ghosts are filtered too
    expect(screen.getByText('Gone Track')).toBeInTheDocument()
    expect(screen.queryByText('Missing')).not.toBeInTheDocument()

    // clicking a row queues only what is shown
    await user.click(screen.getByText('Airbag'))
    expect(usePlayerStore.getState().queue.map((t) => t.title)).toEqual(['Karma Police', 'Airbag'])

    // Escape clears the search
    await user.type(screen.getByLabelText('Search this playlist'), '{Escape}')
    await waitFor(() => screen.getByText('Blue Monday'))
    expect(screen.queryByText(/reordering is off/)).not.toBeInTheDocument()
  })
})
