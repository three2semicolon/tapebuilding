/**
 * ArtistView - one artist: their albums (each expandable to its tracks),
 * singles, and the albums of other artists they appear on (U-12).
 *
 * Route: /artist/:name. A credit like "A/B" counts for both A and B, 'AC/DC'
 * stays one artist (the split happens on the backend, see app/services/artists.py).
 *
 * Reuses TrackTable / TrackMenu / TagEditorDialog / SelectionBar from the album
 * and library views. Each album is its own table, sized to its rows, so the page
 * scrolls as one; a long list scrolls inside its own box past `LIST_MAX_ROWS`.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ChevronRight, Copy, ListPlus, Play, Shuffle } from 'lucide-react'
import {
  api,
  playlistDisplayName,
  playlistFileName,
  type ArtistAlbum,
  type LibraryRow,
} from '@/services/api'
import { TrackTable, type HiddenColumn } from './TrackTable'
import { TrackMenu } from './TrackMenu'
import { TagEditorDialog } from './TagEditorDialog'
import { SelectionBar } from './SelectionBar'
import { ArtistCredit } from './ArtistCredit'
import { Icon } from './ui/Icon'
import { albumPath } from './AlbumView'
import { usePlayerStore } from '@/store/usePlayerStore'
import { playRows, playRowsNext, queueRows, shuffleRows } from '@/store/playback'
import { useSelectedPaths, useSelectionStore } from '@/store/useSelectionStore'
import { artistPath, firstArtist } from '@/utils/artistCredit'
import { useLocalStorageState } from '@/utils/useLocalStorageState'
import { pageTitle, useDocumentMeta } from '@/utils/useDocumentMeta'
import { type ToastShowOptions } from '@/components/ui/Toast'

/** Albums start collapsed when an artist has more than this many. */
export const OPEN_BY_DEFAULT_MAX = 3
/** Row and header heights of TrackTable (its `rowHeight` default is 40). */
const ROW_HEIGHT = 40
const TABLE_HEADER_HEIGHT = 36
/** A table taller than this many rows scrolls inside its own box. */
const ALBUM_MAX_ROWS = 40
const LIST_MAX_ROWS = 20
/** An album's tracks repeat its album, so that column goes; singles keep it. */
const ALBUM_HIDDEN: HiddenColumn[] = ['handle', 'cover', 'album', 'added']
const LIST_HIDDEN: HiddenColumn[] = ['handle', 'cover', 'added']

interface ArtistViewProps {
  showToast?: (message: string, opts?: ToastShowOptions) => string
  toastError?: (message: string, duration?: number) => string
  prompt?: (title: string, message?: string, defaultValue?: string) => Promise<string | null>
}

type OpenState = Record<string, boolean>

function isOpenState(v: unknown): v is OpenState {
  return (
    typeof v === 'object' &&
    v !== null &&
    !Array.isArray(v) &&
    Object.values(v as Record<string, unknown>).every((x) => typeof x === 'boolean')
  )
}

/** Expand-state keys. Album ids are unique, so one stored map serves every artist. */
const albumKey = (id: string) => `album:${id}`
const appearsKey = (id: string) => `appears:${id}`
const singlesKey = (artist: string) => `singles:${artist}`

