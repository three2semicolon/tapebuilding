/**
 * Sidebar - left navigation with playlist list.
 * 48 px rows with source icons; `+` creates "New playlist" immediately and
 * navigates to it in rename mode; `...` menu per playlist for undo/relink/rename/delete/detach.
 * Folders are rendered from `GET /api/folders`: collapsible folder rows, playlists
 * nested inside folders, and any playlist not in the tree ("unfiled") at top level.
 */

import { useLocalStorageState } from '@/utils/useLocalStorageState'
import { APP_NAME } from '@/utils/useDocumentMeta'
import { useState, useCallback, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useLocation } from 'react-router-dom'
import { api, playlistDisplayName, playlistFileName, type Playlist, type FolderNode, type PlaylistNode } from '@/services/api'
import { SourceBadge } from './ui/SourceBadge'
import { CoverImage } from './CoverImage'
import { Icon } from './ui/Icon'
import { MoreHorizontal, Plus, Library, Play, Clock, Copy, Settings, Folder, FolderOpen, ChevronRight, ChevronDown } from 'lucide-react'
import { type ToastShowOptions } from '@/components/ui/Toast'

interface SidebarProps {
  playlists: Playlist[]
  onCreatePlaylist: (name: string) => Promise<void>
  showToast?: (message: string, opts?: ToastShowOptions) => string
  toastError?: (message: string, duration?: number) => string
  confirm?: (title: string, message?: string, opts?: { confirmLabel?: string; cancelLabel?: string }) => Promise<boolean>
  prompt?: (title: string, message?: string, defaultValue?: string) => Promise<string | null>
}

/** File name of a folder-tree playlist node, as the API names playlists ("x.m3u8"). */
function nodeFileName(node: PlaylistNode): string {
  return playlistFileName(node.playlist || node.name)
}

const NAV_ITEMS: {
  id: 'library' | 'playlists' | 'jobs' | 'download' | 'duplicates' | 'config';
  label: string;
  icon: React.ComponentType<any>;
}[] = [
  { id: 'library', label: 'library', icon: Library },
  { id: 'playlists', label: 'playlists', icon: Play },
  { id: 'jobs', label: 'jobs', icon: Clock },
  { id: 'download', label: 'download', icon: Plus },
  { id: 'duplicates', label: 'duplicates', icon: Copy },
  { id: 'config', label: 'config', icon: Settings },
]

const isBool = (v: unknown): v is boolean => typeof v === 'boolean'

