/**
 * Sidebar - left navigation with playlist list.
 * 48 px rows with source icons; `+` creates "New playlist" immediately and
 * navigates to it in rename mode; `...` menu per playlist for undo/relink/rename/delete/detach.
 */

import { useState, useCallback } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, type Playlist } from '@/services/api'
import { SourceBadge } from './ui/SourceBadge'
import { Icon } from './ui/Icon'
import { MoreHorizontal, Plus, Library, Play, Clock, Trash2, RotateCcw, Link, RefreshCw } from 'lucide-react'

interface SidebarProps {
  view: 'library' | 'playlists' | 'detail' | 'jobs' | 'download'
  playlists: Playlist[]
  selectedPlaylist: string | null
  onViewChange: (view: 'library' | 'playlists' | 'detail' | 'jobs' | 'download') => void
  onSelectPlaylist: (name: string) => void
  onCreatePlaylist: (name: string) => Promise<void>
  showToast?: (message: string, opts?: { type?: 'success' | 'error' | 'info'; duration?: number }) => string
  toastError?: (message: string, duration?: number) => string
  confirm?: (title: string, message?: string, opts?: { confirmLabel?: string; cancelLabel?: string }) => Promise<boolean>
  prompt?: (title: string, message: string, defaultValue?: string) => Promise<string | null>
}

const NAV_ITEMS: { id: 'library' | 'playlists' | 'jobs' | 'download'; label: string; icon: React.ComponentType<any> }[] = [
  { id: 'library', label: 'library', icon: Library },
  { id: 'playlists', label: 'playlists', icon: Play },
  { id: 'jobs', label: 'jobs', icon: Clock },
  { id: 'download', label: 'download', icon: Plus },
]

