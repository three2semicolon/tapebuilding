/**
 * When a background job finishes, refetch everything built from the library,
 * so new and changed tracks show up without reloading the page or server.
 */

import { useEffect, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/services/api'

const LIBRARY_KEYS = ['library', 'album', 'albums', 'artist', 'artists', 'playlist', 'playlists', 'duplicates']

export function useRefreshAfterJobs() {
  const queryClient = useQueryClient()
  const { data } = useQuery({ queryKey: ['jobs'], queryFn: api.listJobs, refetchInterval: 3000 })
  // null until the first poll: jobs that finished before the page loaded don't count
  const seen = useRef<Set<string> | null>(null)

  useEffect(() => {
    if (!data?.jobs) return
    const done = data.jobs.filter((j) => j.state === 'ok' || j.state === 'error').map((j) => j.id)
    const fresh = seen.current !== null && done.some((id) => !seen.current!.has(id))
    seen.current = new Set(done)
    if (fresh) {
      for (const key of LIBRARY_KEYS) queryClient.invalidateQueries({ queryKey: [key] })
    }
  }, [data, queryClient])
}
