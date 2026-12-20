/**
 * PlaylistRow - compact one-line playlist entry for the list layout.
 */

import { playlistDisplayName, type Playlist } from '@/services/api'
import { CoverImage } from './CoverImage'

interface PlaylistRowProps {
  playlist: Playlist
  onClick: (name: string) => void
  onDelete?: (name: string, e: React.MouseEvent) => void
}

function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds || 0))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return h > 0 ? `${h}h ${m}m` : `${m}m`
}

export function PlaylistRow({ playlist, onClick, onDelete }: PlaylistRowProps) {
  return (
    <div className="playlist-row" onClick={() => onClick(playlist.name)}>
      <CoverImage playlist={playlist} size={40} />
      <div className="name" title={playlistDisplayName(playlist.name)}>{playlistDisplayName(playlist.name)}</div>
      <span className={`tag ${playlist.kind}`}>{playlist.kind}</span>
      <span className="muted">
        {playlist.count} track{playlist.count !== 1 ? 's' : ''}
      </span>
      <span className="muted">{formatDuration(playlist.duration)}</span>
      {onDelete ? (
        <button
          className="btn small danger"
          onClick={(e) => {
            e.stopPropagation()
            onDelete(playlist.name, e)
          }}
        >
          delete
        </button>
      ) : (
        <span />
      )}
    </div>
  )
}
