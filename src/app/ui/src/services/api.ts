/**
 * API client for the tapedeck FastAPI backend.
 * All functions return parsed JSON or throw on non-ok responses.
 */

const API_BASE = ''

async function request(
  path: string,
  init?: RequestInit,
): Promise<unknown> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { 'Content-Type': 'application/json', ...init?.headers },
    ...init,
  })
  if (!res.ok) {
    let detail: string | undefined
    try {
      const body = await res.json()
      detail = typeof body === 'object' && body !== null && 'error' in body
        ? String(body.error)
        : undefined
    } catch { /* ignore parse errors */ }
    throw new Error(detail || `API error ${res.status} for ${path}`)
  }
  if (res.status === 204) return null
  return res.json()
}

/** Playlists are files; the API names them with an .m3u8 extension. */
export function playlistFileName(name: string): string {
  const n = name.trim()
  return /\.m3u8?$/i.test(n) ? n : `${n}.m3u8`
}

/** Display name for a playlist file name (extension stripped). */
export function playlistDisplayName(fileName: string): string {
  return fileName.replace(/\.m3u8?$/i, '')
}

export const api = {
  // ------------------------------------------------- playlists

  listPlaylists: () => request('/api/playlists') as Promise<{
    playlists: Playlist[]
  }>,

  getPlaylist: (name: string, etag?: string) =>
    request(`/api/playlists/${encodeURIComponent(name)}`, {
      headers: etag ? { 'If-Match': etag } : {},
    }) as Promise<PlaylistDetail>,

  createPlaylist: (name: string, entries: PlaylistEntry[] = []) =>
    request('/api/playlists', {
      method: 'POST',
      body: JSON.stringify({ path: playlistFileName(name), entries }),
    }) as Promise<{ ok: true }>,

  renamePlaylist: (name: string, newName: string) =>
    request(`/api/playlists/${encodeURIComponent(name)}`, {
      method: 'PATCH',
      body: JSON.stringify({ new_name: newName }),
    }) as Promise<{ ok: true; name: string }>,

  deletePlaylist: (name: string) =>
    request(`/api/playlists/${encodeURIComponent(name)}`, {
      method: 'DELETE',
    }) as Promise<{ ok: true; history: string }>,

  undoPlaylist: (name: string) =>
    request(`/api/playlists/${encodeURIComponent(name)}/undo`, {
      method: 'POST',
    }) as Promise<{ ok: true; name: string }>,

  applyOps: (
    name: string,
    ops: Op[],
    etag?: string,
  ) =>
    request(`/api/playlists/${encodeURIComponent(name)}/ops`, {
      method: 'POST',
      body: JSON.stringify({ etag, ops }),
    }) as Promise<{ etag: string; ops: OpResult[] }>,

  relinkPlaylist: (name: string) =>
    request(`/api/playlists/${encodeURIComponent(name)}/relink`, {
      method: 'POST',
    }) as Promise<{ relocated: any[]; ambiguous: any[]; missing: any[] }>,

  detachPlaylist: (name: string) =>
    request(`/api/playlists/${encodeURIComponent(name)}/detach`, {
      method: 'POST',
    }) as Promise<{ ok: true; kind: string; source_id: string }>,

  reattachPlaylist: (name: string, mode: 'merge' | 'replace') =>
    request(`/api/playlists/${encodeURIComponent(name)}/reattach`, {
      method: 'POST',
      body: JSON.stringify({ mode }),
    }) as Promise<{
      ok: true; kind: string; source_id: string; mode: string;
      new_on_spotify: number; local_kept: number; removed_locally: number;
    }>,

  refreshPlaylist: (name: string) =>
    request(`/api/playlists/${encodeURIComponent(name)}/refresh`, {
      method: 'POST',
    }) as Promise<{ ok: true; kind: string; source_id: string; result: any }>,

  rebuildPlaylist: (name: string) =>
    request(`/api/playlists/${encodeURIComponent(name)}/rebuild`, {
      method: 'POST',
    }) as Promise<{ ok: true; kind: string; source_id: string; result: any }>,

  // ------------------------------------------------- sync

  syncPreview: () => request('/api/sync/preview') as Promise<{
    playlists: SyncPreview[]
  }>,

  syncPlaylists: () =>
    request('/api/playlists/sync', { method: 'POST' }) as Promise<{ id: string }>,

  // ------------------------------------------------- jobs

  listJobs: () => request('/api/jobs') as Promise<{ jobs: Job[] }>,

  getJob: (jobId: string) =>
    request(`/api/jobs/${encodeURIComponent(jobId)}`) as Promise<Job>,

  deleteJob: (jobId: string) =>
    request(`/api/jobs/${encodeURIComponent(jobId)}`, {
      method: 'DELETE',
    }) as Promise<{ ok: true }>,

  createJob: (
    jobType: string,
    target: string,
    organize?: string,
    rebuildDb?: string,
  ) => {
    const qs = new URLSearchParams()
    qs.set('job_type', jobType)
    qs.set('target', target)
    if (organize) qs.set('organize', organize)
    if (rebuildDb) qs.set('rebuild_db', rebuildDb)
    return request(`/api/jobs?${qs}`, {
      method: 'POST',
    }) as Promise<{ id: string }>
  },

  // ------------------------------------------------- links

  addLink: (url: string, path: string, artist?: string, title?: string) =>
    request('/api/links', {
      method: 'POST',
      body: JSON.stringify({ url, path, artist: artist || '', title: title || '' }),
    }) as Promise<{ ok: true; path: string }>,

  addRejectLink: (url: string, path: string) =>
    request('/api/links/reject', {
      method: 'POST',
      body: JSON.stringify({ url, path }),
    }) as Promise<{ ok: true; key: string }>,

  addNoneLink: (url: string) =>
    request('/api/links/none', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }) as Promise<{ ok: true }>,

  matchReview: (name: string) =>
    request(`/api/playlists/${encodeURIComponent(name)}/match-review`) as Promise<{
      flagged: Array<{
        id: number
        track_id: string
        artist: string
        title: string
        album: string
        length: number
        path: string | null
        rel: string
        exists: boolean
        local: boolean
        tier: number
        matched_path: string | null
        matched_artist: string | null
        matched_title: string | null
      }>
    }>,

  // ------------------------------------------------- plays

  logPlay: (path: string, durationPlayed: number, completed: boolean) =>
    request('/api/plays', {
      method: 'POST',
      body: JSON.stringify({ path, duration_played: durationPlayed, completed }),
    }) as Promise<{ ok: true }>,

  playsStats: () =>
    request('/api/plays/stats') as Promise<{
      total_plays: number
      completed_plays: number
      by_path: Record<string, number>
      by_completed: Record<string, number>
    }>,

  // ------------------------------------------------- folders

  getFolders: () =>
    request('/api/folders') as Promise<{
      folders: FolderNode[]
    }>,

  saveFolders: (folders: FolderNode[], etag?: string) =>
    request('/api/folders', {
      method: 'PUT',
      headers: etag ? { 'If-Match': etag } : {},
      body: JSON.stringify({ folders }),
    }) as Promise<{ ok: true; etag: string }>,

  // ------------------------------------------------- library

  getLibrary: (params?: LibraryParams) => {
    const qs = new URLSearchParams()
    if (params?.q) qs.set('q', params.q)
    if (params?.artist) qs.set('artist', params.artist)
    if (params?.album) qs.set('album', params.album)
    if (params?.playlist) qs.set('playlist', params.playlist)
    if (params?.year) qs.set('year', params.year)
    if (params?.qa) qs.set('qa', params.qa)
    if (params?.minPlaylists !== undefined) qs.set('min_playlists', String(params.minPlaylists))
    if (params?.sort) qs.set('sort', params.sort)
    if (params?.dir) qs.set('dir', params.dir)
    if (params?.offset !== undefined) qs.set('offset', String(params.offset))
    if (params?.limit !== undefined) qs.set('limit', String(params.limit))
    return request(`/api/library?${qs}`) as Promise<LibraryResult>
  },

  libraryStatus: () => request('/api/library/status') as Promise<LibraryStatus>,

  rescanLibrary: () => request('/api/library/rescan', { method: 'POST' }) as Promise<{ scanning: boolean }>,

  patchLibraryFile: (path: string, fields: Record<string, string>) => {
    const qs = new URLSearchParams()
    qs.set('path', path)
    return request(`/api/library/file?${qs}`, {
      method: 'PATCH',
      body: JSON.stringify(fields),
    }) as Promise<{ ok: boolean; changed: string[] }>
  },

  getAlbums: () => request('/api/albums') as Promise<{ albums: Album[] }>,

  getArtists: () => request('/api/artists') as Promise<{ artists: Artist[] }>,

  getAlbum: (id: string) =>
    request(`/api/albums/${encodeURIComponent(id)}`) as Promise<AlbumDetail>,

  /** One artist's page. The name is encoded as one segment; the backend route is `{name:path}`. */
  getArtist: (name: string) =>
    request(`/api/artists/${encodeURIComponent(name)}`) as Promise<ArtistPage>,

  getDuplicates: () =>
    request('/api/library/duplicates') as Promise<{
      groups: DuplicateGroup[]
    }>,

  /** Keep one copy: quarantine `remove` to duplicates/ and re-point playlists/links at `keep`. */
  resolveDuplicates: (keep: string, remove: string[]) =>
    request('/api/library/duplicates/resolve', {
      method: 'POST',
      body: JSON.stringify({ keep, remove }),
    }) as Promise<DuplicateResolveResult>,

  /** Put back the files from one resolveDuplicates run. */
  undoDuplicates: (run: string) =>
    request('/api/library/duplicates/undo', {
      method: 'POST',
      body: JSON.stringify({ run }),
    }) as Promise<{ ok: boolean; run: string; reverted: number; blocked: number }>,

  // ------------------------------------------------- tracks / membership

  trackPlaylists: (path: string) =>
    request(`/api/tracks/${encodeURIComponent(path)}/playlists`) as Promise<{ playlists: string[] }>,

  tracksPlaylists: (paths: string[]) =>
    request('/api/tracks/playlists', {
      method: 'POST',
      body: JSON.stringify({ paths }),
    }) as Promise<{ playlists: Record<string, string[]> }>,

  // ------------------------------------------------- config / health

  config: () => request('/api/config') as Promise<Config>,

  health: () => request('/api/health') as Promise<{
    ok: boolean; crate: string; playlists: string | null; problems: string[];
    sync_exclude: SyncExcludeConfig | null; sync_available: boolean;
    beets_db_stale_since: string | null;
  }>,

  // ------------------------------------------------- files

  getFile: (path: string, range?: string) =>
    fetch(`${API_BASE}/files/${encodeURIComponent(path)}`, {
      headers: range ? { Range: range } : {},
    }),

  uploadCover: (name: string, file: File) => {
    const form = new FormData()
    form.append('file', file)
    return request(`/api/playlists/${encodeURIComponent(name)}/cover`, {
      method: 'POST',
      body: form,
    }) as Promise<{ ok: true; cover: string }>
  },
}

