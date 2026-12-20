"""app.routers.library - library browsing, tag edits, moves and cover art.

the listing is served from ``app.services.library_index.LibraryIndex``, an
in-memory crate index loaded from the shared :func:`lib.catalog.indexer.refresh_index`.
the scan cache in ``app.main`` is kept only for the scanning-state flag and
error reporting so a rescan never leaves the library looking empty mid-flight.
"""
from collections import defaultdict
from fastapi import APIRouter
from pydantic import BaseModel
from fastapi.responses import JSONResponse, Response
from urllib.parse import quote, unquote

import os

from app.services.artists import build_artist_list, build_artist_page
from app.services.dedupe import DedupeError, resolve_group, undo_dedupe
from app.services.guard import confine, resolve_in, resolve_track_in
from app.services.journaled import journaled_move, journaled_tag
from app.services.library_index import _year_of, default_index as _lib_index
from app.services.membership import build_index, invalidate_index as invalidate_membership
from lib.paths import archive_path, path_key, strict_crate_root
from lib.tags import find_duplicates, read_cover, read_tags
from lib.text import group_key

router = APIRouter()


def _add_url(rows):
    """attach a /files/<relpath> playable url and the crate-relative path to each
    row. ``crate_rel`` is what the frontend uses to build /api/library/cover URLs
    and to match the currently-playing track (playingCrateRel) against library
    rows, whose ``path`` is absolute."""
    root = archive_path()
    out = []
    for r in rows:
        r = dict(r)
        p = r.get("path", "")
        try:
            rel = os.path.relpath(p, root)
        except ValueError:
            rel = p
        rel = rel.replace(os.sep, "/")
        r["url"] = "/files/" + quote(rel)
        r["crate_rel"] = rel
        out.append(r)
    return out


def _crate_rel(path: str, root: str) -> str:
    """crate-relative, '/'-separated form of an absolute track path."""
    if not path:
        return ""
    try:
        return os.path.relpath(path, root).replace(os.sep, "/")
    except ValueError:
        return path


def _album_id(albumartist: str, album: str) -> str:
    """stable, URL-safe id for an (albumartist, album) group."""
    return quote(albumartist or "", safe="") + "|" + quote(album or "", safe="")


def _decode_album_id(id: str):
    """inverse of _album_id -> (albumartist, album), or (None, None) if malformed."""
    parts = id.split("|", 1)
    if len(parts) != 2:
        return None, None
    return unquote(parts[0]), unquote(parts[1])


# ---------------------------------------------------------------- status

@router.get("/api/library/status")
def library_status():
    """index state: {state, scanned, read, total, error}."""
    return _lib_index.status()


# ---------------------------------------------------------------- listing

@router.get("/api/library")
def library(q: str = "", artist: str = "", album: str = "",
            playlist: str = "", min_playlists: int = 1,
            sort: str = "artist", dir: str = "asc",
            offset: int = 0, limit: int = 50, qa: str = "", year: str = ""):
    """paged, filterable, sortable view of the crate index.

    query params:
      q              substring match on artist + album + title
      artist         substring match on artist
      album          substring match on album
      playlist       <name> -> only tracks in that playlist;
                     "none" -> only tracks in no playlist
      min_playlists  only tracks in at least N playlists
      sort           artist|album|title|path|year (no-year tracks go last)
      year           "1994", a range "1990-1999" or a decade "1990s"
      dir            asc|desc
      offset/limit   paging
      qa             quality filter: "missing-album" (blank album),
                     "missing-albumartist" (blank albumartist),
                     "missing-metadata" (blank album or albumartist)
    """
    status = _lib_index.status()
    if status["error"]:
        return {"total": 0, "rows": [], "archive_path": archive_path(),
                "scanning": False, "error": status["error"]}

    # kick off a load if the index is idle (cold start)
    if status["state"] == "idle":
        _lib_index.load()
        status = _lib_index.status()

    membership = build_index()
    result = _lib_index.rows(
        q=q, artist=artist, album=album,
        playlist=playlist or None,
        min_playlists=min_playlists,
        sort=sort, dir=dir, offset=offset, limit=limit,
        membership=membership,
        qa=qa, year=year,
    )
    result["rows"] = _add_url(result.get("rows", []))
    # attach each track's playlist membership so the UI can skip the
    # separate POST /api/tracks/playlists call (B4)
    for row in result["rows"]:
        row["playlists"] = membership.get(path_key(row.get("path", "")), [])
    result["archive_path"] = archive_path()
    result["scanning"] = status["state"] == "scanning"
    return result


