/**
 * LibraryView - library browsing with search, filters, selection, clipboard,
 * and virtualized track table.
 */

import { LibraryTabs } from './LibraryBrowse'
import { useState, useCallback, useEffect, useRef } from 'react'
import { useQuery, keepPreviousData, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api, playlistDisplayName, playlistFileName, type LibraryParams, type LibraryRow } from '@/services/api'
import { TrackTable } from './TrackTable'
import { TrackGrid } from './TrackGrid'
import { TrackMenu } from './TrackMenu'
import { TagEditorDialog } from './TagEditorDialog'
import { AddSongsPanel } from './AddSongsPanel'
import { albumPath } from './AlbumView'
import { playRows } from '@/store/playback'
import { SyncPreviewPanel } from './SyncPreviewPanel'
import { Icon } from './ui/Icon'
import { LayoutGrid, List, SortAsc, SortDesc, RefreshCw } from 'lucide-react'
import { usePlayerStore } from '@/store/usePlayerStore'
import { type ToastShowOptions } from '@/components/ui/Toast'
import {
  useSelectedPaths,
  useSelectionStore,
} from '@/store/useSelectionStore'

interface LibraryViewProps {
  showToast?: (message: string, opts?: ToastShowOptions) => string
  toastError?: (message: string, duration?: number) => string
  confirm?: (title: string, message?: string, opts?: { confirmLabel?: string; cancelLabel?: string }) => Promise<boolean>
  prompt?: (title: string, message?: string, defaultValue?: string) => Promise<string | null>
}

