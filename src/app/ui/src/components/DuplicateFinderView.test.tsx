import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { DuplicateFinderView } from './DuplicateFinderView'
import { api } from '@/services/api'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: false, refetchOnWindowFocus: false },
  },
})

function renderView() {
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/duplicates']}>
        <DuplicateFinderView />
      </MemoryRouter>
    </QueryClientProvider>
  )
}

describe('DuplicateFinderView', () => {
  beforeEach(() => {
    vi.spyOn(api, 'getDuplicates').mockResolvedValue({
      groups: [
        {
          key: 'artist a|title t|1',
          tracks: [
            {
              path: '/crate/albums/A - T.mp3',
              crate_rel: 'albums/A - T.mp3',
              artist: 'Artist A',
              title: 'Title T',
              album: 'Album 1',
              length: 123.4,
              track: 1,
              disc: 1,
            },
            {
              path: '/crate/albums/A - T (2).mp3',
              crate_rel: 'albums/A - T (2).mp3',
              artist: 'Artist A',
              title: 'Title T',
              album: 'Album 1',
              length: 123.6,
              track: 2,
              disc: 1,
            },
          ],
        },
      ],
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('renders duplicate groups and their tracks', async () => {
    renderView()

    await waitFor(() => screen.getByText('albums/A - T.mp3'))
    expect(screen.getAllByText('Artist A')).toHaveLength(2)
    expect(screen.getAllByText('Title T')).toHaveLength(2)
    expect(screen.getByText('albums/A - T.mp3')).toBeInTheDocument()
    expect(screen.getByText('albums/A - T (2).mp3')).toBeInTheDocument()
  })

  it('shows an empty state when there are no duplicates', async () => {
    vi.spyOn(api, 'getDuplicates').mockResolvedValue({ groups: [] })
    renderView()

    await waitFor(() => screen.getByText('No near-duplicate tracks found.'))
  })

  it('shows the group count header', async () => {
    renderView()

    await waitFor(() => screen.getByText(/1 group/))
  })
})
