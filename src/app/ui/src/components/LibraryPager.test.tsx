import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { LibraryPager, pageCount } from './LibraryPager'

describe('LibraryPager', () => {
  it('counts pages', () => {
    expect(pageCount(0, 100)).toBe(1)
    expect(pageCount(100, 100)).toBe(1)
    expect(pageCount(101, 100)).toBe(2)
  })

  it('shows nothing for an empty library', () => {
    const { container } = render(<LibraryPager page={1} size={100} total={0} onPage={vi.fn()} onSize={vi.fn()} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('shows the range and disables previous on the first page', async () => {
    const onPage = vi.fn()
    render(<LibraryPager page={1} size={100} total={250} onPage={onPage} onSize={vi.fn()} />)
    expect(screen.getByText(/page 1 of 3/)).toHaveTextContent('tracks 1–100 of 250')
    expect(screen.getByRole('button', { name: 'previous' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'next' }))
    expect(onPage).toHaveBeenCalledWith(2)
  })

  it('disables next on the last page and clips the range', () => {
    render(<LibraryPager page={3} size={100} total={250} onPage={vi.fn()} onSize={vi.fn()} />)
    expect(screen.getByText(/page 3 of 3/)).toHaveTextContent('tracks 201–250 of 250')
    expect(screen.getByRole('button', { name: 'next' })).toBeDisabled()
  })

  it('reports a page-size change', async () => {
    const onSize = vi.fn()
    render(<LibraryPager page={1} size={100} total={250} onPage={vi.fn()} onSize={onSize} />)
    await userEvent.selectOptions(screen.getByLabelText('per page'), '250')
    expect(onSize).toHaveBeenCalledWith(250)
  })
})