# ---------------------------------------------------------------- albums

@router.get("/api/albums")
def library_albums():
    """list of distinct (albumartist, album) groups with track counts."""
    status = _lib_index.status()
    if status["error"]:
        return {"albums": [], "error": status["error"]}
    if status["state"] == "idle":
        _lib_index.load()
        status = _lib_index.status()

    rows, _, _, _ = _lib_index._snapshot()
    root = archive_path()
    groups: dict[tuple[str, str], dict] = {}
    for r in rows:
        aa = (r.get("albumartist") or r.get("artist") or "").strip()
        al = (r.get("album") or "").strip()
        key = (aa, al)
        g = groups.get(key)
        if g is None:
            # first track's crate-relative path doubles as the cover reference
            # (the UI feeds it to /api/library/cover)
            g = groups[key] = {
                "artist": aa, "album": al, "tracks": 0, "year": 0,
                "cover": _crate_rel(r.get("path", ""), root),
            }
        g["tracks"] += 1
        y = _year_of(r)
        if y and (not g["year"] or y < g["year"]):
            g["year"] = y  # earliest year on the album's tracks

    albums = [
        {"id": _album_id(g["artist"], g["album"]), "name": g["album"],
         "artist": g["artist"], "track_count": g["tracks"], "cover": g["cover"],
         "year": g["year"]}
        for g in groups.values()
    ]
    albums.sort(key=lambda a: ((a["artist"] or "").lower(), (a["name"] or "").lower()))
    return {"albums": albums}


# ---------------------------------------------------------------- artists

@router.get("/api/artists")
def library_artists():
    """distinct artists (album-artist, falling back to artist) with album and
    track counts. Same grouping rule as /api/albums, except that an 'A/B'
    credit counts under A and under B (U-12; 'AC/DC' stays one artist)."""
    status = _lib_index.status()
    if status["error"]:
        return {"artists": [], "error": status["error"]}
    if status["state"] == "idle":
        _lib_index.load()
        status = _lib_index.status()

    rows, _, _, _ = _lib_index._snapshot()
    return {"artists": build_artist_list(rows)}


def _public_rows(rows, membership):
    """index rows as the API returns them: no private keys, with url,
    crate_rel and playlist membership."""
    clean = [{k: v for k, v in r.items() if not k.startswith("_")} for r in rows]
    out = _add_url(clean)
    for row in out:
        row["playlists"] = membership.get(path_key(row.get("path", "")), [])
    return out


def _album_block(entry, root, membership):
    rows = _public_rows(entry["rows"], membership)
    return {
        "id": _album_id(entry["artist"], entry["album"]),
        "name": entry["album"],
        "artist": entry["artist"],
        "year": entry["year"],
        "track_count": len(rows),
        "cover": _crate_rel(entry["rows"][0].get("path", ""), root) if entry["rows"] else "",
        "tracks": rows,
    }


