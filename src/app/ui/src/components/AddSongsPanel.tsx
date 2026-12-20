/**
 * AddSongsPanel - Radix Dialog for adding selected songs to one or more playlists.
 * A more discoverable alternative to the context menu "Add to playlist" submenu.
 */

import { useCallback, useEffect, useState } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { api, playlistDisplayName, playlistFileName, type Playlist } from '@/services/api'
import { ListMusic as PlaylistIcon, Plus, Check } from 'lucide-react'
import { type ToastShowOptions } from '@/components/ui/Toast'

const Dialog = DialogPrimitive.Root
const DialogContent = DialogPrimitive.Content
const DialogTitle = DialogPrimitive.Title
const DialogDescription = DialogPrimitive.Description

interface AddSongsPanelProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  tracks: { path: string; artist: string; title: string }[]
  showToast?: (message: string, opts?: ToastShowOptions) => string
  toastError?: (message: string, duration?: number) => string
  onComplete?: () => void
}

export function AddSongsPanel({
  open,
  onOpenChange,
  tracks,
  showToast,
  onComplete,
}: AddSongsPanelProps) {
  const [playlists, setPlaylists] = useState<Playlist[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [newPlaylistName, setNewPlaylistName] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  // (Re)load playlists whenever the dialog opens; reset form state on close.
  useEffect(() => {
    if (!open) {
      setSelected(new Set())
      setNewPlaylistName('')
      setError(null)
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    api.listPlaylists()
      .then(({ playlists: pls }) => {
        setPlaylists(pls)
        setLoading(false)
      })
      .catch(() => {
        setLoading(false)
      })
  }, [open])

  const togglePlaylist = (name: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })
  }

  const handleAdd = useCallback(async () => {
    const names = Array.from(selected)
    const newName = newPlaylistName.trim()
    if (names.length === 0 && !newName) {
      setError('Select a playlist or enter a new playlist name.')
      return
    }

    const paths = tracks.map((t) => t.path).filter(Boolean)
    if (paths.length === 0) return

    setSaving(true)
    setError(null)

    try {
      // Add to all selected existing playlists.
      await Promise.all(names.map((name) =>
        api.applyOps(name, [{ op: 'add', paths }])
      ))

      // Create and add to a new playlist.
      if (newName) {
        await api.createPlaylist(newName)
        await api.applyOps(playlistFileName(newName), [{ op: 'add', paths }])
      }

      showToast?.(`Added ${paths.length} track(s)`, { type: 'success' })
      onOpenChange(false)
      onComplete?.()
    } catch (err) {
      setError(String(err))
    } finally {
      setSaving(false)
    }
  }, [tracks, selected, newPlaylistName, showToast, onOpenChange, onComplete])

  if (!open) return null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        style={{
          background: 'var(--container-dark)',
          border: '3px solid var(--outline)',
          borderRadius: '6px',
          padding: 16,
          color: 'var(--text-light)',
          minWidth: 360,
          maxWidth: 520,
          maxHeight: '85vh',
          overflowY: 'auto',
          boxShadow: '5px 5px 0 var(--accent-dark)',
        }}
      >
        <div>
          <DialogTitle>Add to playlist</DialogTitle>
          <DialogDescription>
            {tracks.length} track{tracks.length !== 1 ? 's' : ''} selected
          </DialogDescription>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 10 }}>
          {/* Create new playlist */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <label style={{ fontSize: 12, color: 'var(--outline-soft)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
              Create new playlist
            </label>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                className="dialog-input"
                value={newPlaylistName}
                onChange={(e) => setNewPlaylistName(e.target.value)}
                placeholder="Playlist name"
                autoFocus
              />
              <button
                className="btn small secondary"
                onClick={() => setNewPlaylistName('')}
                disabled={!newPlaylistName.trim() || saving}
              >
                <Plus size={14} strokeWidth={2} />{' '}
                Create
              </button>
            </div>
          </div>

          {/* Existing playlists */}
          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
              <span style={{ fontSize: 12, color: 'var(--outline-soft)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                Existing playlists
              </span>
              {selected.size > 0 && (
                <span style={{ fontSize: 11, color: 'var(--outline)' }}>{selected.size} selected</span>
              )}
            </div>
            {loading ? (
              <div style={{ color: 'var(--outline-soft)', fontSize: 11, padding: 8 }}>Loading playlists…</div>
            ) : playlists.length === 0 ? (
              <div style={{ color: 'var(--outline-soft)', fontSize: 11, padding: 8 }}>No playlists yet.</div>
            ) : (
              <div style={{ maxHeight: 260, overflowY: 'auto', border: '1px solid var(--outline)', borderRadius: 4, padding: 4 }}>
                {playlists.map((pl) => (
                  <button
                    key={pl.name}
                    type="button"
                    onClick={() => togglePlaylist(pl.name)}
                    disabled={saving}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '6px 8px',
                      border: 'none',
                      background: selected.has(pl.name) ? 'var(--accent-dark)' : 'transparent',
                      color: selected.has(pl.name) ? '#fff' : 'var(--text-light)',
                      cursor: 'pointer',
                      fontSize: 13,
                      borderRadius: 4,
                      width: '100%',
                      textAlign: 'left',
                    }}
                  >
                    <PlaylistIcon size={14} strokeWidth={2} />
                    {playlistDisplayName(pl.name)}
                    {selected.has(pl.name) && <Check size={14} strokeWidth={2} />}
                  </button>
                ))}
              </div>
            )}
          </div>

          {error && (
            <div style={{ color: '#b89bb8', fontSize: 11, marginBottom: 8 }}>{error}</div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
            <button
              type="button"
              className="btn secondary"
              onClick={() => onOpenChange(false)}
              disabled={saving}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn"
              onClick={handleAdd}
              disabled={saving}
            >
              {saving ? 'Adding…' : 'Add to playlist(s)'}
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
