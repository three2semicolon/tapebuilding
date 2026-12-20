/**
 * TrackMenu - Spotify-style track context menu (Radix UI ContextMenu).
 * Acts on the current selection, not just the clicked row.
 *
 * The menu items are rendered by `MenuItems`, which is parameterized by a
 * Radix primitive namespace (`P`) so the *same* content is used under both:
 *   - `ContextMenu`  (right-click anywhere on the table body)
 *   - `DropdownMenu` (hover `...` button on a row)
 * `TrackMenu` hardcodes `P = ContextMenuPrimitive`; callers that want the
 * hover-button menu render `MenuItems` with `P = DropdownMenuPrimitive`.
 */

import { useState, useMemo } from 'react'
import * as ContextMenuPrimitive from '@radix-ui/react-context-menu'
import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu'
import { playlistDisplayName } from '@/services/api'
import { menuCollisionPadding } from '@/utils/playerBar'
import {
  ChevronRight,
  Copy,
  ExternalLink,
  Folder,
  ListPlus,
  Music,
  Search,
  SkipForward,
  Trash2,
} from 'lucide-react'

const ContextMenuContent = ContextMenuPrimitive.Content

export interface MenuCallbacks {
  onPlayNext: (paths: string[]) => void
  onAddToQueue: (paths: string[]) => void
  onAddToPlaylist: (paths: string[], playlistName: string) => void
  onRemoveFromPlaylist: (paths: string[]) => void
  onCopy: (paths: string[]) => void
  onCut: (paths: string[]) => void
  onPasteAfter: (paths: string[], anchorPath: string) => void
  onPasteEnd: (paths: string[]) => void
  onMoveToTop: (paths: string[]) => void
  onMoveToBottom: (paths: string[]) => void
  onCopyBotUrl: (paths: string[]) => void
  onCopyPath: (paths: string[]) => void
  onGoToArtist: (artist: string) => void
  onGoToAlbum: (artist: string, album: string) => void
  onEditTags: (paths: string[]) => void
  onRelink: (paths: string[]) => void
  onDownload: (paths: string[]) => void
  onLinkToFile: (paths: string[]) => void
  onDetach: () => void
  onReattach: (mode: 'merge' | 'replace') => void
}

interface TrackMenuProps extends MenuCallbacks {
  selectedPaths: string[]
  playlist: string | null
  isGhost?: boolean
  isSynced?: boolean
  isDetached?: boolean
  playlists: string[]
  trackMembership: Record<string, string[]>
}

interface MenuItemsProps extends TrackMenuProps {
  P: typeof ContextMenuPrimitive | typeof DropdownMenuPrimitive
}

// Menus keep clear of the fixed player bar at the bottom: see
// utils/playerBar.ts (`menuCollisionPadding()`), which reads the bar's height.

/** A playlist name in a menu row: one line, truncated, full name on hover. */
function PlaylistName({ name, prefix = '' }: { name: string; prefix?: string }) {
  const shown = playlistDisplayName(name)
  return (
    <span className="track-menu-ellipsis" title={shown}>
      {prefix}
      {shown}
    </span>
  )
}

