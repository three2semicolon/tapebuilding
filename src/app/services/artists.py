"""app.services.artists - artist lists and artist pages from the crate index (U-12).

pure functions over index rows, so they are tested without the HTTP layer.

two different credits matter and they are kept apart:

* the *album credit* (``albumartist``, falling back to ``artist``) is who an
  album belongs to. It decides the artist list, an artist's albums and singles.
  Same rule as /api/albums.
* the *track credit* (``artist``) is who is on one track. A track whose album
  belongs to someone else, but which credits this artist, is an "appears on"
  track.

both are split on '/' only, through :func:`lib.text.split_slash_credit`, so
'A/B' counts under A and B and 'AC/DC' stays one artist. That helper is
deliberately not ``split_artists`` (which also splits on ',', '&', 'x', 'vs').
"""

from lib.text import split_slash_credit


def album_credit(row):
    """the raw album credit of a row: album artist, falling back to artist."""
    return (row.get("albumartist") or row.get("artist") or "").strip()


def album_name(row):
    return (row.get("album") or "").strip()


def credited_artists(credit):
    """the artists named by one credit string, stripped, in order, de-duplicated."""
    seen = set()
    out = []
    for name in split_slash_credit(credit):
        name = name.strip()
        if name and name not in seen:
            seen.add(name)
            out.append(name)
    return out


def _int(value, default):
    try:
        return int(value or default)
    except (TypeError, ValueError):
        return default


def _year(row):
    return _int(row.get("year"), 0)


def track_sort_key(row):
    """disc, then track number, then title (same order the album page shows)."""
    return (_int(row.get("disc"), 1), _int(row.get("track"), 0), (row.get("title") or "").lower())


def _year_key(year):
    # no-year groups last, then by year
    return (year == 0, year)


def build_artist_list(rows):
    """[{name, track_count, album_count}] sorted by name.

    a track counts once under every artist in its album credit. Rows with no
    credit at all are skipped.
    """
    groups = {}
    for r in rows:
        album = album_name(r)
        for name in credited_artists(album_credit(r)):
            g = groups.get(name)
            if g is None:
                g = groups[name] = {"name": name, "track_count": 0, "albums": set()}
            g["track_count"] += 1
            if album:
                g["albums"].add(album)
    artists = [
        {"name": g["name"], "track_count": g["track_count"], "album_count": len(g["albums"])}
        for g in groups.values()
    ]
    artists.sort(key=lambda a: a["name"].lower())
    return artists


def _group_by_album(rows):
    """{(album credit, album): [rows]} keeping first-seen order."""
    groups = {}
    for r in rows:
        groups.setdefault((album_credit(r), album_name(r)), []).append(r)
    return groups


def _album_entry(credit, album, rows):
    years = [y for y in (_year(r) for r in rows) if y]
    return {
        "artist": credit,
        "album": album,
        "year": min(years) if years else 0,
        "rows": sorted(rows, key=track_sort_key),
    }


def build_artist_page(rows, name):
    """what the artist page shows for ``name``.

    returns ``{"albums": [...], "singles": [...], "appears_on": [...]}``:

    * ``albums``: albums whose album credit names the artist and that have more
      than one track in the library. Each is ``{artist, album, year, rows}``,
      sorted by year (no year last), then name.
    * ``singles``: tracks of the artist's own credit with no album, or whose
      album has a single track (the crate treats singles as one-track albums).
      Sorted by year, then title.
    * ``appears_on``: albums credited to someone else that contain a track whose
      artist credit names this artist; ``rows`` holds only those tracks.

    ``name`` is matched exactly (after stripping), the same way the artist list
    groups names.
    """
    name = (name or "").strip()
    own, guest = [], []
    for r in rows:
        if name in credited_artists(album_credit(r)):
            own.append(r)
        elif name in credited_artists(r.get("artist") or ""):
            guest.append(r)

    albums, singles = [], []
    # album size is measured over every track of the group (own rows are the
    # whole group: the group key includes the album credit)
    for (credit, album), grp in _group_by_album(own).items():
        if album and len(grp) > 1:
            albums.append(_album_entry(credit, album, grp))
        else:
            singles.extend(grp)
    albums.sort(key=lambda a: (_year_key(a["year"]), a["album"].lower(), a["artist"].lower()))
    singles.sort(key=lambda r: (_year_key(_year(r)), (r.get("title") or "").lower()))

    appears_on = [
        _album_entry(credit, album, grp)
        for (credit, album), grp in _group_by_album(guest).items()
    ]
    appears_on.sort(key=lambda a: (_year_key(a["year"]), a["album"].lower(), a["artist"].lower()))
    return {"albums": albums, "singles": singles, "appears_on": appears_on}
