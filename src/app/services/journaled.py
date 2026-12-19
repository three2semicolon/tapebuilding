"""app.services.journaled - journal-wrapped move/tag for the web app.

Routes POST /api/library/move and PATCH /api/library/file through
organize.journal so every app-initiated file move or tag write is undoable
with ``organize undo``. Bare ``organize undo`` skips app-* labels
(journal._get_run_id) so it reverts the last cleanup/import rather than the
last tag edit.

Labels: 'app-move', 'app-tag'. One Journal run per request.

J-5 playlist replay now lives in organize.replay (so organize/core don't
import app.*). The app wires it via app.services.membership.invalidate_index
as the invalidate_index callback.
"""

from organize.journal import Journal
from lib.paths import path_key, strict_crate_root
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
    from organize.replay import _rewrite_local_playlists_bulk

    _rewrite_local_playlists_bulk({path_key(src): final}, invalidate_index=invalidate_index)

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
