import { useRef } from 'react'

interface ResizeHandleProps {
  label: string
  /** `x`: a vertical bar dragged sideways; `y`: a horizontal bar dragged up and down. */
  axis: 'x' | 'y'
  className?: string
  /** Current size in px, read when a drag or key press begins. */
  getSize: (handle: HTMLElement) => number
  onSize: (px: number, fromKey?: boolean) => void
  onReset: () => void
  /** The size shrinks as the pointer moves right / down (handle on the leading edge). */
  invert?: boolean
}

const STEP = 16

/** Drag, arrow keys, and double-click to reset. */
export function ResizeHandle({ label, axis, className = '', getSize, onSize, onReset, invert }: ResizeHandleProps) {
  const start = useRef<{ at: number; size: number } | null>(null)
  const sign = invert ? -1 : 1
  const [less, more] = axis === 'x' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']

  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'}
      title={`${label} (double-click to reset)`}
      className={`resize-handle resize-${axis} ${className}`}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.preventDefault()
        e.currentTarget.setPointerCapture?.(e.pointerId)
        start.current = { at: axis === 'x' ? e.clientX : e.clientY, size: getSize(e.currentTarget) }
      }}
      onPointerMove={(e) => {
        const s = start.current
        if (!s) return
        const moved = (axis === 'x' ? e.clientX : e.clientY) - s.at
        if (moved !== 0) onSize(s.size + sign * moved)
      }}
      onPointerUp={() => (start.current = null)}
      onPointerCancel={() => (start.current = null)}
      onDoubleClick={onReset}
      onKeyDown={(e) => {
        if (e.key !== less && e.key !== more) return
        e.preventDefault()
        e.stopPropagation()
        onSize(getSize(e.currentTarget) + sign * (e.key === more ? STEP : -STEP), true)
      }}
    />
  )
}
