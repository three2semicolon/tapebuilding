"""app.services.journaled - journal-wrapped move/tag for the web app.

Routes POST /api/library/move and PATCH /api/library/file through
organize.journal so every app-initiated file move or tag write is undoable
with ``organize undo``. Bare ``organize undo`` skips app-* labels
(journal._get_run_id) so it reverts the last cleanup/import rather than the
last tag edit.

Labels: 'app-move', 'app-tag'. One Journal run per request.

J-5: :func:`replay_playlist_moves` replays journal moves from cleanup/import
runs (app-move runs already update playlists immediately in
:func:`journaled_move`) so local .m3u8 playlists stay in sync. Progress is
tracked in <playlists>/.journal_cursor.json.
"""

import json
import os

from organize.journal import Journal, iter_done_moves, journal_path, list_runs
from lib.m3u import read_entries, read_source, write_m3u8
from lib.paths import path_key, playlists_path, strict_crate_root, to_rel
from app.services.library_index import default_index
from app.services.membership import invalidate_index


def _is_local_playlist(source):
    """A playlist is local (app-owned) unless it carries a spotify:/soundcloud:
    source header. Synced playlists heal on the next sync; local entries must
    be fixed immediately after a move."""
    return not (source.startswith("spotify:") or source.startswith("soundcloud:"))


def journaled_move(crate, src, dst, lib_index=None):
    """Move src -> dst through the Journal with label 'app-move'.

    Returns (final_path, status) where status is 'done' or 'failed'.
    On success: patches the in-memory index and rewrites local playlist entries.
    """
    lib_index = lib_index or default_index
    crate = strict_crate_root() if crate is None else crate

    with Journal(crate, "app-move") as j:
        final = j.move(src, dst)

    if final is None:
        return None, "failed"

    # Patch the in-memory index so the moved file keeps its entry
    entry = lib_index.by_path(src)
    if entry is not None:
        entry["path"] = final
        entry["_path_key"] = path_key(final)
        lib_index._by_path.pop(path_key(src), None)
        lib_index._by_path[path_key(final)] = entry

    # Rewrite local playlist entries that referenced the old path
    _rewrite_local_playlists_bulk({path_key(src): final})

    invalidate_index()
    return final, "done"


def journaled_tag(crate, path, **fields):
    """Write tag(s) on path through the Journal with label 'app-tag'.

    Returns 'done' | 'skipped' | 'failed' (status of the last field written).
    After success, patches the in-memory index so the next listing reflects
    the edit.
    """
    crate = strict_crate_root() if crate is None else crate

    with Journal(crate, "app-tag") as j:
        status = j.tag(path, **fields)

    # Patch the in-memory index so the next listing reflects the edit
    entry = default_index.by_path(path)
    if entry is not None:
        from lib.tags import read_tags

        updated = read_tags(path)
        if updated:
            entry.update(updated)

    invalidate_index()
    return status


# ------------------------------------------------------------------ J-5 replay

_CURSOR_NAME = ".journal_cursor.json"


def _cursor_path(pl_dir):
    return os.path.join(pl_dir, _CURSOR_NAME)


def _read_cursor(pl_dir):
    """Return the last journal byte offset replayed for this playlists dir,
    or None when there is no (readable) cursor."""
    path = _cursor_path(pl_dir)
    if not os.path.exists(path):
        return None  # no cursor yet: caller must NOT backfill history
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        return int(data.get("offset", 0))
    except json.JSONDecodeError, OSError, ValueError, TypeError:
        return None


