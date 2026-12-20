import { describe, it, expect, vi, afterEach } from 'vitest'
import { api, type LibraryParams, type LibraryRow } from '@/services/api'
import { fetchAllLibraryRows } from './fetchAllRows'

const row = (i: number) => ({ path: `/c/${i}.mp3`, title: `t${i}` }) as LibraryRow

function fakeLibrary(total: number) {
  return vi.spyOn(api, 'getLibrary').mockImplementation(async (p?: LibraryParams) => {
    const offset = p?.offset ?? 0
    const limit = p?.limit ?? 50
    const rows = Array.from({ length: Math.max(0, Math.min(limit, total - offset)) }, (_, i) => row(offset + i))
    return { total, rows, archive_path: '', scanning: false }
  })
}

describe('fetchAllLibraryRows', () => {
  afterEach(() => vi.restoreAllMocks())

  it('walks every chunk, keeps order, passes the filters and ignores page params', async () => {
    const spy = fakeLibrary(5)
    const progress = vi.fn()
    const rows = await fetchAllLibraryRows(
      { q: 'foo', sort: 'album', dir: 'desc', offset: 40, limit: 3 },
      { chunk: 2, onProgress: progress }
    )
    expect(rows.map((r) => r.title)).toEqual(['t0', 't1', 't2', 't3', 't4'])
    expect(spy.mock.calls.map(([p]) => [p?.offset, p?.limit])).toEqual([[0, 2], [2, 2], [4, 2]])
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'foo', sort: 'album', dir: 'desc' }))
    expect(progress).toHaveBeenLastCalledWith(5, 5)
  })

  it('makes one request when everything fits, and none extra on an exact multiple', async () => {
    const spy = fakeLibrary(3)
    expect(await fetchAllLibraryRows({}, { chunk: 10 })).toHaveLength(3)
    expect(spy).toHaveBeenCalledTimes(1)
    spy.mockClear()
    expect(await fetchAllLibraryRows({}, { chunk: 3 })).toHaveLength(3)
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('returns nothing for an empty result and throws on an index error', async () => {
    fakeLibrary(0)
    expect(await fetchAllLibraryRows({})).toEqual([])
    vi.restoreAllMocks()
    vi.spyOn(api, 'getLibrary').mockResolvedValue({ total: 0, rows: [], archive_path: '', scanning: false, error: 'boom' })
    await expect(fetchAllLibraryRows({})).rejects.toThrow('boom')
  })
})
