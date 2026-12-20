import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { Sidebar } from './Sidebar'
import { api, type Playlist } from '@/services/api'

const pl = (name: string, count: number): Playlist => ({
  name,
  path: `/p/${name}`,
  kind: 'local',
  source_id: null,
  cover: null,
  count,
  duration: 0,
  edited: false,
  last_synced: 0,
})

afterEach(() => vi.restoreAllMocks())

describe('Sidebar playlist rows', () => {
  it('finds folder playlists by file name and does not list them twice', async () => {
    vi.spyOn(api, 'getFolders').mockResolvedValue({
      folders: [
        {
          id: 'f1',
          name: 'Mixes',
          type: 'folder',
          children: [
            // label is extension-less; the file name is in `playlist`
            { id: 'n1', name: 'Mix', type: 'playlist', playlist: 'Mix.m3u8' },
            // bare file name without extension
            { id: 'n2', name: 'Solo', type: 'playlist', playlist: 'Solo' },
          ],
        },
      ],
    } as never)

    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <Sidebar
            playlists={[pl('Mix.m3u8', 3), pl('Solo.m3u8', 1), pl('Loose.m3u8', 2)]}
            onCreatePlaylist={async () => {}}
          />
        </MemoryRouter>
      </QueryClientProvider>
    )

    await waitFor(() => screen.getByText('Mixes'))
    expect(screen.getAllByText('Mix')).toHaveLength(1)
    expect(screen.getAllByText('Solo')).toHaveLength(1)
    expect(screen.getByText('Playlist · 3 tracks')).toBeInTheDocument()
    expect(screen.getByText('Playlist · 1 track')).toBeInTheDocument()
    // the unfiled one still shows, with its extension stripped
    expect(screen.getByText('Loose')).toBeInTheDocument()
    expect(screen.queryByText('Mix.m3u8')).not.toBeInTheDocument()
  })
})
