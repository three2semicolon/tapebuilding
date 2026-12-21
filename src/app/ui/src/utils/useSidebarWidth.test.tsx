import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ResizeHandle } from '@/components/ui/ResizeHandle'
import { SIDEBAR_COLLAPSED, snapSidebarWidth } from './useSidebarWidth'

describe('resizing', () => {
  it('clamps the sidebar and collapses it when dragged far in', () => {
    expect(snapSidebarWidth(10)).toBe(SIDEBAR_COLLAPSED)
    expect(snapSidebarWidth(150)).toBe(180)
    expect(snapSidebarWidth(320)).toBe(320)
    expect(snapSidebarWidth(2000)).toBe(480)
  })

  it('arrow keys step over the gap between the minimum and collapsed', () => {
    expect(snapSidebarWidth(180 - 16, true)).toBe(SIDEBAR_COLLAPSED)
    expect(snapSidebarWidth(SIDEBAR_COLLAPSED + 16, true)).toBe(180)
    expect(snapSidebarWidth(SIDEBAR_COLLAPSED - 16, true)).toBe(SIDEBAR_COLLAPSED)
  })

  it('resizes with arrow keys and resets on double-click', () => {
    const onSize = vi.fn()
    const onReset = vi.fn()
    render(<ResizeHandle label="Resize x" axis="x" invert getSize={() => 100} onSize={onSize} onReset={onReset} />)
    const handle = screen.getByRole('separator')
    fireEvent.keyDown(handle, { key: 'ArrowLeft' })
    expect(onSize).toHaveBeenLastCalledWith(116, true)
    fireEvent.doubleClick(handle)
    expect(onReset).toHaveBeenCalled()
  })
})
