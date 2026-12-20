import { describe, it, expect, beforeEach, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { QueueDrawer } from './QueueDrawer'
import { usePlayerStore, type PlayerTrack } from '@/store/usePlayerStore'

const dnd = vi.hoisted(() => ({ onDragEnd: null as null | ((e: unknown) => void) }))
vi.mock('@dnd-kit/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dnd-kit/core')>()
  return {
    ...actual,
    DndContext: (props: { onDragEnd?: (e: unknown) => void; children?: React.ReactNode }) => {
      dnd.onDragEnd = props.onDragEnd ?? null
      return <actual.DndContext {...(props as object)} />
    },
  }
})

// the virtualizer needs layout, which jsdom doesn't have: render a window of rows
const WINDOW = 12
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count, estimateSize }: { count: number; estimateSize: () => number }) => ({
    getTotalSize: () => count * estimateSize(),
    getVirtualItems: () =>
      Array.from({ length: Math.min(count, WINDOW) }, (_, index) => ({
        index,
        key: index,
        start: index * estimateSize(),
        size: estimateSize(),
      })),
    scrollToIndex: vi.fn(),
  }),
}))

const t = (n: number): PlayerTrack => ({
  path: `a/${n}.mp3`,
  crateRel: `a/${n}.mp3`,
  title: `Song ${n}`,
  artist: 'Artist',
  album: 'Album',
  duration: 200,
})

beforeEach(() => {
  usePlayerStore.setState({
    track: null,
    isPlaying: false,
    queue: [],
    currentIndex: null,
    shuffle: false,
    repeat: 'off',
    order: null,
  })
})

