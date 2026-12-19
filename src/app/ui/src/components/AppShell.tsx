/**
 * AppShell - the main layout: sidebar + main pane. Handles routing between
 * library, playlists index, a single playlist detail view, jobs, and download.
 *
 * Routing is now URL-driven via React Router instead of a local `view` state:
 *   /                 -> library
 *   /library          -> library (optional ?artist=&album= filters)
 *   /artist/:name     -> library filtered by artist
 *   /album/:id        -> library filtered by album
 *   /albums           -> library
 *   /playlists        -> playlists index
 *   /playlist/:name   -> single playlist detail
 *   /jobs             -> jobs
 *   /download         -> download
 */

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
  useNavigate,
} from 'react-router-dom'
import { api, type Playlist } from '@/services/api'
import { Sidebar } from './Sidebar'
import { LibraryView } from './LibraryView'
import { PlaylistsView } from './PlaylistsView'
import { PlaylistDetailView } from './PlaylistDetailView'
import { MatchReviewView } from './MatchReviewView'
import { DuplicateFinderView } from './DuplicateFinderView'
import { JobsView } from './JobsView'
import { DownloadView } from './DownloadView'
import { useToast, ToastList } from '@/components/ui/Toast'
import { useConfirm, usePrompt } from '@/components/ui/Dialogs'
import { PlayerProvider } from './PlayerProvider'
import { PlayerBar } from './PlayerBar'
import { QueueDrawer } from './QueueDrawer'

interface AppShellProps {
  className?: string
}

export function AppShell({ className }: AppShellProps) {
  const [renamePlaylist, setRenamePlaylist] = useState<string | null>(null)
  const [queueOpen, setQueueOpen] = useState(false)

  const navigate = useNavigate()

  const { data } = useQuery({
    queryKey: ['playlists'],
    queryFn: api.listPlaylists,
  })

  const playlists: Playlist[] = data?.playlists ?? []

  const { show, success, error, toasts, dismiss } = useToast()
  const { confirm, ConfirmDialog } = useConfirm()
  const { prompt, PromptDialog } = usePrompt()

  // --- queue drawer ---
  const [queueDrawerOpen, setQueueDrawerOpen] = useState(false)

  const handleGoToArtist = (artist: string) => {
    if (!artist) return
    navigate(`/artist/${encodeURIComponent(artist)}`)
  }

  const handleGoToAlbum = (_artist: string, album: string) => {
    if (!album) return
    navigate(`/library?album=${encodeURIComponent(album)}`)
  }

  const handleCreatePlaylist = async (name: string) => {
    try {
      await api.createPlaylist(name)
      navigate(`/playlist/${encodeURIComponent(name)}`)
      setRenamePlaylist(name)
    } catch (err) {
      error?.(`Failed to create playlist: ${err}`)
    }
  }

  return (
    <PlayerProvider>
      <BrowserRouter>
        <div className={`shell ${className ?? ''}`}>
          <Sidebar
            playlists={playlists}
            onCreatePlaylist={handleCreatePlaylist}
            showToast={show}
            toastError={error}
            confirm={confirm}
            prompt={prompt}
            navigateToArtist={handleGoToArtist}
            navigateToAlbum={handleGoToAlbum}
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
              <Route path="/artist/:name" element={<LibraryView />} />
              <Route path="/album/:id" element={<LibraryView />} />
              <Route path="/albums" element={<LibraryView />} />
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
                    toastError={toastErr}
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
          <ConfirmDialog />
          <PromptDialog />

          {/* Persistent bottom player bar (72px) */}
          <PlayerBar onOpenQueue={() => setQueueDrawerOpen(true)} />
          {queueDrawerOpen && (
            <QueueDrawer open={queueDrawerOpen} onOpenChange={setQueueDrawerOpen} />
          )}
        </div>
      </BrowserRouter>
    </PlayerProvider>
  )
}
