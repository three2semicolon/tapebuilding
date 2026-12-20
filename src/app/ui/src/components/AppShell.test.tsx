import { describe, it, expect } from 'vitest'
import { shellPageTitle } from './AppShell'

describe('shellPageTitle', () => {
  it('names the simple routes', () => {
    expect(shellPageTitle('/playlists')).toBe('playlists · tapedeck')
    expect(shellPageTitle('/duplicates/')).toBe('duplicates · tapedeck')
    expect(shellPageTitle('/playlist/Mix.m3u8/match-review')).toBe('match review · tapedeck')
  })

  it('leaves the pages that set their own title alone', () => {
    for (const p of ['/library', '/album/x', '/artist/A', '/playlist/Mix.m3u8', '/']) {
      expect(shellPageTitle(p)).toBeNull()
    }
  })
})
