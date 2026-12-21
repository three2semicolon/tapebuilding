/**
 * PlaylistDetailView - single playlist detail: track table, ops, detach/reattach,
 * refresh/rebuild, undo, drag-to-reorder, clipboard, ghost actions.
 * Uses TanStack Query with etag-based optimistic updates.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router-dom'
import { useSelectedPaths, useSelectionStore } from '@/store/useSelectionStore'
import {
  api,
  playlistDisplayName,
  playlistFileName,
  type PlaylistDetail,
  type PlaylistEntry,
  type Op,
} from '@/services/api'
import { TrackTable } from './TrackTable'
import { CoverImage } from './CoverImage'
import { SourceBadge } from './ui/SourceBadge'
import { TrackMenu } from './TrackMenu'
import { playRows, playRowsNext, queueRows, shuffleRows } from '@/store/playback'
import { moveInDisplay, moveOpForDrop } from '@/utils/reorder'
import { filterRows, isBlankQuery } from '@/utils/playlistFilter'
import { artistPath, firstArtist } from '@/utils/artistCredit'
import { Play, Shuffle, ListPlus, Copy, Scissors, ClipboardPaste, Trash2 } from 'lucide-react'
import { Icon } from './ui/Icon'
import { albumPath } from './AlbumView'
import { TagEditorDialog } from './TagEditorDialog'
import { SelectionBar } from './SelectionBar'
import { pageTitle, useDocumentMeta } from '@/utils/useDocumentMeta'
import { usePlayerStore } from '@/store/usePlayerStore'
import { type ToastShowOptions } from '@/components/ui/Toast'

interface PlaylistDetailViewProps {
  onGoToArtist?: (artist: string) => void
  onGoToAlbum?: (artist: string, album: string) => void
  showToast?: (message: string, opts?: ToastShowOptions) => string
  toastError?: (message: string, duration?: number) => string
  confirm?: (title: string, message?: string, opts?: { confirmLabel?: string; cancelLabel?: string }) => Promise<boolean>
  prompt?: (title: string, message?: string, defaultValue?: string) => Promise<string | null>
}

export function PlaylistDetailView({
  onGoToArtist,
  onGoToAlbum,
  showToast,
  toastError,
  confirm,
  prompt,
}: PlaylistDetailViewProps) {
  const navigate = useNavigate()
  const { name } = useParams<{ name: string }>()
  const queryClient = useQueryClient()
  const selectedPaths = useSelectedPaths()
  const setSelection = useSelectionStore((s) => s.setSelection)
  const setPlaylistContext = useSelectionStore((s) => s.setPlaylistContext)
  const clipboard = useSelectionStore((s) => s.clipboard)
  const setClipboard = useSelectionStore((s) => s.setClipboard)

  const etagRef = useRef<string | null>(null)
  const [isEditing, setIsEditing] = useState(false)
  const [editName, setEditName] = useState(() => playlistDisplayName(name))
  const [filter, setFilter] = useState('')

  // The route reuses this component when only :name changes (sidebar clicks),
  // so state seeded from `name` goes stale: drop any half-done rename.
  useEffect(() => {
    setIsEditing(false)
    setEditName(playlistDisplayName(name))
    setFilter('')
    // a selection from the previous playlist must not follow to this one
    setSelection([])
    setPlaylistContext(null)
  }, [name, setSelection, setPlaylistContext])

  // Tag editor dialog state (edits one track at a time)
  const [editTagsPath, setEditTagsPath] = useState<string | null>(null)
  const [editTagsTrack, setEditTagsTrack] = useState<{
    artist: string
    album: string
    title: string
  } | null>(null)

  const { data: detail, isLoading, error, refetch } = useQuery({
    queryKey: ['playlist', name],
    queryFn: () => api.getPlaylist(name),
  })

  // all playlists (for add-to-playlist context menu)
  const { data: playlistsData } = useQuery({
    queryKey: ['playlists'],
    queryFn: api.listPlaylists,
  })
  const playlistNames: string[] = (playlistsData?.playlists ?? []).map(
    (p) => p.name
  )

  // membership: which playlists each track appears in, from the detail
  // response (B4) — no separate POST /api/tracks/playlists call needed.
  const membership: Record<string, string[]> = {}
  for (const e of (detail?.entries ?? [])) {
    if (e.path && e.playlists) membership[e.path] = e.playlists
  }
  for (const g of (detail?.ghosts ?? [])) {
    if (g.path && g.playlists) membership[g.path] = g.playlists
  }

  const playlist: PlaylistDetail | undefined = detail

  // tab title and icon: "Name · tapedeck" with the playlist's cover (as in the sidebar)
  useDocumentMeta({
    title: pageTitle(playlistDisplayName(name)),
    icon: (playlistsData?.playlists ?? []).find((p) => p.name === name)?.cover ?? null,
  })

  // --- selection handling -------------------------------------------------
  const handleSelectAll = () => {
    // only what the filter shows: hidden rows must not end up selected
    const paths = filterRows(playlist?.entries ?? [], filter)
      .filter((e) => e.path)
      .map((e) => e.path!)
    setSelection(paths)
    setPlaylistContext(name)
  }

  const handleClearSelection = () => {
    setSelection([])
    setPlaylistContext(null)
  }

  const selectedEntryPaths = useMemo(() => {
    const set = new Set(selectedPaths)
    return playlist?.entries.filter((e) => e.path && set.has(e.path)) ?? []
  }, [selectedPaths, playlist?.entries])

  // --- mutate helpers -----------------------------------------------------
  const applyOps = useCallback(
    async (ops: Op[]): Promise<boolean> => {
      if (!playlist) return false
      try {
        const res = await api.applyOps(name, ops, etagRef.current ?? undefined)
        etagRef.current = res.etag
        queryClient.invalidateQueries({ queryKey: ['playlist', name] })
        queryClient.invalidateQueries({ queryKey: ['playlists'] })
        return true
      } catch (err) {
        toastError?.(`Failed to apply ops: ${err}`)
        return false
      }
    },
    [name, playlist, queryClient, toastError]
  )

  // Undo the last snapshot for a playlist, then refresh. Used both by the
  // explicit undo button and by the "Undo" action on mutation toasts.
  const doUndo = useCallback(
    async (playlistName: string) => {
      try {
        await api.undoPlaylist(playlistName)
        if (playlistName === name) etagRef.current = null
        queryClient.invalidateQueries({ queryKey: ['playlist', playlistName] })
        queryClient.invalidateQueries({ queryKey: ['playlists'] })
      } catch (err) {
        toastError?.(`Undo failed: ${err}`)
      }
    },
    [name, queryClient, toastError]
  )

  /** Show a success toast with an "Undo" action that reverts the last mutation. */
  const showUndoToast = useCallback(
    (playlistName: string, message: string) => {
      showToast?.(
        message,
        {
          type: 'success',
          duration: 7000,
          action: { label: 'Undo', onAction: () => void doUndo(playlistName) },
        }
      )
    },
    [showToast, doUndo]
  )

  const handleRemove = useCallback(async () => {
    const ids = selectedEntryPaths.map((e) => e.id).filter((id): id is number => id != null)
    if (ids.length === 0) return
    const ok = await applyOps([{ op: 'remove', ids }])
    if (!ok) return
    handleClearSelection()
    showUndoToast(name, `Removed ${ids.length} track(s)`)
  }, [selectedEntryPaths, applyOps, handleClearSelection, showUndoToast, name])

  const reorderInFlightRef = useRef(false)

  const handleReorder = useCallback(
    async (fromIndex: number, toIndex: number) => {
      if (!playlist) return
      // `id`s are file indices and change after every write; wait for the
      // previous move to land and the list to refetch before accepting another.
      if (reorderInFlightRef.current) return
      // positions in a filtered view aren't positions in the playlist
      if (!isBlankQuery(filter)) return

      // The table lists only on-disk entries, but the move op works on the
      // full file list (ghosts included): translate the drop position into a
      // file index instead of sending the display position.
      const op = moveOpForDrop(playlist.entries, fromIndex, toIndex)
      if (!op) return

      // Optimistic update: move the entry in the query cache immediately.
      const previous = queryClient.getQueryData<PlaylistDetail>(['playlist', name])
      if (!previous) return

      queryClient.setQueryData<PlaylistDetail>(['playlist', name], {
        ...previous,
        entries: moveInDisplay(previous.entries, fromIndex, toIndex),
      })

      reorderInFlightRef.current = true
      try {
        await api.applyOps(name, [{ op: 'move', ids: op.ids, to: op.to }], etagRef.current ?? undefined)
        etagRef.current = undefined // force refetch to get fresh etag
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['playlist', name] }),
          queryClient.invalidateQueries({ queryKey: ['playlists'] }),
        ])
        showUndoToast(name, 'Reordered tracks')
      } catch (err) {
        // Rollback optimistic update on conflict or any failure.
        queryClient.setQueryData<PlaylistDetail>(['playlist', name], previous)
        toastError?.(`Failed to reorder: ${err}`)
      } finally {
        reorderInFlightRef.current = false
      }
      handleClearSelection()
    },
    [playlist, name, filter, queryClient, toastError, handleClearSelection, showUndoToast]
  )

  const handleMoveToTop = useCallback(async () => {
    const ids = selectedEntryPaths.map((e) => e.id).filter((id): id is number => id != null)
    if (ids.length === 0) return
    const ok = await applyOps([{ op: 'move', ids, to: 0 }])
    if (!ok) return
    handleClearSelection()
    showUndoToast(name, 'Moved to top')
  }, [selectedEntryPaths, applyOps, handleClearSelection, showUndoToast, name])

  const handleMoveToBottom = useCallback(async () => {
    const ids = selectedEntryPaths.map((e) => e.id).filter((id): id is number => id != null)
    if (ids.length === 0) return
    const len = playlist?.entries.length ?? 0
    // `to` is the final index of the first moved item: len - n puts the block at the bottom.
    const ok = await applyOps([{ op: 'move', ids, to: Math.max(0, len - ids.length) }])
    if (!ok) return
    handleClearSelection()
    showUndoToast(name, 'Moved to bottom')
  }, [selectedEntryPaths, playlist?.entries.length, applyOps, handleClearSelection, showUndoToast, name])

  const handleUndo = useCallback(async () => {
    await doUndo(name)
  }, [doUndo])

  const handleDetach = useCallback(async () => {
    try {
      await api.detachPlaylist(name)
      etagRef.current = null
      queryClient.invalidateQueries({ queryKey: ['playlist', name] })
      queryClient.invalidateQueries({ queryKey: ['playlists'] })
      showUndoToast(name, 'Detached from Spotify')
    } catch (err) {
      toastError?.(`Detach failed: ${err}`)
    }
  }, [name, queryClient, showUndoToast, toastError])

  const handleReattach = useCallback(async (mode: 'merge' | 'replace') => {
    try {
      await api.reattachPlaylist(name, mode)
      etagRef.current = null
      queryClient.invalidateQueries({ queryKey: ['playlist', name] })
      queryClient.invalidateQueries({ queryKey: ['playlists'] })
      showUndoToast(name, `Reattached (${mode})`)
    } catch (err) {
      toastError?.(`Reattach failed: ${err}`)
    }
  }, [name, queryClient, showUndoToast, toastError])

  const handleRefresh = useCallback(async () => {
    try {
      await api.refreshPlaylist(name)
      etagRef.current = null
      queryClient.invalidateQueries({ queryKey: ['playlist', name] })
      queryClient.invalidateQueries({ queryKey: ['playlists'] })
    } catch (err) {
      toastError?.(`Refresh failed: ${err}`)
    }
  }, [name, queryClient])

  const handleRebuild = useCallback(async () => {
    try {
      await api.rebuildPlaylist(name)
      etagRef.current = null
      queryClient.invalidateQueries({ queryKey: ['playlist', name] })
      queryClient.invalidateQueries({ queryKey: ['playlists'] })
    } catch (err) {
      toastError?.(`Rebuild failed: ${err}`)
    }
  }, [name, queryClient])

  const handleRelink = useCallback(async () => {
    try {
      await api.relinkPlaylist(name)
      etagRef.current = null
      queryClient.invalidateQueries({ queryKey: ['playlist', name] })
      queryClient.invalidateQueries({ queryKey: ['playlists'] })
      refetch()
    } catch (err) {
      toastError?.(`Relink failed: ${err}`)
    }
  }, [name, queryClient, refetch])

  const handleUploadCover = useCallback(async (file: File) => {
    try {
      await api.uploadCover(name, file)
      queryClient.invalidateQueries({ queryKey: ['playlist', name] })
      queryClient.invalidateQueries({ queryKey: ['playlists'] })
      refetch()
    } catch (err) {
      toastError?.(`Failed to upload cover: ${err}`)
    }
  }, [name, queryClient, refetch])

  const handleDeletePlaylist = useCallback(async () => {
    if (!(await confirm?.(`Delete playlist "${playlistDisplayName(name)}"?`, 'This cannot be undone.'))) return
    try {
      await api.deletePlaylist(name)
      queryClient.invalidateQueries({ queryKey: ['playlists'] })
      showToast?.(`Playlist "${playlistDisplayName(name)}" deleted`, { type: 'success' })
      navigate('/library')
    } catch (err) {
      toastError?.(`Delete failed: ${err}`)
    }
  }, [name, queryClient, navigate, confirm, showToast, toastError])

  const handleRenameSave = useCallback(async () => {
    const typed = editName.trim()
    if (!typed || typed === playlistDisplayName(name)) {
      setIsEditing(false)
      return
    }
    try {
      // the backend renames the file verbatim, so the extension goes back on here
      await api.renamePlaylist(name, playlistFileName(typed))
      queryClient.invalidateQueries({ queryKey: ['playlist', name] })
      queryClient.invalidateQueries({ queryKey: ['playlists'] })
      showUndoToast(name, `Renamed to "${typed}"`)
    } catch (err) {
      toastError?.(`Rename failed: ${err}`)
    }
    setIsEditing(false)
  }, [name, editName, queryClient, showUndoToast, toastError])

  const handleAddToPlaylist = useCallback(
    async (_paths: string[], playlistName: string) => {
      const paths = selectedEntryPaths.map((e) => e.path!).filter(Boolean)
      if (paths.length === 0) return
      if (playlistName === '__new__') {
        if (!prompt) {
          toastError?.('New playlist prompt not available')
          return
        }
        const newName = await prompt('New playlist', 'Enter a playlist name:')
        if (!newName) return
        try {
          await api.createPlaylist(newName)
          // the menu action is "add these tracks to a NEW playlist"
          await api.applyOps(playlistFileName(newName), [{ op: 'add', paths }])
          queryClient.invalidateQueries({ queryKey: ['playlists'] })
          showToast?.(`Playlist "${newName}" created with ${paths.length} track(s)`, { type: 'success' })
        } catch (err) {
          toastError?.(`Failed to create playlist: ${err}`)
        }
        return
      }
      try {
        await api.applyOps(playlistName, [{ op: 'add', paths }])
        queryClient.invalidateQueries({ queryKey: ['playlists'] })
        showUndoToast(playlistName, `Added ${paths.length} track(s) to "${playlistName}"`)
      } catch (err) {
        toastError?.(`Failed to add to playlist: ${err}`)
      }
    },
    [selectedEntryPaths, playlist?.entries, queryClient, showToast, showUndoToast, toastError, prompt, name]
  )

  const handleCopy = useCallback(() => {
    const tracks = selectedEntryPaths.map((e) => ({
      path: e.path!,
      artist: e.artist,
      title: e.title,
      album: e.album,
      length: e.length,
    }))
    setClipboard(tracks)
    showToast?.(`Copied ${tracks.length} track${tracks.length !== 1 ? 's' : ''}`, { type: 'success' })
  }, [selectedEntryPaths, setClipboard, showToast])

  const handleCut = useCallback(async () => {
    const tracks = selectedEntryPaths.map((e) => ({
      path: e.path!,
      artist: e.artist,
      title: e.title,
      album: e.album,
      length: e.length,
    }))
    setClipboard(tracks)
    const ids = selectedEntryPaths.map((e) => e.id).filter((id): id is number => id != null)
    if (ids.length === 0) return
    const ok = await applyOps([{ op: 'remove', ids }])
    if (!ok) return
    handleClearSelection()
    showUndoToast(name, `Cut ${ids.length} track(s)`)
  }, [selectedEntryPaths, setClipboard, applyOps, handleClearSelection, showUndoToast, name])

  const handlePasteAfter = useCallback(
    async (_paths: string[], anchorPath: string) => {
      if (clipboard.length === 0) return
      const paths = clipboard.map((t) => t.path).filter(Boolean)
      const anchorIndex = playlist?.entries.findIndex((e) => e.path === anchorPath)
      const at = anchorIndex >= 0 ? anchorIndex + 1 : undefined
      const ok = await applyOps([{ op: 'add', paths, ...(at !== undefined ? { at } : {}) }])
      if (!ok) return
      showUndoToast(name, `Pasted ${paths.length} track(s)`)
    },
    [clipboard, name, playlist?.entries, applyOps, showUndoToast]
  )

  const handlePasteEnd = useCallback(async () => {
    if (clipboard.length === 0) return
    const paths = clipboard.map((t) => t.path).filter(Boolean)
    const ok = await applyOps([{ op: 'add', paths }])
    if (!ok) return
    showUndoToast(name, `Pasted ${paths.length} track(s)`)
  }, [clipboard, name, applyOps, showUndoToast])

  const handleCopyBotUrl = useCallback(async () => {
    const tracks = selectedEntryPaths.filter((e) => e.rel)
    if (tracks.length === 0) return
    let host = '127.0.0.1'
    let port = 8000
    try {
      const cfg = await api.config()
      host = cfg.host ?? host
      port = cfg.port ?? port
    } catch { /* use defaults */ }
    const encodeRel = (rel: string) => rel.split('/').map(encodeURIComponent).join('/')
    const urls = tracks.map((e) => `http://${host}:${port}/files/${encodeRel(e.rel!)}`)
    navigator.clipboard.writeText(urls.join('\n'))
  }, [selectedEntryPaths])

  const handleCopyPath = useCallback(() => {
    const paths = selectedEntryPaths.map((e) => e.path!).filter(Boolean)
    navigator.clipboard.writeText(paths.join('\n'))
  }, [selectedEntryPaths])

  const handleDownload = async () => {
    const tracks = selectedEntryPaths
    if (tracks.length === 0) return
    if (!prompt) {
      toastError?.('Download prompt not available')
      return
    }
    const url = await prompt('Download URL', 'Enter a Spotify, YouTube, or search query:', '')
    if (!url) return
    try {
      await api.createJob('download', url)
      showToast?.('Download started', { type: 'success' })
    } catch (err) {
      toastError?.(`Failed to start download: ${err}`)
    }
  }

  const handleLinkToFile = async () => {
    const tracks = selectedEntryPaths
    if (tracks.length === 0) return
    if (!prompt) {
      toastError?.('Link prompt not available')
      return
    }
    const url = await prompt('Link URL', 'Enter a Spotify or YouTube URL:', '')
    if (!url) return
    const track = playlist?.entries.find((e) => e.path && selectedPaths.has(e.path))
    if (!track) return
    try {
      await api.addLink(url, track.path!, track.artist, track.title)
      refetch()
      showToast?.('Track linked', { type: 'success' })
    } catch (err) {
      toastError?.(`Failed to link: ${err}`)
    }
  }

  // The menu doesn't know which row it was opened on, so resolve the target
  // from the selected entry. Navigate directly; the optional props still fire
  // for callers that want to observe/override.
  const handleGoToArtist = useCallback(() => {
    const track = playlist?.entries.find((e) => e.path && selectedPaths.has(e.path))
    const artist = firstArtist(track?.artist || '')
    if (!artist) return
    if (onGoToArtist) onGoToArtist(artist)
    else navigate(artistPath(artist))
  }, [playlist, selectedPaths, onGoToArtist, navigate])

  const goToAlbumOf = useCallback(async (track: PlaylistEntry) => {
    const album = (track.album || '').trim()
    if (!album) return
    if (onGoToAlbum) {
      onGoToAlbum(track.artist ?? '', album)
      return
    }
    // Albums are keyed by album-artist (a track by "A feat. B" lives on A's
    // album). Indexed entries carry it; otherwise look it up in the library.
    if (track.albumartist) {
      navigate(albumPath(track.albumartist, album))
      return
    }
    let albumArtist = (track.artist || '').trim()
    try {
      const res = await api.getLibrary({ album, limit: 1000 })
      const match = res.rows.find(
        (r) => (r.path && r.path === track.path) || (r.crate_rel && r.crate_rel === track.crate_rel)
      )
      if (match) albumArtist = (match.albumartist || match.artist || '').trim()
    } catch {
      // fall back to the entry's artist
    }
    navigate(albumPath(albumArtist, album))
  }, [onGoToAlbum, navigate])

  const handleGoToAlbum = useCallback(async () => {
    const track = playlist?.entries.find((e) => e.path && selectedPaths.has(e.path))
    if (track) await goToAlbumOf(track)
  }, [playlist, selectedPaths, goToAlbumOf])

  const handleEditTags = useCallback((_paths: string[]) => {
    const track = playlist?.entries.find((e) => e.path && selectedPaths.has(e.path))
    if (!track?.path) return
    setEditTagsPath(track.path)
    setEditTagsTrack({ artist: track.artist, album: track.album, title: track.title })
  }, [selectedPaths, playlist?.entries])

  const handleEditTagsSave = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ['playlist', name] })
    queryClient.invalidateQueries({ queryKey: ['playlists'] })
    setEditTagsPath(null)
    setEditTagsTrack(null)
  }, [name, queryClient])

  // Shared menu action handlers used by both the right-click context menu
  // (TrackMenu) and the per-row hover `...` button (DropdownMenu).
  const handlePlaySelected = () => {
    const first = selectedEntryPaths.find((e) => e.crate_rel)
    if (first) playRows(selectedEntryPaths, first)
  }

  const handleQueue = (mode: 'next' | 'end') => {
    const n = mode === 'next' ? playRowsNext(selectedEntryPaths) : queueRows(selectedEntryPaths)
    if (n === 0) return
    showToast?.(
      mode === 'next'
        ? `Playing ${n} track${n !== 1 ? 's' : ''} next`
        : `Added ${n} track${n !== 1 ? 's' : ''} to the queue`,
      { type: 'success' }
    )
  }

  const menuActions = {
    onPlayNext: () => handleQueue('next'),
    onAddToQueue: () => handleQueue('end'),
    onAddToPlaylist: handleAddToPlaylist,
    onRemoveFromPlaylist: handleRemove,
    onCopy: handleCopy,
    onCut: handleCut,
    onPasteAfter: handlePasteAfter,
    onPasteEnd: handlePasteEnd,
    onMoveToTop: handleMoveToTop,
    onMoveToBottom: handleMoveToBottom,
    onCopyBotUrl: handleCopyBotUrl,
    onCopyPath: handleCopyPath,
    onGoToArtist: handleGoToArtist,
    onGoToAlbum: handleGoToAlbum,
    onEditTags: handleEditTags,
    onRelink: handleRelink,
    onDownload: handleDownload,
    onLinkToFile: handleLinkToFile,
    onDetach: handleDetach,
    onReattach: handleReattach,
  }

  const playingCrateRel = usePlayerStore((s) => s.track?.crateRel ?? null)

  if (isLoading) {
    return <div className="loading">loading playlist…</div>
  }

  if (error) {
    return (
      <div className="error-state">
        <div className="title">failed to load playlist</div>
        <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>{String(error)}</div>
        <button className="btn" onClick={() => refetch()} style={{ marginTop: 10 }}>
          retry
        </button>
      </div>
    )
  }

  if (!playlist) {
    return <div className="loading">playlist not found</div>
  }

  const entries = playlist.entries
  const ghosts = playlist.ghosts
  const filtering = !isBlankQuery(filter)
  const visibleEntries = filterRows(entries, filter) as typeof entries
  const visibleGhosts = filterRows(ghosts, filter) as typeof ghosts
  const kindLabel = playlist.kind === 'synced' ? 'synced'
    : playlist.kind === 'detached' ? 'detached'
    : 'local'

  const mins = Math.floor(playlist.duration / 60)
  const secs = Math.floor(playlist.duration % 60).toString().padStart(2, '0')

  return (
    <div className="app">
      <div className="page-header">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div className="playlist-title-row" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <button className="btn small secondary" onClick={() => navigate('/library')}>
              ← back
            </button>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <h2 style={{ margin: 0, fontSize: 20 }}>
                  {isEditing ? (
                    <input
                      id="rename-playlist"
                      autoFocus
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      onKeyDown={(e) => {
                        // no onBlur here: blurring on the way to the save
                        // button closed the editor before the click landed
                        if (e.key === 'Enter') void handleRenameSave()
                        else if (e.key === 'Escape') setIsEditing(false)
                      }}
                      style={{
                        fontFamily: 'var(--font-display)',
                        fontSize: 20,
                        background: 'transparent',
                        color: 'var(--outline)',
                        border: 'none',
                        padding: 0,
                        width: 'auto',
                      }}
                    />
                  ) : (
                    playlistDisplayName(name)
                  )}
                </h2>
                <SourceBadge source={playlist.kind} />
              </div>
              <div className="muted" style={{ fontSize: 12 }}>
                {entries.length} track{entries.length !== 1 ? 's' : ''} ·
                {mins}:{secs} · {kindLabel}
                {ghosts.length > 0 && (
                  <>
                    &nbsp;·&nbsp;
                    <span className="tag warn">{ghosts.length} missing</span>
                  </>
                )}
              </div>
            </div>
            {isEditing ? (
              <>
                <button className="btn small" onClick={() => setIsEditing(false)}>
                  cancel
                </button>
                <button className="btn small" onClick={handleRenameSave}>
                  save
                </button>
              </>
            ) : (
              <button
                className="btn small"
                onClick={() => {
                  setEditName(playlistDisplayName(name))
                  setIsEditing(true)
                }}
              >
                rename
              </button>
            )}
            <span className={`tag ${kindLabel}`}>{kindLabel}</span>
            {playlist.edited && <span className="tag warn">edited</span>}
            <span className="tag playlist-etag">{playlist.etag}</span>
          </div>
          <div className="page-actions">
            <button
              className="btn"
              onClick={() => entries.length > 0 && playRows(entries, entries.find((e) => e.exists !== false) ?? entries[0])}
              disabled={!entries.some((e) => e.exists !== false)}
            >
              <Icon as={Play} size={12} /> play
            </button>
            <button
              className="btn secondary"
              onClick={() => shuffleRows(entries)}
              disabled={!entries.some((e) => e.exists !== false)}
            >
              <Icon as={Shuffle} size={12} /> shuffle
            </button>
            <button className="btn secondary" onClick={handleUndo} disabled={!playlist.edited}>
              undo
            </button>
            {playlist.kind !== 'detached' && (
              <button className="btn small secondary" onClick={handleRelink}>
                relink ghosts
              </button>
            )}
            <button className="btn danger" onClick={handleDeletePlaylist}>
              delete
            </button>
            <button
              className="btn small secondary"
              onClick={() => navigate(`/playlist/${encodeURIComponent(name)}/match-review`)}
            >
              match review
            </button>
          </div>
        </div>
      </div>

      <div className="playlist-detail">
        {/* sidebar within detail view */}
        <div className="card playlist-info" style={{ height: 'fit-content' }}>
          <CoverImage playlist={playlist} size={140} />
          <div style={{ padding: 10 }}>
            <input
              type="file"
              accept="image/*"
              id="cover-upload"
              style={{ display: 'none' }}
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) handleUploadCover(file)
              }}
            />
            <label
              htmlFor="cover-upload"
              style={{
                display: 'inline-block',
                marginTop: 8,
                fontSize: 11,
                color: 'var(--outline-soft)',
                cursor: 'pointer',
                textDecoration: 'underline',
              }}
            >
              replace cover image
            </label>
            <div className="muted" style={{ fontSize: 11, marginBottom: 6 }}>
              {entries.length} track{entries.length !== 1 ? 's' : ''}
            </div>
            <div className="muted" style={{ fontSize: 12, marginBottom: 10 }}>
              {mins}:{secs}
            </div>
            {playlist.source_id && (
              <div className="muted" style={{ fontSize: 11, marginBottom: 10, wordBreak: 'break-all' }}>
                source: {playlist.source_id}
              </div>
            )}
            {playlist.kind === 'synced' && (
              <button className="btn small secondary" style={{ width: '100%', marginBottom: 6 }} onClick={handleDetach}>
                detach
              </button>
            )}
            {playlist.kind === 'detached' && (
              <>
                <button className="btn small" style={{ width: '48%', marginRight: 4 }} onClick={() => handleReattach('merge')}>
                  reattach
                </button>
                <button className="btn small" style={{ width: '48%' }} onClick={() => handleReattach('replace')}>
                  replace
                </button>
              </>
            )}
            {playlist.kind !== 'detached' && (
              <>
                <button className="btn small" style={{ width: '48%', marginRight: 4 }} onClick={handleRefresh}>
                  refresh
                </button>
                <button className="btn small" style={{ width: '48%' }} onClick={handleRebuild}>
                  rebuild
                </button>
              </>
            )}
          </div>
        </div>

        {/* main: track table */}
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h3 style={{ margin: 0, fontSize: 16 }}>
              {filtering ? `${visibleEntries.length} of ${entries.length} tracks` : `${entries.length} tracks`}
            </h3>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input
                type="search"
                className="playlist-filter"
                aria-label="Search this playlist"
                placeholder="search playlist"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Escape') setFilter('') }}
              />
            </div>
          </div>

          <SelectionBar
            count={selectedPaths.size}
            onSelectAll={handleSelectAll}
            onClear={handleClearSelection}
            onCopy={handleCopy}
            onCut={handleCut}
            onPaste={handlePasteEnd}
            actions={[
              { id: 'play', label: 'Play selected', icon: Play, onClick: handlePlaySelected },
              { id: 'queue', label: 'Add to queue', icon: ListPlus, onClick: () => handleQueue('end') },
              { id: 'copy', label: 'Copy', icon: Copy, onClick: handleCopy },
              { id: 'cut', label: 'Cut', icon: Scissors, onClick: handleCut },
              { id: 'paste', label: 'Paste at end', icon: ClipboardPaste, onClick: handlePasteEnd, disabled: clipboard.length === 0 },
              { id: 'remove', label: 'Remove from playlist', icon: Trash2, onClick: handleRemove, danger: true },
            ]}
          />

          {filtering && (
            <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>
              reordering is off while searching
              {visibleEntries.length === 0 && visibleGhosts.length === 0 ? ' · no matches' : ''}
            </div>
          )}

          <TrackTable
            tableId="playlist"
            tracks={visibleEntries}
            selected={Array.from(selectedPaths)}
            onRowClick={(t) => playRows(visibleEntries, t as PlaylistEntry)}
            onArtistClick={(artist) => {
              if (!artist.trim()) return
              if (onGoToArtist) onGoToArtist(artist.trim())
              else navigate(artistPath(artist))
            }}
            onAlbumClick={(t) => void goToAlbumOf(t as PlaylistEntry)}
            onSelectionChange={(paths) => {
              setSelection(paths)
              setPlaylistContext(paths.length > 0 ? name : null)
            }}
            onReorder={handleReorder}
            contextMenu={
              <TrackMenu
                {...menuActions}
                selectedPaths={Array.from(selectedPaths)}
                playlist={name}
                playlists={playlistNames}
                trackMembership={membership}
                isSynced={playlist.kind === 'synced'}
                isDetached={playlist.kind === 'detached'}
              />
            }
            membership={membership}
            playingCrateRel={playingCrateRel}
            disabled={filtering}
            playlist={name}
            menuActions={menuActions}
          />

          {visibleGhosts.length > 0 && (
            <div className="card" style={{ marginTop: 12, borderColor: 'var(--text-dark)' }}>
              <h3 style={{ marginTop: 0, marginRight: 0, marginBottom: 8, marginLeft: 0, fontSize: 14, color: '#b89bb8' }}>
                {filtering ? `${visibleGhosts.length} of ${ghosts.length}` : ghosts.length} ghost{ghosts.length !== 1 ? 's' : ''} (not in crate)
              </h3>
              <TrackTable
            tableId="playlist"
                tracks={visibleGhosts}
                selected={Array.from(selectedPaths)}
                onRowClick={() => {}}
                contextMenu={
                  <TrackMenu
                    {...menuActions}
                    selectedPaths={Array.from(selectedPaths)}
                    playlist={name}
                    playlists={playlistNames}
                    trackMembership={membership}
                    isGhost={true}
                    isSynced={playlist.kind === 'synced'}
                    isDetached={playlist.kind === 'detached'}
                  />
                }
                membership={membership}
                playingCrateRel={playingCrateRel}
                playlist={name}
                menuActions={menuActions}
              />
              <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                <button className="btn small secondary" onClick={handleRelink}>
                  relink all ghosts
                </button>
                <button className="btn small" onClick={() => {
                  const paths = visibleGhosts.map((g) => g.path!).filter(Boolean)
                  selectedEntryPaths.length === 0 && setSelection(paths)
                }}>
                  select all ghosts
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* tag editor dialog */}
      {editTagsPath && editTagsTrack && (
        <TagEditorDialog
          open={true}
          onOpenChange={(open) => {
            if (!open) {
              setEditTagsPath(null)
              setEditTagsTrack(null)
            }
          }}
          path={editTagsPath}
          artist={editTagsTrack.artist}
          album={editTagsTrack.album}
          title={editTagsTrack.title}
          onSave={handleEditTagsSave}
        />
      )}
    </div>
  )
}
