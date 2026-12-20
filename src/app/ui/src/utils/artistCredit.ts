/**
 * Artist credits (U-12).
 *
 * A credit like "A/B" names two artists, because '/' is the tag-level
 * multi-value delimiter. This mirrors `lib.text.split_slash_credit` on the
 * backend: split on '/' only (never ',', '&', 'x', 'vs'), but keep the
 * allowlisted credits whole ('AC/DC'), also inside a longer credit.
 *
 * KEEP `SLASH_CREDIT_ALLOWLIST` IN SYNC with `_LEGITIMATE_SLASH_CREDITS` in
 * `src/lib/text.py`; `tests/app/test_artists.py` fails when they differ.
 */

export const SLASH_CREDIT_ALLOWLIST: readonly string[] = ['AC/DC', '30/70', 'A/T/O/S', 'Mono/Poly']

const LONGEST = Math.max(...SLASH_CREDIT_ALLOWLIST.map((c) => c.split('/').length))

/** The artists named by one credit, in order, stripped. `[]` for an empty credit. */
export function splitSlashCredit(raw: string | null | undefined): string[] {
  if (!raw) return []
  const parts = String(raw).split('/')
  const out: string[] = []
  let i = 0
  while (i < parts.length) {
    let joined = ''
    for (let n = Math.min(LONGEST, parts.length - i); n > 1; n--) {
      const candidate = parts.slice(i, i + n).join('/').trim()
      if (SLASH_CREDIT_ALLOWLIST.includes(candidate)) {
        joined = candidate
        i += n
        break
      }
    }
    if (joined) {
      out.push(joined)
      continue
    }
    const part = parts[i].trim()
    if (part) out.push(part)
    i += 1
  }
  return out
}

/** Route to an artist page. The name is encoded as one path segment ('AC/DC' -> 'AC%2FDC'). */
export function artistPath(name: string): string {
  return `/artist/${encodeURIComponent(name.trim())}`
}

/** Where a click on a whole credit should go: the first artist it names. */
export function firstArtist(credit: string | null | undefined): string {
  return splitSlashCredit(credit)[0] ?? ''
}
