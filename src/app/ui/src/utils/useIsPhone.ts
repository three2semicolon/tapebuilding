import { useSyncExternalStore } from 'react'

/** Keep in step with the phone block at the end of index.css. */
export const PHONE_QUERY = '(max-width: 760px), (max-height: 500px) and (pointer: coarse)'

const media = () => (typeof window.matchMedia === 'function' ? window.matchMedia(PHONE_QUERY) : null)

export function useIsPhone(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const m = media()
      m?.addEventListener?.('change', onChange)
      return () => m?.removeEventListener?.('change', onChange)
    },
    () => media()?.matches ?? false
  )
}
