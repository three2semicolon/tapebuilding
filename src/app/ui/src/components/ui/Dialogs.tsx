/**
 * ConfirmDialog - Radix Dialog-based replacement for window.confirm().
 * Returns a promise that resolves to true/false.
 */

import { useEffect, useState, useCallback } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { X, Check } from 'lucide-react'
import { Icon } from './Icon'

interface ConfirmDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  message: string
  onConfirm: () => void
  onCancel?: () => void
  confirmLabel?: string
  cancelLabel?: string
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  message,
  onConfirm,
  onCancel,
  confirmLabel = 'Yes',
  cancelLabel = 'Cancel',
}: ConfirmDialogProps) {
  const [resolved, setResolved] = useState<boolean | null>(null)

  const handleConfirm = useCallback(() => {
    setResolved(true)
    onConfirm()
  }, [onConfirm])

  const handleCancel = useCallback(() => {
    setResolved(false)
    onCancel?.()
  }, [onCancel])

  useEffect(() => {
    if (!open) setResolved(null)
  }, [open])

  if (!open) return null

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Content className="dialog-content">
        <Dialog.Title className="dialog-title">{title}</Dialog.Title>
        <Dialog.Description className="dialog-message">{message}</Dialog.Description>
        <div className="dialog-actions">
          <button className="btn small secondary" onClick={handleCancel}>
            {cancelLabel}
          </button>
          <button className="btn small" onClick={handleConfirm}>
            {confirmLabel}
          </button>
        </div>
      </Dialog.Content>
    </Dialog.Root>
  )
}

/**
 * PromptDialog - Radix Dialog-based replacement for window.prompt().
 * Returns a promise that resolves to the entered string or null.
 */

interface PromptDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  message?: string
  defaultValue?: string
  onSubmit: (value: string) => void
  onCancel?: () => void
  submitLabel?: string
  cancelLabel?: string
}

export function PromptDialog({
  open,
  onOpenChange,
  title,
  message,
  defaultValue = '',
  onSubmit,
  onCancel,
  submitLabel = 'Save',
  cancelLabel = 'Cancel',
}: PromptDialogProps) {
  const [value, setValue] = useState(defaultValue)
  const inputRef = useCallback((node: HTMLInputElement | null) => {
    if (node) node.focus()
  }, [])

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    onSubmit(value)
  }

  const handleCancel = () => {
    onCancel?.()
  }

  if (!open) return null

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Content className="dialog-content">
        <Dialog.Title className="dialog-title">{title}</Dialog.Title>
        {message && <Dialog.Description className="dialog-message">{message}</Dialog.Description>}
        <form onSubmit={handleSubmit} className="dialog-form">
          <input
            ref={inputRef}
            className="dialog-input"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            autoFocus
          />
          <div className="dialog-actions">
            <button className="btn small secondary" type="button" onClick={handleCancel}>
              {cancelLabel}
            </button>
            <button className="btn small" type="submit">
              {submitLabel}
            </button>
          </div>
        </form>
      </Dialog.Content>
    </Dialog.Root>
  )
}

/**
 * useConfirm - hook that returns a confirm() function backed by a dialog.
 * Usage: const { confirm, showConfirm } = useConfirm()
 *        const result = await confirm('Are you sure?')
 */

interface UseConfirmReturn {
  confirm: (title: string, message?: string, opts?: { confirmLabel?: string; cancelLabel?: string }) => Promise<boolean>
  ConfirmDialog: React.ComponentType<ConfirmDialogProps>
}

export function useConfirm(): UseConfirmReturn {
  const [state, setState] = useState<{
    open: boolean
    title: string
    message: string
    resolve: (v: boolean) => void
    confirmLabel?: string
    cancelLabel?: string
  } | null>(null)

  const confirm = (
    title: string,
    message?: string,
    opts?: { confirmLabel?: string; cancelLabel?: string }
  ): Promise<boolean> => {
    return new Promise((resolve) => {
      setState({
        open: true,
        title,
        message: message ?? '',
        resolve,
        confirmLabel: opts?.confirmLabel,
        cancelLabel: opts?.cancelLabel,
      })
    })
  }

  const handleConfirm = () => {
    if (state) state.resolve(true)
    setState(null)
  }

  const handleCancel = () => {
    if (state) state.resolve(false)
    setState(null)
  }

  return {
    confirm,
    ConfirmDialog: (props: ConfirmDialogProps) => {
      if (!state) return null
      return (
        <ConfirmDialog
          open={state.open}
          onOpenChange={(o) => { if (!o) setState(null) }}
          title={state.title}
          message={state.message}
          onConfirm={handleConfirm}
          onCancel={handleCancel}
          confirmLabel={state.confirmLabel ?? props.confirmLabel}
          cancelLabel={state.cancelLabel ?? props.cancelLabel}
        />
      )
    },
  }
}

/**
 * usePrompt - hook that returns a prompt() function backed by a dialog.
 * Usage: const { prompt, PromptDialog } = usePrompt()
 *        const result = await prompt('Enter name:')
 */

interface UsePromptReturn {
  prompt: (title: string, message?: string, defaultValue?: string, opts?: { submitLabel?: string; cancelLabel?: string }) => Promise<string | null>
  PromptDialog: React.ComponentType<PromptDialogProps>
}

export function usePrompt(): UsePromptReturn {
  const [state, setState] = useState<{
    open: boolean
    title: string
    message?: string
    defaultValue: string
    resolve: (v: string | null) => void
  } | null>(null)

  const prompt = (
    title: string,
    message?: string,
    defaultValue = '',
  ): Promise<string | null> => {
    return new Promise((resolve) => {
      setState({ open: true, title, message, defaultValue, resolve })
    })
  }

  const handleSubmit = (value: string) => {
    if (state) state.resolve(value)
    setState(null)
  }

  const handleCancel = () => {
    if (state) state.resolve(null)
    setState(null)
  }

  return {
    prompt,
    PromptDialog: (props: PromptDialogProps) => {
      if (!state) return null
      return (
        <PromptDialog
          open={state.open}
          onOpenChange={(o) => { if (!o) setState(null) }}
          title={state.title}
          message={state.message}
          defaultValue={state.defaultValue}
          onSubmit={handleSubmit}
          onCancel={handleCancel}
          submitLabel={props.submitLabel}
          cancelLabel={props.cancelLabel}
        />
      )
    },
  }
}
