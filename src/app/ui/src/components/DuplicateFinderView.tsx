/**
 * DuplicateFinderView - review near-duplicate tracks in the crate.
 *
 * Groups tracks that share artist + title + disc number and have lengths
 * within ~2 seconds of each other (lib.tags.find_duplicates). Pick the copy to
 * keep in a group, then "move others to duplicates/": the other copies are
 * quarantined (journaled, undoable from the toast) and local playlists and
 * manual links that pointed at them are re-pointed at the keeper.
 */
import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, type DuplicateGroup } from '@/services/api'

interface DuplicateFinderViewProps {
  showToast?: (message: string, opts?: any) => string
  toastError?: (message: string, duration?: number) => string
}

function fmtLength(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  return `${m}:${s.toString().padStart(2, '0')}`
}

export function DuplicateFinderView({
  showToast,
  toastError,
}: DuplicateFinderViewProps) {
  const navigate = useNavigate()
  const [groups, setGroups] = useState<DuplicateGroup[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  // group key -> path of the track to keep
  const [keepers, setKeepers] = useState<Record<string, string>>({})
  // group keys with a resolve request in flight
  const [busy, setBusy] = useState<Record<string, boolean>>({})

  // `quiet` refreshes the groups without swapping the list for the spinner
  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true)
    setError(null)
    try {
      const data = await api.getDuplicates()
      setGroups(data.groups ?? [])
    } catch (err) {
      setError(String(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const handleBack = () => {
    navigate('/library')
  }

  const handleKeep = (groupKey: string, path: string) => {
    setKeepers((prev) => ({ ...prev, [groupKey]: path }))
  }

  const handleResolve = async (group: DuplicateGroup) => {
    const keeperPath = keepers[group.key]
    const keeper = group.tracks.find((t) => t.path === keeperPath)
    if (!keeper) return
    const others = group.tracks.filter((t) => t.path !== keeperPath)
    setBusy((prev) => ({ ...prev, [group.key]: true }))
    try {
      const res = await api.resolveDuplicates(
        keeper.crate_rel,
        others.map((t) => t.crate_rel)
      )
      if (res.failed.length > 0) {
        toastError?.(`${res.failed.length} copy(ies) couldn't be moved: ${res.failed[0].error}`)
      }
      if (res.quarantined.length > 0) {
        showToast?.(
          `Moved ${res.quarantined.length} cop${res.quarantined.length === 1 ? 'y' : 'ies'} to duplicates/`,
          {
            type: 'success',
            duration: 8000,
            action: {
              label: 'Undo',
              onAction: () => {
                api
                  .undoDuplicates(res.run)
                  .then(() => load(true))
                  .catch((err) => toastError?.(`Undo failed: ${err}`))
              },
            },
          }
        )
      }
      // the group is resolved (or partly so): rescan the groups from the server
      setKeepers((prev) => {
        const next = { ...prev }
        delete next[group.key]
        return next
      })
      await load(true)
    } catch (err) {
      toastError?.(`Couldn't move duplicates: ${err}`)
    } finally {
      setBusy((prev) => ({ ...prev, [group.key]: false }))
    }
  }

  const handleRetry = () => void load()

  if (loading) {
    return (
      <div className="app" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', padding: 40 }}>
        <div style={{ fontSize: 12, color: 'var(--outline-soft)' }}>Scanning for duplicates…</div>
      </div>
    )
  }

  if (error) {
    return (
      <div className="app" style={{ padding: 24, textAlign: 'center' }}>
        <div style={{ fontSize: 14, color: 'var(--text-dark)', marginBottom: 6 }}>Failed to load duplicates</div>
        <div style={{ fontSize: 11, color: 'var(--outline-soft)', marginBottom: 12 }}>{error}</div>
        <button className="btn small secondary" onClick={handleRetry}>
          retry
        </button>
      </div>
    )
  }

  const groupList = groups ?? []
  const totalDupes = groupList.reduce((sum, g) => sum + g.tracks.length, 0)

  return (
    <div className="app">
      <div className="page-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button className="btn small secondary" onClick={handleBack}>
            ← back
          </button>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <h2 style={{ margin: 0, fontSize: 20 }}>Duplicate tracks</h2>
            <div className="muted" style={{ fontSize: 12 }}>
              {groupList.length} group{groupList.length !== 1 ? 's' : ''} ·
              {totalDupes} track{totalDupes !== 1 ? 's' : ''}
            </div>
          </div>
        </div>
      </div>

      <div style={{ padding: 16 }}>
        {groupList.length === 0 && (
          <div className="card" style={{ padding: 32, textAlign: 'center', color: 'var(--outline-soft)', fontSize: 13 }}>
            No near-duplicate tracks found.
          </div>
        )}

        {groupList.map((group) => {
          const keeper = keepers[group.key]
          // Stable order (by path): picking a keeper must not reorder the rows
          // under the cursor.
          const tracks = group.tracks.slice().sort((a, b) => a.path.localeCompare(b.path))
          return (
            <div
              key={group.key}
              style={{
                background: 'var(--container)',
                border: '2px solid var(--outline)',
                borderRadius: 6,
                marginBottom: 10,
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  background: 'var(--container-dark)',
                  borderBottom: '1px solid var(--outline-soft)',
                  padding: '8px 12px',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <div style={{ fontWeight: 600, fontSize: 12, color: 'var(--text-light)' }}>
                  {group.key.split('|')[0]} – {group.key.split('|')[1]}
                  {group.key.split('|')[2] !== '0' && ` · disc ${group.key.split('|')[2]}`}
                </div>
                <div style={{ fontSize: 10, color: 'var(--outline-soft)' }}>
                  {tracks.length} copy{tracks.length !== 1 ? 's' : ''}
                </div>
              </div>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
                <thead>
                  <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--outline-soft)', color: 'var(--outline-soft)' }}>
                    <th style={{ padding: '6px 8px', width: 34 }}>Keep</th>
                    <th style={{ padding: '6px 8px' }}>Artist</th>
                    <th style={{ padding: '6px 8px' }}>Title</th>
                    <th style={{ padding: '6px 8px' }}>Album</th>
                    <th style={{ padding: '6px 8px', width: 56 }}>Length</th>
                    <th style={{ padding: '6px 8px' }}>Path</th>
                    <th style={{ padding: '6px 8px', width: 120 }}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {tracks.map((track) => {
                    const isKeeper = track.path === keeper
                    return (
                      <tr
                        key={track.path}
                        style={{
                          borderBottom: '1px solid var(--container-light)',
                          background: isKeeper ? 'rgba(111, 154, 95, 0.08)' : 'var(--container)',
                        }}
                      >
                        <td style={{ padding: '6px 8px' }}>
                          <input
                            type="radio"
                            name={`dup-${group.key}`}
                            checked={isKeeper}
                            onChange={() => handleKeep(group.key, track.path)}
                            style={{ width: 16, height: 16 }}
                          />
                        </td>
                        <td style={{ padding: '6px 8px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {track.artist || '–'}
                        </td>
                        <td style={{ padding: '6px 8px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {track.title || '–'}
                        </td>
                        <td style={{ padding: '6px 8px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {track.album || '–'}
                        </td>
                        <td style={{ padding: '6px 8px', fontFamily: 'monospace' }}>{fmtLength(track.length)}</td>
                        <td style={{ padding: '6px 8px', fontSize: 10, color: 'var(--outline-soft)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 260 }}>
                          {track.crate_rel || track.path}
                        </td>
                        <td style={{ padding: '6px 8px', fontSize: 10 }}>
                          {isKeeper ? (
                            <span style={{ color: '#6f9a5f', fontWeight: 600 }}>keep</span>
                          ) : keeper ? (
                            <span style={{ color: '#c3a35a' }}>remove</span>
                          ) : (
                            <span style={{ color: 'var(--outline-soft)' }}>unmarked</span>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              {keeper && (
                <div style={{ padding: '8px 12px', fontSize: 10, color: 'var(--outline-soft)', borderTop: '1px solid var(--container-light)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>
                    Marked <strong>{tracks.filter((t) => t.path !== keeper).length}</strong> copy{(tracks.filter((t) => t.path !== keeper).length !== 1) ? 's' : ''} for removal.
                  </span>
                  <button
                    className="btn small secondary"
                    onClick={() => void handleResolve(group)}
                    disabled={busy[group.key]}
                    title="Move the other copies to duplicates/ and re-point playlists at the kept one (undoable)"
                  >
                    {busy[group.key] ? 'moving…' : 'move others to duplicates/'}
                  </button>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
