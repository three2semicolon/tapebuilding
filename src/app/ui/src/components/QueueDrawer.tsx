/**
 * QueueDrawer - slide-up drawer showing the current queue.
 * Opens from the PlayerBar; lists queued tracks with the current track
 * highlighted. Clicking a queue entry jumps to that track.
 */

import { useCallback } from 'react'
import { usePlayerStore } from '@/store/usePlayerStore'
import { Icon } from './ui/Icon'

interface QueueDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function QueueDrawer({ open, onOpenChange }: QueueDrawerProps) {
  const { queue, currentIndex, track, setTrack, removeFromQueue, next } =
    usePlayerStore((s) => ({
      queue: s.queue,
      currentIndex: s.currentIndex,
      track: s.track,
      setTrack: s.setTrack,
      removeFromQueue: s.removeFromQueue,
      next: s.next,
    }))

  if (!open) return null

  const handlePlayIndex = useCallback(
    (index: number) => {
      const t = queue[index]
      if (t) {
        setTrack(t, index)
      }
      onOpenChange(false)
    },
    [queue, setTrack, onOpenChange]
  )

  const handleRemove = useCallback(
    (index: number) => {
      removeFromQueue(index)
    },
    [removeFromQueue]
  )

  return (
    <div className="queue-drawer" onClick={(e) => e.stopPropagation()}>
      <div className="queue-drawer-header">
        <h3 style={{ margin: 0, fontSize: 16, fontFamily: 'var(--font-display)', color: 'var(--outline)' }}>
          queue
        </h3>
        <button className="btn small secondary" onClick={() => onOpenChange(false)}>
          close
        </button>
      </div>
      <div className="queue-drawer-list">
        {queue.length === 0 ? (
          <div className="muted" style={{ textAlign: 'center', padding: 20 }}>
            queue is empty
          </div>
        ) : (
          queue.map((t, i) => (
            <div
              key={i}
              className={`queue-drawer-row ${i === currentIndex ? 'current' : ''}`}
              onClick={() => handlePlayIndex(i)}
            >
              <div className="queue-drawer-index">{i + 1}</div>
              <div className="queue-drawer-info">
                <div className="queue-drawer-title">{t.title}</div>
                <div className="queue-drawer-artist">{t.artist}{t.album ? ` • ${t.album}` : ''}</div>
              </div>
              {i === currentIndex && (
                <div className="queue-drawer-now">
                  <Icon icon="play" size={12} />
                  now
                </div>
              )}
              <button
                className="btn icon"
                onClick={(e) => {
                  e.stopPropagation()
                  handleRemove(i)
                }}
                title="remove"
              >
                <Icon icon="x" size={14} />
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  )
}
