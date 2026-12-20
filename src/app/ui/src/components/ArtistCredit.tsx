/**
 * ArtistCredit - a credit such as "A/B" shown as one link per artist (U-12).
 *
 * Each name goes to its own artist page; names are separated by ", " (the same
 * join the backend uses to render a credit). A credit that names nobody (empty,
 * or only slashes) is shown as plain text.
 */

import { Fragment } from 'react'
import { useNavigate } from 'react-router-dom'
import { artistPath, splitSlashCredit } from '@/utils/artistCredit'

interface ArtistCreditProps {
  credit: string
  /** `button` for the player bar, `link` (an anchor) elsewhere. */
  variant?: 'link' | 'button'
  className?: string
}

export function ArtistCredit({ credit, variant = 'link', className }: ArtistCreditProps) {
  const navigate = useNavigate()
  const names = splitSlashCredit(credit)
  if (names.length === 0) return <>{credit}</>

  return (
    <>
      {names.map((name, i) => (
        <Fragment key={`${name}-${i}`}>
          {i > 0 && ', '}
          {variant === 'button' ? (
            <button
              type="button"
              className={className}
              title={`Go to artist: ${name}`}
              onClick={() => navigate(artistPath(name))}
            >
              {name}
            </button>
          ) : (
            <a
              href="#"
              className={className}
              onClick={(e) => {
                e.preventDefault()
                navigate(artistPath(name))
              }}
            >
              {name}
            </a>
          )}
        </Fragment>
      ))}
    </>
  )
}