export function LibraryView({
  showToast,
  toastError,
  prompt,
}: LibraryViewProps) {
  const navigate = useNavigate()
  const routeParams = useParams<{ name?: string; id?: string }>()
  const [searchParams] = useSearchParams()

  // Artist/album filter can arrive either as route params
  // (`/artist/:name`, `/album/:id`) or as search params (`/library?artist=&album=`).
  // On /album/:id the id is a composite "albumartist|album" key (URL-encoded per
  // segment); on /artist/:name the name is the artist filter.
  const isAlbumRoute = routeParams.id != null && routeParams.name == null
  const isArtistRoute = routeParams.name != null && routeParams.id == null

  let urlArtist = ''
  let urlAlbum = ''
  if (isArtistRoute) {
    urlArtist = routeParams.name
  } else if (isAlbumRoute) {
    const [encodedArtist, encodedAlbum] = routeParams.id.split('|', 2)
    urlArtist = encodedArtist != null ? decodeURIComponent(encodedArtist) : ''
    urlAlbum = encodedAlbum != null ? decodeURIComponent(encodedAlbum) : ''
  } else {
    urlArtist = searchParams.get('artist') ?? ''
    urlAlbum = searchParams.get('album') ?? ''
  }

  const [params, setParams] = useState<LibraryParams>({
    sort: 'artist',
    dir: 'asc',
    offset: 0,
    limit: 100,
  })
  const [query, setQuery] = useState('')
  const [artistFilter, setArtistFilter] = useState(urlArtist)
  const [albumFilter, setAlbumFilter] = useState(urlAlbum)
  const [playlistFilter, setPlaylistFilter] = useState('')
  const [advanced, setAdvanced] = useState(Boolean(urlArtist || urlAlbum))
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('list')
  const [syncPreviewOpen, setSyncPreviewOpen] = useState(false)
  const [addSongsOpen, setAddSongsOpen] = useState(false)

  const sortOptions = [
    { value: 'artist' as const, label: 'artist' },
    { value: 'album' as const, label: 'album' },
    { value: 'title' as const, label: 'title' },
    { value: 'path' as const, label: 'path' },
  ]

  // Committed (debounced) values that drive the query key. Input state updates
  // immediately so typing never remounts the input; the committed copy is what
  // the library query watches.
  const [committedQuery, setCommittedQuery] = useState('')
  const [committedArtist, setCommittedArtist] = useState(urlArtist)
  const [committedAlbum, setCommittedAlbum] = useState(urlAlbum)
  const [committedPlaylist, setCommittedPlaylist] = useState('')

  const queryInputRef = useRef<HTMLInputElement>(null)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const queryClient = useQueryClient()

  // Tag editor dialog state (edits one track at a time)
  const [editTagsPath, setEditTagsPath] = useState<string | null>(null)
  const [editTagsTrack, setEditTagsTrack] = useState<{
    artist: string
    album: string
    title: string
  } | null>(null)

  const clearDebounce = useCallback(() => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current)
      debounceRef.current = null
    }
  }, [])

  // Debounced commit of input states -> query key. Typing resets the timer;
  // after 250 ms of silence the committed values update and the library query
  // fires with the new filters. Enter key commits immediately.
  useEffect(() => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current)
    }
    debounceRef.current = setTimeout(() => {
      setCommittedQuery(query)
      setCommittedArtist(artistFilter)
      setCommittedAlbum(albumFilter)
      setCommittedPlaylist(playlistFilter)
      setParams((p) => ({ ...p, offset: 0 }))
    }, 250)
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
    }
  }, [query, artistFilter, albumFilter, playlistFilter])

  // Keep the filters in sync when the URL changes while this view stays mounted
  // (e.g. "go to album" from a row while already on /library or /artist/:name).
  useEffect(() => {
    setArtistFilter(urlArtist)
    setAlbumFilter(urlAlbum)
    setCommittedArtist(urlArtist)
    setCommittedAlbum(urlAlbum)
    setParams((p) => ({ ...p, offset: 0 }))
    if (urlArtist || urlAlbum) setAdvanced(true)
  }, [urlArtist, urlAlbum])

  // Focus query input on mount and when advanced search opens
  useEffect(() => {
    queryInputRef.current?.focus()
  }, [advanced])

  const handleSearch = useCallback(() => {
    setCommittedQuery(query)
    setCommittedArtist(artistFilter)
    setCommittedAlbum(albumFilter)
    setCommittedPlaylist(playlistFilter)
    setParams((p) => ({ ...p, offset: 0 }))
  }, [query, artistFilter, albumFilter, playlistFilter])

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: [
      'library',
      params,
      committedQuery,
      committedArtist,
      committedAlbum,
      committedPlaylist,
    ],
    queryFn: () =>
      api.getLibrary({
        q: committedQuery || undefined,
        artist: committedArtist || undefined,
        album: committedAlbum || undefined,
        playlist: committedPlaylist || undefined,
        minPlaylists: 1,
        sort: params.sort,
        dir: params.dir,
        offset: params.offset,
        limit: params.limit,
      }),
    placeholderData: keepPreviousData,
  })

  const tracks: LibraryRow[] = data?.rows ?? []
  const total = data?.total ?? 0

  // --- playlists (for add-to-playlist context menu) -------------------------
  const { data: playlistsData } = useQuery({
    queryKey: ['playlists'],
    queryFn: api.listPlaylists,
  })
  const playlistNames: string[] = (playlistsData?.playlists ?? []).map(
    (p) => p.name
  )

  // --- selection -----------------------------------------------------------
  const selectedPaths = useSelectedPaths()
  const setSelection = useSelectionStore((s) => s.setSelection)
  const clearSelection = useSelectionStore((s) => s.clearSelection)
  const setPlaylistContext = useSelectionStore((s) => s.setPlaylistContext)
  const clipboard = useSelectionStore((s) => s.clipboard)
  const setClipboard = useSelectionStore((s) => s.setClipboard)

  // --- membership (which playlists each track appears in) ------------------
  // Built from the `playlists` field the library API now attaches to each
  // row (B4), avoiding the separate POST /api/tracks/playlists call.
  const playingCrateRel = usePlayerStore((s) => s.track?.crateRel ?? null)

  // --- membership (which playlists each track appears in) ------------------
  // Built from the `playlists` field the library API now attaches to each
  // row (B4), avoiding the separate POST /api/tracks/playlists call.
  const membership: Record<string, string[]> = {}
  for (const t of tracks) {
    if (t.path && t.playlists) {
      membership[t.path] = t.playlists
    }
  }

  const handleSelectAll = () => {
    const paths = tracks.filter((t) => t.path).map((t) => t.path)
    setSelection(paths)
    setPlaylistContext(null)
  }

  const handleCopy = () => {
    const trackList = tracks.filter((t) => selectedPaths.has(t.path))
    setClipboard(
      trackList.map((t) => ({
        path: t.path,
        artist: t.artist,
        title: t.title,
        album: t.album,
        length: t.length,
      }))
    )
  }

  const handleCut = () => {
    handleCopy()
  }

  const handlePasteAfter = () => {
    toastError?.('Paste is only available inside a playlist view. Open a playlist and paste there.')
  }

  const handlePasteEnd = () => {
    toastError?.('Paste is only available inside a playlist view. Open a playlist and paste there.')
  }

  const handleDownload = async () => {
    const track = tracks.find((t) => selectedPaths.has(t.path))
    if (!track) return
    if (!prompt) {
      toastError?.('Download prompt not available')
      return
    }
    const url = await prompt(
      'Download URL',
      'Enter a Spotify, YouTube, or search query:',
      ''
    )
    if (!url) return
    try {
      await api.createJob('download', url)
      showToast?.('Download started', { type: 'success' })
    } catch (err) {
      toastError?.(`Failed to start download: ${err}`)
    }
  }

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
        showToast?.(`Added ${paths.length} track(s) to "${playlistDisplayName(playlistName)}"`, { type: 'success' })
      } catch (err) {
        toastError?.(`Failed to add to playlist: ${err}`)
      }
    },
    [queryClient, showToast, toastError, prompt]
  )

  const handleEditTagsSave = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ['library'] })
    setEditTagsPath(null)
    setEditTagsTrack(null)
  }, [queryClient])

  // Shared menu action handlers used by both the right-click context menu
  // (TrackMenu) and the per-row hover `...` button (DropdownMenu).
  const menuActions = {
    onAddToPlaylist: handleAddToPlaylist,
    onRemoveFromPlaylist: () => {},
    onCopy: handleCopy,
    onCut: handleCut,
    onPasteAfter: handlePasteAfter,
    onPasteEnd: handlePasteEnd,
    onMoveToTop: () => {},
    onMoveToBottom: () => {},
    onCopyBotUrl: () => {
      const urls = tracks
        .filter((t) => selectedPaths.has(t.path) && t.url)
        .map((t) => t.url)
        .filter(Boolean)
      if (urls.length > 0) {
        navigator.clipboard.writeText(urls.join('\n'))
      }
    },
    onCopyPath: () => {
      const paths = tracks
        .filter((t) => selectedPaths.has(t.path) && t.path)
        .map((t) => t.path)
        .filter(Boolean)
      navigator.clipboard.writeText(paths.join('\n'))
    },
    // The menu doesn't know which row it was opened on, so resolve the
    // target from the (right-click / `...`-selected) track.
    onGoToArtist: () => {
      const track = tracks.find((t) => t.path && selectedPaths.has(t.path))
      const artist = (track?.albumartist || track?.artist || '').trim()
      if (!artist) return
      navigate(`/artist/${encodeURIComponent(artist)}`)
    },
    onGoToAlbum: () => {
      const track = tracks.find((t) => t.path && selectedPaths.has(t.path))
      const album = (track?.album || '').trim()
      if (!track || !album) return
      const albumArtist = (track.albumartist || track.artist || '').trim()
      navigate(albumPath(albumArtist, album))
    },
    onEditTags: (_paths: string[]) => {
      const track = tracks.find((t) => t.path && selectedPaths.has(t.path))
      if (!track?.path) return
      setEditTagsPath(track.path)
      setEditTagsTrack({ artist: track.artist, album: track.album, title: track.title })
    },
    onDownload: handleDownload,
    onLinkToFile: () => {
      toastError?.('Link to file not yet available in library view.')
    },
    onDetach: () => {},
    onRelink: () => {},
    onReattach: () => {},
  }

  if (error) {
    return (
      <div className="error-state">
        <div className="title">failed to load library</div>
        <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>
          {String(error)}
        </div>
        <button className="btn" onClick={() => refetch()} style={{ marginTop: 10 }}>
          retry
        </button>
      </div>
    )
  }

  return (
    <div className="app">
      {isLoading && <div className="loading-bar" />}
      <div className="page-header">
        <h2>library</h2>
        <div className="page-actions">
          {!isAlbumRoute && !isArtistRoute && <LibraryTabs />}
          {selectedPaths.size > 0 && (
            <>
              <button
                className="btn small secondary"
                onClick={handleSelectAll}
                disabled={selectedPaths.size === tracks.length}
              >
                select all
              </button>
              <button className="btn small" onClick={handleCopy}>
                copy
              </button>
              <button className="btn small" onClick={handleCut}>
                cut
              </button>
              <button
                className="btn small"
                onClick={handlePasteEnd}
                disabled={clipboard.length === 0}
              >
                paste
              </button>
              <button className="btn small secondary" onClick={clearSelection}>
                clear
              </button>
              <button
                className="btn small"
                onClick={() => setAddSongsOpen(true)}
              >
                add to playlist
              </button>
            </>
          )}
          <button className="btn secondary" onClick={() => api.rescanLibrary()}>
            rescan
          </button>
          <button
            className="btn small secondary"
            onClick={() => setViewMode(viewMode === 'list' ? 'grid' : 'list')}
            title={`Switch to ${viewMode === 'list' ? 'grid' : 'list'} view`}
          >
            <Icon as={viewMode === 'list' ? LayoutGrid : List} size={13} />
            {viewMode === 'list' ? 'grid' : 'list'}
          </button>
          <div className="sort-controls">
            <label htmlFor="f-sort" style={{ fontSize: 10, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--outline-soft)', marginRight: 6 }}>
              sort
            </label>
            <select
              id="f-sort"
              className="btn small secondary"
              value={params.sort}
              onChange={(e) => {
                setParams((p) => ({ ...p, sort: e.target.value as LibraryParams['sort'], offset: 0 }))
              }}
            >
              {sortOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <button
              className="btn small secondary"
              onClick={() => setParams((p) => ({ ...p, dir: p.dir === 'asc' ? 'desc' : 'asc', offset: 0 }))}
              title={`Sort ${params.dir === 'asc' ? 'descending' : 'ascending'}`}
            >
              {params.dir === 'asc' ? <SortAsc size={13} /> : <SortDesc size={13} />}
            </button>
          </div>
          <button
            className="btn small secondary"
            onClick={() => setSyncPreviewOpen(true)}
            title="Sync preview"
          >
            <Icon as={RefreshCw} size={12} />
            sync
          </button>
        </div>
      </div>

      <div className="card">
        <h3>search</h3>
        <div className="form-grid">
          {/* Default: single query box */}
          <div className="form-row">
            <label>query</label>
            <input
              id="q"
              ref={queryInputRef}
              placeholder="artist / album / title / year"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
              }}
              onKeyPress={(e) => {
                if (e.key === 'Enter') {
                  clearDebounce()
                  handleSearch()
                }
              }}
            />
          </div>

          {advanced && (
            <>
              <div className="form-row">
                <label>artist</label>
                <input
                  id="f-artist"
                  placeholder="artist contains"
                  value={artistFilter}
                  onChange={(e) => {
                    setArtistFilter(e.target.value)
                  }}
                  onKeyPress={(e) => {
                    if (e.key === 'Enter') {
                      clearDebounce()
                      handleSearch()
                    }
                  }}
                />
              </div>
              <div className="form-row">
                <label>album</label>
                <input
                  id="f-album"
                  placeholder="album contains"
                  value={albumFilter}
                  onChange={(e) => {
                    setAlbumFilter(e.target.value)
                  }}
                  onKeyPress={(e) => {
                    if (e.key === 'Enter') {
                      clearDebounce()
                      handleSearch()
                    }
                  }}
                />
              </div>
              <div className="form-row">
                <label>playlist</label>
                <select
                  id="f-playlist"
                  value={playlistFilter}
                  onChange={(e) => {
                    setPlaylistFilter(e.target.value)
                  }}
                >
                  <option value="">all</option>
                  <option value="none">not in any playlist</option>
                </select>
              </div>
            </>
          )}

          <div className="form-row" style={{ alignItems: 'flex-end', display: 'flex', gap: 8, flexDirection: 'column' }}>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn" onClick={handleSearch}>
                search
              </button>
              <button
                className="btn secondary"
                onClick={() => {
                  clearDebounce()
                  setQuery('')
                  setArtistFilter('')
                  setAlbumFilter('')
                  setPlaylistFilter('')
                  setParams((p) => ({ ...p, offset: 0 }))
                }}
              >
                clear
              </button>
            </div>
            <button
              className="btn secondary"
              style={{ fontSize: 11, padding: '4px 8px' }}
              onClick={() => setAdvanced(!advanced)}
            >
              {advanced ? 'simple search' : 'advanced search'}
            </button>
          </div>
        </div>
        <p className="muted" style={{ marginTop: 8 }}>
          {total} track{total !== 1 ? 's' : ''} (showing {tracks.length})
        </p>
      </div>

      <div className="table-wrap">
        {viewMode === 'grid' ? (
          <TrackGrid
            tracks={tracks}
            selected={Array.from(selectedPaths)}
            onRowClick={(t) => playRows(tracks, t)}
            onSelectionChange={(paths) => {
              setSelection(paths)
              setPlaylistContext(paths.length > 0 ? null : null)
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
            membership={membership}
            playingCrateRel={playingCrateRel}
            playlist={null}
            menuActions={menuActions}
          />
        ) : (
          <TrackTable
            tracks={tracks}
            selected={Array.from(selectedPaths)}
            onSelectionChange={(paths) => {
              setSelection(paths)
              setPlaylistContext(paths.length > 0 ? null : null)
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
            membership={membership}
            playingCrateRel={playingCrateRel}
            playlist={null}
            menuActions={menuActions}
            onRowClick={(t) => playRows(tracks, t as LibraryRow)}
            onArtistClick={(artist) => {
              if (artist.trim()) navigate(`/artist/${encodeURIComponent(artist.trim())}`)
            }}
            onAlbumClick={(t) => {
              const album = ('album' in t ? t.album : '').trim()
              if (!album) return
              const aa = ('albumartist' in t ? t.albumartist : '') || t.artist || ''
              navigate(albumPath(aa.trim(), album))
            }}
          />
        )}
        {tracks.length === 0 && (
          <div className="muted" style={{ textAlign: 'center', padding: 20, marginTop: 10 }}>
            no tracks found. check the archive path, or add music via the downloader.
          </div>
        )}
      </div>

      {total > tracks.length && (
        <div className="muted" style={{ textAlign: 'center', padding: 8 }}>
          showing {tracks.length} of {total} tracks
        </div>
      )}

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

      {/* add songs panel */}
      {addSongsOpen && (
        <AddSongsPanel
          open={addSongsOpen}
          onOpenChange={setAddSongsOpen}
          tracks={tracks
            .filter((t) => t.path && selectedPaths.has(t.path))
            .map((t) => ({
              path: t.path!,
              artist: t.artist,
              title: t.title,
            }))}
          showToast={showToast}
          toastError={toastError}
          onComplete={() => {
            queryClient.invalidateQueries({ queryKey: ['playlists'] })
            clearSelection()
          }}
        />
      )}

      <SyncPreviewPanel
        open={syncPreviewOpen}
        onOpenChange={setSyncPreviewOpen}
        showToast={showToast}
        onSyncComplete={() => {
          queryClient.invalidateQueries({ queryKey: ['playlists'] })
          queryClient.invalidateQueries({ queryKey: ['library'] })
        }}
      />
    </div>
  )
}
