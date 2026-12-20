/**
 * LibraryBrowse - albums / artists browsers plus the tracks|albums|artists
 * tab bar shared with LibraryView. The tab is URL-driven (/library, /albums,
 * /artists) so refresh and back/forward keep the selection.
 */

import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { NavLink, useNavigate } from 'react-router-dom'
import { api, type Album, type Artist } from '@/services/api'
import { albumPath } from './AlbumView'
import { isViewMode, ViewToggle, type ViewMode } from './ui/ViewToggle'
import { useLocalStorageState } from '@/utils/useLocalStorageState'

export function LibraryTabs() {
  const tabs = [
    { to: '/library', label: 'tracks' },
    { to: '/albums', label: 'albums' },
    { to: '/artists', label: 'artists' },
  ]
  return (
    <div className="library-tabs" role="tablist">
      {tabs.map((t) => (
        <NavLink
          key={t.to}
          to={t.to}
          role="tab"
          className={({ isActive }) => `btn small ${isActive ? '' : 'secondary'}`}
        >
          {t.label}
        </NavLink>
      ))}
    </div>
  )
}

/** Small cover for list rows; falls back to a dot when there is none or it fails. */
function AlbumThumb({ album }: { album: Album }) {
  const [failed, setFailed] = useState(false)
  return (
    <div className="cover">
      {album.cover && !failed ? (
        <img
          src={`/api/library/cover?path=${encodeURIComponent(album.cover)}`}
          alt=""
          loading="lazy"
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="cover-placeholder">●</span>
      )}
    </div>
  )
}

function AlbumRow({ album, onClick }: { album: Album; onClick: () => void }) {
  return (
    <div className="browse-row" onClick={onClick}>
      <AlbumThumb album={album} />
      <div className="name" title={album.name}>{album.name || '(no album)'}</div>
      <div className="muted browse-row-artist" title={album.artist}>{album.artist || 'unknown artist'}</div>
      <div className="muted numeric">{album.year || ''}</div>
      <div className="muted numeric">
        {album.track_count} track{album.track_count !== 1 ? 's' : ''}
      </div>
    </div>
  )
}

function AlbumTile({ album, onClick }: { album: Album; onClick: () => void }) {
  const [failed, setFailed] = useState(false)
  return (
    <div className="playlist-card" onClick={onClick}>
      <div className="cover">
        {album.cover && !failed ? (
          <img
            src={`/api/library/cover?path=${encodeURIComponent(album.cover)}`}
            alt="album cover"
            loading="lazy"
            onError={() => setFailed(true)}
          />
        ) : (
          <span className="cover-placeholder">●</span>
        )}
      </div>
      <div className="name" title={album.name}>{album.name || '(no album)'}</div>
      <div className="meta">
        {album.artist || 'unknown artist'}
        {album.year ? ` · ${album.year}` : ''}
        <br />
        {album.track_count} track{album.track_count !== 1 ? 's' : ''}
      </div>
    </div>
  )
}

export function AlbumsBrowser() {
  const navigate = useNavigate()
  const [filter, setFilter] = useState('')
  const [view, setView] = useLocalStorageState<ViewMode>('albumsView', 'grid', isViewMode)
  const { data, isLoading, error } = useQuery({ queryKey: ['albums'], queryFn: api.getAlbums })
  const albums = useMemo(() => {
    const f = filter.trim().toLowerCase()
    const all = data?.albums ?? []
    return f ? all.filter((a) => `${a.name} ${a.artist}`.toLowerCase().includes(f)) : all
  }, [data, filter])

  return (
    <div className="app">
      {isLoading && <div className="loading-bar" />}
      <div className="page-header">
        <h2>library</h2>
        <div className="page-actions">
          <LibraryTabs />
          <input placeholder="filter albums" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <ViewToggle value={view} onChange={setView} />
        </div>
      </div>
      {error ? <div className="muted">failed to load albums: {String(error)}</div> : null}
      <div className={view === 'grid' ? 'playlists-grid' : 'browse-rows'}>
        {albums.map((a) =>
          view === 'grid' ? (
            <AlbumTile key={a.id} album={a} onClick={() => navigate(albumPath(a.artist, a.name))} />
          ) : (
            <AlbumRow key={a.id} album={a} onClick={() => navigate(albumPath(a.artist, a.name))} />
          )
        )}
      </div>
      {!isLoading && albums.length === 0 && (
        <div className="muted" style={{ textAlign: 'center', padding: 24 }}>no albums found.</div>
      )}
    </div>
  )
}

const artistPath = (name: string) => `/artist/${encodeURIComponent(name)}`
const artistCounts = (a: Artist) =>
  `${a.album_count} album${a.album_count !== 1 ? 's' : ''} · ${a.track_count} track${a.track_count !== 1 ? 's' : ''}`

export function ArtistsBrowser() {
  const navigate = useNavigate()
  const [filter, setFilter] = useState('')
  const [view, setView] = useLocalStorageState<ViewMode>('artistsView', 'list', isViewMode)
  const { data, isLoading, error } = useQuery({ queryKey: ['artists'], queryFn: api.getArtists })
  const artists = useMemo(() => {
    const f = filter.trim().toLowerCase()
    const all: Artist[] = data?.artists ?? []
    return f ? all.filter((a) => a.name.toLowerCase().includes(f)) : all
  }, [data, filter])

  return (
    <div className="app">
      {isLoading && <div className="loading-bar" />}
      <div className="page-header">
        <h2>library</h2>
        <div className="page-actions">
          <LibraryTabs />
          <input placeholder="filter artists" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <ViewToggle value={view} onChange={setView} />
        </div>
      </div>
      {error ? <div className="muted">failed to load artists: {String(error)}</div> : null}
      {view === 'list' ? (
        <div className="card">
          {artists.map((a) => (
            <div key={a.name} className="artist-row" onClick={() => navigate(artistPath(a.name))}>
              <span className="artist-name">{a.name}</span>
              <span className="muted">{artistCounts(a)}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="playlists-grid">
          {artists.map((a) => (
            <div key={a.name} className="playlist-card" onClick={() => navigate(artistPath(a.name))}>
              <div className="cover">
                <span className="cover-placeholder">{(a.name.trim()[0] || '?').toUpperCase()}</span>
              </div>
              <div className="name" title={a.name}>{a.name}</div>
              <div className="meta">{artistCounts(a)}</div>
            </div>
          ))}
        </div>
      )}
      {!isLoading && artists.length === 0 && (
        <div className="muted" style={{ textAlign: 'center', padding: 24 }}>no artists found.</div>
      )}
    </div>
  )
}
