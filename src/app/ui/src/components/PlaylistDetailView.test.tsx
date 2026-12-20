import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom'
import { PlaylistDetailView } from './PlaylistDetailView'
import { api } from '@/services/api'

function Nav() {
  const navigate = useNavigate()
  return (
    <>
      <button onClick={() => navigate('/playlist/One.m3u8')}>go one</button>
      <button onClick={() => navigate('/playlist/Two.m3u8')}>go two</button>
    </>
  )
}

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
    await waitFor(() => expect(heading()).toHaveTextContent('One.m3u8'))

    // start a rename, then switch playlists from the sidebar
    await user.click(screen.getByRole('button', { name: 'rename' }))
    expect(screen.getByRole('textbox')).toHaveValue('One.m3u8')
    await user.click(screen.getByRole('button', { name: 'go two' }))

    await waitFor(() => expect(heading()).toHaveTextContent('Two.m3u8'))
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'go one' }))
    await waitFor(() => expect(heading()).toHaveTextContent('One.m3u8'))
  })
})
