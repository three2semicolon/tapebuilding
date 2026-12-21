import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AppShell } from './AppShell'

// every api call answers with an empty list; the shell only needs to render
vi.mock('@/services/api', async (orig) => {
  const real = await orig<typeof import('@/services/api')>()
  const none = vi.fn().mockResolvedValue({ playlists: [], jobs: [], albums: [], artists: [], rows: [], total: 0 })
  return { ...real, api: new Proxy({}, { get: () => none }) }
})

function renderShell(path = '/nowhere') {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <AppShell />
      </MemoryRouter>
    </QueryClientProvider>
  )
}

const shell = (c: HTMLElement) => c.querySelector('.shell') as HTMLElement

describe('AppShell phone menu (U-36)', () => {
  it('starts closed, opens from the menu button, closes on Escape', () => {
    const { container } = renderShell()
    const btn = screen.getByRole('button', { name: 'Open menu' })
    expect(btn).toHaveAttribute('aria-expanded', 'false')
    expect(shell(container)).not.toHaveClass('menu-open')
    expect(container.querySelector('.phone-backdrop')).toBeNull()

    fireEvent.click(btn)
    expect(btn).toHaveAttribute('aria-expanded', 'true')
    expect(shell(container)).toHaveClass('menu-open')
    expect(container.querySelector('.phone-backdrop')).not.toBeNull()

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(shell(container)).not.toHaveClass('menu-open')
  })

  it('closes when the backdrop is tapped', () => {
    const { container } = renderShell()
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }))
    fireEvent.click(container.querySelector('.phone-backdrop')!)
    expect(shell(container)).not.toHaveClass('menu-open')
  })

  it('closes when the page changes', () => {
    const { container } = renderShell()
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }))
    expect(shell(container)).toHaveClass('menu-open')
    fireEvent.click(screen.getByRole('button', { name: /jobs/i }))
    expect(shell(container)).not.toHaveClass('menu-open')
  })
})