// ------------------------------------------------- types

export interface Playlist {
  name: string
  path: string
  kind: 'local' | 'synced' | 'detached'
  source_id: string | null
  cover: string | null
  count: number
  duration: number
  edited: boolean
  last_synced: number
  sync_excluded?: boolean
  sync_exclude_reason?: 'id' | 'name'
  sync_exclude_token?: string
}

export interface SyncExcludeConfig {
  tokens: string[]
  unmatched_tokens: string[]
  source: string
}

export interface Config {
  title: string
  host: string
  port: number
  archive_path: string
  playlists_path: string | null
  crate_root: string
  spotify_sp_dc_set: boolean
  soundcloud_cookies_file_set: boolean
  download_format: string
  download_quality: string
  sync_exclude?: SyncExcludeConfig
}

export interface PlaylistEntry {
  id: number
  track_id: string
  artist: string
  title: string
  album: string
  length: number
  path: string | null
  /** Playlist-relative (../singles/x.mp3). Never use for /files/ or cover URLs. */
  rel: string
  /** Crate-relative, '/'-separated; '' when the file is missing. Use this for /files/ and cover URLs. */
  crate_rel?: string
  /** Album artist from the crate index; absent when the file isn't indexed. */
  albumartist?: string
  exists: boolean
  local: boolean
  extinf: string | null
  track?: number
  disc?: number
  year?: number
  playlists?: string[]
}

