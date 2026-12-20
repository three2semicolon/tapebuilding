import { describe, it, expect, beforeEach, vi } from 'vitest'
import { act, render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { PlayerProvider } from './PlayerProvider'
import { PlayerBar } from './PlayerBar'
import { albumPath } from './AlbumView'
import { usePlayerStore, type PlayerTrack } from '@/store/usePlayerStore'
import { playRows } from '@/store/playback'
import { type LibraryRow } from '@/services/api'

const t = (n: number): PlayerTrack => ({
  path: `a/${n}.mp3`,
  crateRel: `a/${n}.mp3`,
  title: `Song ${n}`,
  artist: 'Artist',
  album: 'Album',
  duration: 200,
})

function row(n: number): LibraryRow {
  return {
    path: `/crate/a/${n}.mp3`,
    crate_rel: `a/${n}.mp3`,
    artist: 'Artist',
    albumartist: 'Artist',
    album: 'Album',
    title: `Song ${n}`,
    track: n,
    disc: 1,
    year: 2020,
    length: 200,
    url: '',
  }
}

function setup() {
  render(
    <MemoryRouter>
      <PlayerProvider>
        <PlayerBar onOpenQueue={() => {}} />
      </PlayerProvider>
    </MemoryRouter>
  )
  const audio = document.querySelector('audio') as HTMLAudioElement
  // jsdom has no media pipeline: stub what the provider calls
  const play = vi.fn().mockResolvedValue(undefined)
  const pause = vi.fn()
  Object.defineProperty(audio, 'play', { value: play, configurable: true })
  Object.defineProperty(audio, 'pause', { value: pause, configurable: true })
  Object.defineProperty(audio, 'load', { value: vi.fn(), configurable: true })
  return { audio, play, pause }
}

describe('player', () => {
  beforeEach(() => {
    usePlayerStore.setState({
      track: null,
      isPlaying: false,
      volume: 1,
      queue: [],
      currentIndex: null,
      shuffle: false,
      repeat: 'off',
      order: null,
    })
  })

  it('changing volume does not reload or restart the track', () => {
    const { audio } = setup()
    act(() => usePlayerStore.getState().playQueue([t(1), t(2)], 0))
    const srcSetter = vi.spyOn(audio, 'src', 'set')
    const before = audio.getAttribute('src')
    expect(before).toBe('/files/a/1.mp3')

    act(() => usePlayerStore.getState().setVolume(0.4))
    act(() => usePlayerStore.getState().setVolume(0.7))

    expect(srcSetter).not.toHaveBeenCalled()
    expect(audio.getAttribute('src')).toBe(before)
    expect(audio.volume).toBeCloseTo(0.7)
  })

  it('pausing and resuming does not reload the source either', () => {
    const { audio, play } = setup()
    act(() => usePlayerStore.getState().playQueue([t(1)], 0))
    const srcSetter = vi.spyOn(audio, 'src', 'set')
    act(() => usePlayerStore.getState().pause())
    act(() => usePlayerStore.getState().play())
    expect(srcSetter).not.toHaveBeenCalled()
    expect(play).toHaveBeenCalled()
  })

  it('progress bar follows the audio element', () => {
    const { audio } = setup()
    act(() => usePlayerStore.getState().playQueue([t(1)], 0))
    expect(screen.getByText(/0:00 \/ 3:20/)).toBeInTheDocument()

    Object.defineProperty(audio, 'currentTime', { value: 65, configurable: true, writable: true })
    act(() => {
      audio.dispatchEvent(new Event('timeupdate'))
    })
    expect(screen.getByText(/1:05 \/ 3:20/)).toBeInTheDocument()
    const fill = document.querySelector('.player-bar-progress-fill') as HTMLElement
    expect(parseFloat(fill.style.width)).toBeCloseTo((65 / 200) * 100, 1)
  })

  it('loaded metadata updates duration without growing the queue', () => {
    const { audio } = setup()
    act(() => usePlayerStore.getState().playQueue([t(1), t(2)], 0))
    Object.defineProperty(audio, 'duration', { value: 187, configurable: true })
    act(() => {
      audio.dispatchEvent(new Event('loadedmetadata'))
    })
    const s = usePlayerStore.getState()
    expect(s.track?.duration).toBe(187)
    expect(s.queue).toHaveLength(2)
    expect(s.currentIndex).toBe(0)
  })

  it('playRows builds the queue from rows and starts at the clicked one', () => {
    const rows = [row(1), row(2), row(3)]
    playRows(rows, rows[1])
    const s = usePlayerStore.getState()
    expect(s.queue.map((q) => q.path)).toEqual(['a/1.mp3', 'a/2.mp3', 'a/3.mp3'])
    expect(s.currentIndex).toBe(1)
    expect(s.track?.title).toBe('Song 2')
    expect(s.isPlaying).toBe(true)
  })
  it('repeat all wraps at the end of the queue; off stops', () => {
    usePlayerStore.getState().playQueue([t(1), t(2)], 1)
    usePlayerStore.setState({ repeat: 'all' })
    act(() => usePlayerStore.getState().next())
    expect(usePlayerStore.getState().currentIndex).toBe(0)
    usePlayerStore.setState({ repeat: 'off' })
    act(() => usePlayerStore.getState().playQueue([t(1), t(2)], 1))
    act(() => usePlayerStore.getState().next())
    expect(usePlayerStore.getState().track).toBeNull()
  })

  it('repeat one replays on natural end but manual next advances', () => {
    usePlayerStore.getState().playQueue([t(1), t(2)], 0)
    usePlayerStore.setState({ repeat: 'one' })
    const tok = usePlayerStore.getState().restartToken
    act(() => usePlayerStore.getState().next({ auto: true }))
    expect(usePlayerStore.getState().currentIndex).toBe(0)
    expect(usePlayerStore.getState().restartToken).toBe(tok + 1)
    act(() => usePlayerStore.getState().next())
    expect(usePlayerStore.getState().currentIndex).toBe(1)
  })

  it('shuffle visits every track once, and previous walks back', () => {
    const q = [t(1), t(2), t(3), t(4)]
    usePlayerStore.getState().playQueue(q, 0)
    usePlayerStore.getState().toggleShuffle()
    const seen = [usePlayerStore.getState().currentIndex]
    for (let i = 0; i < 3; i++) {
      act(() => usePlayerStore.getState().next())
      seen.push(usePlayerStore.getState().currentIndex)
    }
    expect(new Set(seen).size).toBe(4)
    act(() => usePlayerStore.getState().previous())
    expect(usePlayerStore.getState().currentIndex).toBe(seen[2])
  })
  it('stops after 3 consecutive load errors instead of draining the queue', () => {
    const onErr = vi.fn()
    render(
      <MemoryRouter>
        <PlayerProvider onPlaybackError={onErr}>
          <PlayerBar onOpenQueue={() => {}} />
        </PlayerProvider>
      </MemoryRouter>
    )
    const audio = document.querySelector('audio') as HTMLAudioElement
    Object.defineProperty(audio, 'play', { value: vi.fn().mockResolvedValue(undefined), configurable: true })
    Object.defineProperty(audio, 'pause', { value: vi.fn(), configurable: true })
    Object.defineProperty(audio, 'load', { value: vi.fn(), configurable: true })

    act(() => usePlayerStore.getState().playQueue([t(1), t(2), t(3), t(4), t(5)], 0))
    act(() => { audio.dispatchEvent(new Event('error')) })
    act(() => { audio.dispatchEvent(new Event('error')) })
    // two errors skip ahead...
    expect(usePlayerStore.getState().currentIndex).toBe(2)
    expect(onErr).not.toHaveBeenCalled()
    act(() => { audio.dispatchEvent(new Event('error')) })
    // ...the third stops where it is and tells the user
    expect(usePlayerStore.getState().currentIndex).toBe(2)
    expect(usePlayerStore.getState().isPlaying).toBe(false)
    expect(onErr).toHaveBeenCalledTimes(1)
    expect(onErr.mock.calls[0][0]).toContain("Couldn't play")
  })

  it('a successful load resets the error streak', () => {
    const onErr = vi.fn()
    render(
      <MemoryRouter>
        <PlayerProvider onPlaybackError={onErr}>
          <PlayerBar onOpenQueue={() => {}} />
        </PlayerProvider>
      </MemoryRouter>
    )
    const audio = document.querySelector('audio') as HTMLAudioElement
    Object.defineProperty(audio, 'play', { value: vi.fn().mockResolvedValue(undefined), configurable: true })
    Object.defineProperty(audio, 'pause', { value: vi.fn(), configurable: true })
    Object.defineProperty(audio, 'load', { value: vi.fn(), configurable: true })

    act(() => usePlayerStore.getState().playQueue([t(1), t(2), t(3), t(4), t(5), t(6)], 0))
    act(() => { audio.dispatchEvent(new Event('error')) })
    act(() => { audio.dispatchEvent(new Event('error')) })
    act(() => { audio.dispatchEvent(new Event('loadeddata')) })
    act(() => { audio.dispatchEvent(new Event('error')) })
    act(() => { audio.dispatchEvent(new Event('error')) })
    expect(onErr).not.toHaveBeenCalled()
    expect(usePlayerStore.getState().currentIndex).toBe(4)
  })
  it('shows the cover and links the title to the album and the artist to the artist page', () => {
    function Where() {
      return <div data-testid="where">{useLocation().pathname}</div>
    }
    render(
      <MemoryRouter initialEntries={['/library']}>
        <PlayerProvider>
          <PlayerBar onOpenQueue={() => {}} />
        </PlayerProvider>
        <Routes>
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    )
    const audio = document.querySelector('audio') as HTMLAudioElement
    Object.defineProperty(audio, 'play', { value: vi.fn().mockResolvedValue(undefined), configurable: true })
    Object.defineProperty(audio, 'pause', { value: vi.fn(), configurable: true })
    Object.defineProperty(audio, 'load', { value: vi.fn(), configurable: true })
    const track: PlayerTrack = { ...t(1), artist: 'Some Artist', albumartist: 'Various', album: 'The Album' }
    act(() => usePlayerStore.getState().playQueue([track], 0))

    const img = document.querySelector('.player-bar-cover img') as HTMLImageElement
    expect(img.getAttribute('src')).toBe('/api/library/cover?path=a%2F1.mp3')

    fireEvent.click(screen.getByRole('button', { name: 'Song 1' }))
    expect(screen.getByTestId('where').textContent).toBe(albumPath('Various', 'The Album'))
    fireEvent.click(screen.getByRole('button', { name: 'Some Artist' }))
    expect(screen.getByTestId('where').textContent).toBe('/artist/Some%20Artist')
  })

  it('links each artist of a shared credit separately, and keeps AC/DC whole', () => {
    function Where() {
      return <div data-testid="where">{useLocation().pathname}</div>
    }
    render(
      <MemoryRouter initialEntries={['/library']}>
        <PlayerProvider>
          <PlayerBar onOpenQueue={() => {}} />
        </PlayerProvider>
        <Routes>
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    )
    const audio = document.querySelector('audio') as HTMLAudioElement
    Object.defineProperty(audio, 'play', { value: vi.fn().mockResolvedValue(undefined), configurable: true })
    Object.defineProperty(audio, 'pause', { value: vi.fn(), configurable: true })
    Object.defineProperty(audio, 'load', { value: vi.fn(), configurable: true })

    act(() => usePlayerStore.getState().playQueue([{ ...t(1), artist: 'A/B' }], 0))
    expect(screen.getByRole('button', { name: 'A' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'A/B' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'B' }))
    expect(screen.getByTestId('where').textContent).toBe('/artist/B')

    act(() => usePlayerStore.getState().playQueue([{ ...t(2), artist: 'AC/DC' }], 0))
    fireEvent.click(screen.getByRole('button', { name: 'AC/DC' }))
    expect(screen.getByTestId('where').textContent).toBe('/artist/AC%2FDC')
  })

  it('has a hide button only when given a handler, and it calls it', () => {
    const onHide = vi.fn()
    // jsdom has no media pipeline
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
    const { rerender } = render(
      <MemoryRouter>
        <PlayerProvider>
          <PlayerBar onOpenQueue={() => {}} onHide={onHide} />
        </PlayerProvider>
      </MemoryRouter>
    )
    act(() => usePlayerStore.getState().playQueue([t(1)], 0))
    fireEvent.click(screen.getByRole('button', { name: 'hide player' }))
    expect(onHide).toHaveBeenCalledTimes(1)
    rerender(
      <MemoryRouter>
        <PlayerProvider>
          <PlayerBar onOpenQueue={() => {}} />
        </PlayerProvider>
      </MemoryRouter>
    )
    expect(screen.queryByRole('button', { name: 'hide player' })).toBeNull()
    vi.restoreAllMocks()
  })
})
