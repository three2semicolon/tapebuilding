import { describe, it, expect, afterEach } from 'vitest'
import {
  DEFAULT_PLAYER_BAR_HEIGHT,
  PLAYER_BAR_HEIGHT_VAR,
  PLAYER_BAR_MENU_GAP,
  getPlayerBarHeight,
  menuCollisionPadding,
  setPlayerBarHidden,
} from './playerBar'

const root = () => document.documentElement

afterEach(() => root().style.removeProperty(PLAYER_BAR_HEIGHT_VAR))

describe('player bar height', () => {
  it('falls back to 72 when the variable is not set', () => {
    expect(getPlayerBarHeight()).toBe(DEFAULT_PLAYER_BAR_HEIGHT)
    expect(menuCollisionPadding().bottom).toBe(DEFAULT_PLAYER_BAR_HEIGHT + PLAYER_BAR_MENU_GAP)
  })

  it('follows the CSS variable, including a hidden bar (0)', () => {
    root().style.setProperty(PLAYER_BAR_HEIGHT_VAR, '64px')
    expect(getPlayerBarHeight()).toBe(64)
    expect(menuCollisionPadding().bottom).toBe(64 + PLAYER_BAR_MENU_GAP)

    root().style.setProperty(PLAYER_BAR_HEIGHT_VAR, '0px')
    expect(getPlayerBarHeight()).toBe(0)
    expect(menuCollisionPadding().bottom).toBe(PLAYER_BAR_MENU_GAP)
  })

  it('ignores a value that is not a length', () => {
    root().style.setProperty(PLAYER_BAR_HEIGHT_VAR, 'tall')
    expect(getPlayerBarHeight()).toBe(DEFAULT_PLAYER_BAR_HEIGHT)
  })

  it('keeps the other sides at 8', () => {
    const p = menuCollisionPadding()
    expect([p.top, p.right, p.left]).toEqual([8, 8, 8])
  })
})

describe('setPlayerBarHidden', () => {
  it('sets the variable to 0 and clears the override when shown again', () => {
    setPlayerBarHidden(true)
    expect(root().style.getPropertyValue(PLAYER_BAR_HEIGHT_VAR)).toBe('0px')
    expect(getPlayerBarHeight()).toBe(0)
    setPlayerBarHidden(false)
    expect(root().style.getPropertyValue(PLAYER_BAR_HEIGHT_VAR)).toBe('')
  })
})