# {name:path} because names can hold '/' ('AC/DC'): Starlette decodes %2F before
# routing, so a plain {name} would not match them.
@router.get("/api/artists/{name:path}")
def library_artist(name: str):
    """one artist's page: albums, singles and 'appears on' (U-12).

    ``albums`` and ``appears_on`` hold album blocks with their tracks inline
    (the page expands them without another request); ``singles`` is a flat
    track list. An unknown name gives empty lists, like /api/albums/{id}.
    """
    name = name.strip()
    status = _lib_index.status()
    if status["error"]:
        return {"name": name, "error": status["error"], "albums": [], "singles": [],
                "appears_on": [], "track_count": 0, "album_count": 0}
    if status["state"] == "idle":
        _lib_index.load()

    rows, _, _, _ = _lib_index._snapshot()
    page = build_artist_page(rows, name)
    membership = build_index()
    root = archive_path()
    albums = [_album_block(a, root, membership) for a in page["albums"]]
    appears_on = [_album_block(a, root, membership) for a in page["appears_on"]]
    singles = _public_rows(page["singles"], membership)
    own_tracks = sum(a["track_count"] for a in albums) + len(singles)
    return {
        "name": name,
        "track_count": own_tracks,
        "album_count": len(albums),
        "albums": albums,
        "singles": singles,
        "appears_on": appears_on,
    }


@router.get("/api/albums/{id}")
def library_album(id: str):
    """a single album's tracks, sorted by track number then title."""
    aa, al = _decode_album_id(id)
    if aa is None:
        return JSONResponse({"error": "invalid album id"}, status_code=400)

    status = _lib_index.status()
    if status["error"]:
        return {"id": id, "name": al, "artist": aa, "tracks": [], "error": status["error"]}
    if status["state"] == "idle":
        _lib_index.load()

    rows, _, _, _ = _lib_index._snapshot()
    tracks = [r for r in rows
              if (r.get("albumartist") or r.get("artist") or "").strip() == aa
              and (r.get("album") or "").strip() == al]
    tracks.sort(key=lambda r: ((r.get("track") or 0), (r.get("title") or "").lower()))

    result = [{k: v for k, v in r.items() if not k.startswith("_")} for r in tracks]
    result = _add_url(result)
    return {"id": id, "name": al, "artist": aa, "tracks": result}


# ---------------------------------------------------------------- duplicates

def _duplicate_file_groups():
    """raw duplicate groups (lists of file dicts) from the in-memory index, or
    (None, error) when the index failed to load."""
    status = _lib_index.status()
    if status["error"]:
        return None, status["error"]
    if status["state"] == "idle":
        _lib_index.load()

    rows, _, _, _ = _lib_index._snapshot()
    root = archive_path()
    files = []
    for r in rows:
        path = r.get("path", "") or ""
        crate_rel = ""
        if path and root:
            try:
                crate_rel = os.path.relpath(path, root).replace(os.sep, "/")
            except ValueError:
                crate_rel = path
        files.append({
            "artist": r.get("artist", "") or "",
            "title": r.get("title", "") or "",
            "disc": r.get("disc", 0) or 0,
            "length": float(r.get("length") or 0),
            "path": path,
            "crate_rel": crate_rel,
            "album": r.get("album", "") or "",
            "track": r.get("track", 0) or 0,
        })
    return find_duplicates(files), None


@router.get("/api/library/duplicates")
def library_duplicates():
    """groups of near-duplicate tracks (same artist + title + disc, length within
    about 2 seconds). Powered by ``lib.tags.find_duplicates`` over the crate index.
    Listing is read-only; POST /api/library/duplicates/resolve acts on a group."""
    groups, error = _duplicate_file_groups()
    if error:
        return {"groups": [], "error": error}
    out = []
    for g in groups:
        if not g:
            continue
        f0 = g[0]
        key = f"{group_key(f0['artist'])}|{group_key(f0['title'])}|{f0.get('disc', 0)}"
        tracks = [
            {
                "path": f.get("path", ""),
                "crate_rel": f.get("crate_rel", ""),
                "artist": f.get("artist", ""),
                "title": f.get("title", ""),
                "album": f.get("album", ""),
                "length": f.get("length", 0),
                "track": f.get("track", 0),
                "disc": f.get("disc", 0),
            }
            for f in g
        ]
        tracks.sort(key=lambda t: (t["path"].lower(), t["title"].lower()))
        out.append({"key": key, "tracks": tracks})
    out.sort(key=lambda g: g["key"])
    return {"groups": out}


class DuplicateResolveBody(BaseModel):
    keep: str
    remove: list[str]


