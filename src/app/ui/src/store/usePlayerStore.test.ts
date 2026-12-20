import { describe, it, expect, beforeEach } from 'vitest'
import { usePlayerStore, type PlayerTrack } from './usePlayerStore'

const t = (n: number): PlayerTrack => ({
  path: `a/${n}.mp3`,
  crateRel: `a/${n}.mp3`,
  title: `Song ${n}`,
  artist: 'Artist',
  album: 'Album',
  duration: 200,
})
const tracks = (...ns: number[]) => ns.map(t)
const st = () => usePlayerStore.getState()
const titles = () => st().queue.map((q) => q.title)
/** What plays after the current track, following next() until the queue ends. */
function playOut(): number[] {
  const seen: number[] = []
  for (let i = 0; i < 100 && st().currentIndex != null; i++) {
    seen.push(st().currentIndex!)
    st().next()
  }
  return seen
}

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

describe('shuffle order', () => {
  it('plays every track exactly once per round', () => {
    st().playQueue(tracks(1, 2, 3, 4, 5, 6), 2)
    st().toggleShuffle()
    expect(st().order).toHaveLength(6)
    expect(st().order![0]).toBe(2)
    const seen = playOut()
    expect([...seen].sort()).toEqual([0, 1, 2, 3, 4, 5])
    expect(st().isPlaying).toBe(false)
  })

  it('turning shuffle off drops the order and resumes in queue order', () => {
    st().playQueue(tracks(1, 2, 3), 1)
    st().toggleShuffle()
    st().toggleShuffle()
    expect(st().order).toBeNull()
    st().next()
    expect(st().currentIndex).toBe(2)
  })

  it('playQueue with shuffle already on builds an order led by the start track', () => {
    usePlayerStore.setState({ shuffle: true })
    st().playQueue(tracks(1, 2, 3, 4), 3)
    expect(st().order![0]).toBe(3)
    expect([...st().order!].sort()).toEqual([0, 1, 2, 3])
  })

  it('playShuffled starts on the first of the order', () => {
    st().playShuffled(tracks(1, 2, 3, 4))
    expect(st().shuffle).toBe(true)
    expect(st().currentIndex).toBe(st().order![0])
  })

  it('previous walks back along the order, and next goes forward again', () => {
    st().playQueue(tracks(1, 2, 3, 4), 0)
    st().toggleShuffle()
    const order = st().order!
    st().next()
    st().next()
    expect(st().currentIndex).toBe(order[2])
    st().previous()
    expect(st().currentIndex).toBe(order[1])
    st().next()
    expect(st().currentIndex).toBe(order[2])
  })

  it('repeat all reshuffles at the end of a round without repeating the last track at once', () => {
    st().playQueue(tracks(1, 2, 3), 0)
    st().toggleShuffle()
    usePlayerStore.setState({ repeat: 'all' })
    for (let round = 0; round < 20; round++) {
      st().next()
      st().next()
      const last = st().currentIndex
      st().next()
      expect(st().currentIndex).not.toBe(last)
      expect(st().isPlaying).toBe(true)
      expect([...st().order!].sort()).toEqual([0, 1, 2])
    }
  })

  it('repeat all with a single track keeps playing it', () => {
    st().playQueue(tracks(1), 0)
    st().toggleShuffle()
    usePlayerStore.setState({ repeat: 'all' })
    st().next()
    expect(st().currentIndex).toBe(0)
    expect(st().isPlaying).toBe(true)
  })

  it('jumping to a queue entry keeps the order valid', () => {
    st().playQueue(tracks(1, 2, 3, 4), 0)
    st().toggleShuffle()
    const order = [...st().order!]
    st().setTrack(st().queue[2], 2)
    expect(st().order).toEqual(order)
    const seen = playOut()
    expect(seen[0]).toBe(2)
    expect(seen).toEqual(order.slice(order.indexOf(2)))
  })
})

