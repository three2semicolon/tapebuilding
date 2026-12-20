import { describe, it, expect, beforeAll } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu'
import { MenuItems } from './TrackMenu'
import { menuCollisionPadding } from '@/utils/playerBar'

beforeAll(() => {
  // jsdom lacks these; Radix popper measures with them
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  Element.prototype.scrollIntoView ??= () => {}
})

const LONG = 'A very long playlist name that keeps going and going and going on'

describe('track menu', () => {
  it('clears the player bar and uses a long name safely', async () => {
    expect(LONG.length).toBeGreaterThanOrEqual(60)
    // the 72px player bar plus breathing room
    expect(menuCollisionPadding().bottom).toBeGreaterThanOrEqual(72)

    const user = userEvent.setup()
    const noop = () => {}
    render(
      <DropdownMenuPrimitive.Root open>
        <DropdownMenuPrimitive.Trigger>t</DropdownMenuPrimitive.Trigger>
        <DropdownMenuPrimitive.Content className="track-menu">
          <MenuItems
            P={DropdownMenuPrimitive}
            selectedPaths={['/c/a.mp3']}
            playlist={null}
            playlists={[LONG, 'short']}
            trackMembership={{}}
            onAddToPlaylist={noop}
            onRemoveFromPlaylist={noop}
            onCopy={noop}
            onCut={noop}
            onPasteAfter={noop}
            onPasteEnd={noop}
            onMoveToTop={noop}
            onMoveToBottom={noop}
            onCopyBotUrl={noop}
            onCopyPath={noop}
            onGoToArtist={noop}
            onGoToAlbum={noop}
            onEditTags={noop}
            onRelink={noop}
            onDownload={noop}
            onLinkToFile={noop}
            onDetach={noop}
            onReattach={noop}
          />
        </DropdownMenuPrimitive.Content>
      </DropdownMenuPrimitive.Root>
    )

    const trigger = screen.getByText('Add to playlist')
    trigger.focus()
    await user.keyboard('{ArrowRight}')

    const name = await screen.findByText(LONG)
    expect(name).toHaveClass('track-menu-ellipsis')
    expect(name).toHaveAttribute('title', LONG)
  })
})
