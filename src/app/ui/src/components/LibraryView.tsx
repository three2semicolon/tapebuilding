/**
 * LibraryView - library browsing with search, filters, selection, clipboard,
 * and virtualized track table.
 */

import { LibraryTabs } from './LibraryBrowse'
import { useState, useCallback, useEffect, useRef } from 'react'
import { useQuery, keepPreviousData, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router-dom'
import { api, playlistDisplayName, playlistFileName, type LibraryParams, type LibraryRow } from '@/services/api'
import { SelectionBar } from './SelectionBar'
import { pageTitle, useDocumentMeta } from '@/utils/useDocumentMeta'
import { TrackTable } from './TrackTable'
import { LibraryPager, pageCount } from './LibraryPager'
import { TrackGrid } from './TrackGrid'
import { TrackMenu } from './TrackMenu'
import { TagEditorDialog } from './TagEditorDialog'
import { AddSongsPanel } from './AddSongsPanel'
import { albumPath } from './AlbumView'
import { playRows, playRowsNext, queueRows } from '@/store/playback'
import { SyncPreviewPanel } from './SyncPreviewPanel'
import { Icon } from './ui/Icon'
import { isViewMode, ViewToggle, type ViewMode } from './ui/ViewToggle'
import { useLocalStorageState } from '@/utils/useLocalStorageState'
import { SortAsc, SortDesc, RefreshCw, Play, ListPlus, ListMusic, Copy } from 'lucide-react'
import { usePlayerStore } from '@/store/usePlayerStore'
import { fetchAllLibraryRows } from '@/utils/fetchAllRows'
import { buildLibrarySearch, useLibraryUrlState } from '@/utils/useLibraryUrlState'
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
  // Everything except the route-param artist/album lives in the URL (U-21).
  const { state: url, update } = useLibraryUrlState()

  // Artist/album filter can arrive either as route params
  // (`/artist/:name`, `/album/:id`) or as search params (`/library?artist=&album=`).
  // On /album/:id the id is a composite "albumartist|album" key (URL-encoded per
  // segment); on /artist/:name the name is the artist filter.
  const isAlbumRoute = routeParams.id != null && routeParams.name == null
  const isArtistRoute = routeParams.name != null && routeParams.id == null
  const inRouteMode = isAlbumRoute || isArtistRoute

  let routeArtist = ''
  let routeAlbum = ''
  if (isArtistRoute) {
    routeArtist = routeParams.name ?? ''
  } else if (isAlbumRoute) {
    const [encodedArtist, encodedAlbum] = (routeParams.id ?? '').split('|', 2)
    routeArtist = encodedArtist != null ? decodeURIComponent(encodedArtist) : ''
    routeAlbum = encodedAlbum != null ? decodeURIComponent(encodedAlbum) : ''
  }

  // Committed values drive the query. They are read straight from the URL (or
  // the route), so back/forward restores them. The inputs below hold what is
  // being typed; a debounced commit writes it to the URL.
  const committedQuery = url.q
  const committedArtist = inRouteMode ? routeArtist : url.artist
  const committedAlbum = inRouteMode ? routeAlbum : url.album
  const committedPlaylist = url.playlist
  const committedYear = url.year

  // tab title: the artist page, a searched library, or just "library"
  useDocumentMeta({
    title: isArtistRoute
      ? pageTitle(routeArtist)
      : committedQuery
        ? pageTitle(`"${committedQuery}"`, 'library')
        : pageTitle('library'),
  })
  // a view in the URL (a shared link, back/forward) wins over the remembered choice
  const [savedView, setSavedView] = useLocalStorageState<ViewMode>('libraryView', 'list', isViewMode)
  const viewMode: ViewMode = url.view || savedView
  const params: LibraryParams = {
    sort: url.sort,
    dir: url.dir,
    offset: (url.page - 1) * url.size,
    limit: url.size,
  }

  const [query, setQuery] = useState(committedQuery)
  const [artistFilter, setArtistFilter] = useState(committedArtist)
  const [albumFilter, setAlbumFilter] = useState(committedAlbum)
  const [playlistFilter, setPlaylistFilter] = useState(committedPlaylist)
  const [yearFilter, setYearFilter] = useState(committedYear)
  const [advanced, setAdvanced] = useState(
    Boolean(committedArtist || committedAlbum || committedPlaylist || committedYear)
  )
  const [syncPreviewOpen, setSyncPreviewOpen] = useState(false)
  const [addSongsOpen, setAddSongsOpen] = useState(false)

  const sortOptions = [
    { value: 'artist' as const, label: 'artist' },
    { value: 'album' as const, label: 'album' },
    { value: 'title' as const, label: 'title' },
    { value: 'year' as const, label: 'year' },
    { value: 'path' as const, label: 'path' },
  ]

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

  // Write typed values to the URL, going back to page 1. A real change pushes a
  // history entry (so back restores the previous search); no change does nothing.
  // On /artist/:name or /album/:id, editing the artist or album box leaves that
  // route for /library with the new filters.
  const commitValues = (v: { q: string; artist: string; album: string; playlist: string; year: string }) => {
    const changed =
      v.q !== committedQuery ||
      v.artist !== committedArtist ||
      v.album !== committedAlbum ||
      v.playlist !== committedPlaylist ||
      v.year !== committedYear
    if (!changed) return
    if (inRouteMode && (v.artist !== routeArtist || v.album !== routeAlbum)) {
      const search = buildLibrarySearch({ ...url, ...v, page: 1 }).toString()
      navigate({ pathname: '/library', search: search ? `?${search}` : '' })
      return
    }
    if (inRouteMode) update({ q: v.q, playlist: v.playlist, year: v.year, page: 1 })
    else update({ ...v, page: 1 })
  }
  const commitValuesRef = useRef(commitValues)
  commitValuesRef.current = commitValues

  // Debounced commit of the inputs: after 250 ms of silence the URL updates and
  // the library query fires. Enter and the search button commit immediately.
  useEffect(() => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current)
    }
    debounceRef.current = setTimeout(() => {
      commitValuesRef.current({
        q: query,
        artist: artistFilter,
        album: albumFilter,
        playlist: playlistFilter,
        year: yearFilter,
      })
    }, 250)
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
    }
  }, [query, artistFilter, albumFilter, playlistFilter, yearFilter])

  // When the URL changes under us (back/forward, "go to album" from a row) the
  // inputs follow it. One effect per field so a change to one never overwrites
  // what is being typed in another.
  useEffect(() => setQuery(committedQuery), [committedQuery])
  useEffect(() => {
    setArtistFilter(committedArtist)
    if (committedArtist) setAdvanced(true)
  }, [committedArtist])
  useEffect(() => {
    setAlbumFilter(committedAlbum)
    if (committedAlbum) setAdvanced(true)
  }, [committedAlbum])
  useEffect(() => {
    setPlaylistFilter(committedPlaylist)
    if (committedPlaylist) setAdvanced(true)
  }, [committedPlaylist])

  useEffect(() => {
    setYearFilter(committedYear)
    if (committedYear) setAdvanced(true)
  }, [committedYear])

  // Focus query input on mount and when advanced search opens
  useEffect(() => {
    queryInputRef.current?.focus()
  }, [advanced])

  const handleSearch = useCallback(() => {
    clearDebounce()
    commitValuesRef.current({
      q: query,
      artist: artistFilter,
      album: albumFilter,
      playlist: playlistFilter,
      year: yearFilter,
    })
  }, [clearDebounce, query, artistFilter, albumFilter, playlistFilter, yearFilter])

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: [
      'library',
      params,
      committedQuery,
      committedArtist,
      committedAlbum,
      committedPlaylist,
      committedYear,
    ],
    queryFn: () =>
      api.getLibrary({
        q: committedQuery || undefined,
        artist: committedArtist || undefined,
        album: committedAlbum || undefined,
        playlist: committedPlaylist || undefined,
        year: committedYear || undefined,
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

  // Rows behind the selection. A selection can span pages (Ctrl+A takes every
  // matching track), so the loaded page alone can't resolve it: remember every
  // row seen since the search last changed.
  const rowCacheRef = useRef(new Map<string, LibraryRow>())
  for (const t of tracks) if (t.path) rowCacheRef.current.set(t.path, t)

  // A page past the end (a stale link, or the library shrank): go to the last one.
  const lastPage = pageCount(total, url.size)
  useEffect(() => {
    if (data && url.page > lastPage) update({ page: lastPage }, { replace: true })
  }, [data, url.page, lastPage, update])

  // A different search means a different set of rows: drop the selection and
  // its rows. (Paging keeps both, so a selection can span pages.)
  const searchKey = [committedQuery, committedArtist, committedAlbum, committedPlaylist, committedYear, params.sort, params.dir].join('\u0000')
  const lastSearchKey = useRef(searchKey)
  useEffect(() => {
    if (lastSearchKey.current === searchKey) return
    lastSearchKey.current = searchKey
    rowCacheRef.current = new Map()
    useSelectionStore.getState().clearSelection()
  }, [searchKey])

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

  const selectedRows = (): LibraryRow[] =>
    [...rowCacheRef.current.values()].filter((t) => t.path && selectedPaths.has(t.path))

  // Ctrl+A: every track the current search matches, not just this page. A single
  // page is selected straight away; more means walking the result set first.
  const [selectingAll, setSelectingAll] = useState(false)
  const handleSelectAll = async () => {
    if (selectingAll) return
    if (total <= tracks.length) {
      setSelection(tracks.filter((t) => t.path).map((t) => t.path))
      setPlaylistContext(null)
      return
    }
    setSelectingAll(true)
    try {
      const rows = (await loadAllMatching()).filter((r) => r.path)
      rowCacheRef.current = new Map(rows.map((r) => [r.path, r]))
      setSelection(rows.map((r) => r.path))
      setPlaylistContext(null)
      showToast?.(`Selected ${rows.length} tracks`, { type: 'success' })
    } catch (err) {
      toastError?.(`Couldn't select all the tracks: ${err}`)
    } finally {
      setSelectingAll(false)
      setPlayAllProgress(null)
    }
  }

  // Progress of a whole-result-set walk (play all, queue all, select all).
  const [playAllProgress, setPlayAllProgress] = useState<{ loaded: number; total: number } | null>(null)
  // Walk every matching row (same query, filters and sort) with progress.
  const loadAllMatching = () =>
    fetchAllLibraryRows(
      {
        q: committedQuery || undefined,
        artist: committedArtist || undefined,
        album: committedAlbum || undefined,
        playlist: committedPlaylist || undefined,
        year: committedYear || undefined,
        minPlaylists: 1,
        sort: params.sort,
        dir: params.dir,
      },
      { onProgress: (loaded, t) => setPlayAllProgress({ loaded, total: t }) }
    )

  const handlePlayAll = async () => {
    if (playAllProgress) return
    setPlayAllProgress({ loaded: 0, total })
    try {
      const rows = await loadAllMatching()
      const first = rows.find((r) => r.crate_rel)
      if (!first) {
        toastError?.('Nothing playable matches this search.')
        return
      }
      playRows(rows, first)
      showToast?.(`Playing ${rows.length} track${rows.length !== 1 ? 's' : ''}`, { type: 'success' })
    } catch (err) {
      toastError?.(`Couldn't load the tracks to play: ${err}`)
    } finally {
      setPlayAllProgress(null)
    }
  }

  // Same walk as play all, but append to the end of the queue (playback goes on).
  const handleQueueAll = async () => {
    if (playAllProgress) return
    setPlayAllProgress({ loaded: 0, total })
    try {
      const rows = await loadAllMatching()
      const n = queueRows(rows)
      if (n === 0) {
        toastError?.('Nothing playable matches this search.')
        return
      }
      showToast?.(`Added ${n} track${n !== 1 ? 's' : ''} to the queue`, { type: 'success' })
    } catch (err) {
      toastError?.(`Couldn't load the tracks to queue: ${err}`)
    } finally {
      setPlayAllProgress(null)
    }
  }

  const handleCopy = () => {
    const trackList = selectedRows()
    setClipboard(
      trackList.map((t) => ({
        path: t.path,
        artist: t.artist,
        title: t.title,
        album: t.album,
        length: t.length,
      }))
    )
    showToast?.(`Copied ${trackList.length} track${trackList.length !== 1 ? 's' : ''}`, { type: 'success' })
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
    const track = selectedRows()[0]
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
  const handlePlaySelected = () => {
    const rows = selectedRows()
    const first = rows.find((r) => r.crate_rel)
    if (first) playRows(rows, first)
  }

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
    onCut: handleCut,
    onPasteAfter: handlePasteAfter,
    onPasteEnd: handlePasteEnd,
    onMoveToTop: () => {},
    onMoveToBottom: () => {},
    onCopyBotUrl: () => {
      const urls = selectedRows()
        .filter((t) => t.url)
        .map((t) => t.url)
        .filter(Boolean)
      if (urls.length > 0) {
        navigator.clipboard.writeText(urls.join('\n'))
      }
    },
    onCopyPath: () => {
      const paths = selectedRows()
        .map((t) => t.path)
        .filter(Boolean)
      navigator.clipboard.writeText(paths.join('\n'))
    },
    // The menu doesn't know which row it was opened on, so resolve the
    // target from the (right-click / `...`-selected) track.
    onGoToArtist: () => {
      const track = selectedRows()[0]
      const artist = (track?.albumartist || track?.artist || '').trim()
      if (!artist) return
      navigate(`/artist/${encodeURIComponent(artist)}`)
    },
    onGoToAlbum: () => {
      const track = selectedRows()[0]
      const album = (track?.album || '').trim()
      if (!track || !album) return
      const albumArtist = (track.albumartist || track.artist || '').trim()
      navigate(albumPath(albumArtist, album))
    },
    onEditTags: (_paths: string[]) => {
      const track = selectedRows()[0]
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
          <button
            className="btn small"
            onClick={handlePlayAll}
            disabled={total === 0 || playAllProgress !== null}
            title={`Replace the queue with all ${total} matching tracks, in the current sort order`}
          >
            <Icon as={Play} size={12} />
            {playAllProgress
              ? `loading ${playAllProgress.loaded}/${playAllProgress.total}`
              : `play all (${total})`}
          </button>
          <button
            className="btn secondary"
            onClick={handleQueueAll}
            disabled={total === 0 || playAllProgress !== null}
            title={`Add all ${total} matching tracks to the end of the queue`}
          >
            <Icon as={ListPlus} size={12} /> queue all
          </button>
          <button className="btn secondary" onClick={() => api.rescanLibrary()}>
            rescan
          </button>
          <ViewToggle
            value={viewMode}
            onChange={(v) => {
              setSavedView(v)
              update({ view: v }, { replace: true })
            }}
          />
          <div className="sort-controls">
            <label htmlFor="f-sort" style={{ fontSize: 10, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--outline-soft)', marginRight: 6 }}>
              sort
            </label>
            <select
              id="f-sort"
              className="btn small secondary"
              value={params.sort}
              onChange={(e) => {
                update({ sort: e.target.value as LibraryParams['sort'], page: 1 }, { replace: true })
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
              onClick={() => update({ dir: url.dir === 'asc' ? 'desc' : 'asc', page: 1 }, { replace: true })}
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
                      handleSearch()
                    }
                  }}
                />
              </div>
              <div className="form-row">
                <label>year</label>
                <input
                  id="f-year"
                  placeholder="1994, 1990-1999 or 1990s"
                  value={yearFilter}
                  onChange={(e) => {
                    setYearFilter(e.target.value)
                  }}
                  onKeyPress={(e) => {
                    if (e.key === 'Enter') handleSearch()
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
                  setYearFilter('')
                  commitValuesRef.current({ q: '', artist: '', album: '', playlist: '', year: '' })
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
            showYear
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

      <SelectionBar
        count={selectedPaths.size}
        onSelectAll={handleSelectAll}
        onClear={clearSelection}
        onCopy={handleCopy}
        actions={[
          { id: 'play', label: 'Play selected', icon: Play, onClick: () => handlePlaySelected() },
          { id: 'queue', label: 'Add to queue', icon: ListPlus, onClick: () => handleQueue('end') },
          { id: 'playlist', label: 'Add to playlist', icon: ListMusic, onClick: () => setAddSongsOpen(true) },
          { id: 'copy', label: 'Copy', icon: Copy, onClick: handleCopy },
        ]}
      />

      <LibraryPager
        page={url.page}
        size={url.size}
        total={total}
        onPage={(page) => {
          update({ page })
        }}
        onSize={(size) => {
          update({ size, page: 1 }, { replace: true })
        }}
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

      {/* add songs panel */}
      {addSongsOpen && (
        <AddSongsPanel
          open={addSongsOpen}
          onOpenChange={setAddSongsOpen}
          tracks={selectedRows()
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