export function MenuItems({ P, ...props }: MenuItemsProps) {
  const Item = P.Item
  const Sub = P.Sub
  const SubContent = P.SubContent
  const SubTrigger = P.SubTrigger
  const Label = P.Label
  const Separator = P.Separator

  const {
    selectedPaths,
    playlist,
    isGhost = false,
    isSynced = false,
    isDetached = false,
    playlists = [],
    trackMembership = {},
    onPlayNext,
    onAddToQueue,
    onAddToPlaylist,
    onRemoveFromPlaylist,
    onCopy,
    onCut,
    onPasteAfter,
    onPasteEnd,
    onMoveToTop,
    onMoveToBottom,
    onCopyBotUrl,
    onCopyPath,
    onGoToArtist,
    onGoToAlbum,
    onEditTags,
    onRelink,
    onDownload,
    onLinkToFile,
    onDetach,
    onReattach,
  } = props

  const isInPlaylist = (playlistName: string) =>
    selectedPaths.length > 0 &&
    selectedPaths.every((p) => (trackMembership[p] ?? []).includes(playlistName))

  const memberPlaylists = useMemoMemberPlaylists(selectedPaths, trackMembership)
  const [playlistSearch, setPlaylistSearch] = useState('')
  const filteredPlaylists = useMemo(
    () => playlists.filter((p) => p.toLowerCase().includes(playlistSearch.toLowerCase())),
    [playlists, playlistSearch]
  )

  return (
    <>
      {/* -------- queue -------- */}
      <Item className="track-menu-item" onClick={() => onPlayNext(selectedPaths)}>
        <SkipForward className="track-menu-icon" size={14} strokeWidth={2} />
        Play next
      </Item>
      <Item className="track-menu-item" onClick={() => onAddToQueue(selectedPaths)}>
        <ListPlus className="track-menu-icon" size={14} strokeWidth={2} />
        Add to queue
      </Item>

      <Separator />

      {/* -------- add to playlist -------- */}
      <Sub>
        <SubTrigger className="track-menu-item">
          <Music className="track-menu-icon" size={14} strokeWidth={2} />
          Add to playlist
          <ChevronRight className="track-menu-subarrow" size={14} strokeWidth={2} />
        </SubTrigger>
        <SubContent className="track-menu-sub" collisionPadding={menuCollisionPadding()}>
          <Label className="track-menu-label">playlists</Label>
          <div className="track-menu-search">
            <Search className="track-menu-search-icon" size={12} strokeWidth={1.5} />
            <input
              className="track-menu-search-input"
              placeholder="Search playlists"
              value={playlistSearch}
              onChange={(e) => setPlaylistSearch(e.target.value)}
            />
          </div>
          <Separator />
          <Item
            className="track-menu-item"
            onClick={() => onAddToPlaylist(selectedPaths, '__new__')}
          >
            + New playlist
          </Item>
          <Separator />
          {filteredPlaylists.length === 0 ? (
            <Item className="track-menu-item muted">no matching playlists</Item>
          ) : (
            filteredPlaylists.map((p) => (
              <Item
                key={p}
                className="track-menu-item"
                onClick={() => onAddToPlaylist(selectedPaths, p)}
              >
                <PlaylistName name={p} prefix={isInPlaylist(p) ? '✓ ' : ''} />
              </Item>
            ))
          )}
        </SubContent>
      </Sub>

      <Separator />

      {playlist && (
        <Item
          className="track-menu-item"
          onClick={() => onRemoveFromPlaylist(selectedPaths)}
        >
          <Trash2 className="track-menu-icon" size={14} strokeWidth={2} />
          Remove from this playlist
        </Item>
      )}

      <Sub>
        <SubTrigger className="track-menu-item">
          <Folder className="track-menu-icon" size={14} strokeWidth={2} />
          In playlists
          <ChevronRight className="track-menu-subarrow" size={14} strokeWidth={2} />
        </SubTrigger>
        <SubContent className="track-menu-sub" collisionPadding={menuCollisionPadding()}>
          <Label className="track-menu-label">membership</Label>
          {memberPlaylists.length === 0 ? (
            <Item className="track-menu-item muted">not in any playlist</Item>
          ) : (
            memberPlaylists.map((p) => (
              <Item key={p} className="track-menu-item">
                <PlaylistName name={p} />
              </Item>
            ))
          )}
        </SubContent>
      </Sub>

      <Separator />

      {/* clipboard */}
      <Item className="track-menu-item" onClick={() => onCopy(selectedPaths)}>
        <Copy className="track-menu-icon" size={14} strokeWidth={2} />
        Copy
      </Item>
      <Item className="track-menu-item" onClick={() => onCut(selectedPaths)}>
        <Trash2 className="track-menu-icon" size={14} strokeWidth={2} />
        Cut
      </Item>
      <Item
        className="track-menu-item"
        onClick={() => onPasteAfter(selectedPaths, selectedPaths[0] || '')}
      >
        Paste after
      </Item>
      <Item className="track-menu-item" onClick={() => onPasteEnd(selectedPaths)}>
        Paste to end
      </Item>

      <Separator />

      {playlist && (
        <>
          <Item
            className="track-menu-item"
            onClick={() => onMoveToTop(selectedPaths)}
          >
            <Music className="track-menu-icon" size={14} strokeWidth={2} />
            Move to top
          </Item>
          <Item
            className="track-menu-item"
            onClick={() => onMoveToBottom(selectedPaths)}
          >
            Move to bottom
          </Item>
          <Separator />
        </>
      )}

      {/* URLs / paths */}
      <Item
        className="track-menu-item"
        onClick={() => onCopyBotUrl(selectedPaths)}
      >
        <ExternalLink className="track-menu-icon" size={14} strokeWidth={2} />
        Copy bot URL
      </Item>
      <Item className="track-menu-item" onClick={() => onCopyPath(selectedPaths)}>
        Copy path
      </Item>

      <Separator />

      {/* navigation */}
      <Item className="track-menu-item" onClick={() => onGoToArtist('')}>
        Go to artist
      </Item>
      <Item className="track-menu-item" onClick={() => onGoToAlbum('', '')}>
        Go to album
      </Item>

      <Separator />

      {/* edit / relink */}
      <Item className="track-menu-item" onClick={() => onEditTags(selectedPaths)}>
        Edit tags…
      </Item>
      {isGhost && (
        <>
          <Item className="track-menu-item" onClick={() => onRelink(selectedPaths)}>
            Relink…
          </Item>
          <Item className="track-menu-item" onClick={() => onDownload(selectedPaths)}>
            Download
          </Item>
          <Item className="track-menu-item" onClick={() => onLinkToFile(selectedPaths)}>
            Link to file…
          </Item>
        </>
      )}

      <Separator />

      {/* playlist-level (synced) */}
      {playlist && isSynced && (
        <>
          <Item className="track-menu-item" onClick={() => onDetach()}>
            Detach from Spotify
          </Item>
          {isDetached && (
            <>
              <Item
                className="track-menu-item"
                onClick={() => onReattach('merge')}
              >
                Reattach (merge)
              </Item>
              <Item
                className="track-menu-item"
                onClick={() => onReattach('replace')}
              >
                Reattach (replace)
              </Item>
            </>
          )}
        </>
      )}
    </>
  )
}

