/**
 * usePlayerStore - Zustand store for the persistent bottom player.
 *
 * Holds the current track, playback state, volume, and queue. The actual
 * <audio> element lives in PlayerProvider; this store is the source of truth
 * for what should be playing and the UI reflects it.
 */

import { create } from 'zustand'
import { arrayMove, indexAfterMove, orderAfterInsert, orderAfterRemove, range, shuffledOrder } from './queueOrder'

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
  /**
   * While shuffle is on: the play order, a permutation of queue indices with
   * the current track somewhere in it (what follows it is what plays next).
   * `null` when shuffle is off (the queue plays in its own order).
   */
  order: number[] | null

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
  /** Add to the end of the queue (and, when shuffled, the end of the play order). */
  addToQueue: (track: PlayerTrack) => void
  addManyToQueue: (tracks: PlayerTrack[]) => void
  /** Insert right after the current track, in the given order. Starts playing if nothing is. */
  playNext: (tracks: PlayerTrack[]) => void
  /** Remove a queued track. The track that is playing can't be removed. */
  removeFromQueue: (index: number) => void
  /**
   * Move a row of the queue list from position `from` to `to` (the positions the
   * drawer shows). With shuffle on that list is the play order, so this changes
   * what plays when and leaves the queue itself alone; otherwise it moves the
   * track in the queue. Playback is not interrupted either way.
   */
  moveQueueItem: (from: number, to: number) => void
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
  order: null,

  setTrack: (track, index) => {
    const { queue, shuffle, order, currentIndex } = get()
    if (index !== undefined) {
      // jump within the queue; a shuffled order stays valid, playback just moves along it
      set({ track, isPlaying: true, currentIndex: index })
      return
    }
    // append and play it now; when shuffled it slots in right after the current
    // track so the rest of the order carries on from it
    const at = queue.length
    set({
      track,
      isPlaying: true,
      queue: [...queue, track],
      currentIndex: at,
      order: shuffle ? orderAfterInsert(order ?? [], at, 1, currentIndex) : null,
    })
  },

  playQueue: (queue, startIndex) => {
    if (queue.length === 0) return
    const i = Math.min(Math.max(startIndex, 0), queue.length - 1)
    set({
      queue,
      currentIndex: i,
      track: queue[i],
      isPlaying: true,
      order: get().shuffle ? shuffledOrder(queue.length, i) : null,
    })
  },

  playShuffled: (queue) => {
    if (queue.length === 0) return
    const order = shuffledOrder(queue.length, null)
    const i = order[0]
    set({ queue, currentIndex: i, track: queue[i], isPlaying: true, shuffle: true, order })
  },

  toggleShuffle: () =>
    set((s) =>
      s.shuffle
        ? { shuffle: false, order: null }
        : { shuffle: true, order: shuffledOrder(s.queue.length, s.currentIndex) }
    ),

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
    const { queue, currentIndex, shuffle, repeat, restartToken } = get()
    if (queue.length === 0) return
    if (opts?.auto && repeat === 'one' && currentIndex != null) {
      set({ isPlaying: true, restartToken: restartToken + 1 })
      return
    }
    let order = get().order
    let nextIndex: number | null = null
    if (shuffle) {
      if (!order || order.length !== queue.length) order = shuffledOrder(queue.length, currentIndex)
      const pos = currentIndex == null ? -1 : order.indexOf(currentIndex)
      if (pos + 1 < order.length) {
        nextIndex = order[pos + 1]
      } else if (repeat === 'all') {
        // the round is over: reshuffle, avoiding an immediate repeat of the same track
        order = shuffledOrder(queue.length, null)
        if (order.length > 1 && order[0] === currentIndex) [order[0], order[1]] = [order[1], order[0]]
        nextIndex = order[0]
      }
    } else {
      const i = (currentIndex ?? -1) + 1
      if (i < queue.length) nextIndex = i
      else if (repeat === 'all') nextIndex = 0
    }
    if (nextIndex === null) {
      set({ track: null, isPlaying: false, currentIndex: null })
      return
    }
    set({
      track: queue[nextIndex],
      currentIndex: nextIndex,
      isPlaying: true,
      order: shuffle ? order : null,
    })
  },

  previous: () => {
    const { queue, currentIndex, shuffle, repeat, order } = get()
    let prevIndex: number
    if (shuffle && order && currentIndex != null) {
      const pos = order.indexOf(currentIndex)
      if (pos > 0) prevIndex = order[pos - 1]
      else if (repeat === 'all' && order.length > 0) prevIndex = order[order.length - 1]
      else return
    } else {
      prevIndex = (currentIndex ?? 0) - 1
      if (prevIndex < 0 && repeat === 'all') prevIndex = queue.length - 1
      if (prevIndex < 0) return
    }
    set({ track: queue[prevIndex], currentIndex: prevIndex, isPlaying: true })
  },

  setVolume: (v) => set({ volume: Math.max(0, Math.min(1, v)) }),

  addToQueue: (track) => get().addManyToQueue([track]),

  addManyToQueue: (tracks) => {
    if (tracks.length === 0) return
    set((s) => {
      const at = s.queue.length
      return {
        queue: [...s.queue, ...tracks],
        order: s.shuffle ? [...(s.order ?? range(0, at)), ...range(at, at + tracks.length)] : null,
      }
    })
  },

  playNext: (tracks) => {
    if (tracks.length === 0) return
    const { queue, currentIndex, shuffle, order } = get()
    if (currentIndex == null || !queue[currentIndex]) {
      // nothing is playing: queue them up and start on the first of them
      const at = queue.length
      const next = [...queue, ...tracks]
      set({
        queue: next,
        currentIndex: at,
        track: next[at],
        isPlaying: true,
        order: shuffle ? shuffledOrder(next.length, at) : null,
      })
      return
    }
    const at = currentIndex + 1
    set({
      queue: [...queue.slice(0, at), ...tracks, ...queue.slice(at)],
      order: shuffle ? orderAfterInsert(order ?? shuffledOrder(queue.length, currentIndex), at, tracks.length, currentIndex) : null,
    })
  },

  removeFromQueue: (index) => {
    set((s) => {
      if (index < 0 || index >= s.queue.length) return {}
      if (index === s.currentIndex) return {} // the playing track stays
      const queue = s.queue.filter((_, i) => i !== index)
      const currentIndex = s.currentIndex != null && index < s.currentIndex ? s.currentIndex - 1 : s.currentIndex
      return {
        queue,
        currentIndex,
        order: s.shuffle && s.order ? orderAfterRemove(s.order, index) : s.order,
      }
    })
  },

  moveQueueItem: (from, to) => {
    set((s) => {
      const n = s.queue.length
      if (from === to || from < 0 || to < 0 || from >= n || to >= n) return {}
      if (s.shuffle && s.order && s.order.length === n) return { order: arrayMove(s.order, from, to) }
      const currentIndex = s.currentIndex == null ? null : indexAfterMove(s.currentIndex, from, to)
      return {
        queue: arrayMove(s.queue, from, to),
        currentIndex,
        order: s.shuffle ? shuffledOrder(n, currentIndex) : null,
      }
    })
  },

  clearQueue: () =>
    set((s) => ({
      queue: [],
      currentIndex: null,
      track: null,
      isPlaying: false,
      order: s.shuffle ? [] : null,
    })),

  setPlaying: (playing) => set({ isPlaying: playing }),
}))
