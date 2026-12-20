import { useCallback, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'

/**
 * `useState` that remembers its value in `localStorage`.
 *
 * Storage can be missing or throw (private mode, quota, blocked), so every
 * read and write is guarded; the state then just doesn't persist. Whatever is
 * read back goes through `validate`, so a stale or hand-edited value can
 * never put the UI in a state it doesn't have. Values are stored as JSON, but
 * a stored value that isn't JSON is read as a plain string, so keys written by
 * older code (`playlistsLayout` = `list`) keep working.
 */

export function readStorage<T>(key: string, fallback: T, validate?: (v: unknown) => v is T): T {
  try {
    const raw = localStorage.getItem(key)
    if (raw == null) return fallback
    let value: unknown
    try {
      value = JSON.parse(raw)
    } catch {
      value = raw // legacy: stored as a bare string
    }
    if (validate && !validate(value)) return fallback
    return value as T
  } catch {
    return fallback
  }
}

export function writeStorage(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* storage unavailable: the value just won't persist */
  }
}

export function useLocalStorageState<T>(
  key: string,
  initial: T,
  validate?: (v: unknown) => v is T
): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => readStorage(key, initial, validate))

  const set = useCallback<Dispatch<SetStateAction<T>>>(
    (next) => {
      setValue((prev) => {
        const resolved = typeof next === 'function' ? (next as (p: T) => T)(prev) : next
        writeStorage(key, resolved)
        return resolved
      })
    },
    [key]
  )

  return [value, set]
}
