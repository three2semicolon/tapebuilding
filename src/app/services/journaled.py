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

from organize.journal import Journal, iter_done_moves, list_runs
from lib.m3u import read_entries, write_m3u8
from lib.paths import archive_path, path_key, playlists_path, strict_crate_root, to_rel
from app.services.library_index import default_index
from app.services.membership import invalidate_index


def _is_local_playlist(source):
    """A playlist is local (app-owned) unless it carries a spotify:/soundcloud:
    source header. Synced playlists heal on the next sync; local entries must
    be fixed immediately after a move."""
    return not (source.startswith("spotify:") or source.startswith("soundcloud:"))


def _rewrite_local_playlist_entries(crate, src_path, dst_path):
    """Re-point every local playlist entry that referenced src_path to dst_path.

    Synced playlists heal on the next sync; local entries must be fixed
    immediately so the UI and Navidrome see the move right away.

    Returns the number of playlist files rewritten.
    """
    pl_dir = playlists_path()
    if not os.path.isdir(pl_dir):
        return 0

    src_key = path_key(src_path)
    dst_key = path_key(dst_path)

    rewritten = 0
    for name in os.listdir(pl_dir):
        if not name.lower().endswith((".m3u", ".m3u8")):
            continue
        pl_path = os.path.join(pl_dir, name)
        if not os.path.isfile(pl_path):
            continue

        entries, source, _edited = read_entries(pl_path)
        if not entries:
            continue
        if not _is_local_playlist(source):
            continue  # synced playlists heal on sync

        changed = False
        base = os.path.dirname(pl_path)
        for e in entries:
            p = e.get("path")
            if p is None:
                continue  # ghost entry, nothing on disk to repoint
            if path_key(p) != src_key:
                continue
            rel = to_rel(dst_path, base) or os.path.basename(dst_path)
            e["path"] = dst_path
            e["rel"] = rel
            e["exists"] = os.path.isfile(dst_path)
            changed = True

        if changed:
            write_m3u8(pl_path, entries, source=source, edited=False)
            invalidate_index()
            rewritten += 1

    return rewritten


def journaled_move(crate, src, dst, lib_index=None):
    """Move src -> dst through the Journal with label 'app-move'.

    Returns (final_path, status) where status is 'done' or 'failed'.
    On success: patches the in-memory index and rewrites local playlist entries.
    """
    lib_index = lib_index or default_index
    crate = strict_crate_root() if crate is None else crate

    with Journal(crate, 'app-move') as j:
        final = j.move(src, dst)

    if final is None:
        return None, 'failed'

    # Patch the in-memory index so the moved file keeps its entry
    entry = lib_index.by_path(src)
    if entry is not None:
        entry["path"] = final
        entry["_path_key"] = path_key(final)
        lib_index._by_path.pop(path_key(src), None)
        lib_index._by_path[path_key(final)] = entry

    # Rewrite local playlist entries that referenced the old path
    _rewrite_local_playlist_entries(crate, src, final)

    invalidate_index()
    return final, 'done'


def journaled_tag(crate, path, **fields):
    """Write tag(s) on path through the Journal with label 'app-tag'.

    Returns 'done' | 'skipped' | 'failed' (status of the last field written).
    After success, patches the in-memory index so the next listing reflects
    the edit.
    """
    crate = strict_crate_root() if crate is None else crate

    with Journal(crate, 'app-tag') as j:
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

_CURSOR_NAME = '.journal_cursor.json'


def _cursor_path(pl_dir):
    return os.path.join(pl_dir, _CURSOR_NAME)


def _read_cursor(pl_dir):
    """Return the last journal byte offset replayed for this playlists dir."""
    path = _cursor_path(pl_dir)
    if not os.path.exists(path):
        return 0
    try:
        with open(path, 'r', encoding='utf-8') as f:
            data = json.load(f)
        return int(data.get('offset', 0))
    except (json.JSONDecodeError, OSError, ValueError, TypeError):
        return 0


def _write_cursor(pl_dir, offset):
    """Atomically persist the journal byte offset just replayed."""
    path = _cursor_path(pl_dir)
    os.makedirs(pl_dir, exist_ok=True)
    tmp = path + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump({'offset': int(offset)}, f)
    os.replace(tmp, path)


def replay_playlist_moves(crate):
    """Replay journal moves since the last cursor, updating local playlists.

    Reads <playlists>/.journal_cursor.json for the last byte offset, calls
    iter_done_moves(crate, offset) to find new done moves, and re-points
    local playlist entries that referenced each move's src to its dst.

    Skips moves from 'app-*' label runs (journaled_move already rewrites
    playlists immediately for those). Only processes moves from runs that
    haven't been undone.

    Returns the number of playlist files updated.
    """
    pl_dir = playlists_path()
    if not os.path.isdir(pl_dir):
        return 0

    offset = _read_cursor(pl_dir)
    moves, new_offset = iter_done_moves(crate, offset)

    if not moves:
        _write_cursor(pl_dir, new_offset)
        return 0

    # Build set of app-* run IDs to skip (already handled by journaled_move)
    app_runs = set()
    for run in list_runs(crate):
        if run.get('label', '').startswith('app-'):
            app_runs.add(run['run'])

    updated = 0
    for move in moves:
        if move.get('run') in app_runs:
            continue
        src = move['src']
        dst = move['dst']
        updated += _rewrite_local_playlist_entries(crate, src, dst)

    _write_cursor(pl_dir, new_offset)
    invalidate_index()
    return updated