def _write_cursor(pl_dir, offset):
    """Atomically persist the journal byte offset just replayed."""
    path = _cursor_path(pl_dir)
    os.makedirs(pl_dir, exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump({"offset": int(offset)}, f)
    os.replace(tmp, path)


_REPLAY_ROOTS = ("albums", "singles", "soundtracks")


def _under(path, folder):
    p, f = path_key(path), path_key(folder)
    return p == f or p.startswith(f + os.sep)


def _is_replayable(crate, move):
    """Only moves between the crate's music folders matter to playlists.
    Moves into <crate>/duplicates/ are quarantines (the entry should relink to
    the surviving copy, not point at the quarantined file); moves out of
    unorganized/ etc. can't be referenced by any playlist."""
    if _under(move["dst"], os.path.join(crate, "duplicates")):
        return False
    return any(_under(move["src"], os.path.join(crate, r)) for r in _REPLAY_ROOTS)


def _resolve_move_chains(moves):
    """Collapse an ordered list of done moves into {src_key: final_dst}.

    A->B followed by B->C becomes A->C, so one pass over each playlist is
    enough no matter how many moves the journal holds."""
    final = {}
    for move in moves:
        src_key = path_key(move["src"])
        dst = move["dst"]
        for k, v in list(final.items()):
            if path_key(v) == src_key:
                final[k] = dst
        final[src_key] = dst
    return {k: v for k, v in final.items() if k != path_key(v) and os.path.isfile(v)}


def _playlist_references_any(pl_path, base, wanted):
    """Cheap text scan (no per-entry stat): does this playlist have a path
    line whose resolved key is in ``wanted``?"""
    with open(pl_path, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            rel = line.replace("\\", "/")
            if path_key(os.path.join(base, rel)) in wanted:
                return True
    return False


def _rewrite_local_playlists_bulk(moves_map):
    """Re-point entries in every local playlist according to ``moves_map``
    ({src_key: dst}) with a single pass per playlist.

    Matching is done on the path as written in the playlist (resolved
    against the playlist's folder), NOT on read_entries()' ``path`` field:
    that field is None once the old file is gone, which is always the case
    when replaying a move that already happened.

    Synced (spotify:/soundcloud:) playlists are skipped from the header
    alone, and a local playlist is only fully parsed (stat per entry) when
    a cheap text scan shows it references a moved path.

    Returns the number of playlist files rewritten."""
    pl_dir = playlists_path()
    if not moves_map or not os.path.isdir(pl_dir):
        return 0

    wanted = set(moves_map)
    rewritten = 0
    for name in os.listdir(pl_dir):
        if not name.lower().endswith((".m3u", ".m3u8")):
            continue
        pl_path = os.path.join(pl_dir, name)
        if not os.path.isfile(pl_path):
            continue
        if not _is_local_playlist(read_source(pl_path)):
            continue
        base = os.path.dirname(pl_path)
        if not _playlist_references_any(pl_path, base, wanted):
            continue
        if _rewrite_playlist_entries(pl_path, base, moves_map):
            rewritten += 1

    if rewritten:
        invalidate_index()
    return rewritten


def _rewrite_playlist_entries(pl_path, base, moves_map):
    """Re-point entries in one local playlist whose path is in moves_map.

    Returns True if the file was rewritten."""
    entries, source, _edited = read_entries(pl_path)
    changed = False
    for e in entries:
        key = path_key(os.path.join(base, e["rel"]))
        dst = moves_map.get(key)
        if dst is None:
            continue
        e["path"] = dst
        e["rel"] = to_rel(dst, base) or os.path.basename(dst)
        e["exists"] = os.path.isfile(dst)
        changed = True
    if changed:
        write_m3u8(pl_path, entries, source=source, edited=False)
    return changed


def replay_playlist_moves(crate):
    """Replay journal moves since the last cursor, updating local playlists.

    Reads <playlists>/.journal_cursor.json for the last byte offset, calls
    iter_done_moves(crate, offset) to find new done moves, collapses them to
    final src->dst pairs and rewrites local playlists in ONE pass (previously
    every move re-read and re-stat'ed every playlist, which looked like a
    hang on a big crate with a long journal).

    Skips moves from 'app-*' label runs (journaled_move already rewrites
    playlists immediately for those). Only processes moves from runs that
    haven't been undone.

    Returns the number of playlist files updated.
    """
    pl_dir = playlists_path()
    if not os.path.isdir(pl_dir):
        return 0

    offset = _read_cursor(pl_dir)
    if offset is None:
        # First run (or unreadable cursor): never backfill. Old entries are
        # ambiguous without timestamps (plan 4.3); start from the journal end.
        jp = journal_path(crate)
        _write_cursor(pl_dir, os.path.getsize(jp) if os.path.exists(jp) else 0)
        return 0
    moves, new_offset = iter_done_moves(crate, offset)

    if not moves:
        _write_cursor(pl_dir, new_offset)
        return 0

    app_runs = {run["run"] for run in list_runs(crate) if run.get("label", "").startswith("app-")}
    moves = [m for m in moves if m.get("run") not in app_runs and _is_replayable(crate, m)]

    updated = _rewrite_local_playlists_bulk(_resolve_move_chains(moves))

    _write_cursor(pl_dir, new_offset)
    invalidate_index()
    return updated