describe('addToQueue / addManyToQueue', () => {
  it('appends to the queue in order', () => {
    st().playQueue(tracks(1, 2), 0)
    st().addToQueue(t(3))
    st().addManyToQueue(tracks(4, 5))
    expect(titles()).toEqual(['Song 1', 'Song 2', 'Song 3', 'Song 4', 'Song 5'])
    expect(st().currentIndex).toBe(0)
  })

  it('does nothing for an empty list', () => {
    st().playQueue(tracks(1), 0)
    st().addManyToQueue([])
    expect(st().queue).toHaveLength(1)
  })

  it('adds to the end of the shuffle order, so they play after everything already due', () => {
    st().playQueue(tracks(1, 2, 3), 0)
    st().toggleShuffle()
    const before = [...st().order!]
    st().addManyToQueue(tracks(4, 5))
    expect(st().order).toEqual([...before, 3, 4])
  })

  it('does not start playback by itself', () => {
    st().addToQueue(t(1))
    expect(st().track).toBeNull()
    expect(st().isPlaying).toBe(false)
  })
})

describe('playNext', () => {
  it('inserts right after the current track, in the given order', () => {
    st().playQueue(tracks(1, 2, 3), 1)
    st().playNext(tracks(8, 9))
    expect(titles()).toEqual(['Song 1', 'Song 2', 'Song 8', 'Song 9', 'Song 3'])
    expect(st().currentIndex).toBe(1)
    st().next()
    expect(st().track?.title).toBe('Song 8')
    st().next()
    expect(st().track?.title).toBe('Song 9')
  })

  it('stacks: a second playNext goes ahead of the first batch', () => {
    st().playQueue(tracks(1, 2), 0)
    st().playNext(tracks(8))
    st().playNext(tracks(9))
    expect(titles()).toEqual(['Song 1', 'Song 9', 'Song 8', 'Song 2'])
  })

  it('under shuffle, the inserted tracks play immediately after the current one', () => {
    st().playQueue(tracks(1, 2, 3, 4), 0)
    st().toggleShuffle()
    const visited = [st().currentIndex!]
    st().next()
    visited.push(st().currentIndex!)
    st().playNext(tracks(8, 9))
    expect(st().order).toHaveLength(6)
    expect([...st().order!].sort()).toEqual([0, 1, 2, 3, 4, 5])
    st().next()
    expect(st().track?.title).toBe('Song 8')
    visited.push(st().currentIndex!)
    st().next()
    expect(st().track?.title).toBe('Song 9')
    // the rest of the round still plays every remaining track once
    visited.push(...playOut())
    expect([...visited].sort()).toEqual([0, 1, 2, 3, 4, 5])
  })

  it('starts playing when nothing is, and appends to what is left in the queue', () => {
    st().playNext(tracks(1, 2))
    expect(st().track?.title).toBe('Song 1')
    expect(st().isPlaying).toBe(true)
    expect(titles()).toEqual(['Song 1', 'Song 2'])
  })

  it('after the queue finished, plays the new tracks rather than restarting the old ones', () => {
    st().playQueue(tracks(1), 0)
    st().next() // runs off the end
    expect(st().track).toBeNull()
    st().playNext(tracks(9))
    expect(st().track?.title).toBe('Song 9')
    expect(st().currentIndex).toBe(1)
  })

  it('does not change play/pause when something is loaded', () => {
    st().playQueue(tracks(1, 2), 0)
    st().pause()
    st().playNext(tracks(9))
    expect(st().isPlaying).toBe(false)
  })

  it('ignores an empty list', () => {
    st().playQueue(tracks(1, 2), 0)
    st().playNext([])
    expect(st().queue).toHaveLength(2)
  })
})

describe('removeFromQueue', () => {
  it('removes an entry after the current track and keeps the current index', () => {
    st().playQueue(tracks(1, 2, 3), 0)
    st().removeFromQueue(2)
    expect(titles()).toEqual(['Song 1', 'Song 2'])
    expect(st().currentIndex).toBe(0)
  })

  it('removing an entry before the current track shifts the current index down', () => {
    st().playQueue(tracks(1, 2, 3), 2)
    st().removeFromQueue(0)
    expect(st().currentIndex).toBe(1)
    expect(st().track?.title).toBe('Song 3')
    expect(st().queue[st().currentIndex!].title).toBe('Song 3')
  })

  it('refuses to remove the playing track', () => {
    st().playQueue(tracks(1, 2, 3), 1)
    st().removeFromQueue(1)
    expect(st().queue).toHaveLength(3)
    expect(st().currentIndex).toBe(1)
  })

  it('ignores out-of-range indices', () => {
    st().playQueue(tracks(1, 2), 0)
    st().removeFromQueue(5)
    st().removeFromQueue(-1)
    expect(st().queue).toHaveLength(2)
  })

  it('keeps the shuffle order intact for what is left', () => {
    st().playQueue(tracks(1, 2, 3, 4, 5), 2)
    st().toggleShuffle()
    const doomed = st().order!.find((i) => i !== 2)!
    const remaining = st().queue.filter((_, i) => i !== doomed).map((q) => q.title)
    st().removeFromQueue(doomed)
    expect([...st().order!].sort()).toEqual([0, 1, 2, 3])
    const seen = playOut()
    expect(seen).toHaveLength(4)
    // every remaining track played exactly once
    expect(new Set(seen.map((i) => st().queue[i].title)).size).toBe(4)
    expect(st().queue.map((q) => q.title)).toEqual(remaining)
  })

  it('works when nothing is playing', () => {
    st().addManyToQueue(tracks(1, 2, 3))
    st().removeFromQueue(0)
    expect(titles()).toEqual(['Song 2', 'Song 3'])
    expect(st().currentIndex).toBeNull()
  })
})