function formatDuration(totalSeconds: number): string {
  const h = Math.floor(totalSeconds / 3600)
  const m = Math.floor((totalSeconds % 3600) / 60)
  const s = Math.floor(totalSeconds % 60)
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`
}

const plural = (n: number, word: string) => `${n} ${word}${n !== 1 ? 's' : ''}`

function tableHeight(rows: number, maxRows: number): number {
  return TABLE_HEADER_HEIGHT + Math.min(rows, maxRows) * ROW_HEIGHT
}

/** Small album cover; a placeholder when there is none or it fails to load. */
function Thumb({ cover }: { cover: string }) {
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [cover])
  return (
    <div className="cover artist-section-cover">
      {cover && !failed ? (
        <img
          src={`/api/library/cover?path=${encodeURIComponent(cover)}`}
          alt=""
          loading="lazy"
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="cover-placeholder">♫</span>
      )}
    </div>
  )
}

export function ArtistView({ showToast, toastError, prompt }: ArtistViewProps) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { name = '' } = useParams<{ name: string }>()

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['artist', name],
    queryFn: () => api.getArtist(name),
    enabled: name !== '',
  })

  const { data: playlistsData } = useQuery({
    queryKey: ['playlists'],
    queryFn: api.listPlaylists,
  })
  const playlistNames: string[] = (playlistsData?.playlists ?? []).map((p) => p.name)

  // tab title: "artist · tapedeck" (no artist image exists, so the icon stays)
  useDocumentMeta({ title: pageTitle(name) })

  const albums: ArtistAlbum[] = data?.albums ?? []
  const singles: LibraryRow[] = data?.singles ?? []
  const appearsOn: ArtistAlbum[] = data?.appears_on ?? []

  // the artist's own tracks in page order: albums, then singles
  const ownTracks: LibraryRow[] = useMemo(
    () => [...albums.flatMap((a) => a.tracks), ...singles],
    [albums, singles]
  )
  const allRows: LibraryRow[] = useMemo(
    () => [...ownTracks, ...appearsOn.flatMap((a) => a.tracks)],
    [ownTracks, appearsOn]
  )

  // --- expanded / collapsed sections (remembered) ----------------------------
  const [openState, setOpenState] = useLocalStorageState<OpenState>('artistSections', {}, isOpenState)
  const albumsOpenByDefault = albums.length <= OPEN_BY_DEFAULT_MAX
  const appearsOpenByDefault = appearsOn.length <= OPEN_BY_DEFAULT_MAX
  const isAlbumOpen = (id: string) => openState[albumKey(id)] ?? albumsOpenByDefault
  const isAppearsOpen = (id: string) => openState[appearsKey(id)] ?? appearsOpenByDefault
  const isSinglesOpen = (artist: string) => openState[singlesKey(artist)] ?? true

  const setKey = (key: string, open: boolean) => setOpenState((prev) => ({ ...prev, [key]: open }))

  const blockKeys = [
    ...albums.map((a) => albumKey(a.id)),
    ...appearsOn.map((a) => appearsKey(a.id)),
  ]
  const allBlocksOpen =
    albums.every((a) => isAlbumOpen(a.id)) && appearsOn.every((a) => isAppearsOpen(a.id))
  const setAllBlocks = (open: boolean) =>
    setOpenState((prev) => {
      const next = { ...prev }
      for (const k of blockKeys) next[k] = open
      return next
    })

  // --- selection -------------------------------------------------------------
  const selectedPaths = useSelectedPaths()
  const setSelection = useSelectionStore((s) => s.setSelection)
  const clearSelection = useSelectionStore((s) => s.clearSelection)
  const setPlaylistContext = useSelectionStore((s) => s.setPlaylistContext)
  const setClipboard = useSelectionStore((s) => s.setClipboard)

  // a selection carried over from another page makes no sense here
  useEffect(() => {
    clearSelection()
    return () => clearSelection()
  }, [name, clearSelection])

  const playingCrateRel = usePlayerStore((s) => s.track?.crateRel ?? null)

  const membership: Record<string, string[]> = {}
  for (const t of allRows) {
    if (t.path && t.playlists) membership[t.path] = t.playlists
  }

  const [editTags, setEditTags] = useState<LibraryRow | null>(null)

  // rows on screen: expanded albums, singles (when open) and expanded appears-on
  const shownRows: LibraryRow[] = [
    ...albums.filter((a) => isAlbumOpen(a.id)).flatMap((a) => a.tracks),
    ...(isSinglesOpen(name) ? singles : []),
    ...appearsOn.filter((a) => isAppearsOpen(a.id)).flatMap((a) => a.tracks),
  ]

  const selectedRows = () => allRows.filter((t) => t.path && selectedPaths.has(t.path))

  // --- playback --------------------------------------------------------------
  const playAll = useCallback(() => {
    const first = ownTracks.find((r) => r.crate_rel)
    if (first) playRows(ownTracks, first)
  }, [ownTracks])

  // --- menu actions ----------------------------------------------------------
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
        queryClient.invalidateQueries({ queryKey: ['artist', name] })
        showToast?.(`Added ${paths.length} track(s) to "${playlistDisplayName(playlistName)}"`, { type: 'success' })
      } catch (err) {
        toastError?.(`Failed to add to playlist: ${err}`)
      }
    },
    [queryClient, showToast, toastError, prompt, name]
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
    setSelection(shownRows.map((t) => t.path).filter(Boolean))
    setPlaylistContext(null)
  }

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

  const pasteUnavailable = () =>
    toastError?.('Paste is only available inside a playlist view. Open a playlist and paste there.')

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
    // the menu doesn't know which row it was opened on: use the selected track
    onGoToArtist: () => {
      const t = selectedRows()[0]
      const artist = firstArtist(t?.albumartist || t?.artist || '')
      if (artist && artist !== name) navigate(artistPath(artist))
    },
    onGoToAlbum: () => {
      const t = selectedRows()[0]
      const album = (t?.album || '').trim()
      if (t && album) navigate(albumPath((t.albumartist || t.artist || '').trim(), album))
    },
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

  /** One table for a list of tracks; a click plays that list from the clicked track. */
  const renderTable = (tracks: LibraryRow[], maxRows: number, numbering: 'track' | 'index') => (
    <div className="artist-section-table" style={{ height: tableHeight(tracks.length, maxRows) }}>
      <TrackTable
            tableId="artist"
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
        hide={numbering === 'track' ? ALBUM_HIDDEN : LIST_HIDDEN}
        showYear={numbering === 'index'}
        numbering={numbering}
        onArtistClick={(artist) => {
          if (artist.trim() && artist.trim() !== name) navigate(artistPath(artist))
        }}
        onAlbumClick={(track) => {
          const t = track as LibraryRow
          const album = (t.album || '').trim()
          if (album) navigate(albumPath((t.albumartist || t.artist || '').trim(), album))
        }}
      />
    </div>
  )

  const renderAlbumBlock = (block: ArtistAlbum, open: boolean, onToggle: () => void, guest: boolean) => {
    const seconds = block.tracks.reduce((sum, t) => sum + (t.length || 0), 0)
    const meta = [
      block.year ? String(block.year) : null,
      plural(block.track_count, 'track'),
      formatDuration(seconds),
    ]
      .filter(Boolean)
      .join(' · ')
    const showCredit = guest || block.artist !== name
    return (
      <section className="artist-section" key={`${guest ? 'g' : 'a'}-${block.id}`} data-testid="artist-album">
        <div className="artist-section-head">
          <button
            type="button"
            className="artist-section-toggle"
            aria-expanded={open}
            title={open ? 'Collapse' : 'Expand'}
            onClick={onToggle}
          >
            <Icon as={open ? ChevronDown : ChevronRight} size={14} />
          </button>
          <Thumb cover={block.cover} />
          <div className="artist-section-title">
            {block.name ? (
              <a
                href="#"
                className="track-title"
                onClick={(e) => {
                  e.preventDefault()
                  navigate(albumPath(block.artist, block.name))
                }}
              >
                {block.name}
              </a>
            ) : (
              <span>(no album)</span>
            )}
            <div className="muted artist-section-meta">
              {showCredit && block.artist ? (
                <>
                  <ArtistCredit credit={block.artist} className="track-artist" /> ·{' '}
                </>
              ) : null}
              {meta}
            </div>
          </div>
          <button
            type="button"
            className="btn small secondary"
            title={`Play ${block.name || 'these tracks'}`}
            onClick={() => {
              const first = block.tracks.find((r) => r.crate_rel)
              if (first) playRows(block.tracks, first)
            }}
          >
            <Icon as={Play} size={12} /> play
          </button>
        </div>
        {open && renderTable(block.tracks, ALBUM_MAX_ROWS, 'track')}
      </section>
    )
  }

  // --- render ----------------------------------------------------------------
  if (isLoading) return <div className="loading">loading artist…</div>

  if (error) {
    return (
      <div className="error-state">
        <div className="title">failed to load artist</div>
        <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>{String(error)}</div>
        <button className="btn" onClick={() => refetch()} style={{ marginTop: 10 }}>
          retry
        </button>
      </div>
    )
  }

  if (!data || allRows.length === 0) {
    return (
      <div className="loading">
        artist not found
        <div style={{ marginTop: 10 }}>
          <button className="btn small secondary" onClick={() => navigate('/artists')}>
            ← back to artists
          </button>
        </div>
      </div>
    )
  }

  const totalSeconds = ownTracks.reduce((sum, t) => sum + (t.length || 0), 0)
  const meta = [
    albums.length > 0 ? plural(albums.length, 'album') : null,
    singles.length > 0 ? plural(singles.length, 'single') : null,
    plural(ownTracks.length, 'track'),
    ownTracks.length > 0 ? formatDuration(totalSeconds) : null,
    appearsOn.length > 0 ? `on ${plural(appearsOn.length, 'other album')}` : null,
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
              <h2 style={{ margin: 0, fontSize: 20 }}>{data.name}</h2>
              <div className="muted" style={{ fontSize: 12 }}>{meta}</div>
            </div>
          </div>
          <div className="page-actions">
            <button className="btn" onClick={playAll} disabled={ownTracks.length === 0}>
              <Icon as={Play} size={12} /> play all
            </button>
            <button
              className="btn secondary"
              onClick={() => shuffleRows(ownTracks)}
              disabled={ownTracks.length === 0}
            >
              <Icon as={Shuffle} size={12} /> shuffle
            </button>
            {blockKeys.length > 1 && (
              <button className="btn small secondary" onClick={() => setAllBlocks(!allBlocksOpen)}>
                {allBlocksOpen ? 'collapse all' : 'expand all'}
              </button>
            )}
          </div>
        </div>
      </div>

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

      {albums.length > 0 && (
        <div className="card artist-group">
          <h3>albums</h3>
          {albums.map((a) =>
            renderAlbumBlock(a, isAlbumOpen(a.id), () => setKey(albumKey(a.id), !isAlbumOpen(a.id)), false)
          )}
        </div>
      )}

      {singles.length > 0 && (
        <div className="card artist-group">
          <div className="artist-section-head">
            <button
              type="button"
              className="artist-section-toggle"
              aria-expanded={isSinglesOpen(name)}
              title={isSinglesOpen(name) ? 'Collapse' : 'Expand'}
              onClick={() => setKey(singlesKey(name), !isSinglesOpen(name))}
            >
              <Icon as={isSinglesOpen(name) ? ChevronDown : ChevronRight} size={14} />
            </button>
            <h3 style={{ margin: 0 }}>singles</h3>
            <span className="muted">{plural(singles.length, 'track')}</span>
          </div>
          {isSinglesOpen(name) && renderTable(singles, LIST_MAX_ROWS, 'index')}
        </div>
      )}

      {appearsOn.length > 0 && (
        <div className="card artist-group">
          <h3>appears on</h3>
          {appearsOn.map((a) =>
            renderAlbumBlock(a, isAppearsOpen(a.id), () => setKey(appearsKey(a.id), !isAppearsOpen(a.id)), true)
          )}
        </div>
      )}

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
            queryClient.invalidateQueries({ queryKey: ['artist'] })
            queryClient.invalidateQueries({ queryKey: ['album'] })
            queryClient.invalidateQueries({ queryKey: ['library'] })
            setEditTags(null)
          }}
        />
      )}
    </div>
  )
}