describe('queue drawer', () => {
  it('renders nothing when closed', () => {
    const { container } = render(<QueueDrawer open={false} onOpenChange={() => {}} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('says so when the queue is empty', () => {
    render(<QueueDrawer open onOpenChange={() => {}} />)
    expect(screen.getByText('queue is empty')).toBeInTheDocument()
  })

  it('only renders the virtual window of a big queue', () => {
    act(() => usePlayerStore.getState().playQueue(Array.from({ length: 5000 }, (_, i) => t(i + 1)), 0))
    render(<QueueDrawer open onOpenChange={() => {}} />)
    expect(document.querySelectorAll('.queue-drawer-row')).toHaveLength(WINDOW)
  })

  it('marks the current track and gives it no remove button', () => {
    act(() => usePlayerStore.getState().playQueue([t(1), t(2), t(3)], 1))
    render(<QueueDrawer open onOpenChange={() => {}} />)
    const rows = document.querySelectorAll('.queue-drawer-row')
    expect(rows[1]).toHaveClass('current')
    expect(rows[1].querySelector('button[title="remove"]')).toBeNull()
    expect(rows[0].querySelector('button[title="remove"]')).not.toBeNull()
  })

  it('removes a queued track without starting or closing anything', () => {
    const onOpenChange = vi.fn()
    act(() => usePlayerStore.getState().playQueue([t(1), t(2), t(3)], 0))
    render(<QueueDrawer open onOpenChange={onOpenChange} />)
    const rows = document.querySelectorAll('.queue-drawer-row')
    fireEvent.click(rows[2].querySelector('button[title="remove"]')!)
    expect(usePlayerStore.getState().queue.map((q) => q.title)).toEqual(['Song 1', 'Song 2'])
    expect(usePlayerStore.getState().currentIndex).toBe(0)
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('clicking a row jumps to it and closes the drawer', () => {
    const onOpenChange = vi.fn()
    act(() => usePlayerStore.getState().playQueue([t(1), t(2), t(3)], 0))
    render(<QueueDrawer open onOpenChange={onOpenChange} />)
    fireEvent.click(screen.getByText('Song 3'))
    expect(usePlayerStore.getState().currentIndex).toBe(2)
    expect(usePlayerStore.getState().track?.title).toBe('Song 3')
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('with shuffle on, lists rows in play order and acts on the right queue entry', () => {
    const onOpenChange = vi.fn()
    act(() => usePlayerStore.getState().playQueue([t(1), t(2), t(3), t(4)], 0))
    act(() => usePlayerStore.setState({ shuffle: true, order: [0, 3, 1, 2] }))
    render(<QueueDrawer open onOpenChange={onOpenChange} />)
    const titles = () => Array.from(document.querySelectorAll('.queue-drawer-title')).map((e) => e.textContent)
    expect(titles()).toEqual(['Song 1', 'Song 4', 'Song 2', 'Song 3'])
    expect(Array.from(document.querySelectorAll('.queue-drawer-index')).map((e) => e.textContent)).toEqual(['1', '2', '3', '4'])

    // the first row after the current one is what next() plays
    act(() => usePlayerStore.getState().next())
    expect(usePlayerStore.getState().track?.title).toBe('Song 4')
    expect(document.querySelector('.queue-drawer-row.current .queue-drawer-title')?.textContent).toBe('Song 4')

    // removing the row for Song 2 removes Song 2, not the track at that queue position
    const row = Array.from(document.querySelectorAll('.queue-drawer-row')).find((r) => r.textContent?.includes('Song 2'))!
    fireEvent.click(row.querySelector('button[title="remove"]')!)
    expect(usePlayerStore.getState().queue.map((q) => q.title)).toEqual(['Song 1', 'Song 3', 'Song 4'])
    expect(titles()).toEqual(['Song 1', 'Song 4', 'Song 3'])

    // clicking a row jumps to that entry
    fireEvent.click(screen.getByText('Song 3'))
    expect(usePlayerStore.getState().track?.title).toBe('Song 3')
  })

  const drop = (from: number, to: number) =>
    act(() => dnd.onDragEnd!({ active: { id: String(from) }, over: { id: String(to) } }))

  it('every row has a drag handle', () => {
    act(() => usePlayerStore.getState().playQueue([t(1), t(2), t(3)], 0))
    render(<QueueDrawer open onOpenChange={() => {}} />)
    expect(document.querySelectorAll('.queue-drawer-handle')).toHaveLength(3)
  })

  it('places rows with top, not a transform (dnd-kit measures rows with transforms stripped)', () => {
    act(() => usePlayerStore.getState().playQueue([t(1), t(2), t(3)], 0))
    render(<QueueDrawer open onOpenChange={() => {}} />)
    const rows = Array.from(document.querySelectorAll<HTMLElement>('.queue-drawer-row'))
    expect(rows.map((r) => r.style.top)).toEqual(['0px', '52px', '104px'])
    for (const r of rows) expect(r.style.transform).not.toContain('translateY')
  })

  it('dropping a row reorders the queue and keeps the playing track', () => {
    act(() => usePlayerStore.getState().playQueue([t(1), t(2), t(3), t(4)], 1))
    render(<QueueDrawer open onOpenChange={() => {}} />)
    drop(3, 0)
    expect(usePlayerStore.getState().queue.map((q) => q.title)).toEqual(['Song 4', 'Song 1', 'Song 2', 'Song 3'])
    expect(usePlayerStore.getState().track?.title).toBe('Song 2')
    expect(document.querySelector('.queue-drawer-row.current .queue-drawer-title')?.textContent).toBe('Song 2')
  })

  it('under shuffle a drop changes what plays next', () => {
    act(() => usePlayerStore.getState().playQueue([t(1), t(2), t(3), t(4)], 0))
    act(() => usePlayerStore.setState({ shuffle: true, order: [0, 3, 1, 2] }))
    render(<QueueDrawer open onOpenChange={() => {}} />)
    // ids are queue indices: drag Song 3 (id 2, row 4) onto Song 4 (id 3, row 2)
    drop(2, 3)
    expect(usePlayerStore.getState().order).toEqual([0, 2, 3, 1])
    act(() => usePlayerStore.getState().next())
    expect(usePlayerStore.getState().track?.title).toBe('Song 3')
  })

  it('a drop on itself or outside the list does nothing', () => {
    act(() => usePlayerStore.getState().playQueue([t(1), t(2)], 0))
    render(<QueueDrawer open onOpenChange={() => {}} />)
    drop(1, 1)
    act(() => dnd.onDragEnd!({ active: { id: '1' }, over: null }))
    expect(usePlayerStore.getState().queue.map((q) => q.title)).toEqual(['Song 1', 'Song 2'])
  })

  it('clicking the handle does not jump to the track', () => {
    const onOpenChange = vi.fn()
    act(() => usePlayerStore.getState().playQueue([t(1), t(2)], 0))
    render(<QueueDrawer open onOpenChange={onOpenChange} />)
    fireEvent.click(document.querySelectorAll('.queue-drawer-handle')[1])
    expect(usePlayerStore.getState().currentIndex).toBe(0)
    expect(onOpenChange).not.toHaveBeenCalled()
  })
})
