/**
 * PlayerBar - persistent bottom player bar (height: --player-bar-h, 72px).
 *
 * Shows the current track, play/pause, previous/next, progress, and volume.
 * Opens the queue drawer. Fixed at the bottom of the shell; AppShell reserves
 * --player-bar-h of padding-bottom on the main pane so content isn't hidden behind it.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useShallow } from 'zustand/react/shallow'
import { usePlayerStore } from '@/store/usePlayerStore'
import { usePlayerContext } from './PlayerProvider'
import { Icon } from './ui/Icon'
import { albumPath } from './AlbumView'
import { SkipBack, Pause, Play, SkipForward, Volume2, List, Shuffle, Repeat, Repeat1, ChevronDown } from 'lucide-react'

function formatTime(seconds: number): string {
  const s = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0
  return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`
}

interface PlayerBarProps {
  onOpenQueue: () => void
  /** Hide the bar (playback continues). The button is left out when not given. */
  onHide?: () => void
}

export function PlayerBar({ onOpenQueue, onHide }: PlayerBarProps) {
  const { track, isPlaying, volume, queue, togglePlay, next, previous, setVolume,
    shuffle, repeat, toggleShuffle, cycleRepeat } =
    usePlayerStore(
    useShallow((s) => ({
      track: s.track,
      isPlaying: s.isPlaying,
      volume: s.volume,
      queue: s.queue,
      togglePlay: s.togglePlay,
      next: s.next,
      previous: s.previous,
      setVolume: s.setVolume,
      shuffle: s.shuffle,
      repeat: s.repeat,
      toggleShuffle: s.toggleShuffle,
      cycleRepeat: s.cycleRepeat,
    }))
    )
  const { audio } = usePlayerContext()
  const navigate = useNavigate()

  const progressRef = useRef<HTMLDivElement>(null)

  // Playback position lives on the <audio> element, not in the store, so
  // mirror it into state from its events to make the bar re-render.
  const [currentTime, setCurrentTime] = useState(0)
  const [mediaDuration, setMediaDuration] = useState(0)
  useEffect(() => {
    if (!audio) return
    const sync = () => {
      setCurrentTime(audio.currentTime || 0)
      setMediaDuration(Number.isFinite(audio.duration) ? audio.duration : 0)
    }
    sync()
    const events = ['timeupdate', 'seeked', 'loadedmetadata', 'durationchange', 'emptied'] as const
    events.forEach((ev) => audio.addEventListener(ev, sync))
    return () => events.forEach((ev) => audio.removeEventListener(ev, sync))
  }, [audio])

  const duration = mediaDuration > 0 ? mediaDuration : (track?.duration ?? 0)
  const pct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0

  const handleProgressClick = useCallback(
    (e: React.MouseEvent) => {
      const el = audio
      const rect = progressRef.current?.getBoundingClientRect()
      if (!el || !rect || rect.width <= 0 || duration <= 0) return
      const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width))
      el.currentTime = ratio * duration
      setCurrentTime(el.currentTime)
    },
    [audio, duration]
  )

  const handleVolumeChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setVolume(parseFloat(e.target.value))
    },
    [setVolume]
  )

  const handlePlayClick = useCallback(() => {
    togglePlay()
  }, [togglePlay])

  const handlePrevClick = useCallback(() => {
    previous()
  }, [previous])

  const handleNextClick = useCallback(() => {
    next()
  }, [next])

  const handleQueueClick = useCallback(() => {
    onOpenQueue()
  }, [onOpenQueue])

  if (!track) return null

  return (
    <div className="player-bar">
      <div className="player-bar-controls">
        <button
          className={`btn icon player-bar-toggle ${shuffle ? 'active' : ''}`}
          onClick={toggleShuffle}
          title={`shuffle: ${shuffle ? 'on' : 'off'}`}
          aria-pressed={shuffle}
        >
          <Icon as={Shuffle} size={16} />
        </button>
        <button className="btn icon" onClick={handlePrevClick} title="previous">
          <Icon as={SkipBack} size={18} />
        </button>
        <button className="btn icon" onClick={handlePlayClick} title={isPlaying ? 'pause' : 'play'}>
          <Icon as={isPlaying ? Pause : Play} size={20} />
        </button>
        <button className="btn icon" onClick={handleNextClick} title="next">
          <Icon as={SkipForward} size={18} />
        </button>
        <button
          className={`btn icon player-bar-toggle ${repeat !== 'off' ? 'active' : ''}`}
          onClick={cycleRepeat}
          title={`repeat: ${repeat}`}
          aria-pressed={repeat !== 'off'}
        >
          <Icon as={repeat === 'one' ? Repeat1 : Repeat} size={16} />
        </button>
      </div>

      <div className="player-bar-cover">
        {track.crateRel ? (
          <img
            key={track.crateRel}
            src={`/api/library/cover?path=${encodeURIComponent(track.crateRel)}`}
            alt="cover"
            onError={(e) => { e.currentTarget.style.visibility = 'hidden' }}
          />
        ) : null}
      </div>

      <div className="player-bar-info">
        {track.album ? (
          <button
            type="button"
            className="player-bar-title player-bar-link"
            title={`Go to album: ${track.album}`}
            onClick={() => navigate(albumPath(track.albumartist || track.artist, track.album))}
          >
            {track.title}
          </button>
        ) : (
          <div className="player-bar-title">{track.title}</div>
        )}
        <div className="player-bar-artist">
          {track.artist ? (
            <button
              type="button"
              className="player-bar-link"
              title={`Go to artist: ${track.artist}`}
              onClick={() => navigate(`/artist/${encodeURIComponent(track.artist)}`)}
            >
              {track.artist}
            </button>
          ) : null}
          {track.album ? ` • ${track.album}` : ''}
        </div>
      </div>

      <div className="player-bar-progress">
        <div
          ref={progressRef}
          className="player-bar-progress-track"
          onClick={handleProgressClick}
        >
          <div className="player-bar-progress-fill" style={{ width: `${pct}%` }} />
        </div>
        <div className="player-bar-time">
          {formatTime(currentTime)} / {formatTime(duration)}
        </div>
      </div>

      <div className="player-bar-volume">
        <Icon as={Volume2} size={16} />
        <input
          type="range"
          min="0"
          max="1"
          step="0.05"
          value={volume}
          onChange={handleVolumeChange}
          className="player-bar-volume-slider"
        />
      </div>

      <button className="btn icon" onClick={handleQueueClick} title="queue">
        <Icon as={List} size={18} />
        {queue.length > 0 && (
          <span className="player-bar-queue-count">{queue.length}</span>
        )}
      </button>
      {onHide && (
        <button className="btn icon" onClick={onHide} title="hide player (Alt+P)" aria-label="hide player">
          <Icon as={ChevronDown} size={18} />
        </button>
      )}
    </div>
  )
}
