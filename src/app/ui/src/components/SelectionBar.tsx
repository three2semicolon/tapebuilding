/**
 * SelectionBar - the one selection control for every track list (library,
 * album, playlist). A small panel fixed at the bottom left of the main pane,
 * just above the player bar. It shows the selected count and icon buttons for
 * the page's bulk actions, and owns the shared shortcuts:
 *   Ctrl/Cmd+A  select every track the page offers (`onSelectAll`)
 *   Escape      clear the selection
 *   Ctrl/Cmd+C, X, V  copy, cut, paste, when the page passes `onCopy`, `onCut`,
 *               `onPaste` (C and X need a selection; V works without one;
 *               all three leave real text selections alone)
 * The shortcuts are inert while typing in a field that has text, or while a
 * dialog or menu is open. On a phone the bar also has a select-all button, and
 * tapping a cover starts a selection (see TrackTable). The bar only shows while something is selected; the shortcuts work
 * either way. Leaving the page clears the selection.
 */

import { useEffect, type ComponentType, type SVGProps } from 'react'
import { ListChecks, X } from 'lucide-react'
import { Icon } from './ui/Icon'
import { useSelectionStore } from '@/store/useSelectionStore'

type LucideIcon = ComponentType<SVGProps<SVGSVGElement>>

export interface SelectionBarAction {
  id: string
  label: string
  icon: LucideIcon
  onClick: () => void
  danger?: boolean
  disabled?: boolean
}

interface SelectionBarProps {
  count: number
  actions: SelectionBarAction[]
  onSelectAll: () => void
  onClear: () => void
  onCopy?: () => void
  onCut?: () => void
  onPaste?: () => void
}

/** A field the user is typing in. An empty text box doesn't count: the library
 *  focuses its search box on load, and Ctrl+A there should still select tracks. */
function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false
  if (el.isContentEditable || el.tagName === 'SELECT') return true
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value !== ''
  return false
}

export function SelectionBar({ count, actions, onSelectAll, onClear, onCopy, onCut, onPaste }: SelectionBarProps) {
  const clearSelection = useSelectionStore((s) => s.clearSelection)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isTypingTarget(e.target)) return
      if (document.querySelector('[role="dialog"], [role="menu"]')) return
      const mod = e.ctrlKey || e.metaKey
      if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'a') {
        e.preventDefault()
        onSelectAll()
      } else if (e.key === 'Escape' && !mod && count > 0) {
        e.preventDefault()
        onClear()
      } else if (mod && !e.shiftKey && !e.altKey) {
        const key = e.key.toLowerCase()
        const handler = key === 'c' ? onCopy : key === 'x' ? onCut : key === 'v' ? onPaste : undefined
        if (!handler) return
        // leave copy/cut of highlighted page text to the browser
        if (key !== 'v' && (count <= 0 || (window.getSelection()?.toString() ?? '') !== '')) return
        e.preventDefault()
        handler()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onSelectAll, onClear, onCopy, onCut, onPaste, count])

  // a selection carried over from another page makes no sense here
  useEffect(() => () => clearSelection(), [clearSelection])

  if (count <= 0) return null

  return (
    <div className="selection-bar" role="toolbar" aria-label="Selected tracks">
      <span className="selection-bar-count">{count} selected</span>
      {actions.map((a) => (
        <button
          key={a.id}
          type="button"
          className={`selection-bar-btn${a.danger ? ' danger' : ''}`}
          onClick={a.onClick}
          disabled={a.disabled}
          title={a.label}
          aria-label={a.label}
        >
          <Icon as={a.icon} size={16} />
        </button>
      ))}
      <button
        type="button"
        className="selection-bar-btn selection-bar-all"
        onClick={onSelectAll}
        title="Select all (Ctrl+A)"
        aria-label="Select all"
      >
        <Icon as={ListChecks} size={16} />
      </button>
      <button
        type="button"
        className="selection-bar-btn"
        onClick={onClear}
        title="Clear selection (Esc)"
        aria-label="Clear selection"
      >
        <Icon as={X} size={16} />
      </button>
    </div>
  )
}
