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
  duration: number           // seconds
}

interface PlayerState {
  track: PlayerTrack | null
  isPlaying: boolean
  volume: number
  queue: PlayerTrack[]
  currentIndex: number | null

  // --- playback control ---
  setTrack: (track: PlayerTrack, index?: number) => void
  /** Replace the queue and start playing `queue[startIndex]`. */
  playQueue: (queue: PlayerTrack[], startIndex: number) => void
  /** Update the current track's duration (from the audio element) without touching the queue. */
  setDuration: (seconds: number) => void
  play: () => void
  pause: () => void
  togglePlay: () => void
  next: () => void
  previous: () => void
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
    set({ queue, currentIndex: i, track: queue[i], isPlaying: true })
  },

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

  next: () => {
    const { queue, currentIndex } = get()
    const nextIndex = (currentIndex ?? -1) + 1
    if (nextIndex < queue.length) {
      const nextTrack = queue[nextIndex]
      set({ track: nextTrack, currentIndex: nextIndex, isPlaying: true })
    } else {
      set({ track: null, isPlaying: false, currentIndex: null })
    }
  },

  previous: () => {
    const { queue, currentIndex } = get()
    const prevIndex = (currentIndex ?? 0) - 1
    if (prevIndex >= 0) {
      const prevTrack = queue[prevIndex]
      set({ track: prevTrack, currentIndex: prevIndex, isPlaying: true })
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
      return { queue: next }
    })
  },

  clearQueue: () => set({ queue: [], currentIndex: null, track: null, isPlaying: false }),

  setPlaying: (playing) => set({ isPlaying: playing }),
}))
