import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { TrackGrid } from './TrackGrid'
import { api } from '@/services/api'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: false, refetchOnWindowFocus: false },
  },
})

const tracks = [
  {
    path: '/crate/singles/track1.mp3',
    crate_rel: 'singles/track1.mp3',
    artist: 'Artist One',
    albumartist: 'Artist One',
    album: 'Album A',
    title: 'Track One',
    track: 1,
    disc: 1,
    year: 2020,
    length: 205,
    url: 'http://localhost:8000/files/singles/track1.mp3',
    playlists: ['Playlist 1'],
  },
  {
    path: '/crate/singles/track2.mp3',
    crate_rel: 'singles/track2.mp3',
    artist: 'Artist Two',
    albumartist: 'Artist Two',
    album: 'Album B',
    title: 'Track Two',
    track: 2,
    disc: 1,
    year: 2021,
    length: 240,
    url: 'http://localhost:8000/files/singles/track2.mp3',
    playlists: [],
  },
  {
    path: '/crate/albums/artist/album/track3.mp3',
    crate_rel: 'albums/artist/album/track3.mp3',
    artist: 'Artist One',
    albumartist: 'Artist One',
    album: 'Album A',
    title: 'Track Three',
    track: 3,
    disc: 1,
    year: 2020,
    length: 180,
    url: 'http://localhost:8000/files/albums/artist/album/track3.mp3',
    playlists: ['Playlist 1', 'Playlist 2'],
  },
]

const menuActions = {
  onPlayNext: vi.fn(),
  onAddToQueue: vi.fn(),
  onAddToPlaylist: vi.fn(),
  onRemoveFromPlaylist: vi.fn(),
  onCopy: vi.fn(),
  onCut: vi.fn(),
  onPasteAfter: vi.fn(),
  onPasteEnd: vi.fn(),
  onMoveToTop: vi.fn(),
  onMoveToBottom: vi.fn(),
  onCopyBotUrl: vi.fn(),
  onCopyPath: vi.fn(),
  onGoToArtist: vi.fn(),
  onGoToAlbum: vi.fn(),
  onEditTags: vi.fn(),
  onRelink: vi.fn(),
  onDownload: vi.fn(),
  onLinkToFile: vi.fn(),
  onDetach: vi.fn(),
  onReattach: vi.fn(),
}

function renderGrid(props: Partial<Parameters<typeof TrackGrid>[0]> = {}) {
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/library']}>
        <TrackGrid
          tracks={tracks}
          selected={[]}
          onSelectionChange={vi.fn()}
          menuActions={menuActions}
          membership={{
            '/crate/singles/track1.mp3': ['Playlist 1'],
            '/crate/albums/artist/album/track3.mp3': ['Playlist 1', 'Playlist 2'],
          }}
          {...props}
        />
      </MemoryRouter>
    </QueryClientProvider>
  )
}

describe('TrackGrid', () => {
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

  it('renders one card per track with title, artist, and duration', () => {
    renderGrid()

    expect(screen.getByText('Track One')).toBeInTheDocument()
    expect(screen.getByText('Track Two')).toBeInTheDocument()
    expect(screen.getByText('Track Three')).toBeInTheDocument()
    expect(screen.getAllByText('Artist One')).toHaveLength(2)
    expect(screen.getByText('Artist Two')).toBeInTheDocument()
    expect(screen.getByText('3:25')).toBeInTheDocument() // 205s
    expect(screen.getByText('4:00')).toBeInTheDocument() // 240s
    expect(screen.getByText('3:00')).toBeInTheDocument() // 180s
  })

  it('shows album name when present', () => {
    renderGrid()

    expect(screen.getAllByText('Album A')).toHaveLength(2)
    expect(screen.getByText('Album B')).toBeInTheDocument()
  })

  it('shows playlist membership in footer', () => {
    renderGrid()

    expect(screen.getByText('Playlist 1, Playlist 2')).toBeInTheDocument()
  })

  it('shows dash for missing duration', () => {
    const { rerender } = renderGrid()
    rerender(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/library']}>
          <TrackGrid
            tracks={[...tracks, { ...tracks[0], path: '/crate/singles/track4.mp3', length: 0, title: 'No Duration' }]}
            selected={[]}
            onSelectionChange={vi.fn()}
          />
        </MemoryRouter>
      </QueryClientProvider>
    )
    expect(screen.getByText('No Duration')).toBeInTheDocument()
    expect(screen.getByText('–')).toBeInTheDocument()
  })

  it('plain click plays the track and does not select it', () => {
    const onSelectionChange = vi.fn()
    const onRowClick = vi.fn()
    renderGrid({ onSelectionChange, onRowClick })

    const firstCard = screen.getByText('Track One').closest('.track-card')
    fireEvent.click(firstCard!)

    expect(onRowClick).toHaveBeenCalledTimes(1)
    expect(onRowClick.mock.calls[0][0].path).toBe('/crate/singles/track1.mp3')
    expect(onSelectionChange).not.toHaveBeenCalled()
  })

  it('shift-click selects the clicked card without playing', () => {
    const onSelectionChange = vi.fn()
    const onRowClick = vi.fn()
    renderGrid({ onSelectionChange, onRowClick })

    const firstCard = screen.getByText('Track One').closest('.track-card')
    fireEvent.click(firstCard!, { shiftKey: true })

    expect(onSelectionChange).toHaveBeenCalledWith(['/crate/singles/track1.mp3'])
    expect(onRowClick).not.toHaveBeenCalled()
  })

  it('toggles selection via checkbox', () => {
    const onSelectionChange = vi.fn()
    renderGrid({ onSelectionChange })

    const checkbox = screen.getAllByRole('checkbox')[0]
    fireEvent.click(checkbox)

    expect(onSelectionChange).toHaveBeenCalledWith(['/crate/singles/track1.mp3'])
  })

  it('renders context menu trigger on each card', () => {
    renderGrid()

    const menuButtons = screen.getAllByRole('button', { name: 'More options' })
    expect(menuButtons).toHaveLength(3)
  })
})
