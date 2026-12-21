/**
 * AppShell - the main layout: sidebar + main pane. Handles routing between
 * library, playlists index, a single playlist detail view, jobs, and download.
 *
 * Routing is now URL-driven via React Router instead of a local `view` state:
 *   /                 -> library
 *   /library          -> library (optional ?artist=&album= filters)
 *   /artist/:name     -> artist page (albums, singles, appears on)
 *   /album/:id        -> library filtered by album
 *   /albums           -> library
 *   /playlists        -> playlists index
 *   /playlist/:name   -> single playlist detail
 *   /jobs             -> jobs
 *   /download         -> download
 */

import { ResizeHandle } from './ui/ResizeHandle'
import { useSidebarWidth } from '@/utils/useSidebarWidth'
import { AlbumsBrowser, ArtistsBrowser } from './LibraryBrowse'
import { useEffect, useState } from 'react'
import { ChevronUp, Menu } from 'lucide-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Routes,
  Route,
  Navigate,
  useNavigate,
  useLocation,
} from 'react-router-dom'
import { api, playlistFileName, type Playlist } from '@/services/api'
import { Sidebar } from './Sidebar'
import { LibraryView } from './LibraryView'
import { PlaylistsView } from './PlaylistsView'
import { PlaylistDetailView } from './PlaylistDetailView'
import { ArtistView } from './ArtistView'
import { AlbumView } from './AlbumView'
import { MatchReviewView } from './MatchReviewView'
import { DuplicateFinderView } from './DuplicateFinderView'
import { ConfigView } from './ConfigView'
import { JobsView } from './JobsView'
import { DownloadView } from './DownloadView'
import { useToast, ToastList } from '@/components/ui/Toast'
import { useConfirm, usePrompt } from '@/components/ui/Dialogs'
import { PlayerProvider } from './PlayerProvider'
import { PlayerBar } from './PlayerBar'
import { QueueDrawer } from './QueueDrawer'
import { Icon } from './ui/Icon'
import { usePlayerBarHidden } from '@/utils/usePlayerBarHidden'
import { usePlayerStore } from '@/store/usePlayerStore'
import { APP_NAME, pageTitle, useDocumentMeta } from '@/utils/useDocumentMeta'
import { useRefreshAfterJobs } from '@/utils/useRefreshAfterJobs'

interface AppShellProps {
  className?: string
}

const SHELL_TITLES: Record<string, string> = {
  '/albums': 'albums',
  '/artists': 'artists',
  '/playlists': 'playlists',
  '/duplicates': 'duplicates',
  '/config': 'config',
  '/jobs': 'jobs',
  '/download': 'download',
}

/** "<view> · tapedeck" for the simple routes; null where the page sets its own. */
export function shellPageTitle(pathname: string): string | null {
  const path = pathname.replace(/\/+$/, '') || '/'
  if (/^\/playlist\/[^/]+\/match-review$/.test(path)) return pageTitle('match review')
  const name = SHELL_TITLES[path]
  return name ? pageTitle(name) : null
}