export function TrackMenu({
  selectedPaths,
  playlist,
  isGhost = false,
  isSynced = false,
  isDetached = false,
  playlists = [],
  trackMembership = {},
  onPlayNext,
  onAddToQueue,
  onAddToPlaylist,
  onRemoveFromPlaylist,
  onCopy,
  onCut,
  onPasteAfter,
  onPasteEnd,
  onMoveToTop,
  onMoveToBottom,
  onCopyBotUrl,
  onCopyPath,
  onGoToArtist,
  onGoToAlbum,
  onEditTags,
  onRelink,
  onDownload,
  onLinkToFile,
  onDetach,
  onReattach,
}: TrackMenuProps) {
  return (
    <ContextMenuContent
      className="track-menu"
      collisionPadding={menuCollisionPadding()}
      style={{
        maxHeight: 'var(--radix-context-menu-content-available-height)',
        overflowY: 'auto',
      }}
    >
      <MenuItems
        P={ContextMenuPrimitive}
        selectedPaths={selectedPaths}
        playlist={playlist}
        isGhost={isGhost}
        isSynced={isSynced}
        isDetached={isDetached}
        playlists={playlists}
        trackMembership={trackMembership}
        onPlayNext={onPlayNext}
        onAddToQueue={onAddToQueue}
        onAddToPlaylist={onAddToPlaylist}
        onRemoveFromPlaylist={onRemoveFromPlaylist}
        onCopy={onCopy}
        onCut={onCut}
        onPasteAfter={onPasteAfter}
        onPasteEnd={onPasteEnd}
        onMoveToTop={onMoveToTop}
        onMoveToBottom={onMoveToBottom}
        onCopyBotUrl={onCopyBotUrl}
        onCopyPath={onCopyPath}
        onGoToArtist={onGoToArtist}
        onGoToAlbum={onGoToAlbum}
        onEditTags={onEditTags}
        onRelink={onRelink}
        onDownload={onDownload}
        onLinkToFile={onLinkToFile}
        onDetach={onDetach}
        onReattach={onReattach}
      />
    </ContextMenuContent>
  )
}

function useMemoMemberPlaylists(
  selectedPaths: string[],
  trackMembership: Record<string, string[]>
): string[] {
  if (selectedPaths.length === 0) return []
  const first = (trackMembership[selectedPaths[0]] ?? []).slice()
  const rest = selectedPaths.slice(1)
  const result = first.filter((p) =>
    rest.every((path) => (trackMembership[path] ?? []).includes(p))
  )
  return result
}
