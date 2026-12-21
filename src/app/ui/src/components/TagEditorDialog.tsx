/**
 * TagEditorDialog - Radix Dialog for editing a single track's tags
 * (artist, album, title) via PATCH /api/library/file.
 */

import { useCallback, useState } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { api } from '@/services/api'

const Dialog = DialogPrimitive.Root
const DialogPortal = DialogPrimitive.Portal
const DialogOverlay = DialogPrimitive.Overlay
const DialogContent = DialogPrimitive.Content
const DialogTitle = DialogPrimitive.Title
const DialogDescription = DialogPrimitive.Description

interface TagEditorDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  path: string
  artist: string
  album: string
  title: string
  onSave?: () => void
}

export function TagEditorDialog({
  open,
  onOpenChange,
  path,
  artist: initialArtist,
  album: initialAlbum,
  title: initialTitle,
  onSave,
}: TagEditorDialogProps) {
  const [artist, setArtist] = useState(initialArtist)
  const [album, setAlbum] = useState(initialAlbum)
  const [title, setTitle] = useState(initialTitle)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSave = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault()
      const fields: Record<string, string> = {}
      if (artist !== initialArtist) fields.artist = artist
      if (album !== initialAlbum) fields.album = album
      if (title !== initialTitle) fields.title = title

      if (Object.keys(fields).length === 0) {
        onOpenChange(false)
        return
      }

      setSaving(true)
      setError(null)
      try {
        await api.patchLibraryFile(path, fields)
        onSave?.()
        onOpenChange(false)
      } catch (err) {
        setError(String(err))
      } finally {
        setSaving(false)
      }
    },
    [path, artist, album, title, initialArtist, initialAlbum, initialTitle, onOpenChange, onSave]
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPortal>
      <DialogOverlay style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 300 }} />
      <DialogContent
        style={{
          position: 'fixed',
          top: '50%',
          left: '50%',
          transform: 'translate(-50%, -50%)',
          zIndex: 301,
          width: 'min(520px, 92vw)',
          maxHeight: '90vh',
          overflowY: 'auto',
          overflowWrap: 'anywhere',
          background: 'var(--container-dark)',
          border: '3px solid var(--outline)',
          borderRadius: '6px',
          padding: 16,
          color: 'var(--text-light)',
          boxShadow: '5px 5px 0 var(--accent-dark)',
        }}
      >
        <div>
          <DialogTitle>Edit tags</DialogTitle>
          <DialogDescription>{path}</DialogDescription>
        </div>
        <form
          onSubmit={handleSave}
          style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 10 }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label>Artist</label>
            <input value={artist} onChange={(e) => setArtist(e.target.value)} autoFocus />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label>Album</label>
            <input value={album} onChange={(e) => setAlbum(e.target.value)} />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label>Title</label>
            <input value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          {error && (
            <div style={{ color: '#b89bb8', fontSize: 11, marginBottom: 8 }}>{error}</div>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
            <button
              type="button"
              className="btn secondary"
              onClick={() => onOpenChange(false)}
              disabled={saving}
            >
              Cancel
            </button>
            <button type="submit" className="btn" disabled={saving}>
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      </DialogContent>
      </DialogPortal>
    </Dialog>
  )
}
