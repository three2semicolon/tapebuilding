import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { pageTitle, useDocumentMeta } from './useDocumentMeta'

// jsdom never loads images, so drive the probe by hand
let probes: { onload?: () => void; onerror?: () => void; src: string }[] = []
const RealImage = globalThis.Image

beforeEach(() => {
  probes = []
  document.head.innerHTML =
    '<title>tapedeck · the crate</title>' +
    '<link rel="icon" type="image/svg+xml" href="/favicon.svg" />' +
    '<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png" />'
  globalThis.Image = class {
    onload?: () => void
    onerror?: () => void
    src = ''
    constructor() {
      probes.push(this)
    }
  } as unknown as typeof Image
})

afterEach(() => {
  globalThis.Image = RealImage
  vi.restoreAllMocks()
})

const hrefs = () => Array.from(document.head.querySelectorAll('link[rel~="icon"]')).map((l) => l.getAttribute('href'))

describe('pageTitle', () => {
  it('joins the non-empty parts and ends with the app name', () => {
    expect(pageTitle('Album', 'Artist')).toBe('album · artist · tapedeck')
    expect(pageTitle('"foo"', 'library')).toBe('"foo" · library · tapedeck')
    expect(pageTitle(null, '  ', undefined)).toBe('tapedeck')
  })
})

describe('useDocumentMeta', () => {
  it('sets the title and puts it back on unmount', () => {
    const { unmount, rerender } = renderHook((p) => useDocumentMeta(p), { initialProps: { title: 'One · tapedeck' } })
    expect(document.title).toBe('One · tapedeck')
    rerender({ title: 'Two · tapedeck' })
    expect(document.title).toBe('Two · tapedeck')
    unmount()
    expect(document.title).toBe('tapedeck · the crate')
  })

  it('leaves the title alone when none is given', () => {
    renderHook(() => useDocumentMeta({}))
    expect(document.title).toBe('tapedeck · the crate')
  })

  it('swaps in the icon only after it loads, and restores the defaults', () => {
    const { unmount } = renderHook(() => useDocumentMeta({ icon: '/cover.jpg' }))
    expect(probes[0].src).toBe('/cover.jpg')
    expect(hrefs()).toEqual(['/favicon.svg', '/favicon-32.png']) // not yet

    probes[0].onload?.()
    expect(hrefs()).toEqual(['/cover.jpg'])

    unmount()
    expect(hrefs()).toEqual(['/favicon.svg', '/favicon-32.png'])
  })

  it('keeps the default icon when the image fails', () => {
    renderHook(() => useDocumentMeta({ icon: '/missing.jpg' }))
    probes[0].onerror?.()
    expect(hrefs()).toEqual(['/favicon.svg', '/favicon-32.png'])
  })

  it('ignores an image that loads after the page has moved on', () => {
    const { unmount } = renderHook(() => useDocumentMeta({ icon: '/late.jpg' }))
    unmount()
    probes[0].onload?.()
    expect(hrefs()).toEqual(['/favicon.svg', '/favicon-32.png'])
  })

  it('switches between two covers without losing the defaults', () => {
    const { rerender, unmount } = renderHook((p) => useDocumentMeta(p), { initialProps: { icon: '/a.jpg' } })
    probes[0].onload?.()
    expect(hrefs()).toEqual(['/a.jpg'])
    rerender({ icon: '/b.jpg' })
    probes[1].onload?.()
    expect(hrefs()).toEqual(['/b.jpg'])
    unmount()
    expect(hrefs()).toEqual(['/favicon.svg', '/favicon-32.png'])
  })
})
