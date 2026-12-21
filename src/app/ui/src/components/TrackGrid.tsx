/**
 * TrackGrid - tracks rendered as cards in a CSS grid layout.
 * Alternative view mode to TrackTable's row-based table. Toggle between the
 * two via the view mode control in LibraryView.
 *
 * Supports single/range/multi selection (ctrl/shift/click), right-click
 * context menu, and per-row hover `...` menu — same contract as TrackTable
 * so it's a drop-in replacement in LibraryView.
 */

import { albumCoverPaths } from '@/utils/albumCovers'
import { useCallback, useMemo, useRef, useState } from 'react'
import { playlistDisplayName, type LibraryRow } from '@/services/api'
import { MoreVertical } from 'lucide-react'
import * as ContextMenuPrimitive from '@radix-ui/react-context-menu'
import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu'
import { type MenuCallbacks, MenuItems } from './TrackMenu'

const ContextMenu = ContextMenuPrimitive.Root
const ContextMenuTrigger = ContextMenuPrimitive.Trigger

const DropdownMenuRoot = DropdownMenuPrimitive.Root
const DropdownMenuTrigger = DropdownMenuPrimitive.Trigger
const DropdownMenuContent = DropdownMenuPrimitive.Content

interface TrackGridProps {
  tracks: LibraryRow[]
  selected: string[]
  onSelectionChange: (paths: string[]) => void
  /** Plain click on a card: play it. Selection needs shift / ctrl-click or the checkbox. */
  onRowClick?: (track: LibraryRow) => void
  contextMenu?: React.ReactNode
  menuActions?: MenuCallbacks
  /** Playlist name scoping the menu (null in library views). */
  playlist?: string | null
  /** path -> playlist names, for the "appears in" column */
  membership?: Record<string, string[]>
  /** crate-relative path of the currently playing track, for row highlight */
  playingCrateRel?: string | null
}

export function TrackGrid({
  tracks,
  selected: selectedProp,
  onSelectionChange,
  onRowClick,
  contextMenu,
  menuActions,
  playlist = null,
  membership,
  playingCrateRel = null,
}: TrackGridProps) {
  const [internalSelected, setInternalSelected] = useState<Set<string>>(new Set())
  const anchorIndexRef = useRef<number | null>(null)

  const selectedSet = useMemo(
    () => (selectedProp ? new Set(selectedProp) : internalSelected),
    [selectedProp, internalSelected]
  )

  const handleRowClick = useCallback(
    (e: React.MouseEvent, index: number, track: LibraryRow) => {
      if ((e.target as HTMLElement).closest('button, a')) return
      const path = track.path
      if (!path) return

      if (e.shiftKey) {
        // Range from the anchor (last clicked card) to this one
        const anchor = anchorIndexRef.current ?? index
        const start = Math.min(anchor, index)
        const end = Math.max(anchor, index)
        const next = new Set<string>(e.ctrlKey || e.metaKey ? selectedSet : [])
        for (let i = start; i <= end; i++) {
          const p = tracks[i]?.path
          if (p) next.add(p)
        }
        if (anchorIndexRef.current == null) anchorIndexRef.current = index
        const arr = Array.from(next)
        setInternalSelected(next)
        onSelectionChange(arr)
      } else if (e.ctrlKey || e.metaKey) {
        // Toggle individual track
        const next = new Set(selectedSet)
        if (next.has(path)) next.delete(path)
        else next.add(path)
        const arr = Array.from(next)
        setInternalSelected(next)
        onSelectionChange(arr)
        anchorIndexRef.current = index
      } else {
        // Plain click plays the track
        if (selectedSet.size > 0) {
          setInternalSelected(new Set())
          onSelectionChange([])
        }
        anchorIndexRef.current = index
        onRowClick?.(track)
      }
    },
    [tracks, selectedSet, onSelectionChange, onRowClick]
  )

  const handlePointerDownCapture = useCallback(
    (e: React.PointerEvent, path: string) => {
      // Right-click on an unselected row: select just that row before the menu opens,
      // so the context menu acts on that row (Spotify-style).
      if (e.button !== 2) return
      if (path && !selectedSet.has(path) && onSelectionChange) {
        onSelectionChange([path])
      }
    },
    [selectedSet, onSelectionChange]
  )

  const isSelected = (track: LibraryRow) => selectedSet.has(track.path)
  const isPlaying = (track: LibraryRow) =>
    playingCrateRel != null && track.crate_rel === playingCrateRel

  const coverOf = albumCoverPaths(tracks)

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div className="track-card-grid" role="grid" aria-label="tracks">
          {tracks.map((track, index) => {
            const path = track.path
            const checked = isSelected(track)
            const playing = isPlaying(track)
            const memberships = membership?.[path ?? ''] ?? []

            const mins = Math.floor(track.length / 60)
            const secs = Math.floor(track.length % 60).toString().padStart(2, '0')
            const durationStr = track.length > 0 ? `${mins}:${secs}` : '–'

            return (
              <div
                key={path || `row-${index}`}
                role="gridcell"
                className={`track-card${checked ? ' selected' : ''}${playing ? ' playing' : ''}`}
                onClick={(e) => handleRowClick(e, index, track)}
                onPointerDownCapture={(e) => handlePointerDownCapture(e, path!)}
              >
                <input
                  type="checkbox"
                  className="track-card-checkbox"
                  checked={checked}
                  onChange={(e) => {
                    e.stopPropagation()
                    const next = new Set(selectedSet)
                    if (next.has(path!)) next.delete(path!)
                    else next.add(path!)
                    const arr = Array.from(next)
                    setInternalSelected(next)
                    onSelectionChange(arr)
                  }}
                />
                <div className="track-card-cover">
                  {coverOf(track) ? (
                    <img
                      src={`/api/library/cover?path=${encodeURIComponent(coverOf(track)!)}`}
                      alt=""
                      width={80}
                      height={80}
                      loading="lazy"
                      decoding="async"
                    />
                  ) : (
                    <div className="cover-thumb" style={{ width: 80, height: 80 }} />
                  )}
                </div>
                <div className="track-card-body">
                  <div className="track-card-title" title={track.title}>
                    {track.title}
                  </div>
                  <div className="track-card-artist" title={track.artist}>
                    {track.artist}
                  </div>
                  {track.album && (
                    <div className="track-card-album" title={track.album}>
                      {track.album}
                    </div>
                  )}
                </div>
                <div className="track-card-footer">
                  <span className="track-card-duration">{durationStr}</span>
                  {memberships.length > 0 && (
                    <span className="track-card-playlists">{memberships.map(playlistDisplayName).join(', ')}</span>
                  )}
                </div>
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
                            if (p && !selectedSet.has(p) && onSelectionChange) {
                              onSelectionChange([p])
                            }
                          }}
                        >
                          <MoreVertical size={12} strokeWidth={2} />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent className="track-menu">
                        <MenuItems
                          P={DropdownMenuPrimitive}
                          selectedPaths={selectedProp}
                          playlist={playlist}
                          playlists={[]}
                          trackMembership={
                            membership ? { [path ?? '']: memberships } : {}
                          }
                          {...menuActions}
                        />
                      </DropdownMenuContent>
                    </DropdownMenuRoot>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </ContextMenuTrigger>
      {contextMenu}
    </ContextMenu>
  )
}