export function Sidebar({
  playlists,
  onCreatePlaylist,
  showToast,
  toastError,
  confirm,
  prompt,
}: SidebarProps) {
  const [navOpen, setNavOpen] = useLocalStorageState('navOpen', true, isBool)
  const navigate = useNavigate()
  const location = useLocation()

  const { data: foldersData } = useQuery({
    queryKey: ['folders'],
    queryFn: api.getFolders,
  })
  const folders: FolderNode[] = (foldersData?.folders ?? [])

  const [menuPlaylist, setMenuPlaylist] = useState<Playlist | null>(null)
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null)
  // folder id -> collapsed. persisted only in memory for now; the tree's
  // `collapsed` field can be written back via PUT /api/folders later.
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())

  const isNavActive = (id: string) => location.pathname === `/${id}`
  const isPlaylistActive = (name: string) => location.pathname === `/playlist/${encodeURIComponent(name)}`

  const handleNavClick = (
    id: 'library' | 'playlists' | 'jobs' | 'download' | 'duplicates' | 'config',
  ) => {
    setMenuPlaylist(null)
    navigate(`/${id}`)
  }

  // Find a unique "New playlist N" name not already taken.
  const getUniquePlaylistName = useCallback((): string => {
    let name = 'New playlist'
    let i = 1
    while (playlists.some((p) => p.name === playlistFileName(name))) {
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
      showToast?.(`Undo for "${playlistDisplayName(name)}"`, { type: 'success' })
      setMenuPlaylist(null)
    } catch (err) {
      toastError?.(`Undo failed: ${err}`)
    }
  }, [showToast, toastError])

  const handleRelink = useCallback(async (name: string) => {
    try {
      await api.relinkPlaylist(name)
      showToast?.(`Ghosts relinked for "${playlistDisplayName(name)}"`, { type: 'success' })
      setMenuPlaylist(null)
    } catch (err) {
      toastError?.(`Relink failed: ${err}`)
    }
  }, [showToast, toastError])

  const handleRename = useCallback(async (name: string) => {
    if (!prompt) return
    const current = playlistDisplayName(name)
    const typed = (await prompt('Rename playlist', `Enter a new name for "${current}":`, current))?.trim()
    if (!typed || typed === current) return
    try {
      // the backend renames the file verbatim, so the extension goes back on here
      await api.renamePlaylist(name, playlistFileName(typed))
      showToast?.(`Renamed to "${typed}"`, { type: 'success' })
      setMenuPlaylist(null)
    } catch (err) {
      toastError?.(`Rename failed: ${err}`)
    }
  }, [prompt, showToast, toastError])

  const handleDelete = useCallback(async (name: string) => {
    if (!(await confirm?.(`Delete playlist "${playlistDisplayName(name)}"?`, 'This cannot be undone.'))) return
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

  // Playlist meta keyed by file name, as the API reports it ("x.m3u8"). Folder
  // tree nodes carry the file in `playlist` and a display label in `name`
  // (often extension-less), so look nodes up by file name, never by label.
  const byName = useMemo(
    () => new Map(playlists.map((p) => [p.name, p])),
    [playlists]
  )

  const playlistFor = useCallback(
    (node: PlaylistNode): Playlist | undefined => byName.get(nodeFileName(node)),
    [byName]
  )

  // Names referenced anywhere in the folder tree, so we can surface unfiled
  // playlists (on disk but not in the tree) at the top level.
  const treeNames = useMemo(() => {
    const names = new Set<string>()
    const walk = (nodes: (FolderNode | PlaylistNode)[]) => {
      for (const n of nodes) {
        if (n.type === 'playlist') names.add(nodeFileName(n))
        else if (n.children) walk(n.children)
      }
    }
    walk(folders)
    return names
  }, [folders])

  const unfiled = useMemo(
    () => playlists.filter((p) => !treeNames.has(p.name)),
    [playlists, treeNames]
  )

  const toggleFolder = useCallback((id: string) => {
    setCollapsed((s) => {
      const next = new Set(s)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  /** One playlist row: cover, name, source icon and "Playlist · N tracks". */
  const renderPlaylistRow = (pl: Playlist, depth: number, label?: string) => {
    const isSelected = isPlaylistActive(pl.name)
    const title = label || playlistDisplayName(pl.name)
    return (
      <div
        key={pl.name}
        title={title}
        className={`playlist-row ${isSelected ? 'selected' : ''}`}
        style={depth > 0 ? { paddingLeft: 24 + depth * 14 } : undefined}
        onClick={() => {
          setMenuPlaylist(null)
          navigate(`/playlist/${encodeURIComponent(pl.name)}`)
        }}
      >
        <CoverImage playlist={pl} size={32} />
        <div className="playlist-row-content">
          <div className="playlist-row-text">
            <div className="playlist-row-name" title={title}>
              {title}
            </div>
            <span className="playlist-row-count">
              Playlist · {pl.count} track{pl.count !== 1 ? 's' : ''}
            </span>
          </div>
          <SourceBadge source={pl.kind} size={12} />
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
  }

  const renderNode = (node: FolderNode | PlaylistNode, depth: number) => {
    if (node.type === 'playlist') {
      const pl = playlistFor(node)
      if (!pl) return null
      return renderPlaylistRow(pl, depth, node.name)
    }

    const isCollapsed = collapsed.has(node.id)
    const visibleChildren = isCollapsed ? [] : (node.children ?? [])
    return (
      <div key={node.id} className="folder-row">
        <button
          className="btn small ghost folder-toggle"
          onClick={(e) => {
            e.stopPropagation()
            toggleFolder(node.id)
          }}
        >
          <Icon as={isCollapsed ? ChevronRight : ChevronDown} size={12} />
        </button>
        <div className="folder-row-content">
          <Icon as={isCollapsed ? Folder : FolderOpen} size={14} />
          <div className="playlist-row-name" title={node.name}>
            {node.name}
          </div>
          <span className="playlist-row-count muted">
            {visibleChildren.length}
          </span>
        </div>
        {visibleChildren.map((child) => renderNode(child, depth + 1))}
      </div>
    )
  }

  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <div className="sidebar-logo">{APP_NAME}</div>
        <button
          className="btn small ghost nav-toggle"
          onClick={() => setNavOpen(!navOpen)}
          aria-expanded={navOpen}
          aria-label={navOpen ? 'Hide menu' : 'Show menu'}
          title={navOpen ? 'Hide menu' : 'Show menu'}
        >
          <Icon as={navOpen ? ChevronDown : ChevronRight} size={14} />
        </button>
      </div>

      <nav className={`sidebar-nav${navOpen ? '' : ' closed'}`}>
        {NAV_ITEMS.map((item) => (
          <button
            key={item.id}
            title={item.label}
            className={`sidebar-nav-btn ${isNavActive(item.id) ? 'active' : ''}`}
            onClick={() => handleNavClick(item.id)}
          >
            <Icon as={item.icon} size={14} />
            <span className="sidebar-label">{item.label}</span>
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
          {/* Unfiled playlists (not in any folder) at top level. */}
          {unfiled.map((pl) => renderPlaylistRow(pl, 0))}

          {/* Folder tree. */}
          {folders.map((folder) => renderNode(folder, 0))}

          {unfiled.length === 0 && folders.length === 0 && playlists.length === 0 && (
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
