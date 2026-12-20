import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { AlbumsBrowser, ArtistsBrowser } from './LibraryBrowse'
import { api } from '@/services/api'

function mount(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>
  )
}

describe('albums and artists list/grid', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.spyOn(api, 'getAlbums').mockResolvedValue({
      albums: [{ id: 'A|One', name: 'One', artist: 'A', track_count: 2, cover: 'a/1.mp3', year: 1994 }],
    } as never)
    vi.spyOn(api, 'getArtists').mockResolvedValue({
      artists: [{ name: 'A', track_count: 2, album_count: 1 }],
    } as never)
  })
  afterEach(() => vi.restoreAllMocks())

  it('albums are a grid by default, switch to a list with the year, and remember it', async () => {
    const user = userEvent.setup()
    const { container, unmount } = mount(<AlbumsBrowser />)
    expect(await screen.findByText('One')).toBeInTheDocument()
    expect(container.querySelector('.playlists-grid')).not.toBeNull()

    await user.click(screen.getByRole('button', { name: 'list' }))
    expect(container.querySelector('.browse-rows .browse-row')).not.toBeNull()
    expect(container.querySelector('.playlists-grid')).toBeNull()
    expect(screen.getByText('1994')).toBeInTheDocument()

    unmount()
    const again = mount(<AlbumsBrowser />)
    expect(await screen.findByText('One')).toBeInTheDocument()
    expect(again.container.querySelector('.browse-rows')).not.toBeNull()
  })

  it('artists are a list by default and can be a grid, remembered separately from albums', async () => {
    const user = userEvent.setup()
    const { container } = mount(<ArtistsBrowser />)
    expect(await screen.findByText('A')).toBeInTheDocument()
    expect(container.querySelector('.artist-row')).not.toBeNull()

    await user.click(screen.getByRole('button', { name: 'grid' }))
    expect(container.querySelector('.playlists-grid .playlist-card')).not.toBeNull()
    expect(container.querySelector('.artist-row')).toBeNull()
    expect(screen.getByText('1 album · 2 tracks')).toBeInTheDocument()
    expect(localStorage.getItem('albumsView')).toBeNull()
  })
})
