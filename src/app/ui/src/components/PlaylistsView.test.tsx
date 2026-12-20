import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { PlaylistsView } from './PlaylistsView'
import { api, type Playlist } from '@/services/api'

const pl = (name: string, kind: Playlist['kind'] = 'local'): Playlist => ({
  name, path: `/pl/${name}`, kind, source_id: null, cover: null, count: 3, duration: 100,
  edited: false, last_synced: 0,
})

const PLAYLISTS = [pl('Road Trip.m3u8'), pl('Discover Weekly.m3u8', 'synced'), pl('Old Road Mix.m3u8', 'detached')]

function Where() {
  const { search } = useLocation()
  const navigate = useNavigate()
  return (
    <>
      <span data-testid="search">{search}</span>
      <button onClick={() => navigate('/elsewhere')}>leave</button>
      <button onClick={() => navigate(-1)}>back</button>
    </>
  )
}

function renderView(initial = '/playlists') {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[initial]}>
        <Where />
        <Routes>
          <Route path="/playlists" element={<PlaylistsView onSelectPlaylist={() => {}} />} />
          <Route path="/elsewhere" element={<div>elsewhere</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  )
}

beforeEach(() => {
  localStorage.clear()
  vi.spyOn(api, 'listPlaylists').mockResolvedValue({ playlists: PLAYLISTS } as never)
})
afterEach(() => vi.restoreAllMocks())

describe('PlaylistsView name filter (U-11)', () => {
  it('narrows the cards, shows the count, and clears', async () => {
    const user = userEvent.setup()
    renderView()
    await waitFor(() => screen.getByText('Road Trip'))
    expect(screen.queryByText(/ of 3 playlists/)).not.toBeInTheDocument()

    await user.type(screen.getByLabelText('Filter playlists'), 'road')
    expect(screen.getByText('Road Trip')).toBeInTheDocument()
    expect(screen.getByText('Old Road Mix')).toBeInTheDocument()
    expect(screen.queryByText('Discover Weekly')).not.toBeInTheDocument()
    expect(screen.getByText('2 of 3 playlists')).toBeInTheDocument()

    await user.type(screen.getByLabelText('Filter playlists'), '{Escape}')
    await waitFor(() => screen.getByText('Discover Weekly'))
    expect(screen.queryByText(/ of 3 playlists/)).not.toBeInTheDocument()
  })

  it('works in the list layout too', async () => {
    localStorage.setItem('playlistsLayout', 'list')
    const user = userEvent.setup()
    renderView()
    await waitFor(() => screen.getByText('Road Trip'))
    expect(document.querySelector('.playlist-rows')).not.toBeNull()
    await user.type(screen.getByLabelText('Filter playlists'), 'weekly')
    expect(screen.getByText('Discover Weekly')).toBeInTheDocument()
    expect(screen.queryByText('Road Trip')).not.toBeInTheDocument()
  })

  it('matches the kind, and ignores the file extension', async () => {
    const user = userEvent.setup()
    renderView()
    await waitFor(() => screen.getByText('Road Trip'))
    await user.type(screen.getByLabelText('Filter playlists'), 'synced')
    expect(screen.getByText('Discover Weekly')).toBeInTheDocument()
    expect(screen.queryByText('Road Trip')).not.toBeInTheDocument()
    await user.clear(screen.getByLabelText('Filter playlists'))
    await user.type(screen.getByLabelText('Filter playlists'), 'm3u8')
    expect(screen.getByText(/no playlists match/)).toBeInTheDocument()
  })

  it('offers a clear button when nothing matches', async () => {
    const user = userEvent.setup()
    renderView()
    await waitFor(() => screen.getByText('Road Trip'))
    await user.type(screen.getByLabelText('Filter playlists'), 'zzz')
    expect(screen.getByText(/no playlists match/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'clear filter' }))
    await waitFor(() => screen.getByText('Road Trip'))
  })

  it('keeps the filter in the URL and restores it from there', async () => {
    const user = userEvent.setup()
    const { unmount } = renderView()
    await waitFor(() => screen.getByText('Road Trip'))
    await user.type(screen.getByLabelText('Filter playlists'), 'old')
    expect(screen.getByTestId('search')).toHaveTextContent('?q=old')
    unmount()

    renderView('/playlists?q=weekly')
    await waitFor(() => screen.getByText('Discover Weekly'))
    expect(screen.getByLabelText('Filter playlists')).toHaveValue('weekly')
    expect(screen.queryByText('Road Trip')).not.toBeInTheDocument()
  })

  it('typing replaces the history entry, so back leaves the page', async () => {
    const user = userEvent.setup()
    renderView()
    await waitFor(() => screen.getByText('Road Trip'))
    await user.click(screen.getByRole('button', { name: 'leave' }))
    await user.click(screen.getByRole('button', { name: 'back' }))
    await waitFor(() => screen.getByText('Road Trip'))
    await user.type(screen.getByLabelText('Filter playlists'), 'old')
    await user.click(screen.getByRole('button', { name: 'leave' }))
    await user.click(screen.getByRole('button', { name: 'back' }))
    // back lands on the filtered page, one step, not one per keystroke
    await waitFor(() => expect(screen.getByLabelText('Filter playlists')).toHaveValue('old'))
  })

  it('says no playlists yet, not "no match", for an empty library', async () => {
    vi.spyOn(api, 'listPlaylists').mockResolvedValue({ playlists: [] } as never)
    renderView()
    await waitFor(() => screen.getByText(/no playlists yet/))
    expect(screen.queryByText(/no playlists match/)).not.toBeInTheDocument()
  })
})
