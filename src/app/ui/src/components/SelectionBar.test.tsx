import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Play, Trash2 } from 'lucide-react'
import { SelectionBar } from './SelectionBar'
import { useSelectionStore } from '@/store/useSelectionStore'

function setup(count = 3, extra: Partial<React.ComponentProps<typeof SelectionBar>> = {}) {
  const props = {
    count,
    onSelectAll: vi.fn(),
    onClear: vi.fn(),
    actions: [
      { id: 'play', label: 'Play selected', icon: Play, onClick: vi.fn() },
      { id: 'remove', label: 'Remove', icon: Trash2, onClick: vi.fn(), danger: true },
    ],
    ...extra,
  }
  const view = render(<SelectionBar {...props} />)
  return { props, ...view }
}

describe('SelectionBar', () => {
  beforeEach(() => {
    useSelectionStore.setState({ selected: new Set() })
  })

  it('shows the count and one icon button per action, plus clear', async () => {
    const user = userEvent.setup()
    const { props } = setup(3)
    expect(screen.getByText('3 selected')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Play selected' }))
    expect(props.actions[0].onClick).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole('button', { name: 'Clear selection' }))
    expect(props.onClear).toHaveBeenCalledTimes(1)
  })

  it('renders nothing with no selection', () => {
    setup(0)
    expect(screen.queryByRole('toolbar')).not.toBeInTheDocument()
  })

  it('Ctrl+A selects all, even with nothing selected', async () => {
    const user = userEvent.setup()
    const { props } = setup(0)
    await user.keyboard('{Control>}a{/Control}')
    expect(props.onSelectAll).toHaveBeenCalledTimes(1)
  })

  it('Escape clears only while something is selected', async () => {
    const user = userEvent.setup()
    const a = setup(2)
    await user.keyboard('{Escape}')
    expect(a.props.onClear).toHaveBeenCalledTimes(1)
    a.unmount()
    const b = setup(0)
    await user.keyboard('{Escape}')
    expect(b.props.onClear).not.toHaveBeenCalled()
  })

  it('leaves the keys alone while a field has text', async () => {
    const user = userEvent.setup()
    const { props } = setup(2, {})
    const input = document.createElement('input')
    input.value = 'abc'
    document.body.appendChild(input)
    input.focus()
    await user.keyboard('{Control>}a{/Control}{Escape}')
    expect(props.onSelectAll).not.toHaveBeenCalled()
    expect(props.onClear).not.toHaveBeenCalled()
    // an empty box (like the library's autofocused search) lets the keys through
    input.value = ''
    await user.keyboard('{Control>}a{/Control}')
    expect(props.onSelectAll).toHaveBeenCalledTimes(1)
    input.remove()
  })

  it('leaves the keys alone while a dialog is open', async () => {
    const user = userEvent.setup()
    const { props } = setup(2)
    const dlg = document.createElement('div')
    dlg.setAttribute('role', 'dialog')
    document.body.appendChild(dlg)
    await user.keyboard('{Control>}a{/Control}{Escape}')
    expect(props.onSelectAll).not.toHaveBeenCalled()
    expect(props.onClear).not.toHaveBeenCalled()
    dlg.remove()
  })

  it('clears the selection when the page goes away', () => {
    useSelectionStore.setState({ selected: new Set(['/a']) })
    const { unmount } = setup(1)
    unmount()
    expect(useSelectionStore.getState().selected.size).toBe(0)
  })

  it('a disabled action does not fire', async () => {
    const user = userEvent.setup()
    const onClick = vi.fn()
    setup(1, { actions: [{ id: 'paste', label: 'Paste at end', icon: Play, onClick, disabled: true }] })
    await user.click(screen.getByRole('button', { name: 'Paste at end' }))
    expect(onClick).not.toHaveBeenCalled()
  })
})
