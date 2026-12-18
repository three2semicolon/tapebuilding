/**
 * AppShell - the main layout: sidebar + main pane. Handles routing between
 * library, playlists index, a single playlist detail view, jobs, and download.
 */

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, type Playlist } from '@/services/api'
import { Sidebar } from './Sidebar'
import { LibraryView } from './LibraryView'
import { PlaylistsView } from './PlaylistsView'
import { PlaylistDetailView } from './PlaylistDetailView'
import { JobsView } from './JobsView'
import { DownloadView } from './DownloadView'
import { useToast, ToastList } from '@/components/ui/Toast'
import { useConfirm, usePrompt } from '@/components/ui/Dialogs'
import { PlayerProvider } from './PlayerProvider'
import { PlayerBar } from './PlayerBar'
import { QueueDrawer } from './QueueDrawer'

type View = 'library' | 'playlists' | 'detail' | 'jobs' | 'download'

interface AppShellProps {
  className?: string
}

export function AppShell({ className }: AppShellProps) {
  const [view, setView] = useState<View>('library')
  const [selectedPlaylist, setSelectedPlaylist] = useState<string | null>(null)
  const [renamePlaylist, setRenamePlaylist] = useState<string | null>(null)
  const [libraryFilter, setLibraryFilter] = useState<{
    artist?: string
    album?: string
  } | null>(null)

  const { data } = useQuery({
    queryKey: ['playlists'],
    queryFn: api.listPlaylists,
  })

  const playlists: Playlist[] = data?.playlists ?? []

  const { show, success, error, toasts, dismiss } = useToast()
  const { confirm, ConfirmDialog } = useConfirm()
  const { prompt, PromptDialog } = usePrompt()

  // --- queue drawer ---
  const [queueOpen, setQueueOpen] = useState(false)

  const handleGoToArtist = (artist: string) => {
    setLibraryFilter({ artist })
    setView('library')
  }

  const handleGoToAlbum = (_artist: string, album: string) => {
    setLibraryFilter({ album })
    setView('library')
  }

  const handleCreatePlaylist = async (name: string) => {
    try {
      await api.createPlaylist(name)
      setSelectedPlaylist(name)
      setRenamePlaylist(name)
      setView('detail')
    } catch (err) {
      toastError?.(`Failed to create playlist: ${err}`)
    }
  }

  return (
    <PlayerProvider>
      <div className={`shell ${className ?? ''}`}>
        <Sidebar
          view={view}
          playlists={playlists}
          selectedPlaylist={selectedPlaylist}
          onViewChange={(v) => {
            setView(v)
            if (v !== 'detail') {
              setSelectedPlaylist(null)
              setRenamePlaylist(null)
            }
          }}
          onSelectPlaylist={(name) => {
            setSelectedPlaylist(name)
            setView('detail')
          }}
          onCreatePlaylist={handleCreatePlaylist}
          showToast={show}
          toastError={error}
          confirm={confirm}
          prompt={prompt}
        />
        <div className="main-pane">
          {view === 'library' && (
            <LibraryView
              initialFilter={libraryFilter ?? undefined}
              onFilterApplied={() => setLibraryFilter(null)}
              showToast={show}
              toastError={error}
              confirm={confirm}
              prompt={prompt}
            />
          )}
          {view === 'playlists' && (
            <PlaylistsView
              onSelectPlaylist={(name) => {
                setSelectedPlaylist(name)
                setView('detail')
              }}
              showToast={show}
              toastError={error}
              confirm={confirm}
            />
          )}
          {view === 'detail' && selectedPlaylist && (
            <PlaylistDetailView
              name={selectedPlaylist}
              startEditing={renamePlaylist === selectedPlaylist}
              onBack={() => {
                setView('library')
                setSelectedPlaylist(null)
                setLibraryFilter(null)
                setRenamePlaylist(null)
              }}
              onGoToArtist={handleGoToArtist}
              onGoToAlbum={handleGoToAlbum}
              showToast={show}
              toastError={error}
              confirm={confirm}
              prompt={prompt}
            />
          )}
          {view === 'download' && <DownloadView onBack={() => setView('library')} showToast={show} toastError={error} />}
          {view === 'jobs' && <JobsView onRefresh={() => setView('library')} showToast={show} toastError={error} />}
        </div>

        <ToastList toasts={toasts} dismiss={dismiss} />
        <ConfirmDialog />
        <PromptDialog />
      </div>

      {/* Persistent bottom player bar (72px) */}
      <PlayerBar onOpenQueue={() => setQueueOpen(true)} />
      {queueOpen && (
        <QueueDrawer open={queueOpen} onOpenChange={setQueueOpen} />
      )}
    </PlayerProvider>
  )
}
