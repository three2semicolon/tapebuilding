/**
 * PlayerProvider - shell-level provider for the persistent audio player.
 *
 * Holds a single <audio> element (ref), syncs it with usePlayerStore, and
 * handles ended/error events (auto-advance, skip on error). Exposes the audio
 * element via React context so PlayerBar can read playback state directly.
 *
 * URL fix: /files/ expects crate-relative path segments, each individually
 * percent-encoded. The old code did encodeURIComponent(wholePath) which turns
 * "/" into "%2F" and breaks the backend's segment split.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { usePlayerStore } from '@/store/usePlayerStore'
import { api } from '@/services/api'

interface PlayerContextValue {
  audio: HTMLAudioElement | null
  setAudio: (el: HTMLAudioElement | null) => void
}

const PlayerContext = createContext<PlayerContextValue | null>(null)

export function usePlayerContext() {
  const ctx = useContext(PlayerContext)
  if (!ctx) throw new Error('usePlayerContext must be used within PlayerProvider')
  return ctx
}

/** Encode a crate-relative path per-segment for /files/ URLs. */
function crateRelToUrl(crateRel: string): string {
  return crateRel.split('/').map(encodeURIComponent).join('/')
}

/** After this many load errors in a row the player stops instead of draining the queue. */
export const MAX_CONSECUTIVE_ERRORS = 3

