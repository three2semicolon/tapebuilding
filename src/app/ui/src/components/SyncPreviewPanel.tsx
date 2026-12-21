/**
 * SyncPreviewPanel - shows what the next sync would do per playlist,
 * with per-playlist actions (sync/merge, detach) and a health check
 * (playlist track_count vs Spotify rows fetched).
 *
 * Backend: GET /api/sync/preview returns playlists with drops/adds counts
 * and details. Per-playlist actions call refresh/detach/reattach endpoints.
 */

import { useCallback, useEffect, useState } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { api, playlistDisplayName, type SyncPreview } from '@/services/api'
import { Icon } from './ui/Icon'
import { RefreshCw, Trash2, Link, AlertCircle, CheckCircle, Loader2 } from 'lucide-react'

const Dialog = DialogPrimitive.Root
const DialogPortal = DialogPrimitive.Portal
const DialogOverlay = DialogPrimitive.Overlay
const DialogContent = DialogPrimitive.Content
const DialogTitle = DialogPrimitive.Title
const DialogDescription = DialogPrimitive.Description

interface SyncPreviewPanelProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  showToast?: (message: string, opts?: { type?: string; duration?: number }) => string
  onSyncComplete?: () => void
}

export function SyncPreviewPanel({
  open,
  onOpenChange,
  showToast,
  onSyncComplete,
}: SyncPreviewPanelProps) {
  const [previews, setPreviews] = useState<SyncPreview[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<Set<string>>(new Set())

  const loadPreview = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await api.syncPreview()
      setPreviews(data.playlists)
    } catch (err) {
      setError(String(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (open) loadPreview()
  }, [open, loadPreview])

  const handleRefresh = async (name: string) => {
    setBusy((prev) => new Set([...prev, name]))
    try {
      await api.refreshPlaylist(name)
      showToast?.(`Refreshed "${playlistDisplayName(name)}"`, { type: 'success' })
      await loadPreview()
      onSyncComplete?.()
    } catch (err) {
      showToast?.(`Failed to refresh "${name}": ${err}`, { type: 'error' })
    } finally {
      setBusy((prev) => {
        const next = new Set(prev)
        next.delete(name)
        return next
      })
    }
  }

  const handleDetach = async (name: string) => {
    setBusy((prev) => new Set([...prev, name]))
    try {
      await api.detachPlaylist(name)
      showToast?.(`Detached "${name}"`, { type: 'success' })
      await loadPreview()
      onSyncComplete?.()
    } catch (err) {
      showToast?.(`Failed to detach "${name}": ${err}`, { type: 'error' })
    } finally {
      setBusy((prev) => {
        const next = new Set(prev)
        next.delete(name)
        return next
      })
    }
  }

  const handleSyncAll = async () => {
    setLoading(true)
    try {
      await api.syncPlaylists()
      showToast?.('Sync started for all playlists', { type: 'success' })
      await loadPreview()
      onSyncComplete?.()
    } catch (err) {
      showToast?.(`Sync failed: ${err}`, { type: 'error' })
    } finally {
      setLoading(false)
    }
  }

  const healthStatus = (p: SyncPreview) => {
    if (p.track_count === p.spotify_count) return 'ok'
    return 'mismatch'
  }

  if (!open) return null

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
          width: 'min(700px, 92vw)',
          background: 'var(--container-dark)',
          border: '3px solid var(--outline)',
          borderRadius: '6px',
          padding: 0,
          color: 'var(--text-light)',
          maxHeight: '85vh',
          display: 'flex',
          flexDirection: 'column',
          boxShadow: '5px 5px 0 var(--accent-dark)',
        }}
      >
        <div style={{ padding: 16, borderBottom: '2px solid var(--outline)' }}>
          <DialogTitle>Sync preview</DialogTitle>
          <DialogDescription>
            What the next sync would change, computed from cached Spotify exports (no network).
          </DialogDescription>
        </div>

        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: 12,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          {loading && (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, padding: 20 }}>
              <Loader2 size={20} style={{ animation: 'spin 1s linear infinite' }} />
              <div style={{ fontSize: 12, color: 'var(--outline-soft)' }}>Loading sync preview…</div>
            </div>
          )}

          {error && (
            <div
              style={{
                background: 'var(--accent-dark)',
                border: '2px solid var(--text-dark)',
                borderRadius: 4,
                padding: 10,
                color: '#b89bb8',
                fontSize: 12,
              }}
            >
              {error}
            </div>
          )}

          {previews && previews.length === 0 && (
            <div style={{ textAlign: 'center', padding: 30, color: 'var(--outline-soft)', fontSize: 13 }}>
              No synced playlists found.
            </div>
          )}

          {previews &&
            previews.map((p) => {
              const status = healthStatus(p)
              const isBusy = busy.has(p.name)
              const sourceLabel = p.source_id.split(':')[0]
              return (
                <div
                  key={p.name}
                  style={{
                    background: 'var(--container)',
                    border: `2px solid ${status === 'mismatch' ? 'var(--text-dark)' : 'var(--outline-soft)'}`,
                    borderRadius: 4,
                    padding: 10,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {playlistDisplayName(p.name)}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10, color: 'var(--outline-soft)', marginTop: 2 }}>
                        <span style={{ textTransform: 'uppercase', letterSpacing: '0.05em' }}>{sourceLabel}</span>
                        <span>:</span>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.source_id.split(':').slice(1).join(':')}</span>
                        {p.edited && (
                          <span style={{ background: 'var(--container-dark)', border: '1px solid var(--outline-soft)', borderRadius: 3, padding: '1px 5px', fontSize: 9, color: 'var(--outline-soft)' }}>
                            edited
                          </span>
                        )}
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--outline-soft)' }}>
                      {status === 'ok' ? (
                        <>
                          <Icon as={CheckCircle} size={12} style={{ color: '#6f9a5f' }} />
                          <span>track count matches</span>
                        </>
                      ) : (
                        <>
                          <Icon as={AlertCircle} size={12} style={{ color: '#c3a35a' }} />
                          <span>{p.track_count} vs {p.spotify_count} on Spotify</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    {p.drops > 0 && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 10, color: '#c3a35a', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                          Would drop ({p.drops})
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--text-light)', maxHeight: 60, overflowY: 'auto', fontFamily: 'monospace' }}>
                          {p.drop_details.map((d, i) => (
                            <div key={i} style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {d.artist} — {d.title}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    {p.adds > 0 && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 10, color: '#6f9a5f', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                          Would add ({p.adds})
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--text-light)', maxHeight: 60, overflowY: 'auto', fontFamily: 'monospace' }}>
                          {p.add_details.map((d, i) => (
                            <div key={i} style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {d.artist} — {d.title}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    {p.drops === 0 && p.adds === 0 && (
                      <div style={{ fontSize: 11, color: 'var(--outline-soft)', padding: 8, textAlign: 'center' }}>
                        No changes needed
                      </div>
                    )}
                  </div>

                  <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                    {p.drops > 0 || p.adds > 0 ? (
                      <button
                        className="btn small secondary"
                        onClick={() => handleRefresh(p.name)}
                        disabled={isBusy || loading}
                        title="Refresh from Spotify (merge local additions)"
                      >
                        {isBusy ? <Loader2 size={12} style={{ animation: 'spin 1s linear infinite' }} /> : <RefreshCw size={12} />}
                        sync
                      </button>
                    ) : (
                      <button
                        className="btn small secondary"
                        disabled
                        title="No changes to sync"
                        style={{ opacity: 0.5 }}
                      >
                        <Icon as={Link} size={12} />
                        synced
                      </button>
                    )}
                    <button
                      className="btn small secondary"
                      onClick={() => handleDetach(p.name)}
                      disabled={isBusy || loading}
                      title="Detach from Spotify (keep as local playlist)"
                    >
                      {isBusy ? <Loader2 size={12} style={{ animation: 'spin 1s linear infinite' }} /> : <Trash2 size={12} />}
                      detach
                    </button>
                  </div>
                </div>
              )
            })}
        </div>

        <div style={{ padding: 12, borderTop: '2px solid var(--outline)', display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button
            className="btn secondary"
            onClick={() => onOpenChange(false)}
            disabled={loading}
          >
            Close
          </button>
          <button
            className="btn"
            onClick={handleSyncAll}
            disabled={loading || !previews || previews.length === 0}
          >
            {loading ? <Loader2 size={14} style={{ animation: 'spin 1s linear infinite' }} /> : <RefreshCw size={14} />}
            Sync all playlists
          </button>
        </div>
      </DialogContent>
      </DialogPortal>
    </Dialog>
  )
}
