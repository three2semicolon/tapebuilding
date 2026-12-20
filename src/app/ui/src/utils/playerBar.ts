/**
 * Height of whatever the persistent player bar currently occupies, in px.
 *
 * The one source of truth is the `--player-bar-h` CSS variable on `:root`
 * (`index.css`: 72px, 64px on narrow screens). CSS that has to clear the bar
 * (main-pane padding, the queue drawer's `bottom`, the shell grid row) reads
 * the variable directly; code that needs a number (Radix collision padding)
 * reads it here. A feature that hides or collapses the bar sets the variable
 * (to 0 when hidden) and everything follows.
 */

export const PLAYER_BAR_HEIGHT_VAR = '--player-bar-h'

/** Used when the variable is missing (jsdom, or CSS not loaded). */
export const DEFAULT_PLAYER_BAR_HEIGHT = 72

/** Space kept between a floating menu and the bar. */
export const PLAYER_BAR_MENU_GAP = 12

/**
 * Hide the bar's space (`--player-bar-h` becomes 0) or give it back. Showing
 * removes the inline override, so the stylesheet's value (72px, 64px on narrow
 * screens) applies again.
 */
export function setPlayerBarHidden(hidden: boolean): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  if (hidden) root.style.setProperty(PLAYER_BAR_HEIGHT_VAR, '0px')
  else root.style.removeProperty(PLAYER_BAR_HEIGHT_VAR)
}

export function getPlayerBarHeight(): number {
  if (typeof document === 'undefined') return DEFAULT_PLAYER_BAR_HEIGHT
  const raw = getComputedStyle(document.documentElement).getPropertyValue(PLAYER_BAR_HEIGHT_VAR)
  const px = parseFloat(raw)
  return Number.isFinite(px) && px >= 0 ? px : DEFAULT_PLAYER_BAR_HEIGHT
}

/**
 * Radix `collisionPadding` that keeps menus clear of the bar as it is right
 * now. Call it when rendering the menu (it is cheap), not once at import, so
 * a hidden or resized bar is respected.
 */
export function menuCollisionPadding() {
  return { top: 8, right: 8, bottom: getPlayerBarHeight() + PLAYER_BAR_MENU_GAP, left: 8 }
}
