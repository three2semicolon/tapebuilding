import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ViewToggle } from './ViewToggle'

describe('ViewToggle', () => {
  it('names the view it switches to and reports it', async () => {
    const onChange = vi.fn()
    const { rerender } = render(<ViewToggle value="list" onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: 'grid' }))
    expect(onChange).toHaveBeenLastCalledWith('grid')
    rerender(<ViewToggle value="grid" onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: 'list' }))
    expect(onChange).toHaveBeenLastCalledWith('list')
  })

  it('can call the grid something else', () => {
    render(<ViewToggle value="list" onChange={vi.fn()} gridLabel="cards" />)
    expect(screen.getByRole('button', { name: 'cards' })).toBeInTheDocument()
  })
})
