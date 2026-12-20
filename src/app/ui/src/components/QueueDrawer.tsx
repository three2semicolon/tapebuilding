/**
 * QueueDrawer - slide-up panel (right-aligned) showing the current queue.
 * Opens from the PlayerBar; lists queued tracks with the current track
 * highlighted. Clicking a queue entry jumps to that track. With shuffle on the
 * rows are in play order (what `next` will actually play), otherwise in queue
 * order. Rows can be dragged by their handle (or with the keyboard on the
 * handle) to reorder; under shuffle that changes the play order. The list is
 * virtualized so very large queues (a whole library) stay cheap to render.
 */

import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useVirtualizer, type VirtualItem } from '@tanstack/react-virtual'
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable'
import { useShallow } from 'zustand/react/shallow'
import { usePlayerStore, type PlayerTrack } from '@/store/usePlayerStore'
import { Icon } from './ui/Icon'
import { GripVertical, Play, X } from 'lucide-react'

interface QueueDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** Fixed row height (px); keep in step with `.queue-drawer-row` in index.css. */
const ROW_HEIGHT = 52

export function QueueDrawer({ open, onOpenChange }: QueueDrawerProps) {
  const { queue, currentIndex, shuffle, order, setTrack, removeFromQueue, moveQueueItem } =
    usePlayerStore(
      useShallow((s) => ({
        queue: s.queue,
        currentIndex: s.currentIndex,
        shuffle: s.shuffle,
        order: s.order,
        setTrack: s.setTrack,
        removeFromQueue: s.removeFromQueue,
        moveQueueItem: s.moveQueueItem,
      }))
    )

  // display position -> queue index (null: queue order)
  const rows = useMemo(
    () => (shuffle && order && order.length === queue.length ? order : null),
    [shuffle, order, queue.length]
  )
  const currentPos = currentIndex == null ? null : rows ? rows.indexOf(currentIndex) : currentIndex
  // sortable ids are queue indices, listed in display order
  const ids = useMemo(
    () => Array.from({ length: queue.length }, (_, p) => String(rows ? rows[p] : p)),
    [rows, queue.length]
  )

  const listRef = useRef<HTMLDivElement>(null)
  const virtualizer = useVirtualizer({
    count: open ? queue.length : 0,
    getScrollElement: () => listRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
  })

  // bring the playing track into view when the drawer opens
  const scrollToIndex = virtualizer.scrollToIndex
  useEffect(() => {
    if (open && currentPos != null && currentPos >= 0) scrollToIndex?.(currentPos, { align: 'center' })
    // only on open: following the track while the user scrolls the list would fight them
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )

  const handleDragEnd = useCallback(
    ({ active, over }: DragEndEvent) => {
      if (!over || over.id === active.id) return
      const from = ids.indexOf(String(active.id))
      const to = ids.indexOf(String(over.id))
      if (from >= 0 && to >= 0) moveQueueItem(from, to)
    },
    [ids, moveQueueItem]
  )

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

  if (!open) return null

  return (
    <div className="queue-drawer" onClick={(e) => e.stopPropagation()}>
      <div className="queue-drawer-header">
        <h3 style={{ margin: 0, fontSize: 16, fontFamily: 'var(--font-display)', color: 'var(--outline)' }}>
          queue{shuffle ? ' · shuffled' : ''}
        </h3>
        <button className="btn small secondary" onClick={() => onOpenChange(false)}>
          close
        </button>
      </div>
      <div className="queue-drawer-list" ref={listRef}>
        {queue.length === 0 ? (
          <div className="muted" style={{ textAlign: 'center', padding: 20 }}>
            queue is empty
          </div>
        ) : (
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <SortableContext items={ids}>
              <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
                {virtualizer.getVirtualItems().map((v) => {
                  const pos = v.index
                  const i = rows ? rows[pos] : pos // queue index
                  const t = queue[i]
                  if (!t) return null
                  return (
                    <QueueRow
                      key={ids[pos]}
                      id={ids[pos]}
                      pos={pos}
                      virtualItem={v}
                      track={t}
                      isCurrent={i === currentIndex}
                      onPlay={() => handlePlayIndex(i)}
                      onRemove={() => removeFromQueue(i)}
                    />
                  )
                })}
              </div>
            </SortableContext>
          </DndContext>
        )}
      </div>
    </div>
  )
}

interface QueueRowProps {
  id: string
  pos: number
  virtualItem: VirtualItem
  track: PlayerTrack
  isCurrent: boolean
  onPlay: () => void
  onRemove: () => void
}

function QueueRow({ id, pos, virtualItem, track, isCurrent, onPlay, onRemove }: QueueRowProps) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useSortable({ id })
  const drag = transform ? ` translate(${transform.x}px, ${transform.y}px)` : ''
  return (
    <div
      ref={setNodeRef}
      className={`queue-drawer-row ${isCurrent ? 'current' : ''} ${isDragging ? 'dragging' : ''}`}
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        height: virtualItem.size,
        transform: `translateY(${virtualItem.start}px)${drag}`,
      }}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('.queue-drawer-handle')) return
        onPlay()
      }}
    >
      <div
        className="queue-drawer-handle"
        title="drag to reorder"
        aria-label={`reorder ${track.title}`}
        {...attributes}
        {...listeners}
      >
        <Icon as={GripVertical} size={14} />
      </div>
      <div className="queue-drawer-index">{pos + 1}</div>
      <div className="queue-drawer-info">
        <div className="queue-drawer-title">{track.title}</div>
        <div className="queue-drawer-artist">{track.artist}{track.album ? ` • ${track.album}` : ''}</div>
      </div>
      {isCurrent && (
        <div className="queue-drawer-now">
          <Icon as={Play} size={12} />
          now
        </div>
      )}
      {/* the playing track can't be removed */}
      {!isCurrent && (
        <button
          className="btn icon"
          onClick={(e) => {
            e.stopPropagation()
            onRemove()
          }}
          title="remove"
        >
          <Icon as={X} size={14} />
        </button>
      )}
    </div>
  )
}
