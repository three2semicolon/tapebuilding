import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { DuplicateFinderView } from './DuplicateFinderView'
import { api } from '@/services/api'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: false, refetchOnWindowFocus: false },
  },
})

function renderView(props: React.ComponentProps<typeof DuplicateFinderView> = {}) {
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/duplicates']}>
        <DuplicateFinderView {...props} />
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
  it('lets either copy be picked and keeps the rows where they are', async () => {
    const user = userEvent.setup()
    renderView()
    await waitFor(() => screen.getByText('albums/A - T.mp3'))

    const paths = () =>
      screen.getAllByRole('row').slice(1).map((r) => within(r).getByText(/albums\//).textContent)
    const before = paths()
    const radios = screen.getAllByRole('radio') as HTMLInputElement[]
    expect(radios).toHaveLength(2)

    await user.click(radios[1])
    expect(radios[1].checked).toBe(true)
    expect(radios[0].checked).toBe(false)
    expect(paths()).toEqual(before)

    await user.click(radios[0])
    expect(radios[0].checked).toBe(true)
    expect(paths()).toEqual(before)
  })

  it('moves the other copies to duplicates/ and offers undo', async () => {
    const user = userEvent.setup()
    const resolve = vi.spyOn(api, 'resolveDuplicates').mockResolvedValue({
      ok: true,
      run: 'run-1',
      keep: 'albums/A - T (2).mp3',
      quarantined: [{ from: 'albums/A - T.mp3', to: 'duplicates/A - T.mp3' }],
      failed: [],
      playlists_updated: 1,
      links_updated: 0,
    })
    const undo = vi
      .spyOn(api, 'undoDuplicates')
      .mockResolvedValue({ ok: true, run: 'run-1', reverted: 1, blocked: 0 })
    const get = vi.spyOn(api, 'getDuplicates')
    const showToast = vi.fn().mockReturnValue('t1')
    renderView({ showToast })
    await waitFor(() => screen.getByText('albums/A - T.mp3'))

    // keep "A - T (2)", whichever row it is in
    const row = screen.getByText('albums/A - T (2).mp3').closest('tr') as HTMLElement
    await user.click(within(row).getByRole('radio'))
    await user.click(screen.getByRole('button', { name: /move others to duplicates/ }))

    await waitFor(() => expect(resolve).toHaveBeenCalledTimes(1))
    expect(resolve).toHaveBeenCalledWith('albums/A - T (2).mp3', ['albums/A - T.mp3'])
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2))

    const [message, opts] = showToast.mock.calls[0]
    expect(message).toMatch(/Moved 1 copy to duplicates/)
    opts.action.onAction()
    await waitFor(() => expect(undo).toHaveBeenCalledWith('run-1'))
  })

  it('does nothing until a keeper is picked', async () => {
    renderView()
    await waitFor(() => screen.getByText('albums/A - T.mp3'))
    expect(screen.queryByRole('button', { name: /move others/ })).not.toBeInTheDocument()
  })
})
