/**
 * Toast - lightweight toast notification system.
 * Provides a `useToast()` hook and a `<Toast>` component to render at the shell level.
 */

import { useCallback, useState, type ReactNode, useMemo } from 'react'

export type ToastType = 'success' | 'error' | 'info'

export interface ToastAction {
  label: string
  onAction: () => void
}

export type ToastShowOptions = {
  type?: ToastType
  duration?: number
  action?: ToastAction
}

export interface Toast {
  id: string
  type: ToastType
  message: string
  duration?: number
  action?: ToastAction
}

interface ToastState {
  toasts: Toast[]
}

const initialState: ToastState = { toasts: [] }

let id = 0
const nextId = () => {
  id += 1
  return String(id)
}

export function useToast() {
  const [state, setState] = useState<ToastState>(initialState)

  const show = useCallback(
    (message: string, opts?: ToastShowOptions) => {
      const toast: Toast = {
        id: nextId(),
        type: opts?.type ?? 'info',
        message,
        duration: opts?.duration ?? 4000,
        action: opts?.action,
      }
      setState((s) => ({ toasts: [...s.toasts, toast] }))
      return toast.id
    },
    []
  )

  const success = useCallback(
    (message: string, duration?: number) =>
      show(message, { type: 'success', duration }),
    [show]
  )

  const error = useCallback(
    (message: string, duration?: number) =>
      show(message, { type: 'error', duration }),
    [show]
  )

  const dismiss = useCallback((toastId: string) => {
    setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== toastId) }))
  }, [])

  const dismissAll = useCallback(() => {
    setState({ toasts: [] })
  }, [])

  const toasts = useMemo(() => state.toasts, [state.toasts])

  return { show, success, error, dismiss, dismissAll, toasts }
}

interface ToastProviderProps {
  children: ReactNode
}

export function ToastProvider({ children }: ToastProviderProps) {
  return children
}

export function ToastList({ toasts, dismiss }: { toasts: Toast[]; dismiss: (id: string) => void }) {
  if (toasts.length === 0) return null
  return (
    <div className="toast-list">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`toast toast--${t.type}`}
          onClick={(e) => {
            // clicking the action button triggers the action, not dismiss
            if ((e.target as HTMLElement).closest('.toast-action')) return
            dismiss(t.id)
          }}
        >
          <div className="toast-message">{t.message}</div>
          {t.action && (
            <button className="toast-action" onClick={(e) => {
              e.stopPropagation()
              t.action.onAction()
              dismiss(t.id)
            }}>
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  )
}
