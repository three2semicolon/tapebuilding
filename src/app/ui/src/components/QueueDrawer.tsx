/**
 * QueueDrawer - slide-up panel (right-aligned) showing the current queue.
 * Opens from the PlayerBar; lists queued tracks with the current track
 * highlighted. Clicking a queue entry jumps to that track. With shuffle on the
 * rows are in play order (what `next` will actually play), otherwise in queue
 * order. Rows can be dragged by their handle (or with the keyboard on the
 * handle) to reorder; under shuffle that changes the play order. The list is
 * virtualized so very large queues (a whole library) stay cheap to render.
 *
 * Drag details worth knowing: dnd-kit measures every row with its CSS transform
 * stripped, so rows are placed with `top`, never `transform` (a translateY made
 * every row look like it sat at the top, and drops always landed there). Rows
 * don't shuffle aside while dragging; a drag overlay follows the pointer and the
 * row under it shows a line where the track will land. The dragged row is always
 * kept rendered, so scrolling away from it mid-drag can't drop it.
 */

import { forwardRef, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { defaultRangeExtractor, useVirtualizer, type VirtualItem } from '@tanstack/react-virtual'
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable'
import { useShallow } from 'zustand/react/shallow'
import { usePlayerStore, type PlayerTrack } from '@/store/usePlayerStore'
import { Icon } from './ui/Icon'
import { ResizeHandle } from './ui/ResizeHandle'
import { useLocalStorageState } from '@/utils/useLocalStorageState'
import { getPlayerBarHeight } from '@/utils/playerBar'
import { GripVertical, Play, X } from 'lucide-react'

interface QueueDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** Fixed row height (px); keep in step with `.queue-drawer-row` in index.css. */
const ROW_HEIGHT = 52
const QUEUE_MIN_HEIGHT = 180
const isHeight = (v: unknown): v is number | null => v === null || (typeof v === 'number' && v > 0)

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

  const [activeId, setActiveId] = useState<string | null>(null)
  const activePos = activeId == null ? -1 : ids.indexOf(activeId)
  const activePosRef = useRef(-1)
  activePosRef.current = activePos

  const listRef = useRef<HTMLDivElement>(null)
  // dragged height in px; null is the stylesheet's default
  const [height, setHeight] = useLocalStorageState<number | null>('queueHeight', null, isHeight)
  const virtualizer = useVirtualizer({
    count: open ? queue.length : 0,
    getScrollElement: () => listRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
    // keep the dragged row mounted while the list scrolls under it
    rangeExtractor: (range) => {
      const base = defaultRangeExtractor(range)
      const a = activePosRef.current
      if (a >= 0 && a < range.count && !base.includes(a)) {
        base.push(a)
        base.sort((x, y) => x - y)
      }
      return base
    },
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

  const handleDragStart = useCallback(({ active }: DragStartEvent) => setActiveId(String(active.id)), [])
  const handleDragEnd = useCallback(
    ({ active, over }: DragEndEvent) => {
      setActiveId(null)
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
    <div
      className="queue-drawer"
      style={height == null ? undefined : { height }}
      onClick={(e) => e.stopPropagation()}
    >
      <ResizeHandle
        axis="y"
        invert
        className="queue-handle"
        label="Resize queue"
        getSize={(el) => el.parentElement!.offsetHeight}
        onSize={(px) => {
          const max = window.innerHeight - getPlayerBarHeight() - 12
          setHeight(Math.round(Math.max(QUEUE_MIN_HEIGHT, Math.min(px, max))))
        }}
        onReset={() => setHeight(null)}
      />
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
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragStart={handleDragStart}
            onDragEnd={handleDragEnd}
            onDragCancel={() => setActiveId(null)}
          >
            <SortableContext items={ids} strategy={noShift}>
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
            {createPortal(
              <DragOverlay zIndex={400} dropAnimation={null}>
                {activePos >= 0 && queue[rows ? rows[activePos] : activePos] ? (
                  <RowBody
                    className="queue-drawer-row overlay"
                    pos={activePos}
                    track={queue[rows ? rows[activePos] : activePos]}
                    isCurrent={(rows ? rows[activePos] : activePos) === currentIndex}
                  />
                ) : null}
              </DragOverlay>,
              document.body
            )}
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

/** Rows stay put while dragging; the overlay and the drop line show the move. */
const noShift = () => null

function QueueRow({ id, pos, virtualItem, track, isCurrent, onPlay, onRemove }: QueueRowProps) {
  const { attributes, listeners, setNodeRef, isDragging, isOver, activeIndex, overIndex } = useSortable({ id })
  // the line shows where the track lands: below the row when moving down, above when moving up
  const drop = isOver && !isDragging ? (overIndex > activeIndex ? 'drop-after' : 'drop-before') : ''
  return (
    <RowBody
      ref={setNodeRef}
      className={`queue-drawer-row ${isCurrent ? 'current' : ''} ${isDragging ? 'dragging' : ''} ${drop}`}
      style={{ position: 'absolute', top: virtualItem.start, left: 0, right: 0, height: virtualItem.size }}
      pos={pos}
      track={track}
      isCurrent={isCurrent}
      handleProps={{ ...attributes, ...listeners }}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('.queue-drawer-handle')) return
        onPlay()
      }}
      onRemove={onRemove}
    />
  )
}

interface RowBodyProps {
  className: string
  pos: number
  track: PlayerTrack
  isCurrent: boolean
  style?: React.CSSProperties
  handleProps?: Record<string, unknown>
  onClick?: (e: React.MouseEvent) => void
  onRemove?: () => void
}

const RowBody = forwardRef<HTMLDivElement, Omit<RowBodyProps, 'ref'>>(function RowBody(
  { className, pos, track, isCurrent, style, handleProps, onClick, onRemove },
  ref
) {
  return (
    <div ref={ref} className={className} style={style} onClick={onClick}>
      <div
        className="queue-drawer-handle"
        title="drag to reorder"
        aria-label={`reorder ${track.title}`}
        {...handleProps}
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
      {!isCurrent && onRemove && (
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
})