export function AppShell({ className }: AppShellProps) {
  const navigate = useNavigate()
  const location = useLocation()
  const queryClient = useQueryClient()
  useRefreshAfterJobs()

  // Tab title for the pages that don't set their own (library, album, artist
  // and playlist pages do: they know the name and the cover).
  useDocumentMeta({ title: shellPageTitle(location.pathname) })
  const sidebarWidth = useSidebarWidth()
  // phones: the sidebar slides over the page; any navigation closes it
  const [menuOpen, setMenuOpen] = useState(false)
  useEffect(() => setMenuOpen(false), [location.key])
  useEffect(() => {
    if (!menuOpen) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [menuOpen])

  const { data } = useQuery({
    queryKey: ['playlists'],
    queryFn: api.listPlaylists,
  })

  const playlists: Playlist[] = data?.playlists ?? []

  const { show, error, toasts, dismiss } = useToast()
  const { confirm, ConfirmDialog } = useConfirm()
  const { prompt, PromptDialog } = usePrompt()

  // --- queue drawer ---
  const [queueDrawerOpen, setQueueDrawerOpen] = useState(false)
  const [barHidden, setBarHidden] = usePlayerBarHidden()
  const hasTrack = usePlayerStore((s) => s.track != null)

  const handleCreatePlaylist = async (name: string) => {
    try {
      await api.createPlaylist(name)
      // the sidebar + playlists page read this query; without it the new
      // playlist doesn't show up until some other refetch
      await queryClient.invalidateQueries({ queryKey: ['playlists'] })
      navigate(`/playlist/${encodeURIComponent(playlistFileName(name))}`)
    } catch (err) {
      error?.(`Failed to create playlist: ${err}`)
    }
  }

  return (
    <PlayerProvider onPlaybackError={(msg) => error?.(msg)}>
        <div className={`shell${menuOpen ? ' menu-open' : ''} ${className ?? ''}`}>
          <header className="phone-bar">
            <button className="btn small secondary" onClick={() => setMenuOpen(true)} aria-label="Open menu" aria-expanded={menuOpen}>
              <Icon as={Menu} size={18} />
            </button>
            <span className="phone-bar-name">{APP_NAME}</span>
          </header>
          {menuOpen && <div className="phone-backdrop" onClick={() => setMenuOpen(false)} />}
          <ResizeHandle
            axis="x"
            className="sidebar-handle"
            label="Resize sidebar"
            getSize={(el) => el.parentElement!.querySelector<HTMLElement>('.sidebar')!.offsetWidth}
            onSize={sidebarWidth.resize}
            onReset={sidebarWidth.reset}
          />
          <Sidebar
            playlists={playlists}
            onCreatePlaylist={handleCreatePlaylist}
            showToast={show}
            toastError={error}
            confirm={confirm}
            prompt={prompt}
          />
          <div className="main-pane">
            <Routes>
              <Route path="/" element={<Navigate to="/library" replace />} />
              <Route
                path="/library"
                element={
                  <LibraryView
                    showToast={show}
                    toastError={error}
                    confirm={confirm}
                    prompt={prompt}
                  />
                }
              />
              <Route
                path="/artist/:name"
                element={<ArtistView showToast={show} toastError={error} prompt={prompt} />}
              />
              <Route
                path="/album/:id"
                element={<AlbumView showToast={show} toastError={error} prompt={prompt} />}
              />
              <Route path="/albums" element={<AlbumsBrowser />} />
              <Route path="/artists" element={<ArtistsBrowser />} />
              <Route
                path="/playlists"
                element={
                  <PlaylistsView
                    onSelectPlaylist={(name) => navigate(`/playlist/${encodeURIComponent(name)}`)}
                    showToast={show}
                    toastError={error}
                    confirm={confirm}
                  />
                }
              />
              <Route path="/playlist/:name" element={<PlaylistDetailView />} />
              <Route
                path="/playlist/:name/match-review"
                element={
                  <MatchReviewView
                    showToast={show}
                    toastError={error}
                  />
                }
              />
              <Route
                path="/duplicates"
                element={
                  <DuplicateFinderView
                    showToast={show}
                    toastError={error}
                  />
                }
              />
              <Route
                path="/config"
                element={
                  <ConfigView
                    showToast={show}
                    toastError={error}
                  />
                }
              />
              <Route
                path="/jobs"
                element={
                  <JobsView
                    onRefresh={() => navigate('/library')}
                    showToast={show}
                    toastError={error}
                  />
                }
              />
              <Route
                path="/download"
                element={
                  <DownloadView
                    onBack={() => navigate('/library')}
                    showToast={show}
                    toastError={error}
                  />
                }
              />
            </Routes>
          </div>

          <ToastList toasts={toasts} dismiss={dismiss} />
          <ConfirmDialog
            open={false}
            onOpenChange={() => {}}
            title=""
            message=""
            onConfirm={() => {}}
          />
          <PromptDialog
            open={false}
            onOpenChange={() => {}}
            title=""
            onSubmit={() => {}}
          />

          {/* Persistent bottom player bar (height: --player-bar-h) */}
          {!barHidden && (
            <PlayerBar onOpenQueue={() => setQueueDrawerOpen(true)} onHide={() => setBarHidden(true)} />
          )}
          {barHidden && hasTrack && (
            <button
              className="btn small player-show-tab"
              onClick={() => setBarHidden(false)}
              title="show player (Alt+P)"
            >
              <Icon as={ChevronUp} size={14} />
              player
            </button>
          )}
          {queueDrawerOpen && (
            <QueueDrawer open={queueDrawerOpen} onOpenChange={setQueueDrawerOpen} />
          )}
        </div>
    </PlayerProvider>
  )
}
