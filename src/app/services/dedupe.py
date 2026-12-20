"""app.services.dedupe - resolve a group of duplicate tracks by keeping one.

"Keep this one" quarantines the other copies into <crate>/duplicates/ through
the Journal (label ``app-dedupe``, so ``undo_run(crate, run_id)`` puts the
files back), then re-points everything that referenced a quarantined copy at
the keeper:

- local playlist entries (the replay rule: relink to the surviving copy, never
  rewrite into duplicates/; synced playlists heal on the next sync);
- ``.manual_links.json`` values;
- the in-memory crate index and the membership index.

Do NOT use ``journaled_move`` for this: it rewrites playlists to the move's
*destination*, which here is the quarantine folder.

Undo restores the files only. Playlist entries and links that were re-pointed
at the keeper stay on the keeper (still valid; nothing is left dangling).
"""

import os

from lib.catalog.links import repoint_links
from lib.paths import path_key, to_rel
from organize.journal import Journal, list_runs, undo_run
from organize.replay import _rewrite_local_playlists_bulk

LABEL = "app-dedupe"


class DedupeError(Exception):
    """Bad request: ``status`` is the HTTP status the route should send."""

    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def duplicate_group_containing(path, groups):
    """The duplicate group (list of track dicts) that has ``path``, or None."""
    k = path_key(path)
    for g in groups:
        if any(path_key(t.get("path", "")) == k for t in g):
            return g
    return None


def resolve_group(crate, keep, remove, groups, lib_index, invalidate_index):
    """Quarantine ``remove`` (absolute paths) and re-point references at ``keep``.

    ``groups`` is the current list of duplicate groups (each a list of dicts
    with a ``path``), used to refuse anything that isn't actually a duplicate
    of the keeper. Returns a summary dict.
    """
    keep_key = path_key(keep)
    remove = list(dict.fromkeys(remove))  # de-dupe, keep order
    if not remove:
        raise DedupeError("nothing to remove")
    if any(path_key(r) == keep_key for r in remove):
        raise DedupeError("the copy to keep can't also be removed")

    group = duplicate_group_containing(keep, groups)
    if group is None:
        raise DedupeError("that track is no longer in a duplicate group - refresh and try again", 409)
    members = {path_key(t.get("path", "")) for t in group}
    stray = [r for r in remove if path_key(r) not in members]
    if stray:
        raise DedupeError("not duplicates of the track to keep - refresh and try again", 409)

    quarantined = []
    failed = []
    dup_dir = os.path.join(crate, "duplicates")
    with Journal(crate, LABEL) as j:
        run_id = j.run_id
        for src in remove:
            dst = os.path.join(dup_dir, os.path.basename(src))
            try:
                final = j.move(src, dst)
            except Exception as exc:  # journaled as failed; keep going with the rest
                failed.append({"path": src, "error": str(exc)})
                continue
            if final is None:
                failed.append({"path": src, "error": "move failed"})
                continue
            quarantined.append((src, final))

    moves_map = {path_key(src): keep for src, _ in quarantined}
    playlists_updated = (
        _rewrite_local_playlists_bulk(moves_map, invalidate_index=invalidate_index) if moves_map else 0
    )

    keep_rel = to_rel(keep, crate)
    link_moves = {}
    for src, _ in quarantined:
        rel = to_rel(src, crate)
        if rel and keep_rel:
            link_moves[rel] = keep_rel
    links_updated = repoint_links(link_moves) if link_moves else 0

    for src, _ in quarantined:
        lib_index.remove(src)
    invalidate_index()

    return {
        "ok": not failed,
        "run": run_id,
        "keep": keep_rel,
        "quarantined": [{"from": to_rel(src, crate), "to": to_rel(dst, crate)} for src, dst in quarantined],
        "failed": failed,
        "playlists_updated": playlists_updated,
        "links_updated": links_updated,
    }


def undo_dedupe(crate, run_id):
    """Put a dedupe run's files back. Only ``app-dedupe`` runs are accepted."""
    runs = {r["run"]: r for r in list_runs(crate)}
    run = runs.get(run_id)
    if run is None or run.get("label") != LABEL:
        raise DedupeError("no such dedupe run", 404)
    if run.get("undone"):
        raise DedupeError("that run was already undone", 409)
    return undo_run(crate, run_id, apply=True)
