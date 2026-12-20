/**
 * AlbumView - one album: cover art, disc/track-numbered tracklist, play-all.
 *
 * Route: /album/:id where id is the backend's composite "albumartist|album"
 * key (see albumIdFor). Reuses TrackTable / TrackMenu / TagEditorDialog from
 * the library + playlist views; reordering is off (an album's order is its
 * tags), so the drag handle, cover and album columns are hidden.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Play, Shuffle, ListPlus, Copy } from 'lucide-react'
import { api, playlistDisplayName, playlistFileName, type LibraryRow } from '@/services/api'
import { TrackTable } from './TrackTable'
import { TrackMenu } from './TrackMenu'
import { TagEditorDialog } from './TagEditorDialog'
import { SelectionBar } from './SelectionBar'
import { Icon } from './ui/Icon'
import { usePlayerStore } from '@/store/usePlayerStore'
import { pageTitle, useDocumentMeta } from '@/utils/useDocumentMeta'
import { playRows, playRowsNext, queueRows, shuffleRows } from '@/store/playback'
import { useSelectedPaths, useSelectionStore } from '@/store/useSelectionStore'
import { type ToastShowOptions } from '@/components/ui/Toast'

/** Same key the backend builds in routers/library.py (_album_id). */
export function albumIdFor(albumartist: string, album: string): string {
  return `${encodeURIComponent(albumartist)}|${encodeURIComponent(album)}`
}

/** Route path for an album page. */
export function albumPath(albumartist: string, album: string): string {
  return `/album/${encodeURIComponent(albumIdFor(albumartist, album))}`
}

interface AlbumViewProps {
  showToast?: (message: string, opts?: ToastShowOptions) => string
  toastError?: (message: string, duration?: number) => string
  prompt?: (title: string, message?: string, defaultValue?: string) => Promise<string | null>
}

