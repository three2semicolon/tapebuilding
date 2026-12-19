/**
 * MultiSelectBar - sticky bar that appears when one or more tracks are
 * selected. Shows the selection count and context-specific bulk actions.
 * Hidden when nothing is selected.
 */

import { useCallback } from 'react'

interface MultiSelectBarAction {
  label: string
  onClick: () => void
  danger?: boolean
}

interface MultiSelectBarProps {
  count: number
  onClear: () => void
  actions?: MultiSelectBarAction[]
}

export function MultiSelectBar({ count, onClear, actions = [] }: MultiSelectBarProps) {
  if (count <= 0) return null

  const handleClear = useCallback(() => {
    onClear()
  }, [onClear])

  return (
    <div className="multi-select-bar">
      <div className="multi-select-bar-count">{count} track{count !== 1 ? 's' : ''} selected</div>
      <div className="multi-select-bar-actions">
        {actions.map((a) => (
          <button
            key={a.label}
            className={`btn small${a.danger ? ' danger' : ''}`}
            onClick={a.onClick}
          >
            {a.label}
          </button>
        ))}
        <button className="btn small secondary" onClick={handleClear}>
          clear
        </button>
      </div>
    </div>
  )
}
