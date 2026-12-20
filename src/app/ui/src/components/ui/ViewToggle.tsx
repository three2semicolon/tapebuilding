/**
 * ViewToggle - the one list/grid switch used by every browsing view. The button
 * names the view you would switch TO, like the per-page buttons it replaces.
 */

import { LayoutGrid, List } from 'lucide-react'
import { Icon } from './Icon'

export type ViewMode = 'list' | 'grid'

export function isViewMode(v: unknown): v is ViewMode {
  return v === 'list' || v === 'grid'
}

interface ViewToggleProps {
  value: ViewMode
  onChange: (next: ViewMode) => void
  /** What the grid view is called on this page (the playlists page says "cards"). */
  gridLabel?: string
}

export function ViewToggle({ value, onChange, gridLabel = 'grid' }: ViewToggleProps) {
  const next: ViewMode = value === 'list' ? 'grid' : 'list'
  const nextLabel = next === 'grid' ? gridLabel : 'list'
  return (
    <button
      className="btn small secondary view-toggle"
      onClick={() => onChange(next)}
      title={`Switch to ${nextLabel} view`}
    >
      <Icon as={next === 'grid' ? LayoutGrid : List} size={13} />
      {nextLabel}
    </button>
  )
}