function formatDuration(totalSeconds: number): string {
  const h = Math.floor(totalSeconds / 3600)
  const m = Math.floor((totalSeconds % 3600) / 60)
  const s = Math.floor(totalSeconds % 60)
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`
}

/** Cover from the first track that has embedded art; placeholder if none. */
function AlbumCover({ tracks, size }: { tracks: LibraryRow[]; size: number }) {
  const candidates = useMemo(() => {
    const seen = new Set<string>()
    const out: string[] = []
    for (const t of tracks) {
      const rel = t.crate_rel
      if (rel && !seen.has(rel)) {
        seen.add(rel)
        out.push(rel)
      }
      if (out.length >= 5) break
    }
    return out
  }, [tracks])
  const [attempt, setAttempt] = useState(0)
  useEffect(() => setAttempt(0), [candidates])

  const rel = candidates[attempt]
  return (
    <div className="cover" style={{ width: size, height: size }}>
      {rel ? (
        <img
          key={rel}
          src={`/api/library/cover?path=${encodeURIComponent(rel)}`}
          alt="album cover"
          style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
          onError={() => setAttempt((a) => a + 1)}
        />
      ) : (
        <span className="cover-placeholder">♫</span>
      )}
    </div>
  )
}

export function AlbumView({ showToast, toastError, prompt }: AlbumViewProps) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { id = '' } = useParams<{ id: string }>()

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['album', id],
    queryFn: () => api.getAlbum(id),
    enabled: id !== '',
  })

  const { data: playlistsData } = useQuery({
    queryKey: ['playlists'],
    queryFn: api.listPlaylists,
  })
  const playlistNames: string[] = (playlistsData?.playlists ?? []).map((p) => p.name)

  // album order = disc, then track number, then title
  const tracks: LibraryRow[] = useMemo(() => {
    const rows = [...(data?.tracks ?? [])]
    rows.sort(
      (a, b) =>
        (a.disc || 1) - (b.disc || 1) ||
        (a.track || 0) - (b.track || 0) ||
        (a.title || '').localeCompare(b.title || '')
    )
    return rows
  }, [data])

  // tab title and icon: "Album — Artist · tapedeck" with the album's cover
  const firstCoverRel = tracks.find((t) => t.crate_rel)?.crate_rel
  useDocumentMeta({
    title: data ? pageTitle(data.artist ? `${data.name} — ${data.artist}` : data.name) : null,
    icon: firstCoverRel ? `/api/library/cover?path=${encodeURIComponent(firstCoverRel)}` : null,
  })

  // --- selection -----------------------------------------------------------
  const selectedPaths = useSelectedPaths()
  const setSelection = useSelectionStore((s) => s.setSelection)
  const clearSelection = useSelectionStore((s) => s.clearSelection)
  const setPlaylistContext = useSelectionStore((s) => s.setPlaylistContext)
  const setClipboard = useSelectionStore((s) => s.setClipboard)

  // a selection carried over from another page makes no sense here
  useEffect(() => {
    clearSelection()
    return () => clearSelection()
  }, [id, clearSelection])

  const playingCrateRel = usePlayerStore((s) => s.track?.crateRel ?? null)

  const membership: Record<string, string[]> = {}
  for (const t of tracks) {
    if (t.path && t.playlists) membership[t.path] = t.playlists
  }

  const [editTags, setEditTags] = useState<LibraryRow | null>(null)

  // --- playback (uses the global player bar) -------------------------------
  const playFrom = useCallback(
    (startIndex: number) => {
      const row = tracks[Math.min(Math.max(startIndex, 0), tracks.length - 1)]
      if (row) playRows(tracks, row)
    },
    [tracks]
  )

  // --- menu actions --------------------------------------------------------
  const selectedRows = () => tracks.filter((t) => t.path && selectedPaths.has(t.path))

  const handleAddToPlaylist = useCallback(
    async (_paths: string[], playlistName: string) => {
      const paths = _paths.filter(Boolean)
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
        queryClient.invalidateQueries({ queryKey: ['album', id] })
        showToast?.(`Added ${paths.length} track(s) to "${playlistDisplayName(playlistName)}"`, { type: 'success' })
      } catch (err) {
        toastError?.(`Failed to add to playlist: ${err}`)
      }
    },
    [queryClient, showToast, toastError, prompt, id]
  )

  const handleCopy = () => {
    const rows = selectedRows()
    setClipboard(
      rows.map((t) => ({
        path: t.path,
        artist: t.artist,
        title: t.title,
        album: t.album,
        length: t.length,
      }))
    )
    showToast?.(`Copied ${rows.length} track${rows.length !== 1 ? 's' : ''}`, { type: 'success' })
  }

  const handleSelectAll = () => {
    setSelection(tracks.map((t) => t.path).filter(Boolean))
    setPlaylistContext(null)
  }

  const handlePlaySelected = () => {
    const rows = selectedRows()
    const first = rows.find((r) => r.crate_rel)
    if (first) playRows(rows, first as LibraryRow)
  }

  const pasteUnavailable = () =>
    toastError?.('Paste is only available inside a playlist view. Open a playlist and paste there.')

  const handleQueue = (mode: 'next' | 'end') => {
    const rows = selectedRows()
    const n = mode === 'next' ? playRowsNext(rows) : queueRows(rows)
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
    onRemoveFromPlaylist: () => {},
    onCopy: handleCopy,
    onCut: handleCopy,
    onPasteAfter: pasteUnavailable,
    onPasteEnd: pasteUnavailable,
    onMoveToTop: () => {},
    onMoveToBottom: () => {},
    onCopyBotUrl: () => {
      const urls = selectedRows().map((t) => t.url).filter(Boolean)
      if (urls.length > 0) navigator.clipboard.writeText(urls.join('\n'))
    },
    onCopyPath: () => {
      const paths = selectedRows().map((t) => t.path).filter(Boolean)
      navigator.clipboard.writeText(paths.join('\n'))
    },
    onGoToArtist: () => {
      const artist = (selectedRows()[0]?.albumartist || selectedRows()[0]?.artist || '').trim()
      if (artist) navigate(`/artist/${encodeURIComponent(artist)}`)
    },
    // already on the album page
    onGoToAlbum: () => {},
    onEditTags: () => {
      const track = selectedRows()[0]
      if (track?.path) setEditTags(track)
    },
    onRelink: () => {},
    onDownload: () => {},
    onLinkToFile: () => {},
    onDetach: () => {},
    onReattach: () => {},
  }

  // --- render --------------------------------------------------------------
  if (isLoading) return <div className="loading">loading album…</div>

  if (error) {
    return (
      <div className="error-state">
        <div className="title">failed to load album</div>
        <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>{String(error)}</div>
        <button className="btn" onClick={() => refetch()} style={{ marginTop: 10 }}>
          retry
        </button>
      </div>
    )
  }

  if (!data || tracks.length === 0) {
    return (
      <div className="loading">
        album not found
        <div style={{ marginTop: 10 }}>
          <button className="btn small secondary" onClick={() => navigate('/library')}>
            ← back to library
          </button>
        </div>
      </div>
    )
  }

  const totalSeconds = tracks.reduce((sum, t) => sum + (t.length || 0), 0)
  const year = tracks.find((t) => t.year)?.year
  const discCount = new Set(tracks.map((t) => t.disc || 1)).size
  const albumArtist = data.artist

  const meta = [
    `${tracks.length} track${tracks.length !== 1 ? 's' : ''}`,
    formatDuration(totalSeconds),
    discCount > 1 ? `${discCount} discs` : null,
    year ? String(year) : null,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <div className="app">
      <div className="page-header">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <button className="btn small secondary" onClick={() => navigate(-1)}>
              ← back
            </button>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <h2 style={{ margin: 0, fontSize: 20 }}>{data.name || '(no album)'}</h2>
              <div className="muted" style={{ fontSize: 12 }}>
                {albumArtist ? (
                  <a
                    href="#"
                    className="track-artist"
                    onClick={(e) => {
                      e.preventDefault()
                      navigate(`/artist/${encodeURIComponent(albumArtist)}`)
                    }}
                  >
                    {albumArtist}
                  </a>
                ) : (
                  'unknown artist'
                )}{' '}
                · {meta}
              </div>
            </div>
          </div>
          <div className="page-actions">
            <button className="btn" onClick={() => playFrom(0)}>
              <Icon as={Play} size={12} /> play album
            </button>
            <button className="btn secondary" onClick={() => shuffleRows(tracks)}>
              <Icon as={Shuffle} size={12} /> shuffle
            </button>
          </div>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '240px 1fr', gap: 16 }}>
        <div className="card" style={{ height: 'fit-content' }}>
          <AlbumCover tracks={tracks} size={200} />
        </div>

        <div className="card">
          <SelectionBar
            count={selectedPaths.size}
            onSelectAll={handleSelectAll}
            onClear={clearSelection}
            onCopy={handleCopy}
            actions={[
              { id: 'play', label: 'Play selected', icon: Play, onClick: handlePlaySelected },
              { id: 'queue', label: 'Add to queue', icon: ListPlus, onClick: () => handleQueue('end') },
              { id: 'copy', label: 'Copy', icon: Copy, onClick: handleCopy },
            ]}
          />
          <TrackTable
            tracks={tracks}
            selected={Array.from(selectedPaths)}
            onRowClick={(track) => playRows(tracks, track as LibraryRow)}
            onSelectionChange={(paths) => {
              setSelection(paths)
              setPlaylistContext(null)
            }}
            contextMenu={
              <TrackMenu
                {...menuActions}
                selectedPaths={Array.from(selectedPaths)}
                playlist={null}
                playlists={playlistNames}
                trackMembership={membership}
              />
            }
            menuActions={menuActions}
            playlist={null}
            membership={membership}
            playingCrateRel={playingCrateRel}
            disabled
            hide={['handle', 'cover', 'album', 'added']}
            numbering="track"
            onArtistClick={(artist) => {
              if (artist.trim()) navigate(`/artist/${encodeURIComponent(artist.trim())}`)
            }}
          />
        </div>
      </div>

      {editTags?.path && (
        <TagEditorDialog
          open
          onOpenChange={(open) => {
            if (!open) setEditTags(null)
          }}
          path={editTags.path}
          artist={editTags.artist}
          album={editTags.album}
          title={editTags.title}
          onSave={() => {
            queryClient.invalidateQueries({ queryKey: ['album'] })
            queryClient.invalidateQueries({ queryKey: ['library'] })
            setEditTags(null)
          }}
        />
      )}
    </div>
  )
}
