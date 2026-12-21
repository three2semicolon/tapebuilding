/**
 * TrackTable - virtualized track table shared by library and playlist views.
 *
 * Single-line grid rows with a shared grid-template-columns between header
 * and body. Row key = entry `id` (PlaylistEntry) or `path` (LibraryRow
 * fallback) so duplicate paths don't collide. No escapeHtml — React escapes
 * JSX text content by default. Sticky header stays pinned while the virtual
 * body scrolls.
 *
 * Reordering: drag handle only (leftmost column), PointerSensor with distance 6
 * plus KeyboardSensor, SortableContext keyed by entry id, DragOverlay rendered
 * at the DndContext level (outside the scroll container). Pass `disabled` to
 * suppress dragging while the table is sorted or filtered.
 */

import {
  DndContext,
  DragOverlay,
  type DragEndEvent as DragEndEventType,
  type DragStartEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import { closestCenter } from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable'
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { playlistDisplayName, type LibraryRow, type PlaylistEntry } from '@/services/api'
import { splitSlashCredit } from '@/utils/artistCredit'
import { Icon } from './ui/Icon'
import { albumCoverPaths } from '@/utils/albumCovers'
import { useIsPhone } from '@/utils/useIsPhone'
import { ResizeHandle } from './ui/ResizeHandle'
import { useColumnStore, type ResizableColumn } from '@/store/useColumnStore'
import { MoreVertical } from 'lucide-react'
import * as ContextMenuPrimitive from '@radix-ui/react-context-menu'
import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu'
import { type MenuCallbacks, MenuItems } from './TrackMenu'
import { menuCollisionPadding } from '@/utils/playerBar'

const ContextMenu = ContextMenuPrimitive.Root
const ContextMenuTrigger = ContextMenuPrimitive.Trigger

const DropdownMenuRoot = DropdownMenuPrimitive.Root
const DropdownMenuTrigger = DropdownMenuPrimitive.Trigger
const DropdownMenuContent = DropdownMenuPrimitive.Content

export type TrackRow = LibraryRow | PlaylistEntry

interface TrackTableProps {
  tracks: TrackRow[]
  /** Externally controlled selection (array of paths). */
  selected?: string[]
  onRowClick?: (track: TrackRow) => void
  onSelectionChange?: (paths: string[]) => void
  /** Menu content (e.g. `<TrackMenu ... />`) rendered inside the context menu. */
  contextMenu?: ReactNode
  /** Menu action handlers shared by the right-click context menu and per-row `...` button. */
  menuActions?: MenuCallbacks
  /** Playlist name scoping the menu (null in library views). */
  playlist?: string | null
  /** Called when a drag reorder completes: (fromIndex, toIndex). */
  onReorder?: (fromIndex: number, toIndex: number) => void
  rowHeight?: number
  overscan?: number
  /** path -> playlist names, for the "appears in" column */
  membership?: Record<string, string[]>
  /** crate-relative path of the currently playing track, for row highlight */
  playingCrateRel?: string | null
  /** Disable dragging (e.g. while sorted or filtered) */
  disabled?: boolean
  /** Columns to leave out (e.g. an album page drops cover/album/handle). */
  hide?: HiddenColumn[]
  /** `index` = 1..n row position (default); `track` = disc/track tag numbers. */
  numbering?: 'index' | 'track'
  /** Clicking an artist name. Without it the click falls back to `onRowClick`. */
  onArtistClick?: (artist: string, track: TrackRow) => void
  /** Show a year column (library views; playlists and album pages leave it off). */
  showYear?: boolean
  /** Which set of remembered column widths to use. */
  tableId?: string
  /** Clicking an album name (makes the album cell a link). */
  onAlbumClick?: (track: TrackRow) => void
}

export type HiddenColumn = 'handle' | 'cover' | 'album' | 'year' | 'added' | 'playlists'

/** Column widths (px) for the shared grid layout. */
const COL_TITLE_MIN = 140
const COL_MIN = 60
const COL_HANDLE = 24      // drag handle
const COL_ICON = 40        // # / play button
const COL_COVER = 56       // cover thumbnail
const COL_ALBUM = 180      // album
const COL_YEAR = 56       // year
const COL_ADDED = 130      // date added
const COL_PLAYLISTS = 200  // in-playlists
const COL_DURATION = 60    // MM:SS

/** Shared grid-template-columns used by header and every row. The resizable
 *  columns are `minmax(0, Npx)`, so they give way when the table is narrow
 *  instead of pushing columns off the edge. */
function buildColumns(hidden: ReadonlySet<HiddenColumn>, widths: Partial<Record<ResizableColumn, number>>): string {
  const flexible = (column: ResizableColumn, initial: number) => `minmax(0, ${widths[column] ?? initial}px)`
  return [
    !hidden.has('handle') && `${COL_HANDLE}px`,
    `${COL_ICON}px`,
    !hidden.has('cover') && `${COL_COVER}px`,
    `minmax(${COL_TITLE_MIN}px, 1fr)`,
    !hidden.has('album') && flexible('album', COL_ALBUM),
    !hidden.has('year') && `${COL_YEAR}px`,
    !hidden.has('added') && flexible('added', COL_ADDED),
    !hidden.has('playlists') && flexible('playlists', COL_PLAYLISTS),
    `${COL_DURATION}px`,
  ]
    .filter(Boolean)
    .join(' ')
}

/** Stable row key: `id` for PlaylistEntry (avoids duplicate path collisions),
 *  `path` for LibraryRow (no id field). */
function rowKey(track: TrackRow): string {
  return 'id' in track && track.id != null ? String(track.id) : track.path || `row-${Math.random()}`
}

/** Crate-relative path of a track, for matching against `playingCrateRel`. */
function crateRelOf(track: TrackRow): string | null {
  return track.crate_rel || null
}

export function TrackTable({
  tracks,
  selected: selectedProp,
  onRowClick,
  onSelectionChange,
  contextMenu,
  menuActions,
  playlist = null,
  onReorder,
  rowHeight = 40,
  overscan = 10,
  membership,
  playingCrateRel = null,
  disabled = false,
  hide,
  numbering = 'index',
  onArtistClick,
  onAlbumClick,
  showYear = false,
  tableId = 'tracks',
}: TrackTableProps) {
  const hidden = new Set<HiddenColumn>(hide ?? [])
  if (!showYear) hidden.add('year')
  // a phone has room for the cover, title and length; the handle only where it does something
  const phone = useIsPhone()
  if (phone) {
    for (const c of ['album', 'year', 'added', 'playlists'] as const) hidden.add(c)
    if (!onReorder || disabled) hidden.add('handle')
  }
  const widths = useColumnStore((s) => s.tables[tableId])
  const setWidth = useColumnStore((s) => s.setWidth)
  const columns = buildColumns(hidden, widths ?? {})
  const coverOf = useMemo(() => albumCoverPaths(tracks), [tracks])

  // the title column gives or takes the difference; once it is at its minimum,
  // the other resizable columns give way too
  const resizeColumn = (column: ResizableColumn, px: number) => {
    const widthOf = (name: string) =>
      parentRef.current?.querySelector<HTMLElement>(`[data-col="${name}"]`)?.offsetWidth ?? 0
    const others = (['album', 'added', 'playlists'] as const).filter((c) => c !== column && widthOf(c) > 0)
    const own = widthOf(column)
    const spare = Math.max(0, widthOf('title') - COL_TITLE_MIN)
    const give = others.map((c) => Math.max(0, widthOf(c) - COL_MIN))
    const totalGive = give.reduce((a, b) => a + b, 0)
    const max = widthOf('title') ? own + spare + totalGive : Infinity
    const next = Math.round(Math.max(COL_MIN, Math.min(px, max)))
    const taken = Math.max(0, next - own - spare)
    // pin the others at what is on screen, so only what has to move does
    others.forEach((c, i) => {
      if (widthOf(c)) setWidth(tableId, c, Math.floor(widthOf(c) - (totalGive ? (taken * give[i]) / totalGive : 0)))
    })
    setWidth(tableId, column, next)
  }

  // a handle on a column's left edge: the edge follows the pointer and the title column gives or takes
  const columnHandle = (column: ResizableColumn, name: string) => (
    <ResizeHandle
      axis="x"
      invert
      className="column-handle"
      label={`Resize ${name} column`}
      getSize={(el) => el.parentElement!.offsetWidth}
      onSize={(px) => resizeColumn(column, px)}
      onReset={() => (['album', 'added', 'playlists'] as const).forEach((c) => setWidth(tableId, c, null))}
    />
  )
  // show "disc.track" only when the album actually has more than one disc
  const multiDisc =
    numbering === 'track' && tracks.some((t) => 'disc' in t && (t.disc ?? 1) > 1)
  const parentRef = useRef<HTMLDivElement>(null)
  const [internalSelected, setInternalSelected] = useState<Set<string>>(new Set())
  const anchorIndexRef = useRef<number | null>(null)
  // the row being dragged, and its position (read by the virtualizer)
  const [activeId, setActiveId] = useState<string | null>(null)
  const activePos = activeId == null ? -1 : tracks.findIndex((t) => rowKey(t) === activeId)
  const activePosRef = useRef(-1)
  activePosRef.current = activePos

  // Controlled selection: use prop if provided, otherwise internal state.
  const selectedSet = useMemo(
    () => (selectedProp ? new Set(selectedProp) : internalSelected),
    [selectedProp, internalSelected]
  )

  const selectedPaths = useMemo(() => Array.from(selectedSet), [selectedSet])

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )

  const size = phone ? Math.max(rowHeight, 52) : rowHeight
  const virtualizer = useVirtualizer({
    count: tracks.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => size,
    overscan,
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

  useEffect(() => virtualizer.measure?.(), [size, virtualizer])

  const totalHeight = virtualizer.getTotalSize()
  const virtualItems = virtualizer.getVirtualItems()

  const isSelected = (track: TrackRow) => selectedSet.has(track.path || '')

  const handleSelectionChange = useCallback(
    (paths: string[]) => {
      setInternalSelected(new Set(paths))
      onSelectionChange?.(paths)
    },
    [onSelectionChange]
  )

  const handleRowClick = useCallback(
    (e: React.MouseEvent, index: number, track: TrackRow) => {
      if ((e.target as HTMLElement).closest('a, button, .drag-handle')) return

      if (e.shiftKey) {
        // Range from the anchor (last clicked row) to this one. Ctrl/cmd+shift
        // adds the range to the existing selection instead of replacing it.
        const anchor = anchorIndexRef.current ?? index
        const start = Math.min(anchor, index)
        const end = Math.max(anchor, index)
        const next = new Set<string>(e.ctrlKey || e.metaKey ? selectedSet : [])
        for (let i = start; i <= end; i++) {
          const p = tracks[i]?.path
          if (p) next.add(p)
        }
        if (anchorIndexRef.current == null) anchorIndexRef.current = index
        handleSelectionChange([...next])
      } else if (
        e.ctrlKey ||
        e.metaKey ||
        // touch has no modifier keys: a tap on the cover starts selecting, and
        // while anything is selected a tap on a row toggles it (U-39)
        (phone && (selectedSet.size > 0 || (e.target as HTMLElement).closest('.track-cover')))
      ) {
        // Toggle individual track
        const next = new Set(selectedSet)
        const p = track.path || ''
        if (next.has(p)) next.delete(p)
        else next.add(p)
        handleSelectionChange([...next])
        anchorIndexRef.current = index
      } else {
        // Plain click plays the track (selection needs shift / ctrl-click).
        if (selectedSet.size > 0) handleSelectionChange([])
        anchorIndexRef.current = index
        onRowClick?.(track)
      }
    },
    [tracks, selectedSet, handleSelectionChange, onRowClick, phone]
  )

  const handleDragEnd = (event: DragEndEventType) => {
    if (!onReorder) return
    const { active, over } = event
    if (!over || over.id === active.id) return
    const activeId = active.id as string
    const overId = over.id as string
    const fromIndex = tracks.findIndex((t) => rowKey(t) === activeId)
    const toIndex = tracks.findIndex((t) => rowKey(t) === overId)
    if (fromIndex >= 0 && toIndex >= 0 && fromIndex !== toIndex) {
      onReorder(fromIndex, toIndex)
    }
  }

  const handleDragStart = ({ active }: DragStartEvent) => setActiveId(String(active.id))

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      // on a phone the default scroll zone (a fifth of the screen) catches ordinary drops
      autoScroll={phone ? { threshold: { x: 0, y: 0.08 }, acceleration: 5 } : true}
      onDragStart={handleDragStart}
      onDragEnd={(event) => {
        setActiveId(null)
        handleDragEnd(event)
      }}
      onDragCancel={() => setActiveId(null)}
    >
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            ref={parentRef}
            className="table-wrap"
            style={{ height: '100%', overflow: 'auto', position: 'relative' }}
          >
            {/* Sticky header */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: columns,
            position: 'sticky',
            top: 0,
            zIndex: 5,
            background: 'inherit',
            padding: '0 8px',
            fontSize: 11,
            fontWeight: 600,
            letterSpacing: '0.08em',
            textTransform: 'uppercase',
            color: 'var(--outline-soft)',
            borderBottom: '2px solid var(--outline)',
          }}
        >
          {!hidden.has('handle') && <div className="cell" title="drag to reorder" />}
          <div className="cell">#</div>
          {!hidden.has('cover') && <div className="cell">Cover</div>}
          <div className="cell" data-col="title">Title / Artist</div>
          {!hidden.has('album') && (
            <div className="column-head" data-col="album">{columnHandle('album', 'album')}<div className="cell">Album</div></div>
          )}
          {!hidden.has('year') && <div className="cell">Year</div>}
          {!hidden.has('added') && (
            <div className="column-head" data-col="added">{columnHandle('added', 'added')}<div className="cell">Added</div></div>
          )}
          {!hidden.has('playlists') && (
            <div className="column-head" data-col="playlists">{columnHandle('playlists', 'playlists')}<div className="cell">In Playlists</div></div>
          )}
          <div className="cell">{phone ? 'Time' : 'Duration'}</div>
        </div>

        {/* Virtual body */}
        <SortableContext items={tracks.map(rowKey)} strategy={noShift}>
          <div style={{ height: totalHeight, position: 'relative' }}>
            {virtualItems.map((item) => {
              const track = tracks[item.index]
              return (
                <SortableTrackRow
                  key={rowKey(track)}
                  track={track}
                  cover={coverOf(track)}
                  index={item.index}
                  virtualItem={item}
                  isSelected={isSelected(track)}
                  isPlaying={playingCrateRel != null && crateRelOf(track) === playingCrateRel}
                  selectedPaths={selectedPaths}
                  playlist={playlist}
                  menuActions={menuActions}
                  onClick={(e) => handleRowClick(e, item.index, track)}
                  onRowClick={onRowClick}
                  onSelectionChange={handleSelectionChange}
                  memberships={membership?.[track.path ?? ''] ?? []}
                  disabled={disabled}
                  columns={columns}
                  hidden={hidden}
                  numbering={numbering}
                  multiDisc={multiDisc}
                  onArtistClick={onArtistClick}
                  onAlbumClick={onAlbumClick}
                />
              )
            })}
          </div>
        </SortableContext>

        {/* what you're holding: portalled so the scroll container can't clip it */}
        {onReorder &&
          createPortal(
            <DragOverlay zIndex={400} dropAnimation={null}>
              {activePos >= 0 ? (
                <div className="track-drag-overlay">
                  <span className="track-title">{tracks[activePos].title}</span>
                  <span className="track-sub">{tracks[activePos].artist}</span>
                </div>
              ) : null}
            </DragOverlay>,
            document.body
          )}
          </div>
        </ContextMenuTrigger>
        {contextMenu}
      </ContextMenu>
    </DndContext>
  )
}