export function PlayerProvider({
  children,
  onPlaybackError,
}: {
  children: ReactNode
  /** Called when playback stops after repeated load errors. */
  onPlaybackError?: (message: string) => void
}) {
  // Held in state (not just a ref) so context consumers re-render once the
  // element mounts and can attach their own listeners (progress bar).
  const [audioEl, setAudioEl] = useState<HTMLAudioElement | null>(null)
  const loadedSrcRef = useRef<string | null>(null)
  const playLoggedRef = useRef(false)
  const errorStreakRef = useRef(0)
  const {
    track,
    isPlaying,
    volume,
    next,
    previous,
    setPlaying,
    setDuration,
    togglePlay,
    restartToken,
  } = usePlayerStore(
    useShallow((s) => ({
      track: s.track,
      isPlaying: s.isPlaying,
      volume: s.volume,
      next: s.next,
      previous: s.previous,
      setPlaying: s.setPlaying,
      setDuration: s.setDuration,
      togglePlay: s.togglePlay,
      restartToken: s.restartToken,
    }))
  )

  const src = track && track.path ? `/files/${crateRelToUrl(track.path)}` : null

  // --- sync store -> audio element ---
  // Three separate effects so that changing volume or pausing never reloads
  // the source (assigning `el.src` restarts the track from 0).

  // 1. source: only touch `el.src` when the URL actually changed
  useEffect(() => {
    const el = audioEl
    if (!el || loadedSrcRef.current === src) return
    loadedSrcRef.current = src
    playLoggedRef.current = false
    if (src) {
      el.src = src
    } else {
      el.pause()
      el.removeAttribute('src')
      el.load()
    }
  }, [audioEl, src])

  // 2. play / pause
  useEffect(() => {
    const el = audioEl
    if (!el || !src) return
    if (isPlaying) {
      el.play().catch((err: unknown) => {
        // Autoplay blocked: reflect the real state so the button shows "play".
        if (err instanceof DOMException && err.name === 'NotAllowedError') setPlaying(false)
      })
    } else {
      el.pause()
    }
  }, [audioEl, src, isPlaying, setPlaying])

  // repeat-one: the source didn't change, so restart the element by hand
  const lastRestartRef = useRef(restartToken)
  useEffect(() => {
    if (restartToken === lastRestartRef.current) return
    lastRestartRef.current = restartToken
    const el = audioEl
    if (!el || !src) return
    playLoggedRef.current = false
    el.currentTime = 0
    el.play().catch(() => {})
  }, [audioEl, src, restartToken])

  // 3. volume
  useEffect(() => {
    if (audioEl) audioEl.volume = volume
  }, [audioEl, volume])

  // --- audio element -> store ---
  const handleLoadedMetadata = useCallback(() => {
    if (audioEl) setDuration(audioEl.duration)
  }, [audioEl, setDuration])

  const handleEnded = useCallback(() => {
    if (track && !playLoggedRef.current) {
      playLoggedRef.current = true
      const el = audioEl
      const played = el ? Math.min(el.currentTime, track.duration) : track.duration
      const completed = played >= 30 || (track.duration > 0 && played >= track.duration * 0.5)
      void api.logPlay(track.crateRel ?? track.path ?? '', played, completed)
    }
    next({ auto: true })
  }, [track, next, audioEl])

  const handleLoaded = useCallback(() => {
    errorStreakRef.current = 0
  }, [])

  const handleError = useCallback(() => {
    // Clearing the source fires an error event too; that isn't a failed track.
    if (!audioEl?.getAttribute('src')) return
    errorStreakRef.current += 1
    if (errorStreakRef.current >= MAX_CONSECUTIVE_ERRORS) {
      // Several tracks in a row won't load: stop instead of skipping through
      // the whole queue.
      errorStreakRef.current = 0
      setPlaying(false)
      const label = track ? [track.artist, track.title].filter(Boolean).join(' - ') : ''
      onPlaybackError?.(`Couldn't play ${label || 'this track'}`)
      return
    }
    // Otherwise skip on error: advance to the next track
    next()
  }, [audioEl, track, next, setPlaying, onPlaybackError])

  const handlePlay = useCallback(() => {
    setPlaying(true)
  }, [setPlaying])

  const handlePause = useCallback(() => {
    if (track && !playLoggedRef.current) {
      playLoggedRef.current = true
      const el = audioEl
      const played = el ? el.currentTime : 0
      const completed = played >= 30 || (track.duration > 0 && played >= track.duration * 0.5)
      void api.logPlay(track.crateRel ?? track.path ?? '', played, completed)
    }
    setPlaying(false)
  }, [track, setPlaying, audioEl])

  useEffect(() => {
    const el = audioEl
    if (!el) return
    el.addEventListener('loadedmetadata', handleLoadedMetadata)
    el.addEventListener('loadeddata', handleLoaded)
    el.addEventListener('ended', handleEnded)
    el.addEventListener('error', handleError)
    el.addEventListener('play', handlePlay)
    el.addEventListener('pause', handlePause)
    return () => {
      el.removeEventListener('loadedmetadata', handleLoadedMetadata)
      el.removeEventListener('loadeddata', handleLoaded)
      el.removeEventListener('ended', handleEnded)
      el.removeEventListener('error', handleError)
      el.removeEventListener('play', handlePlay)
      el.removeEventListener('pause', handlePause)
    }
  }, [audioEl, handleLoadedMetadata, handleLoaded, handleEnded, handleError, handlePlay, handlePause])

  const ctxValue = useMemo(() => ({ audio: audioEl, setAudio: setAudioEl }), [audioEl])

  // --- Media Session API (media keys, lock screen, etc.) ---
  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    const ms = navigator.mediaSession

    ms.setActionHandler('play', () => togglePlay())
    ms.setActionHandler('pause', () => togglePlay())
    ms.setActionHandler('previoustrack', previous)
    ms.setActionHandler('nexttrack', () => next())

    if (track) {
      ms.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist,
        album: track.album,
      })
    } else {
      ms.metadata = null
    }

    return () => {
      ms.setActionHandler('play', null)
      ms.setActionHandler('pause', null)
      ms.setActionHandler('previoustrack', null)
      ms.setActionHandler('nexttrack', null)
      ms.metadata = null
    }
  }, [track, previous, next])

  return (
    <PlayerContext.Provider value={ctxValue}>
      {children}
      <audio
        ref={setAudioEl}
        preload="metadata"
        style={{ display: 'none' }}
      />
    </PlayerContext.Provider>
  )
}
