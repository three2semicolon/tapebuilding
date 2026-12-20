import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { TrackTable } from './TrackTable'
import { type LibraryRow } from '@/services/api'

// the virtualizer needs layout, which jsdom doesn't have
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count, estimateSize }: { count: number; estimateSize: () => number }) => ({
    getTotalSize: () => count * estimateSize(),
    getVirtualItems: () =>
      Array.from({ length: count }, (_, index) => ({
        index,
        key: index,
        start: index * estimateSize(),
        size: estimateSize(),
      })),
  }),
}))

const rows: LibraryRow[] = [1, 2, 3, 4].map((n) => ({
  path: `/crate/a/${n}.mp3`,
  crate_rel: `a/${n}.mp3`,
  artist: 'Artist',
  albumartist: 'Artist',
  album: 'Album',
  title: `Song ${n}`,
  track: n,
  disc: 1,
  year: 2020,
  length: 100,
  url: '',
}))

function renderTable(props = {}) {
  return render(
    <MemoryRouter>
      <TrackTable tracks={rows} selected={[]} {...props} />
    </MemoryRouter>
  )
}

const rowOf = (title: string) => screen.getByText(title).closest('.track-row') as HTMLElement

describe('TrackTable click behavior', () => {
  it('plain click plays and does not select', () => {
    const onRowClick = vi.fn()
    const onSelectionChange = vi.fn()
    renderTable({ onRowClick, onSelectionChange })
    fireEvent.click(rowOf('Song 2'))
    expect(onRowClick).toHaveBeenCalledWith(rows[1])
    expect(onSelectionChange).not.toHaveBeenCalled()
  })

  it('shift-click selects a range from the last clicked row, without playing', () => {
    const onRowClick = vi.fn()
    const onSelectionChange = vi.fn()
    renderTable({ onRowClick, onSelectionChange })
    fireEvent.click(rowOf('Song 1')) // plays + sets the anchor
    onRowClick.mockClear()
    fireEvent.click(rowOf('Song 3'), { shiftKey: true })
    expect(onSelectionChange).toHaveBeenLastCalledWith([rows[0].path, rows[1].path, rows[2].path])
    expect(onRowClick).not.toHaveBeenCalled()
  })

  it('ctrl-click toggles a single row, without playing', () => {
    const onRowClick = vi.fn()
    const onSelectionChange = vi.fn()
    renderTable({ onRowClick, onSelectionChange })
    fireEvent.click(rowOf('Song 2'), { ctrlKey: true })
    expect(onSelectionChange).toHaveBeenLastCalledWith([rows[1].path])
    expect(onRowClick).not.toHaveBeenCalled()
  })

  it('plain click clears an existing selection', () => {
    const onSelectionChange = vi.fn()
    renderTable({ selected: [rows[0].path], onSelectionChange, onRowClick: vi.fn() })
    fireEvent.click(rowOf('Song 3'))
    expect(onSelectionChange).toHaveBeenLastCalledWith([])
  })
})
