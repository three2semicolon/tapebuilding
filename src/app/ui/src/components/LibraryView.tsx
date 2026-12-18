/**
 * LibraryView - library browsing with search, filters, selection, clipboard,
 * and virtualized track table.
 */

import { useState, useCallback, useEffect, useRef } from 'react'
import { useQuery, keepPreviousData, useQueryClient } from '@tanstack/react-query'
import { api, type LibraryParams, type LibraryRow } from '@/services/api'
import { TrackTable } from './TrackTable'
import { TrackMenu } from './TrackMenu'
import { TagEditorDialog } from './TagEditorDialog'
import { usePlayerStore } from '@/store/usePlayerStore'
import {
  useSelectedPaths,
  useSelectionStore,
} from '@/store/useSelectionStore'

interface LibraryViewProps {
  initialFilter?: { artist?: string; album?: string }
  onFilterApplied?: () => void
  showToast?: (message: string, opts?: { type?: 'success' | 'error' | 'info'; duration?: number }) => string
  toastError?: (message: string, duration?: number) => string
  confirm?: (title: string, message?: string, opts?: { confirmLabel?: string; cancelLabel?: string }) => Promise<boolean>
  prompt?: (title: string, message?: string, defaultValue?: string) => Promise<string | null>
}

export function LibraryView({
  initialFilter,
  onFilterApplied,
  showToast,
  toastError,
  confirm,
  prompt,
}: LibraryViewProps) {
  const [params, setParams] = useState<LibraryParams>({
    sort: 'artist',
    dir: 'asc',
    offset: 0,
    limit: 100,
  })
  const [query, setQuery] = useState('')
  const [artistFilter, setArtistFilter] = useState(
    initialFilter?.artist ?? ''
  )
  const [albumFilter, setAlbumFilter] = useState(initialFilter?.album ?? '')
  const [playlistFilter, setPlaylistFilter] = useState('')
  const [advanced, setAdvanced] = useState(false)

  // Committed (debounced) values that drive the query key. Input state updates
  // immediately so typing never remounts the input; the committed copy is what
  // the library query watches.
  const [committedQuery, setCommittedQuery] = useState('')
  const [committedArtist, setCommittedArtist] = useState(
    initialFilter?.artist ?? ''
  )
  const [committedAlbum, setCommittedAlbum] = useState(
    initialFilter?.album ?? ''
  )
  const [committedPlaylist, setCommittedPlaylist] = useState('')

  // Right-click context menu state
  const [contextMenu, setContextMenu] = useState<{
    x: number
    y: number
  } | null>(null)

  // Apply initial filter on mount (e.g. navigating from an artist/album link)
  useEffect(() => {
    if (initialFilter && (initialFilter.artist || initialFilter.album)) {
      setArtistFilter(initialFilter.artist ?? '')
      setAlbumFilter(initialFilter.album ?? '')
      onFilterApplied?.()
    }
  }, [initialFilter, onFilterApplied])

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

  // --- right-click context menu --------------------------------------------
  const handleContextMenu = (_track: LibraryRow, x: number, y: number) => {
    setContextMenu({ x, y })
  }

  const handleCloseMenu = () => {
    setContextMenu(null)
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
          queryClient.invalidateQueries({ queryKey: ['playlists'] })
          showToast?.(`Playlist "${newName}" created`, { type: 'success' })
        } catch (err) {
          toastError?.(`Failed to create playlist: ${err}`)
        }
        return
      }
      try {
        await api.applyOps(playlistName, [{ op: 'add', paths }])
        queryClient.invalidateQueries({ queryKey: ['playlists'] })
        showToast?.(`Added ${paths.length} track(s) to "${playlistName}"`, { type: 'success' })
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
            </>
          )}
          <button className="btn secondary" onClick={() => api.rescanLibrary()}>
            rescan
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
        <TrackTable
          tracks={tracks}
          selected={Array.from(selectedPaths)}
          onSelectionChange={(paths) => {
            setSelection(paths)
            setPlaylistContext(paths.length > 0 ? null : null)
          }}
          onContextMenu={handleContextMenu}
          showPlaylistColumn={true}
          membership={membership}
          playingCrateRel={playingCrateRel}
        />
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

      {/* track menu - actions on the current selection */}
      <TrackMenu
        open={contextMenu != null}
        onOpenChange={handleCloseMenu}
        x={contextMenu?.x ?? 0}
        y={contextMenu?.y ?? 0}
        selectedPaths={Array.from(selectedPaths)}
        playlist={null}
        playlists={playlistNames}
        trackMembership={membership}
        onAddToPlaylist={handleAddToPlaylist}
        onRemoveFromPlaylist={() => {}}
        onCopy={handleCopy}
        onCut={handleCut}
        onPasteAfter={handlePasteAfter}
        onPasteEnd={handlePasteEnd}
        onMoveToTop={() => {}}
        onMoveToBottom={() => {}}
        onCopyBotUrl={() => {
          const urls = tracks
            .filter((t) => selectedPaths.has(t.path) && t.url)
            .map((t) => t.url)
            .filter(Boolean)
          if (urls.length > 0) {
            navigator.clipboard.writeText(urls.join('\n'))
          }
        }}
        onCopyPath={() => {
          const paths = tracks
            .filter((t) => selectedPaths.has(t.path) && t.path)
            .map((t) => t.path)
            .filter(Boolean)
          navigator.clipboard.writeText(paths.join('\n'))
        }}
        onGoToArtist={(_artist) => {}}
        onGoToAlbum={(_artist, _album) => {}}
        onEditTags={(paths) => {
          const track = tracks.find((t) => t.path && selectedPaths.has(t.path))
          if (!track?.path) return
          setEditTagsPath(track.path)
          setEditTagsTrack({ artist: track.artist, album: track.album, title: track.title })
        }}
        onRelink={() => {}}
        onDownload={handleDownload}
        onLinkToFile={() => {
          toastError?.('Link to file not yet available in library view.')
        }}
        onDetach={() => {}}
        onReattach={() => {}}
      />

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
