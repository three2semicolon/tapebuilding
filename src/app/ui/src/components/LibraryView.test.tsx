import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { LibraryView } from './LibraryView'
import { api } from '@/services/api'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: false, refetchOnWindowFocus: false },
  },
})

function renderView() {
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/library']}>
        <LibraryView />
      </MemoryRouter>
    </QueryClientProvider>
  )
}

describe('LibraryView search focus', () => {
  beforeEach(() => {
    vi.spyOn(api, 'getLibrary').mockResolvedValue({
      total: 0,
      rows: [],
      archive_path: '',
      scanning: false,
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('keeps focus on the search input while typing and sends one request after debounce', async () => {
    renderView()

    const input = screen.getByPlaceholderText('artist / album / title / year')

    // Initial request fires on mount with empty query
    expect(api.getLibrary).toHaveBeenCalledTimes(1)
    expect(api.getLibrary).toHaveBeenLastCalledWith(
      expect.objectContaining({ q: undefined })
    )

    // Input is focused by the mount effect
    expect(document.activeElement).toBe(input)

    // Type 10 characters; each keystroke resets the 250 ms debounce
    const user = userEvent.setup()
    await user.type(input, 'aaaaaaaaaa')

    // Focus is retained while typing
    expect(document.activeElement).toBe(input)

    // Only the initial request so far (debounce collapses keystrokes)
    expect(api.getLibrary).toHaveBeenCalledTimes(1)

    // Wait for the 250 ms debounce to commit and trigger a single refetch
    await waitFor(() => {
      expect(api.getLibrary).toHaveBeenCalledTimes(2)
    }, { timeout: 2000 })

    // The second request carries the full typed query
    expect(api.getLibrary).toHaveBeenLastCalledWith(
      expect.objectContaining({ q: 'aaaaaaaaaa' })
    )

    // Focus is still on the input after the request
    expect(document.activeElement).toBe(input)
  })
})
