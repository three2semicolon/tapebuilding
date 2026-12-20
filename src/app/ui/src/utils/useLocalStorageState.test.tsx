import { describe, it, expect, afterEach, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { readStorage, useLocalStorageState, writeStorage } from './useLocalStorageState'

const isLayout = (v: unknown): v is 'cards' | 'list' => v === 'cards' || v === 'list'

afterEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
})

describe('useLocalStorageState', () => {
  it('starts from the initial value and persists changes', () => {
    const { result } = renderHook(() => useLocalStorageState('k', 'cards', isLayout))
    expect(result.current[0]).toBe('cards')
    act(() => result.current[1]('list'))
    expect(result.current[0]).toBe('list')
    expect(localStorage.getItem('k')).toBe('"list"')

    const again = renderHook(() => useLocalStorageState('k', 'cards', isLayout))
    expect(again.result.current[0]).toBe('list')
  })

  it('supports functional updates', () => {
    const { result } = renderHook(() => useLocalStorageState('n', 1))
    act(() => result.current[1]((n) => n + 1))
    act(() => result.current[1]((n) => n + 1))
    expect(result.current[0]).toBe(3)
    expect(localStorage.getItem('n')).toBe('3')
  })

  it('reads a value written as a bare string by older code', () => {
    localStorage.setItem('playlistsLayout', 'list')
    const { result } = renderHook(() => useLocalStorageState('playlistsLayout', 'cards', isLayout))
    expect(result.current[0]).toBe('list')
  })

  it('falls back when the stored value fails validation', () => {
    localStorage.setItem('k', '"sideways"')
    const { result } = renderHook(() => useLocalStorageState('k', 'cards', isLayout))
    expect(result.current[0]).toBe('cards')
  })

  it('stores objects', () => {
    const { result } = renderHook(() => useLocalStorageState('w', { a: 1 }))
    act(() => result.current[1]({ a: 2 }))
    expect(readStorage('w', { a: 0 })).toEqual({ a: 2 })
  })

  it('still works when storage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    const { result } = renderHook(() => useLocalStorageState('k', 'cards', isLayout))
    expect(result.current[0]).toBe('cards')
    act(() => result.current[1]('list'))
    expect(result.current[0]).toBe('list')
    expect(() => writeStorage('x', 1)).not.toThrow()
  })
})