export function Sidebar({
  view,
  playlists,
  selectedPlaylist,
  onViewChange,
  onSelectPlaylist,
  onCreatePlaylist,
  showToast,
  toastError,
  confirm,
  prompt,
}: SidebarProps) {
  const [menuPlaylist, setMenuPlaylist] = useState<Playlist | null>(null)
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null)

  const handleNavClick = (id: 'library' | 'playlists' | 'jobs' | 'download') => {
    setMenuPlaylist(null)
    onViewChange(id)
  }

  // Find a unique "New playlist N" name not already taken.
  const getUniquePlaylistName = useCallback((): string => {
    let name = 'New playlist'
    let i = 1
    while (playlists.some((p) => p.name === name)) {
      name = `New playlist ${i}`
      i++
    }
    return name
  }, [playlists])

  const handleCreatePlaylist = useCallback(async () => {
    const name = getUniquePlaylistName()
    try {
      await onCreatePlaylist(name)
    } catch (err) {
      toastError?.(`Failed to create playlist: ${err}`)
    }
  }, [onCreatePlaylist, toastError, getUniquePlaylistName])

  const handleUndo = useCallback(async (name: string) => {
    try {
      await api.undoPlaylist(name)
      showToast?.(`Undo for "${name}"`, { type: 'success' })
      setMenuPlaylist(null)
    } catch (err) {
      toastError?.(`Undo failed: ${err}`)
    }
  }, [showToast, toastError])

  const handleRelink = useCallback(async (name: string) => {
    try {
      await api.relinkPlaylist(name)
      showToast?.(`Ghosts relinked for "${name}"`, { type: 'success' })
      setMenuPlaylist(null)
    } catch (err) {
      toastError?.(`Relink failed: ${err}`)
    }
  }, [showToast, toastError])

  const handleRename = useCallback(async (name: string) => {
    if (!prompt) return
    const newName = await prompt('Rename playlist', `Enter a new name for "${name}":`, name)
    if (!newName || newName === name) return
    try {
      await api.renamePlaylist(name, newName)
      showToast?.(`Renamed to "${newName}"`, { type: 'success' })
      setMenuPlaylist(null)
    } catch (err) {
      toastError?.(`Rename failed: ${err}`)
    }
  }, [prompt, showToast, toastError])

  const handleDelete = useCallback(async (name: string) => {
    if (!(await confirm?.(`Delete playlist "${name}"?`, 'This cannot be undone.'))) return
    try {
      await api.deletePlaylist(name)
      showToast?.(`Playlist "${name}" deleted`, { type: 'success' })
      setMenuPlaylist(null)
    } catch (err) {
      toastError?.(`Delete failed: ${err}`)
    }
  }, [confirm, showToast, toastError])

  const handleDetach = useCallback(async (name: string) => {
    try {
      await api.detachPlaylist(name)
      showToast?.(`"${name}" detached`, { type: 'success' })
      setMenuPlaylist(null)
    } catch (err) {
      toastError?.(`Detach failed: ${err}`)
    }
  }, [showToast, toastError])

  const handleReattach = useCallback(async (name: string) => {
    try {
      await api.reattachPlaylist(name, 'merge')
      showToast?.(`"${name}" reattached`, { type: 'success' })
      setMenuPlaylist(null)
    } catch (err) {
      toastError?.(`Reattach failed: ${err}`)
    }
  }, [showToast, toastError])

  const handleCloseMenu = () => {
    setMenuPlaylist(null)
    setMenuPos(null)
  }

  const menuItems = (pl: Playlist) => {
    const items: Array<{ label: string; action: () => void; kind?: 'danger' }> = []
    if (pl.edited) items.push({ label: 'Undo', action: () => handleUndo(pl.name) })
    items.push({ label: 'Relink ghosts', action: () => handleRelink(pl.name) })
    items.push({ label: 'Rename', action: () => handleRename(pl.name) })
    items.push({ label: 'Delete', action: () => handleDelete(pl.name), kind: 'danger' })
    if (pl.kind === 'synced') items.push({ label: 'Detach', action: () => handleDetach(pl.name) })
    else if (pl.kind === 'detached') items.push({ label: 'Reattach', action: () => handleReattach(pl.name) })
    return items
  }

  const sourceLabel = (pl: Playlist) => {
    if (pl.kind === 'synced') return pl.source_id?.startsWith('spotify:') ? 'Spotify' : 'SoundCloud'
    if (pl.kind === 'detached') return 'Detached'
    return 'Local'
  }

  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <div className="sidebar-logo">tapedeck</div>
        <div className="sidebar-tagline">the crate</div>
      </div>

      <nav className="sidebar-nav">
        {NAV_ITEMS.map((item) => (
          <button
            key={item.id}
            className={`sidebar-nav-btn ${view === item.id ? 'active' : ''}`}
            onClick={() => handleNavClick(item.id)}
          >
            <Icon as={item.icon} size={14} />
            {item.label}
          </button>
        ))}
      </nav>

      <div className="sidebar-playlists">
        <div className="sidebar-section-header">
          <div className="sidebar-section-title">playlists</div>
          <button
            className="btn small secondary"
            onClick={handleCreatePlaylist}
            title="New playlist"
          >
            <Icon as={Plus} size={14} />
          </button>
        </div>
        <div className="playlists-list">
          {playlists.map((pl) => {
            const isSelected = selectedPlaylist === pl.name
            return (
              <div
                key={pl.name}
                className={`playlist-row ${isSelected ? 'selected' : ''}`}
                onClick={() => onSelectPlaylist(pl.name)}
              >
                <div className="playlist-row-content">
                  <SourceBadge source={pl.kind} size={12} />
                  <div className="playlist-row-name" title={pl.name}>
                    {pl.name}
                  </div>
                  <span className="playlist-row-count">
                    {pl.count} track{pl.count !== 1 ? 's' : ''}
                  </span>
                </div>
                <div className="playlist-row-actions">
                  <button
                    className="btn small ghost"
                    onClick={(e) => {
                      e.stopPropagation()
                      setMenuPlaylist(pl)
                      setMenuPos({ x: e.currentTarget.getBoundingClientRect().left, y: e.currentTarget.getBoundingClientRect().top })
                    }}
                  >
                    <Icon as={MoreHorizontal} size={14} />
                  </button>
                </div>
              </div>
            )
          })}
          {playlists.length === 0 && (
            <div className="muted" style={{ gridColumn: '1 / -1', textAlign: 'center', padding: 12 }}>
              no playlists yet. create one above.
            </div>
          )}
        </div>
      </div>

      {/* Playlist context menu */}
      {menuPlaylist && menuPos && (
        <div
          className="playlist-menu"
          style={{
            position: 'fixed',
            left: menuPos.x,
            top: menuPos.y + 32,
            zIndex: 50,
          }}
          onMouseLeave={handleCloseMenu}
        >
          <div className="playlist-menu-list">
            {menuItems(menuPlaylist).map((item, i) => (
              <button
                key={i}
                className={`playlist-menu-item ${item.kind === 'danger' ? 'danger' : ''}`}
                onClick={(e) => {
                  e.stopPropagation()
                  item.action()
                }}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </aside>
  )
}