export interface PlaylistDetail {
  name: string
  kind: 'local' | 'synced' | 'detached'
  source_id: string | null
  cover: string | null
  etag: string
  edited: boolean
  entries: PlaylistEntry[]
  ghosts: PlaylistEntry[]
  duration: number
}

export interface FolderNode {
  id: string
  name: string
  type: 'folder'
  children: (FolderNode | PlaylistNode)[]
}

export interface PlaylistNode {
  id: string
  name: string
  type: 'playlist'
  playlist: string
}

export interface Op {
  op: 'add' | 'remove' | 'move'
  paths?: string[]
  ids?: number[]
  at?: number
  to?: number
}

export interface OpResult {
  op: string
  added?: number
  removed?: number
  moved?: number
  at?: number
  to?: number
  ids?: number[]
  error?: string
}

export interface SyncPreview {
  name: string
  source_id: string
  edited: boolean
  drops: number
  adds: number
  track_count: number
  spotify_count: number
  drop_details: Array<{ rel: string; artist: string; title: string }>
  add_details: Array<{ rel: string; artist: string; title: string }>
}

export interface Job {
  id: string
  type: string
  state: 'queued' | 'running' | 'ok' | 'error'
  log: string[]
  progress: { current: number; total: number; pct: number }
  result: unknown
  error: string | null
  meta: { target: string; organize: string; rebuild_db?: string }
  created_at: number
  updated_at: number
}

