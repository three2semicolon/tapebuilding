import { describe, it, expect } from 'vitest'
import { shellPageTitle } from './AppShell'

describe('shellPageTitle', () => {
  it('names the simple routes', () => {
    expect(shellPageTitle('/playlists')).toBe('playlists · the crate')
    expect(shellPageTitle('/duplicates/')).toBe('duplicates · the crate')
    expect(shellPageTitle('/playlist/Mix.m3u8/match-review')).toBe('match review · the crate')
  })

  it('leaves the pages that set their own title alone', () => {
    for (const p of ['/library', '/album/x', '/artist/A', '/playlist/Mix.m3u8', '/']) {
      expect(shellPageTitle(p)).toBeNull()
    }
  })
})
