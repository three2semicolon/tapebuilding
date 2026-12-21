import { afterEach, describe, expect, it } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { PHONE_QUERY, useIsPhone } from './useIsPhone'

type Listener = () => void

/** A matchMedia whose answer the test can flip. */
function stubMedia(initial: boolean) {
  let matches = initial
  const listeners = new Set<Listener>()
  const queries: string[] = []
  window.matchMedia = ((q: string) => {
    queries.push(q)
    return {
      get matches() { return matches },
      media: q,
      addEventListener: (_: string, l: Listener) => listeners.add(l),
      removeEventListener: (_: string, l: Listener) => listeners.delete(l),
    }
  }) as unknown as typeof window.matchMedia
  return {
    queries,
    listenerCount: () => listeners.size,
    set(v: boolean) { matches = v; listeners.forEach((l) => l()) },
  }
}

const original = window.matchMedia
afterEach(() => { window.matchMedia = original })

describe('useIsPhone', () => {
  it('is false where matchMedia does not exist (jsdom)', () => {
    window.matchMedia = undefined as unknown as typeof window.matchMedia // an old browser
    const { result } = renderHook(() => useIsPhone())
    expect(result.current).toBe(false)
  })

  it('asks the phone query and follows it when it changes', () => {
    const m = stubMedia(false)
    const { result } = renderHook(() => useIsPhone())
    expect(result.current).toBe(false)
    expect(m.queries.every((q) => q === PHONE_QUERY)).toBe(true)
    act(() => m.set(true))
    expect(result.current).toBe(true)
    act(() => m.set(false))
    expect(result.current).toBe(false)
  })

  it('stops listening when unmounted', () => {
    const m = stubMedia(true)
    const { unmount } = renderHook(() => useIsPhone())
    expect(m.listenerCount()).toBe(1)
    unmount()
    expect(m.listenerCount()).toBe(0)
  })

  it('keeps the query in step with the phone block in index.css', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8') // vitest runs from the ui folder
    expect(css).toContain(`@media ${PHONE_QUERY} {`)
  })
})
