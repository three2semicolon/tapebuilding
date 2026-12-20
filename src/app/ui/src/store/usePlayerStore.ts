/**
 * usePlayerStore - Zustand store for the persistent bottom player.
 *
 * Holds the current track, playback state, volume, and queue. The actual
 * <audio> element lives in PlayerProvider; this store is the source of truth
 * for what should be playing and the UI reflects it.
 */

import { create } from 'zustand'

export interface PlayerTrack {
  path: string | null        // crate-relative path (or absolute for local files)
  crateRel: string | null    // crate-relative path used to highlight the current row
  title: string
  artist: string
  album: string
  /** Album artist, for the album link; falls back to `artist` when unknown. */
  albumartist?: string
  duration: number           // seconds
}

export type RepeatMode = 'off' | 'all' | 'one'

interface PlayerState {
  track: PlayerTrack | null
  isPlaying: boolean
  volume: number
  queue: PlayerTrack[]
  currentIndex: number | null
  shuffle: boolean
  repeat: RepeatMode
  /** Bumped to make the audio element restart the current track (repeat-one). */
  restartToken: number
  /** Shuffle bookkeeping: queue indices already played, in order. */
  playedOrder: number[]

  // --- playback control ---
  setTrack: (track: PlayerTrack, index?: number) => void
  /** Replace the queue and start playing `queue[startIndex]`. */
  playQueue: (queue: PlayerTrack[], startIndex: number) => void
  /** Update the current track's duration (from the audio element) without touching the queue. */
  setDuration: (seconds: number) => void
  play: () => void
  pause: () => void
  togglePlay: () => void
  /** Advance. `auto` is true when the track ended on its own (repeat-one replays it). */
  next: (opts?: { auto?: boolean }) => void
  previous: () => void
  toggleShuffle: () => void
  cycleRepeat: () => void
  /** Replace the queue and start at a random track with shuffle on. */
  playShuffled: (queue: PlayerTrack[]) => void
  setVolume: (v: number) => void
  addToQueue: (track: PlayerTrack) => void
  removeFromQueue: (index: number) => void
  clearQueue: () => void
  setPlaying: (playing: boolean) => void   // synced from audio element state
}

export const usePlayerStore = create<PlayerState>((set, get) => ({
  track: null,
  isPlaying: false,
  volume: 1,
  queue: [],
  currentIndex: null,
  shuffle: false,
  repeat: 'off',
  restartToken: 0,
  playedOrder: [],

  setTrack: (track, index) => {
    set({
      track,
      isPlaying: true,
      queue: index !== undefined ? get().queue : [...get().queue, track],
      currentIndex: index !== undefined ? index : get().queue.length - 1,
    })
  },

  playQueue: (queue, startIndex) => {
    if (queue.length === 0) return
    const i = Math.min(Math.max(startIndex, 0), queue.length - 1)
    set({ queue, currentIndex: i, track: queue[i], isPlaying: true, playedOrder: [i] })
  },

  playShuffled: (queue) => {
    if (queue.length === 0) return
    const i = Math.floor(Math.random() * queue.length)
    set({ queue, currentIndex: i, track: queue[i], isPlaying: true, shuffle: true, playedOrder: [i] })
  },

  toggleShuffle: () =>
    set((s) => ({ shuffle: !s.shuffle, playedOrder: s.currentIndex != null ? [s.currentIndex] : [] })),

  cycleRepeat: () =>
    set((s) => ({ repeat: s.repeat === 'off' ? 'all' : s.repeat === 'all' ? 'one' : 'off' })),

  setDuration: (seconds) => {
    const { track, queue, currentIndex } = get()
    if (!track || !Number.isFinite(seconds) || seconds <= 0) return
    if (Math.abs(track.duration - seconds) < 0.5) return
    const updated = { ...track, duration: seconds }
    const nextQueue =
      currentIndex != null && queue[currentIndex]
        ? queue.map((q, i) => (i === currentIndex ? updated : q))
        : queue
    set({ track: updated, queue: nextQueue })
  },

  play: () => set({ isPlaying: true }),
  pause: () => set({ isPlaying: false }),
  togglePlay: () => set((s) => ({ isPlaying: !s.isPlaying })),

  next: (opts) => {
    const { queue, currentIndex, shuffle, repeat, playedOrder, restartToken } = get()
    if (queue.length === 0) return
    if (opts?.auto && repeat === 'one' && currentIndex != null) {
      set({ isPlaying: true, restartToken: restartToken + 1 })
      return
    }
    let nextIndex: number | null = null
    let played = playedOrder
    if (shuffle) {
      const seen = new Set(playedOrder)
      let pool = queue.map((_, i) => i).filter((i) => !seen.has(i))
      if (pool.length === 0 && repeat === 'all') {
        // everything has played: start a new shuffle round, avoiding an immediate repeat
        played = currentIndex != null ? [currentIndex] : []
        pool = queue.map((_, i) => i).filter((i) => i !== currentIndex)
        if (pool.length === 0) pool = [0]
      }
      if (pool.length > 0) nextIndex = pool[Math.floor(Math.random() * pool.length)]
    } else {
      const i = (currentIndex ?? -1) + 1
      if (i < queue.length) nextIndex = i
      else if (repeat === 'all') nextIndex = 0
    }
    if (nextIndex === null) {
      set({ track: null, isPlaying: false, currentIndex: null, playedOrder: [] })
      return
    }
    set({
      track: queue[nextIndex],
      currentIndex: nextIndex,
      isPlaying: true,
      playedOrder: shuffle ? [...played, nextIndex] : played,
    })
  },

  previous: () => {
    const { queue, currentIndex, shuffle, repeat, playedOrder } = get()
    if (shuffle && playedOrder.length > 1) {
      const history = playedOrder.slice(0, -1)
      const prevIndex = history[history.length - 1]
      set({ track: queue[prevIndex], currentIndex: prevIndex, isPlaying: true, playedOrder: history })
      return
    }
    let prevIndex = (currentIndex ?? 0) - 1
    if (prevIndex < 0 && repeat === 'all' && !shuffle) prevIndex = queue.length - 1
    if (prevIndex >= 0) {
      set({ track: queue[prevIndex], currentIndex: prevIndex, isPlaying: true })
    }
  },

  setVolume: (v) => set({ volume: Math.max(0, Math.min(1, v)) }),

  addToQueue: (track) => {
    set((s) => ({ queue: [...s.queue, track] }))
  },

  removeFromQueue: (index) => {
    set((s) => {
      const next = [...s.queue]
      next.splice(index, 1)
      // indices shifted: restart shuffle bookkeeping from the current track
      let currentIndex = s.currentIndex
      if (currentIndex != null && index < currentIndex) currentIndex -= 1
      return {
        queue: next,
        currentIndex,
        playedOrder: currentIndex != null && s.shuffle ? [currentIndex] : [],
      }
    })
  },

  clearQueue: () =>
    set({ queue: [], currentIndex: null, track: null, isPlaying: false, playedOrder: [] }),

  setPlaying: (playing) => set({ isPlaying: playing }),
}))
