import { describe, it, expect, beforeEach } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { PLAYER_BAR_HEIGHT_VAR } from './playerBar'
import { PLAYER_BAR_HIDDEN_KEY, usePlayerBarHidden } from './usePlayerBarHidden'

const barVar = () => document.documentElement.style.getPropertyValue(PLAYER_BAR_HEIGHT_VAR)
const press = (init: KeyboardEventInit) =>
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { cancelable: true, ...init }))
  })

beforeEach(() => {
  localStorage.clear()
  document.documentElement.style.removeProperty(PLAYER_BAR_HEIGHT_VAR)
})

describe('usePlayerBarHidden', () => {
  it('starts shown and leaves the bar height alone', () => {
    const { result } = renderHook(() => usePlayerBarHidden())
    expect(result.current[0]).toBe(false)
    expect(barVar()).toBe('')
  })

  it('hiding frees the space and is remembered across a reload', () => {
    const first = renderHook(() => usePlayerBarHidden())
    act(() => first.result.current[1](true))
    expect(barVar()).toBe('0px')
    expect(localStorage.getItem(PLAYER_BAR_HIDDEN_KEY)).toBe('true')
    first.unmount()
    expect(barVar()).toBe('') // unmounting gives the space back

    const second = renderHook(() => usePlayerBarHidden())
    expect(second.result.current[0]).toBe(true)
    expect(barVar()).toBe('0px')
  })

  it('showing again restores the height', () => {
    const { result } = renderHook(() => usePlayerBarHidden())
    act(() => result.current[1](true))
    act(() => result.current[1](false))
    expect(barVar()).toBe('')
    expect(localStorage.getItem(PLAYER_BAR_HIDDEN_KEY)).toBe('false')
  })

  it('Alt+P toggles, and other combinations do not', () => {
    const { result } = renderHook(() => usePlayerBarHidden())
    press({ code: 'KeyP', altKey: true })
    expect(result.current[0]).toBe(true)
    press({ code: 'KeyP', altKey: true })
    expect(result.current[0]).toBe(false)
    press({ code: 'KeyP' })
    press({ code: 'KeyP', altKey: true, ctrlKey: true })
    press({ code: 'KeyP', altKey: true, shiftKey: true })
    press({ code: 'KeyO', altKey: true })
    expect(result.current[0]).toBe(false)
  })

  it('ignores a junk stored value', () => {
    localStorage.setItem(PLAYER_BAR_HIDDEN_KEY, '"maybe"')
    const { result } = renderHook(() => usePlayerBarHidden())
    expect(result.current[0]).toBe(false)
  })
})
