/**
 * PlayerBar - persistent bottom player bar (72px).
 *
 * Shows the current track, play/pause, previous/next, progress, and volume.
 * Opens the queue drawer. Fixed at the bottom of the shell; AppShell reserves
 * 72px of padding-bottom on the main pane so content isn't hidden behind it.
 */

import { useCallback, useRef } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { usePlayerStore } from '@/store/usePlayerStore'
import { usePlayerContext } from './PlayerProvider'
import { Icon } from './ui/Icon'
import { SkipBack, Pause, Play, SkipForward, Volume2, List } from 'lucide-react'

interface PlayerBarProps {
  onOpenQueue: () => void
}

export function PlayerBar({ onOpenQueue }: PlayerBarProps) {
  const { track, isPlaying, volume, queue, togglePlay, next, previous, setVolume } =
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
    }))
    )
  const { audio } = usePlayerContext()

  const progressRef = useRef<HTMLDivElement>(null)

  const duration = track?.duration ?? 0
  const currentTime = audio?.currentTime ?? 0
  const pct = duration > 0 ? (currentTime / duration) * 100 : 0

  const handleProgressClick = useCallback(
    (e: React.MouseEvent) => {
      const el = audio
      const rect = progressRef.current?.getBoundingClientRect()
      if (!el || !rect) return
      const clickX = e.clientX - rect.left
      const width = rect.width
      const newTime = (clickX / width) * duration
      el.currentTime = newTime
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
        <button className="btn icon" onClick={handlePrevClick} title="previous">
          <Icon as={SkipBack} size={18} />
        </button>
        <button className="btn icon" onClick={handlePlayClick} title={isPlaying ? 'pause' : 'play'}>
          <Icon as={isPlaying ? Pause : Play} size={20} />
        </button>
        <button className="btn icon" onClick={handleNextClick} title="next">
          <Icon as={SkipForward} size={18} />
        </button>
      </div>

      <div className="player-bar-info">
        <div className="player-bar-title">{track.title}</div>
        <div className="player-bar-artist">{track.artist}{track.album ? ` • ${track.album}` : ''}</div>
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
          {Math.floor(currentTime / 60)}:{Math.floor(currentTime % 60).toString().padStart(2, '0')} /
          {Math.floor(duration / 60)}:{Math.floor(duration % 60).toString().padStart(2, '0')}
        </div>
      </div>

      <div className="player-bar-volume">
        <Icon as={Volume2} size={16} />
        <input
          type="range"
          min="0"
          max="1"
          step="0.1"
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
    </div>
  )
}