interface SortableTrackRowProps {
  track: TrackRow
  /** path whose art to show: shared by the whole album */
  cover: string | null
  index: number
  virtualItem: { start: number; size: number }
  isSelected: boolean
  isPlaying: boolean
  selectedPaths: string[]
  playlist: string | null
  menuActions?: MenuCallbacks
  onClick: (e: React.MouseEvent) => void
  onRowClick?: (track: TrackRow) => void
  onSelectionChange?: (paths: string[]) => void
  memberships: string[]
  disabled: boolean
  columns: string
  hidden: ReadonlySet<HiddenColumn>
  numbering: 'index' | 'track'
  multiDisc: boolean
  onArtistClick?: (artist: string, track: TrackRow) => void
  onAlbumClick?: (track: TrackRow) => void
}

/** Rows stay put while dragging; the overlay and the drop line show the move. */
const noShift = () => null

function SortableTrackRow({
  track,
  cover,
  index,
  virtualItem,
  onClick,
  onRowClick,
  onSelectionChange,
  isSelected,
  isPlaying,
  selectedPaths,
  playlist,
  menuActions,
  memberships,
  disabled,
  columns,
  hidden,
  numbering,
  multiDisc,
  onArtistClick,
  onAlbumClick,
}: SortableTrackRowProps) {
  const { attributes, listeners, setNodeRef, isDragging, isOver, activeIndex, overIndex } =
    useSortable({ id: rowKey(track), disabled })
  // the line shows where the track lands: below the row when moving down, above when moving up
  const drop = isOver && !isDragging ? (overIndex > activeIndex ? ' drop-after' : ' drop-before') : ''

  const title = 'title' in track ? track.title : ''
  const artist = 'artist' in track ? track.artist : ''
  const album = 'album' in track ? track.album : ''
  const year = 'year' in track ? track.year : 0
  const length = 'length' in track ? track.length : 0

  const mins = Math.floor(length / 60)
  const secs = Math.floor(length % 60).toString().padStart(2, '0')
  const durationStr = length > 0 ? `${mins}:${secs}` : '–'

  let numberLabel: string = String(index + 1)
  if (numbering === 'track' && 'track' in track) {
    const n = track.track ? String(track.track) : '–'
    numberLabel = multiDisc ? `${track.disc || 1}.${n}` : n
  }

  const style: React.CSSProperties = {
    position: 'absolute',
    // `top`, never `transform`: dnd-kit measures rows with transforms stripped,
    // so translated rows all look like the first one and drops land there
    top: virtualItem.start,
    left: 0,
    right: 0,
    height: virtualItem.size,
    display: 'grid',
    gridTemplateColumns: columns,
    alignItems: 'center',
    width: '100%',
    padding: '0 8px',
    boxSizing: 'border-box',
    borderBottom: '1px solid var(--container-light)',
    // background comes from .track-row / :hover / .selected / .playing in CSS;
    // an inline value here would override all of them.
  }

  const handleRowClick = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('a')) return
    onClick(e)
  }

  const handlePointerDownCapture = (e: React.PointerEvent) => {
    // Right-click on an unselected row: select just that row before the menu opens,
    // so the context menu acts on that row (Spotify-style).
    if (e.button !== 2) return
    const p = track.path || ''
    if (p && !isSelected && onSelectionChange) {
      onSelectionChange([p])
    }
  }

  const handleTitleClick = (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    onRowClick?.(track)
  }

  // a shared credit ("A/B") shows one link per artist; a click names that artist
  const artistNames = splitSlashCredit(artist)
  const handleArtistClick = (e: React.MouseEvent, name: string) => {
    e.preventDefault()
    e.stopPropagation()
    if (onArtistClick) onArtistClick(name, track)
    else onRowClick?.(track)
  }

  const handleAlbumClick = (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    onAlbumClick?.(track)
  }

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`track-row${isPlaying ? ' playing' : ''}${isSelected ? ' selected' : ''}${isDragging ? ' dragging' : ''}${drop}`}
      onClick={handleRowClick}
      onPointerDownCapture={handlePointerDownCapture}
    >
      {/* drag handle cell — only this cell initiates a drag */}
      {!hidden.has('handle') && (
        <div className="cell drag-handle" {...attributes} {...listeners} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <Icon as={MoreVertical} size={12} />
        </div>
      )}
      <div className="cell track-index">{numberLabel}</div>
      {!hidden.has('cover') && <div className="cell track-cover">
        {cover ? (
          <img
            className="cover-img"
            src={`/api/library/cover?path=${encodeURIComponent(cover)}`}
            alt=""
            width={28}
            height={28}
            loading="lazy"
            decoding="async"
          />
        ) : (
          <div className="cover-thumb" />
        )}
      </div>}
      <div className="cell track-info">
        <a
          href="#"
          onClick={handleTitleClick}
          className="track-title"
        >
          {title}
        </a>
        <div className="track-sub">
          {artistNames.length > 0 ? (
            artistNames.map((name, i) => (
              <Fragment key={`${name}-${i}`}>
                {i > 0 && ', '}
                <a href="#" onClick={(e) => handleArtistClick(e, name)} className="track-artist">
                  {name}
                </a>
              </Fragment>
            ))
          ) : (
            artist || null
          )}
        </div>
      </div>
      {!hidden.has('album') && <div className="cell track-album">
        {album && onAlbumClick ? (
          <a href="#" onClick={handleAlbumClick} className="track-album-link">
            {album}
          </a>
        ) : (
          album
        )}
      </div>}
      {!hidden.has('year') && (
        <div className="cell track-year numeric">{year || '–'}</div>
      )}
      {!hidden.has('added') && <div className="cell track-added">–</div>}
      {!hidden.has('playlists') && <div className="cell track-playlists membership">
        {memberships.length > 0 ? memberships.map(playlistDisplayName).join(', ') : '–'}
      </div>}
      <div className="cell track-duration numeric">{durationStr}</div>
      {/* hover `...` button — opens the same menu content via DropdownMenu */}
      {menuActions && (
        <div className="row-menu-wrap">
          <DropdownMenuRoot>
            <DropdownMenuTrigger asChild>
              <button
                className="row-menu-btn"
                aria-label="More options"
                onClick={(e) => {
                  e.stopPropagation()
                  const p = track.path || ''
                  // Select just this row if it isn't already part of the selection,
                  // so the menu acts on this row (Spotify-style).
                  if (p && !selectedPaths.includes(p) && onSelectionChange) {
                    onSelectionChange([p])
                  }
                }}
              >
                <MoreVertical size={12} strokeWidth={2} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="track-menu" collisionPadding={menuCollisionPadding()}>
              <MenuItems
                P={DropdownMenuPrimitive}
                selectedPaths={selectedPaths}
                playlist={playlist}
                playlists={[]}
                trackMembership={memberships.length ? { [track.path ?? '']: memberships } : {}}
                {...menuActions}
              />
            </DropdownMenuContent>
          </DropdownMenuRoot>
        </div>
      )}
    </div>
  )
}
