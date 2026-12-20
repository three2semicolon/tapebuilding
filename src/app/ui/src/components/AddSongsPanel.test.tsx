import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AddSongsPanel } from './AddSongsPanel'
import { api } from '@/services/api'

// Radix Dialog uses createPortal which doesn't work well in jsdom.
// Mock the dialog primitives to simple div wrappers for testing.
vi.mock('@radix-ui/react-dialog', () => {
  const mod = {
    Root: ({ children, ...props }: any) => <div {...props}>{children}</div>,
    Content: ({ children, ...props }: any) => <div {...props}>{children}</div>,
    Header: ({ children, ...props }: any) => <div {...props}>{children}</div>,
    Title: ({ children, ...props }: any) => <div {...props}>{children}</div>,
    Description: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return mod as any
})

describe('AddSongsPanel', () => {
  beforeEach(() => {
    vi.spyOn(api, 'listPlaylists').mockResolvedValue({
      playlists: [
        { name: 'Playlist 1', path: 'p1.m3u8', kind: 'local', source_id: null, cover: null, count: 0, duration: 0, edited: false, last_synced: 0 },
        { name: 'Playlist 2', path: 'p2.m3u8', kind: 'local', source_id: null, cover: null, count: 0, duration: 0, edited: false, last_synced: 0 },
      ],
    })
    vi.spyOn(api, 'applyOps').mockResolvedValue({ etag: 'abc', ops: [] })
    vi.spyOn(api, 'createPlaylist').mockResolvedValue({ ok: true })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('renders nothing when closed', () => {
    const { container } = render(
      <AddSongsPanel open={false} onOpenChange={vi.fn()} tracks={[]} />
    )
    expect(container.children).toHaveLength(0)
  })

  it('lists existing playlists and shows track count', async () => {
    render(
      <AddSongsPanel
        open={true}
        onOpenChange={vi.fn()}
        tracks={[{ path: '/a.mp3', artist: 'Artist A', title: 'Title A' }]}
      />
    )

    await screen.findByText('1 track selected')
    await screen.findByText('Playlist 1')
    await screen.findByText('Playlist 2')
  })

  it('adds tracks to selected existing playlist on submit', async () => {
    render(
      <AddSongsPanel
        open={true}
        onOpenChange={vi.fn()}
        tracks={[{ path: '/a.mp3', artist: 'Artist A', title: 'Title A' }]}
      />
    )

    // Wait for playlists to load
    await screen.findByText('Playlist 1')

    // Select Playlist 1
    fireEvent.click(screen.getByText('Playlist 1').closest('button')!)

    // Click Add
    fireEvent.click(screen.getByText('Add to playlist(s)'))

    expect(api.applyOps).toHaveBeenCalledWith('Playlist 1', [
      { op: 'add', paths: ['/a.mp3'] },
    ])
  })

  it('adds tracks to multiple selected playlists', async () => {
    render(
      <AddSongsPanel
        open={true}
        onOpenChange={vi.fn()}
        tracks={[
          { path: '/a.mp3', artist: 'Artist A', title: 'Title A' },
          { path: '/b.mp3', artist: 'Artist B', title: 'Title B' },
        ]}
      />
    )

    // Wait for playlists to load
    await screen.findByText('Playlist 1')
    await screen.findByText('Playlist 2')

    // Select both playlists
    fireEvent.click(screen.getByText('Playlist 1').closest('button')!)
    fireEvent.click(screen.getByText('Playlist 2').closest('button')!)

    // Click Add
    fireEvent.click(screen.getByText('Add to playlist(s)'))

    expect(api.applyOps).toHaveBeenCalledWith('Playlist 1', [
      { op: 'add', paths: ['/a.mp3', '/b.mp3'] },
    ])
    expect(api.applyOps).toHaveBeenCalledWith('Playlist 2', [
      { op: 'add', paths: ['/a.mp3', '/b.mp3'] },
    ])
    expect(api.applyOps).toHaveBeenCalledTimes(2)
  })

  it('creates a new playlist when name is entered', async () => {
    const user = userEvent.setup()
    render(
      <AddSongsPanel
        open={true}
        onOpenChange={vi.fn()}
        tracks={[{ path: '/a.mp3', artist: 'Artist A', title: 'Title A' }]}
      />
    )

    // Wait for playlists to load
    await screen.findByText('Playlist 1')

    // Enter new playlist name
    const input = screen.getByPlaceholderText('Playlist name')
    await user.clear(input)
    await user.type(input, 'My New Playlist')

    // Click Add (handleAdd creates the new playlist from newPlaylistName)
    await user.click(screen.getByText('Add to playlist(s)'))

    expect(api.createPlaylist).toHaveBeenCalledWith('My New Playlist')
    expect(api.applyOps).toHaveBeenCalledWith('My New Playlist.m3u8', [
      { op: 'add', paths: ['/a.mp3'] },
    ])
  })

  it('shows error when no playlist is selected and no new name entered', async () => {
    render(
      <AddSongsPanel
        open={true}
        onOpenChange={vi.fn()}
        tracks={[{ path: '/a.mp3', artist: 'Artist A', title: 'Title A' }]}
      />
    )

    // Wait for playlists to load
    await screen.findByText('Playlist 1')

    // Click Add without selecting anything or entering a name
    fireEvent.click(screen.getByText('Add to playlist(s)'))

    expect(
      screen.getByText('Select a playlist or enter a new playlist name.')
    ).toBeInTheDocument()
    expect(api.applyOps).not.toHaveBeenCalled()
    expect(api.createPlaylist).not.toHaveBeenCalled()
  })

  it('toggles playlist selection on click', async () => {
    render(
      <AddSongsPanel
        open={true}
        onOpenChange={vi.fn()}
        tracks={[{ path: '/a.mp3', artist: 'Artist A', title: 'Title A' }]}
      />
    )

    // Wait for playlists to load
    await screen.findByText('Playlist 1')

    // Click Playlist 1 to select
    fireEvent.click(screen.getByText('Playlist 1').closest('button')!)
    // Click again to deselect
    fireEvent.click(screen.getByText('Playlist 1').closest('button')!)

    // Nothing selected - clicking Add shows error
    fireEvent.click(screen.getByText('Add to playlist(s)'))
    expect(
      screen.getByText('Select a playlist or enter a new playlist name.')
    ).toBeInTheDocument()
  })
})
