/**
 * ConfigView - read-only app configuration panel (section 4.6).
 *
 * Shows resolved paths, download defaults, sync-exclusion state and whether
 * Spotify/SoundCloud cookie auth is configured. Review-only: secret values
 * (cookie file contents, SPOTIFY_SP_DC, etc.) are never exposed - only whether
 * each is set.
 */
import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, type Config } from '@/services/api'

interface ConfigViewProps {
  showToast?: (message: string, opts?: any) => string
  toastError?: (message: string, duration?: number) => string
}

export function ConfigView({ }: ConfigViewProps) {
  const navigate = useNavigate()
  const [config, setConfig] = useState<Config | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setConfig(await api.config())
    } catch (err) {
      setError(String(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const handleBack = () => navigate('/library')

  const handleRetry = () => load()

  if (loading || !config) {
    return (
      <div className="app" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', padding: 40 }}>
        <div style={{ fontSize: 12, color: 'var(--outline-soft)' }}>Loading configuration…</div>
      </div>
    )
  }

  if (error) {
    return (
      <div className="app" style={{ padding: 24, textAlign: 'center' }}>
        <div style={{ fontSize: 14, color: 'var(--text-dark)', marginBottom: 6 }}>Failed to load configuration</div>
        <div style={{ fontSize: 11, color: 'var(--outline-soft)', marginBottom: 12 }}>{error}</div>
        <button className="btn small secondary" onClick={handleRetry}>
          retry
        </button>
      </div>
    )
  }

  const yesNo = (v: boolean) => (v ? 'yes' : 'no')
  const listOrNone = (xs: string[] | undefined) => (xs && xs.length > 0 ? xs.join(', ') : 'none')

  const rows: Array<{ label: string; value: string | number }> = [
    { label: 'App title', value: config.title },
    { label: 'Host', value: config.host },
    { label: 'Port', value: config.port },
    { label: 'Archive path', value: config.archive_path || '–' },
    { label: 'Playlists path', value: config.playlists_path || '–' },
    { label: 'Crate root', value: config.crate_root || '–' },
    { label: 'Spotify auth configured', value: yesNo(config.spotify_sp_dc_set) },
    { label: 'SoundCloud cookies configured', value: yesNo(config.soundcloud_cookies_file_set) },
    { label: 'Download format', value: config.download_format },
    { label: 'Download quality', value: config.download_quality },
    { label: 'Sync exclusion source', value: config.sync_exclude?.source ?? '–' },
    { label: 'Sync exclusion tokens', value: listOrNone(config.sync_exclude?.tokens) },
    { label: 'Unmatched exclusion tokens', value: listOrNone(config.sync_exclude?.unmatched_tokens) },
  ]

  return (
    <div className="app">
      <div className="page-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button className="btn small secondary" onClick={handleBack}>
            ← back
          </button>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <h2 style={{ margin: 0, fontSize: 20 }}>Configuration</h2>
            <div className="muted" style={{ fontSize: 12 }}>
              Read-only settings. Secret values are never exposed.
            </div>
          </div>
        </div>
      </div>

      <div style={{ padding: 16 }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
          <thead>
            <tr
              style={{
                textAlign: 'left',
                borderBottom: '1px solid var(--outline-soft)',
                color: 'var(--outline-soft)',
              }}
            >
              <th style={{ padding: '6px 8px', width: 240 }}>Setting</th>
              <th style={{ padding: '6px 8px' }}>Value</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.label}
                style={{ borderBottom: '1px solid var(--container-light)' }}
              >
                <td style={{ padding: '6px 8px', color: 'var(--outline-soft)', fontSize: 10 }}>
                  {row.label}
                </td>
                <td style={{ padding: '6px 8px' }}>{row.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