export interface LibraryParams {
  q?: string
  artist?: string
  album?: string
  playlist?: string
  /** "1994", a range "1990-1999" or a decade "1990s" */
  year?: string
  qa?: 'missing-album' | 'missing-albumartist' | 'missing-metadata'
  minPlaylists?: number
  sort?: 'artist' | 'album' | 'title' | 'path' | 'year'
  dir?: 'asc' | 'desc'
  offset?: number
  limit?: number
}

export interface LibraryRow {
  path: string
  crate_rel?: string
  artist: string
  albumartist: string
  album: string
  title: string
  track: number
  disc: number
  year: number
  length: number
  url: string
  playlists?: string[]
}

export interface LibraryResult {
  total: number
  rows: LibraryRow[]
  archive_path: string
  scanning: boolean
  error?: string
}

export interface LibraryStatus {
  state: string
  scanned: number
  read: number
  total: number
  error?: string
}

export interface Album {
  id: string
  name: string
  artist: string
  track_count: number
  /** crate-relative path of a track to pull cover art from */
  cover?: string
  /** earliest year tag on the album's tracks; 0 or absent when untagged */
  year?: number
}

export interface Artist {
  name: string
  track_count: number
  album_count: number
}

/** An album block on an artist page, tracks inline. */
export interface ArtistAlbum {
  id: string
  name: string
  artist: string
  year: number
  track_count: number
  /** crate-relative path of the first track, for /api/library/cover */
  cover: string
  tracks: LibraryRow[]
}

export interface ArtistPage {
  name: string
  /** the artist's own tracks: albums plus singles (not "appears on") */
  track_count: number
  album_count: number
  albums: ArtistAlbum[]
  singles: LibraryRow[]
  appears_on: ArtistAlbum[]
  error?: string
}

export interface AlbumDetail {
  id: string
  name: string
  artist: string
  tracks: LibraryRow[]
}

export interface DuplicateTrack {
  path: string
  crate_rel: string
  artist: string
  title: string
  album: string
  length: number
  track: number
  disc: number
}

export interface DuplicateResolveResult {
  ok: boolean
  run: string
  keep: string
  quarantined: { from: string; to: string }[]
  failed: { path: string; error: string }[]
  playlists_updated: number
  links_updated: number
}

export interface DuplicateGroup {
  key: string
  tracks: DuplicateTrack[]
}