describe('clearQueue', () => {
  it('empties everything but leaves shuffle on with an empty order', () => {
    st().playQueue(tracks(1, 2, 3), 0)
    st().toggleShuffle()
    st().clearQueue()
    expect(st().queue).toEqual([])
    expect(st().track).toBeNull()
    expect(st().shuffle).toBe(true)
    expect(st().order).toEqual([])
    // and the next thing queued still behaves under shuffle
    st().playNext(tracks(7, 8, 9))
    expect(st().currentIndex).toBe(0)
    expect([...st().order!].sort()).toEqual([0, 1, 2])
  })
})

describe('setTrack without an index', () => {
  it('appends and plays the track; under shuffle it slots in after the current one', () => {
    st().playQueue(tracks(1, 2, 3), 0)
    st().toggleShuffle()
    st().setTrack(t(9))
    expect(st().currentIndex).toBe(3)
    expect(st().track?.title).toBe('Song 9')
    expect([...st().order!].sort()).toEqual([0, 1, 2, 3])
    expect(playOut()).toHaveLength(st().order!.length - st().order!.indexOf(3))
  })
})

describe('moveQueueItem', () => {
  it('moves a track in the queue and keeps the playing track playing', () => {
    st().playQueue(tracks(1, 2, 3, 4), 1)
    st().moveQueueItem(3, 0)
    expect(titles()).toEqual(['Song 4', 'Song 1', 'Song 2', 'Song 3'])
    expect(st().currentIndex).toBe(2)
    expect(st().track?.title).toBe('Song 2')
    st().next()
    expect(st().track?.title).toBe('Song 3')
  })

  it('moving the playing track itself follows it', () => {
    st().playQueue(tracks(1, 2, 3), 0)
    st().moveQueueItem(0, 2)
    expect(titles()).toEqual(['Song 2', 'Song 3', 'Song 1'])
    expect(st().currentIndex).toBe(2)
    expect(st().track?.title).toBe('Song 1')
  })

  it('moving something over the playing track from either side keeps the index right', () => {
    st().playQueue(tracks(1, 2, 3, 4), 2)
    st().moveQueueItem(0, 3) // from before the current track to after it
    expect(st().queue[st().currentIndex!].title).toBe('Song 3')
    st().moveQueueItem(3, 0) // and back
    expect(st().queue[st().currentIndex!].title).toBe('Song 3')
    expect(titles()).toEqual(['Song 1', 'Song 2', 'Song 3', 'Song 4'])
  })

  it('under shuffle it changes the play order, not the queue', () => {
    st().playQueue(tracks(1, 2, 3, 4), 0)
    usePlayerStore.setState({ shuffle: true, order: [0, 2, 3, 1] })
    st().moveQueueItem(3, 1) // Song 2 (queue index 1) now plays right after the current track
    expect(st().order).toEqual([0, 1, 2, 3])
    expect(titles()).toEqual(['Song 1', 'Song 2', 'Song 3', 'Song 4'])
    st().next()
    expect(st().track?.title).toBe('Song 2')
  })

  it('ignores no-op and out-of-range moves', () => {
    st().playQueue(tracks(1, 2, 3), 0)
    st().moveQueueItem(1, 1)
    st().moveQueueItem(-1, 2)
    st().moveQueueItem(0, 3)
    expect(titles()).toEqual(['Song 1', 'Song 2', 'Song 3'])
  })
})
