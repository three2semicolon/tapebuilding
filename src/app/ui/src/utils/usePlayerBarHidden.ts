import { useCallback, useEffect } from 'react'
import { useLocalStorageState } from './useLocalStorageState'
import { setPlayerBarHidden } from './playerBar'

export const PLAYER_BAR_HIDDEN_KEY = 'playerBarHidden'

const isBool = (v: unknown): v is boolean => typeof v === 'boolean'

/**
 * Whether the bottom player bar is hidden. Remembered across reloads, drives the
 * `--player-bar-h` variable (0 while hidden, so the page, menus and the queue
 * drawer reclaim the space), and toggles on Alt+P. Hiding only affects the UI:
 * the `<audio>` element lives in PlayerProvider and keeps playing.
 */
export function usePlayerBarHidden(): [boolean, (hidden: boolean) => void, () => void] {
  const [hidden, setHidden] = useLocalStorageState<boolean>(PLAYER_BAR_HIDDEN_KEY, false, isBool)
  const toggle = useCallback(() => setHidden((h) => !h), [setHidden])

  useEffect(() => {
    setPlayerBarHidden(hidden)
    return () => setPlayerBarHidden(false)
  }, [hidden])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // by `code`, so it also works where Option+P types a character (macOS)
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.code === 'KeyP') {
        e.preventDefault()
        toggle()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [toggle])

  return [hidden, setHidden, toggle]
}
