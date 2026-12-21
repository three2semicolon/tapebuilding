/**
 * JobsView - background job list: enqueue, poll progress, show logs, delete.
 * Polls /api/jobs every 2 seconds while a job is running.
 */

import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, type Job } from '@/services/api'
import { useInterval } from '@/utils/useInterval'
import { SyncPreviewPanel } from './SyncPreviewPanel'
import { type ToastShowOptions } from '@/components/ui/Toast'

interface JobsViewProps {
  onRefresh?: () => void
  showToast?: (message: string, opts?: ToastShowOptions) => string
  toastError?: (message: string, duration?: number) => string
}

export function JobsView({ onRefresh, showToast, toastError }: JobsViewProps) {
  const queryClient = useQueryClient()
  const [previewOpen, setPreviewOpen] = useState(false)
  const [rescanning, setRescanning] = useState(false)

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['jobs'],
    queryFn: api.listJobs,
  })

  const { data: health } = useQuery({
    queryKey: ['health'],
    queryFn: api.health,
    refetchInterval: 5000,
  })

  const [toast, setToast] = useState<{ type: 'ok' | 'error'; msg: string } | null>(null)
  const [expandedJob, setExpandedJob] = useState<string | null>(null)
  const [rebuildDb, setRebuildDb] = useState(false)

  const jobs: Job[] = data?.jobs ?? []

  const running = jobs.some((j) => j.state === 'queued' || j.state === 'running')
  // poll every 2s while a job is running
  useInterval(() => {
    refetch()
  }, running ? 2000 : 0)

  // show a toast when a job lands in a terminal state, once per job: jobs that
  // were already finished when the page opened, or were dismissed, stay quiet
  const announced = useRef<Set<string> | null>(null)
  useEffect(() => {
    if (!data?.jobs) return
    const done = data.jobs.filter((j) => j.state === 'ok' || j.state === 'error')
    const seen = announced.current
    announced.current = new Set(done.map((j) => j.id))
    if (seen === null) return
    const fresh = done.filter((j) => !seen.has(j.id))
    if (fresh.length === 0) return
    const errJob = fresh.find((j) => j.state === 'error')
    setToast(
      errJob
        ? { type: 'error', msg: `${errJob.type}: ${errJob.error ?? 'failed'}` }
        : { type: 'ok', msg: 'job finished' },
    )
  }, [data])

  const handleCreateCleanup = async (jobType: 'cleanup' | 'organize') => {
    try {
      await api.createJob(jobType, '', '', rebuildDb ? '1' : '')
      setRebuildDb(false)
      refetch()
    } catch (err) {
      toastError?.(`Failed to start ${jobType}: ${err}`)
    }
  }

  const handleCreateSync = async () => {
    try {
      await api.syncPlaylists()
      refetch()
    } catch (err) {
      toastError?.(`Failed to start sync: ${err}`)
    }
  }

  const handleProcessUnmatched = async () => {
    try {
      // one job per service, so each has its own log and one can't stop the other
      await api.createJob('unmatched-spotify', '')
      await api.createJob('unmatched-soundcloud', '')
      refetch()
    } catch (err) {
      toastError?.(`Failed to start unmatched processing: ${err}`)
    }
  }

  const handleRescan = async () => {
    setRescanning(true)
    try {
      await api.rescanLibrary()
      await queryClient.invalidateQueries()
      showToast?.('Library rescanned', { type: 'success' })
    } catch (err) {
      toastError?.(`Rescan failed: ${err}`)
    } finally {
      setRescanning(false)
    }
  }

  const handleBeetsDb = async () => {
    try {
      await api.createJob('beetsdb', '')
      refetch()
    } catch (err) {
      toastError?.(`Failed to start beets.db update: ${err}`)
    }
  }

  const handleDelete = async (jobId: string) => {
    try {
      await api.deleteJob(jobId)
      refetch()
    } catch (err) {
      toastError?.(`Failed to delete job: ${err}`)
    }
  }

  if (isLoading) {
    return <div className="loading">loading jobs…</div>
  }

  if (error) {
    return (
      <div className="error-state">
        <div className="title">failed to load jobs</div>
        <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>{String(error)}</div>
        <button className="btn" onClick={() => refetch()} style={{ marginTop: 10 }}>
          retry
        </button>
      </div>
    )
  }

  const staleSince = health?.beets_db_stale_since

  return (
    <div className="app">
      {toast && (
        <div
          className="card"
          style={{
            border: toast.type === 'error' ? '3px solid var(--text-dark)' : '3px solid #6f9a5f',
            position: 'fixed',
            top: 12,
            right: 12,
            minWidth: 260,
            zIndex: 50,
            opacity: 0.95,
          }}
          onClick={() => setToast(null)}
        >
          <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 4 }}>
            {toast.type === 'error' ? 'job error' : 'job finished'}
          </div>
          <div style={{ fontSize: 13, whiteSpace: 'pre-wrap' }}>{toast.msg}</div>
          <div style={{ fontSize: 10, color: 'var(--outline-soft)', marginTop: 6 }}>click to dismiss</div>
        </div>
      )}
      <div className="page-header" style={{ flexWrap: 'wrap', gap: 8 }}>
        <h2>jobs</h2>
        <div className="page-actions" style={{ flexWrap: 'wrap' }}>
          {staleSince && (
            <span
              style={{
                display: 'inline-block',
                padding: '2px 8px',
                fontSize: 11,
                background: '#fff3cd',
                color: '#856404',
                border: '1px solid #ffeeba',
                borderRadius: 12,
                marginRight: 8,
              }}
            >
              beets.db stale since {new Date(staleSince).toLocaleTimeString()}
            </span>
          )}
          <button className="btn secondary" onClick={() => refetch()}>
            refresh
          </button>
          <button className="btn secondary" onClick={() => setPreviewOpen(true)}>
            preview sync
          </button>
          <button className="btn secondary" onClick={handleCreateSync}>
            sync playlists
          </button>
          <button
            className="btn secondary"
            onClick={handleProcessUnmatched}
            disabled={jobs.some((j) => j.type.startsWith('unmatched') && (j.state === 'queued' || j.state === 'running'))}
            title="Rescrape playlists, download missing tracks, import them and update the playlists"
          >
            process unmatched (spotify + soundcloud)
          </button>
        </div>
      </div>

      <div className="card">
        <h3>library</h3>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn secondary" onClick={handleRescan} disabled={rescanning}>
            {rescanning ? 'rescanning…' : 'rescan library'}
          </button>
          <button
            className="btn secondary"
            onClick={handleBeetsDb}
            disabled={jobs.some((j) => j.type === 'beetsdb' && (j.state === 'queued' || j.state === 'running'))}
          >
            update beets.db
          </button>
        </div>
        <p className="muted" style={{ fontSize: 11, marginBottom: 0 }}>
          Updating beets.db can take a long time, and other jobs wait until it finishes.
        </p>
      </div>

      <SyncPreviewPanel
        open={previewOpen}
        onOpenChange={setPreviewOpen}
        showToast={showToast}
        onSyncComplete={() => {
          refetch()
          queryClient.invalidateQueries({ queryKey: ['playlists'] })
        }}
      />

      <div className="card">
        <h3>cleanup / organize</h3>
        <div className="download-form">
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
            <input
              type="checkbox"
              id="cleanup-rebuild-db"
              checked={rebuildDb}
              onChange={(e) => setRebuildDb(e.target.checked)}
            />
            rebuild beets.db after
          </label>
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button
              className="btn secondary"
              onClick={() => handleCreateCleanup('cleanup')}
            >
              cleanup
            </button>
            <button
              className="btn secondary"
              onClick={() => handleCreateCleanup('organize')}
            >
              organize
            </button>
          </div>
        </div>
      </div>

      <div className="card">
        <h3>{jobs.length} job{jobs.length !== 1 ? 's' : ''}</h3>
        {jobs.length === 0 && (
          <div className="muted" style={{ textAlign: 'center', padding: 24 }}>
            no jobs yet.
          </div>
        )}
        <table className="tight">
          <thead>
            <tr>
              <th>type</th>
              <th className="numeric">state</th>
              <th className="numeric">progress</th>
              <th>target</th>
              <th className="numeric">created</th>
              <th style={{ width: 60 }}></th>
            </tr>
          </thead>
          <tbody>
            {jobs.map((job) => (
              <tr key={job.id}>
                <td style={{ textTransform: 'uppercase', fontSize: 12 }}>{job.type}</td>
                <td className="numeric">
                  <span className={`tag ${job.state === 'ok' ? 'ok' : job.state === 'error' ? 'bad' : 'warn'}`}>
                    {job.state}
                  </span>
                </td>
                <td className="numeric">
                  {job.progress.pct}%
                </td>
                <td style={{ fontSize: 12, color: 'var(--outline-soft)' }}>{job.meta.target || '–'}</td>
                <td className="numeric" style={{ fontSize: 12 }}>
                  {new Date(job.created_at * 1000).toLocaleTimeString()}
                </td>
                <td className="numeric">
                  <button
                    className="btn small danger"
                    onClick={() => handleDelete(job.id)}
                    disabled={job.state === 'running'}
                  >
                    delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* job detail: logs for running and finished jobs (expanded on click) */}
        <div className="card" style={{ marginTop: 14 }}>
          <h3>job log</h3>
          <div className="job-log">
            {[...jobs].reverse().map((job) => {
              const isOpen = expandedJob === job.id
              const terminal = job.state === 'ok' || job.state === 'error'
              const show = job.state === 'queued' || job.state === 'running' || terminal
              if (!show) return null
              return (
                <div key={job.id} className="job-log-block">
                  <div
                    style={{
                      fontFamily: 'var(--font-display)',
                      fontSize: 12,
                      marginBottom: 6,
                      cursor: 'pointer',
                    }}
                    onClick={() => setExpandedJob(isOpen ? null : job.id)}
                  >
                    {job.type} · {job.state} {isOpen ? '▾' : '▸'}
                  </div>
                  {isOpen && (
                    <>
                      <pre style={{ fontSize: 11, whiteSpace: 'pre-wrap', margin: 0 }}>
                        {job.log.join('\n')}
                      </pre>
                      {job.error && (
                        <div
                          style={{
                            color: '#8a4a6b',
                            marginTop: 6,
                            fontSize: 11,
                            borderTop: '1px solid var(--container-light)',
                            paddingTop: 6,
                          }}
                        >
                          error: {job.error}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )
            })}
          </div>
        </div>

        {onRefresh && (
          <button className="btn secondary" style={{ marginTop: 12 }} onClick={onRefresh}>
            back
          </button>
        )}
      </div>
    </div>
  )
}