@router.post("/api/library/duplicates/resolve")
def library_duplicates_resolve(body: DuplicateResolveBody):
    """keep one copy of a duplicate group: quarantine the others to
    <crate>/duplicates/ (journaled as ``app-dedupe``, undoable) and re-point
    local playlist entries and manual links at the keeper.

    ``keep`` / ``remove`` are crate-relative (or absolute inside the crate)."""
    try:
        root = strict_crate_root()
    except ValueError as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)

    keep = resolve_track_in(root, body.keep)
    if keep is None:
        return JSONResponse({"error": f"not found in the crate: {body.keep}"}, status_code=404)
    remove = []
    for r in body.remove:
        p = resolve_track_in(root, r)
        if p is None:
            return JSONResponse({"error": f"not found in the crate: {r}"}, status_code=404)
        remove.append(p)

    groups, error = _duplicate_file_groups()
    if error:
        return JSONResponse({"error": error}, status_code=500)
    try:
        return resolve_group(root, keep, remove, groups or [], _lib_index, invalidate_membership)
    except DedupeError as exc:
        return JSONResponse({"error": str(exc)}, status_code=exc.status)


class DuplicateUndoBody(BaseModel):
    run: str


@router.post("/api/library/duplicates/undo")
def library_duplicates_undo(body: DuplicateUndoBody):
    """put back the files quarantined by one ``app-dedupe`` run."""
    try:
        root = strict_crate_root()
    except ValueError as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)
    try:
        result = undo_dedupe(root, body.run)
    except DedupeError as exc:
        return JSONResponse({"error": str(exc)}, status_code=exc.status)
    # files are back in the crate: reload the index so they show up again
    _lib_index.load()
    invalidate_membership()
    return {"ok": result.get("blocked", 0) == 0, **result}


@router.post("/api/library/rescan")
def rescan_library():
    """non-destructive rescan: reloads the index while continuing to serve
    the last known data until the reload completes."""
    _lib_index.load(force=True)
    return {"scanning": _lib_index.status()["state"] == "scanning"}


# ---------------------------------------------------------------- file

@router.get("/api/library/cover")
def library_cover(path: str):
    root = archive_path()
    candidate = resolve_in(root, path)
    if candidate is None:
        return Response(status_code=204, headers={"Cache-Control": "public, max-age=86400"})
    result = read_cover(candidate)
    if result:
        data, mime = result
        return Response(
            content=data,
            media_type=mime,
            headers={"Cache-Control": "public, max-age=86400, immutable"},
        )
    return Response(status_code=204, headers={"Cache-Control": "public, max-age=86400"})


@router.get("/api/library/file")
def library_file(path: str):
    root = archive_path()
    candidate = resolve_in(root, path)
    if candidate is None:
        return JSONResponse({"error": "not found"}, status_code=404)
    entry = _lib_index.by_path(path)
    if entry is None:
        entry = read_tags(candidate)
    return entry


@router.patch("/api/library/file")
def library_update(path: str, fields: dict):
    root = strict_crate_root()
    candidate = resolve_in(root, path)
    if candidate is None:
        return JSONResponse({"error": "not found"}, status_code=404)
    try:
        status = journaled_tag(root, candidate, **fields)
    except Exception as exc:
        return JSONResponse({"error": f"tag write failed: {exc}"}, status_code=500)
    # patch the in-memory index so the next listing reflects the edit
    entry = _lib_index.by_path(candidate)
    if entry is not None and status == "done":
        updated = read_tags(candidate)
        if updated:
            entry.update(updated)
    return {"ok": True, "changed": status == "done"}


@router.post("/api/library/move")
def library_move(src: str, dst: str):
    root = strict_crate_root()
    actual_src = resolve_in(root, src)
    if actual_src is None:
        return JSONResponse({"error": "source not found"}, status_code=404)
    actual_dst = confine(root, dst)
    if actual_dst is None:
        return JSONResponse({"error": "destination outside crate"}, status_code=400)
    final, status = journaled_move(root, actual_src, actual_dst)
    if status != "done":
        return JSONResponse({"error": "move failed"}, status_code=500)
    return {"ok": True, "actual": final}
