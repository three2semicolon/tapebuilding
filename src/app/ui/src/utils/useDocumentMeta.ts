import { useEffect } from 'react'

/**
 * Browser tab title and icon for the current page (U-22).
 *
 * `title` is applied at once; `icon` (an image URL, e.g. a cover) only after
 * it has loaded, so a missing cover keeps the default favicon. Both are put
 * back when the page unmounts or the values change.
 */

/** TITLE from .env: the server writes it into index.html. */
export const APP_NAME =
  document.querySelector<HTMLMetaElement>('meta[name="app-title"]')?.content || 'the crate'

/** "album · tapedeck": non-empty parts, forced lowercase, then the app name. */
export function pageTitle(...parts: (string | null | undefined)[]): string {
  const shown = parts.map((p) => (p ?? '').trim()).filter(Boolean)
  return [...shown, APP_NAME].join(' · ').toLowerCase()
}

const ICON_ATTR = 'data-tapedeck-icon'

// The favicon <link>s from index.html, set aside while a page icon is shown.
let stashed: HTMLLinkElement[] = []
let current: HTMLLinkElement | null = null

function applyIcon(href: string) {
  clearIcon()
  const defaults = Array.from(document.head.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]'))
  stashed = defaults
  defaults.forEach((l) => l.remove())
  const link = document.createElement('link')
  link.rel = 'icon'
  link.href = href
  link.setAttribute(ICON_ATTR, '')
  document.head.appendChild(link)
  current = link
}

function clearIcon() {
  if (current) {
    current.remove()
    current = null
  }
  stashed.forEach((l) => document.head.appendChild(l))
  stashed = []
}

export function useDocumentMeta({ title, icon }: { title?: string | null; icon?: string | null }) {
  useEffect(() => {
    if (!title) return
    const previous = document.title
    document.title = title
    return () => {
      document.title = previous
    }
  }, [title])

  useEffect(() => {
    if (!icon) return
    let cancelled = false
    const probe = new Image()
    probe.onload = () => {
      if (!cancelled) applyIcon(icon)
    }
    probe.onerror = () => {
      /* keep the default icon */
    }
    probe.src = icon
    return () => {
      cancelled = true
      clearIcon()
    }
  }, [icon])
}
