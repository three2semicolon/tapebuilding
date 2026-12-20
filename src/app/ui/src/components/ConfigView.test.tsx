import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ConfigView } from './ConfigView'
import { api } from '@/services/api'

function renderView() {
  return render(
    <MemoryRouter initialEntries={['/config']}>
      <ConfigView />
    </MemoryRouter>
  )
}

const baseConfig = {
  title: 'tapedeck',
  host: '127.0.0.1',
  port: 8000,
  archive_path: '/y/music/tapebuilding',
  playlists_path: '/y/music/tapebuilding/playlists',
  crate_root: '/y/music/tapebuilding/crate',
  spotify_sp_dc_set: false,
  soundcloud_cookies_file_set: false,
  download_format: 'flac',
  download_quality: '24bit',
  sync_exclude: { tokens: ['__obs'], unmatched_tokens: [], source: 'env' },
}

describe('ConfigView', () => {
  beforeEach(() => {
    vi.spyOn(api, 'config').mockResolvedValue(baseConfig)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('renders configuration values', async () => {
    renderView()

    await waitFor(() => screen.getByText('tapedeck'))
    expect(screen.getByText('127.0.0.1')).toBeInTheDocument()
    expect(screen.getByText('8000')).toBeInTheDocument()
    expect(screen.getByText('/y/music/tapebuilding')).toBeInTheDocument()
    expect(screen.getByText('flac')).toBeInTheDocument()
    expect(screen.getByText('24bit')).toBeInTheDocument()
  })

  it('renders no for unset auth flags', async () => {
    renderView()

    await waitFor(() => screen.getAllByText('no'))
    expect(screen.getAllByText('no')).toHaveLength(2)
  })

  it('renders yes when spotify auth is configured', async () => {
    vi.spyOn(api, 'config').mockResolvedValue({ ...baseConfig, spotify_sp_dc_set: true })
    renderView()

    await waitFor(() => screen.getByText('yes'))
  })

  it('renders the sync exclusion tokens', async () => {
    renderView()

    await waitFor(() => screen.getByText('__obs'))
    expect(screen.getByText('none')).toBeInTheDocument()
  })
})
