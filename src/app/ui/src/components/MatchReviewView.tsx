/**
 * MatchReviewView - review playlist entries flagged as suspicious matches
 * (tier 7-10 loose matches). Shows each flagged entry with its tier badge,
 * matched suggestion, and actions to link to another file or mark as
 * "not in my crate" (none link).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router-dom'
import { api } from '@/services/api'
import { Icon } from './ui/Icon'
import { SourceBadge } from './ui/SourceBadge'
import { useToast } from '@/components/ui/Toast'
import { usePrompt } from '@/components/ui/Dialogs'

type TierLabel = {
  label: string
  color: string
}

function tierBadge(tier: number): TierLabel {
  switch (tier) {
    case 7:
      return { label: 'SC loose', color: 'tier7' }
    case 8:
      return { label: 'SC fuzzy', color: 'tier8' }
    case 9:
      return { label: 'SC title', color: 'tier9' }
    case 10:
      return { label: 'manual', color: 'tier10' }
    default:
      return { label: `tier ${tier}`, color: 'tier' }
  }
}

interface MatchReviewViewProps {
  showToast?: (message: string, opts?: any) => string
  toastError?: (message: string, duration?: number) => string
}

export function MatchReviewView({
  showToast,
  toastError,
}: MatchReviewViewProps) {
  const navigate = useNavigate()
  const { name } = useParams<{ name: string }>()
  const queryClient = useQueryClient()
  const { show, error: toastErr } = useToast()
  const { prompt, PromptDialog } = usePrompt()

  const [linkUrl, setLinkUrl] = useState('')
  const [linkingPath, setLinkingPath] = useState<string | null>(null)
  const [noneUrl, setNoneUrl] = useState('')
  const [nonePath, setNonePath] = useState<string | null>(null)

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['playlist', name, 'match-review'],
    queryFn: () => api.matchReview(name!),
    enabled: !!name,
  })

  const flagged = data?.flagged ?? []

  const handleBack = () => {
    navigate(`/playlist/${encodeURIComponent(name!)}`)
  }

  const handleLinkToFile = async (entry: { path: string | null; artist: string; title: string }) => {
    if (!prompt) {
      toastError?.('Link prompt not available')
      return
    }
    const url = await prompt(
      'Link URL',
      'Enter a Spotify or YouTube URL to link this entry to:',
      ''
    )
    if (!url) return
    if (!entry.path) {
      toastError?.('No crate file to link to')
      return
    }
    try {
      await api.addLink(url, entry.path, entry.artist, entry.title)
      queryClient.invalidateQueries({ queryKey: ['playlist', name, 'match-review'] })
      queryClient.invalidateQueries({ queryKey: ['playlist', name] })
      show?.('Track linked', { type: 'success' })
    } catch (err) {
      toastError?.(`Failed to link: ${err}`)
    }
  }

  const handleNoneLink = async (entry: { artist: string; title: string }) => {
    if (!prompt) {
      toastError?.('Link prompt not available')
      return
    }
    const url = await prompt(
      'Not in crate URL',
      `Mark "${entry.artist} – ${entry.title}" as not in my crate. Enter its Spotify/YouTube URL:`,
      ''
    )
    if (!url) return
    try {
      await api.addNoneLink(url)
      queryClient.invalidateQueries({ queryKey: ['playlist', name, 'match-review'] })
      show?.('Marked as not in crate', { type: 'success' })
    } catch (err) {
      toastError?.(`Failed to mark: ${err}`)
    }
  }

  const handleRefresh = () => {
    refetch()
  }

  if (isLoading) {
    return <div className="loading">loading match review…</div>
  }

  if (error) {
    return (
      <div className="error-state">
        <div className="title">failed to load match review</div>
        <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>{String(error)}</div>
        <button className="btn" onClick={handleRefresh} style={{ marginTop: 10 }}>
          retry
        </button>
      </div>
    )
  }

  if (flagged.length === 0) {
    return (
      <div className="app">
        <div className="page-header">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <button className="btn small secondary" onClick={handleBack}>
                ← back
              </button>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <h2 style={{ margin: 0, fontSize: 20 }}>{name}</h2>
                <div className="muted" style={{ fontSize: 12 }}>
                  match review
                </div>
              </div>
            </div>
          </div>
        </div>
        <div className="card" style={{ padding: 24, textAlign: 'center' }}>
          <div style={{ fontSize: 14, color: 'var(--outline)', marginBottom: 12 }}>
            No suspicious matches found
          </div>
          <button className="btn small" onClick={handleBack}>
            back to playlist
          </button>
        </div>
      </div>
    )
  }

  const mins = Math.floor(flagged.reduce((s, e) => s + e.length, 0) / 60)
  const secs = Math.floor(flagged.reduce((s, e) => s + e.length, 0) % 60)
    .toString()
    .padStart(2, '0')

  return (
    <div className="app">
      <div className="page-header">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <button className="btn small secondary" onClick={handleBack}>
              ← back
            </button>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <h2 style={{ margin: 0, fontSize: 20 }}>{name}</h2>
              <div className="muted" style={{ fontSize: 12 }}>
                match review · {flagged.length} flagged · {mins}:{secs}
              </div>
            </div>
            <button
              className="btn small secondary"
              onClick={handleRefresh}
              style={{ marginLeft: 'auto' }}
            >
              refresh
            </button>
          </div>
        </div>
      </div>

      <div style={{ padding: 16 }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
          <thead>
            <tr style={{ textAlign: 'left', borderBottom: '2px solid var(--outline)', color: 'var(--outline-soft)', fontSize: 10, fontWeight: 600, textTransform: 'uppercase' }}>
              <th style={{ padding: '8px 4px' }}>Tier</th>
              <th style={{ padding: '8px 4px' }}>Artist</th>
              <th style={{ padding: '8px 4px' }}>Title</th>
              <th style={{ padding: '8px 4px' }}>Album</th>
              <th style={{ padding: '8px 4px' }}>Matched as</th>
              <th style={{ padding: '8px 4px' }}>Status</th>
              <th style={{ padding: '8px 4px' }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {flagged.map((entry) => {
              const { label, color } = tierBadge(entry.tier)
              const matchedLabel =
                entry.matched_artist && entry.matched_title
                  ? `${entry.matched_artist} – ${entry.matched_title}`
                  : 'no match'
              const matchedExists = entry.matched_path ? 'in crate' : 'not found'
              return (
                <tr
                  key={entry.id}
                  style={{
                    borderBottom: '1px solid var(--container-light)',
                    height: '40px',
                    verticalAlign: 'middle',
                  }}
                >
                  <td style={{ padding: '6px 4px' }}>
                    <span
                      className={`tag ${color}`}
                      style={{ fontSize: 10, padding: '2px 6px' }}
                    >
                      {label} ({entry.tier})
                    </span>
                  </td>
                  <td style={{ padding: '6px 4px' }}>{entry.artist}</td>
                  <td style={{ padding: '6px 4px' }}>{entry.title}</td>
                  <td style={{ padding: '6px 4px' }}>{entry.album || '–'}</td>
                  <td style={{ padding: '6px 4px' }}>
                    <div style={{ fontSize: 11 }}>
                      {matchedLabel}
                      <div style={{ fontSize: 10, color: 'var(--outline-soft)', marginTop: 2 }}>
                        {matchedExists}
                      </div>
                    </div>
                  </td>
                  <td style={{ padding: '6px 4px' }}>
                    {entry.local ? (
                      <span className="tag local" style={{ fontSize: 10 }}>local</span>
                    ) : entry.exists ? (
                      <span className="tag" style={{ fontSize: 10 }}>in crate</span>
                    ) : (
                      <span className="tag warn" style={{ fontSize: 10 }}>ghost</span>
                    )}
                  </td>
                  <td style={{ padding: '6px 4px' }}>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        className="btn small"
                        onClick={() => void handleLinkToFile(entry)}
                        disabled={!entry.path}
                      >
                        link to file
                      </button>
                      <button
                        className="btn small secondary"
                        onClick={() => void handleNoneLink(entry)}
                      >
                        not in crate
                      </button>
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
