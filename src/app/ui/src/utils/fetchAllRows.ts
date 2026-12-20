import { api, type LibraryParams, type LibraryRow } from '@/services/api'

/** Rows per request when walking the whole library. */
export const FETCH_ALL_CHUNK = 2000

/**
 * Every row matching `params` (query, filters, sort), not just one page: walks
 * the paged `/api/library` endpoint in chunks. `offset` and `limit` in `params`
 * are ignored. Stops at the reported total or on a short chunk, so a library
 * that shrinks mid-walk can't loop forever.
 */
export async function fetchAllLibraryRows(
  params: LibraryParams,
  opts: { chunk?: number; onProgress?: (loaded: number, total: number) => void } = {}
): Promise<LibraryRow[]> {
  const chunk = opts.chunk ?? FETCH_ALL_CHUNK
  const out: LibraryRow[] = []
  for (;;) {
    const res = await api.getLibrary({ ...params, offset: out.length, limit: chunk })
    if (res.error) throw new Error(res.error)
    out.push(...res.rows)
    opts.onProgress?.(out.length, res.total)
    if (res.rows.length < chunk || out.length >= res.total) return out
  }
}
