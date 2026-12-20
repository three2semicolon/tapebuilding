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

import { createContext, useCallback, useContext, useEffect, useRef, type ReactNode } from 'react'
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

export function PlayerProvider({ children }: { children: ReactNode }) {
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const playLoggedRef = useRef(false)
  const {
    track,
    isPlaying,
    volume,
    next,
    previous,
    setPlaying,
    setTrack,
    togglePlay,
  } = usePlayerStore(
    useShallow((s) => ({
      track: s.track,
      isPlaying: s.isPlaying,
      volume: s.volume,
      next: s.next,
      previous: s.previous,
      setPlaying: s.setPlaying,
      setTrack: s.setTrack,
      togglePlay: s.togglePlay,
    }))
  )

  const src = track && track.path ? `/files/${crateRelToUrl(track.path)}` : null

  // --- sync store -> audio element ---
  useEffect(() => {
    playLoggedRef.current = false
    const el = audioRef.current
    if (!el) return

    if (src) {
      el.src = src
      if (isPlaying) {
        el.play().catch(() => { /* autoplay blocked, user will press play */ })
      } else {
        el.pause()
      }
    } else {
      el.pause()
      el.src = ''
    }
    el.volume = volume
  }, [src, isPlaying, volume])

  // --- audio element -> store ---
  const handleLoadedMetadata = useCallback(() => {
    const el = audioRef.current
    if (el && track) {
      setTrack({ ...track, duration: el.duration })
    }
  }, [track, setTrack])

  const handleEnded = useCallback(() => {
    if (track && !playLoggedRef.current) {
      playLoggedRef.current = true
      const el = audioRef.current
      const played = el ? Math.min(el.currentTime, track.duration) : track.duration
      const completed = played >= 30 || (track.duration > 0 && played >= track.duration * 0.5)
      void api.logPlay(track.crateRel ?? track.path ?? '', played, completed)
    }
    next()
  }, [track, next])

  const handleError = useCallback(() => {
    // Skip on error: advance to the next track
    next()
  }, [next])

  const handlePlay = useCallback(() => {
    setPlaying(true)
  }, [setPlaying])

  const handlePause = useCallback(() => {
    if (track && !playLoggedRef.current) {
      playLoggedRef.current = true
      const el = audioRef.current
      const played = el ? el.currentTime : 0
      const completed = played >= 30 || (track.duration > 0 && played >= track.duration * 0.5)
      void api.logPlay(track.crateRel ?? track.path ?? '', played, completed)
    }
    setPlaying(false)
  }, [track, setPlaying])

  useEffect(() => {
    const el = audioRef.current
    if (!el) return
    el.addEventListener('loadedmetadata', handleLoadedMetadata)
    el.addEventListener('ended', handleEnded)
    el.addEventListener('error', handleError)
    el.addEventListener('play', handlePlay)
    el.addEventListener('pause', handlePause)
    return () => {
      el.removeEventListener('loadedmetadata', handleLoadedMetadata)
      el.removeEventListener('ended', handleEnded)
      el.removeEventListener('error', handleError)
      el.removeEventListener('play', handlePlay)
      el.removeEventListener('pause', handlePause)
    }
  }, [handleLoadedMetadata, handleEnded, handleError, handlePlay, handlePause])

  const setAudio = useCallback((el: HTMLAudioElement | null) => {
    audioRef.current = el
  }, [])

  // --- Media Session API (media keys, lock screen, etc.) ---
  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    const ms = navigator.mediaSession

    ms.setActionHandler('play', () => togglePlay())
    ms.setActionHandler('pause', () => togglePlay())
    ms.setActionHandler('previoustrack', previous)
    ms.setActionHandler('nexttrack', next)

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
    <PlayerContext.Provider value={{ audio: audioRef.current, setAudio }}>
      {children}
      <audio
        ref={audioRef}
        preload="metadata"
        style={{ display: 'none' }}
      />
    </PlayerContext.Provider>
  )
}
