import { useCallback, useLayoutEffect } from 'react'
import { useLocalStorageState } from './useLocalStorageState'

export const SIDEBAR_COLLAPSED = 76
const SIDEBAR_MIN = 180
const SIDEBAR_MAX = 480

/** Dragging well under the minimum collapses to covers only. */
export function snapSidebarWidth(px: number): number {
  if (px < (SIDEBAR_MIN + SIDEBAR_COLLAPSED) / 2) return SIDEBAR_COLLAPSED
  return Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, px)))
}

const isWidth = (v: unknown): v is number | null => v === null || (typeof v === 'number' && v > 0)

/** Remembered sidebar width, applied as `--sidebar-w`. `null`: the stylesheet's default. */
export function useSidebarWidth() {
  const [width, setWidth] = useLocalStorageState<number | null>('sidebarWidth', null, isWidth)

  useLayoutEffect(() => {
    const root = document.documentElement
    if (width == null) root.style.removeProperty('--sidebar-w')
    else root.style.setProperty('--sidebar-w', `min(${snapSidebarWidth(width)}px, 45vw)`)
    root.toggleAttribute('data-sidebar-collapsed', width != null && snapSidebarWidth(width) === SIDEBAR_COLLAPSED)
  }, [width])

  const resize = useCallback((px: number) => setWidth(snapSidebarWidth(px)), [setWidth])
  const reset = useCallback(() => setWidth(null), [setWidth])
  return { resize, reset }
}
