/**
 * LibraryPager - previous / next, "page X of Y" and a page-size select under
 * the library table. Purely presentational: the page and size live in the URL
 * (see utils/useLibraryUrlState).
 */

import { PAGE_SIZES } from '@/utils/useLibraryUrlState'

interface LibraryPagerProps {
  page: number
  size: number
  total: number
  onPage: (page: number) => void
  onSize: (size: number) => void
}

export function pageCount(total: number, size: number): number {
  return Math.max(1, Math.ceil(total / size))
}

export function LibraryPager({ page, size, total, onPage, onSize }: LibraryPagerProps) {
  if (total === 0) return null
  const pages = pageCount(total, size)
  const first = (page - 1) * size + 1
  const last = Math.min(total, page * size)
  return (
    <nav className="library-pager" aria-label="library pages">
      <button className="btn small secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        previous
      </button>
      <span className="muted" aria-live="polite">
        page {page} of {pages} · tracks {first}–{last} of {total}
      </span>
      <button className="btn small secondary" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        next
      </button>
      <label className="muted" htmlFor="f-page-size">
        per page
      </label>
      <select
        id="f-page-size"
        className="btn small secondary"
        value={size}
        onChange={(e) => onSize(Number(e.target.value))}
      >
        {PAGE_SIZES.map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
    </nav>
  )
}
