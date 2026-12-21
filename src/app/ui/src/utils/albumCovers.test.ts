import { describe, expect, it } from 'vitest'
import { albumCoverPaths } from './albumCovers'

const row = (crate_rel: string, albumartist: string, album: string) =>
  ({ crate_rel, albumartist, album }) as never

describe('albumCoverPaths', () => {
  it('shares one cover across an album and leaves loose tracks alone', () => {
    const rows = [row('a/1', 'A', 'X'), row('a/2', 'A', 'X'), row('s/1', 'A', ''), row('s/2', 'A', '')]
    const cover = albumCoverPaths(rows)
    expect(rows.map(cover)).toEqual(['a/1', 'a/1', 's/1', 's/2'])
  })
})
