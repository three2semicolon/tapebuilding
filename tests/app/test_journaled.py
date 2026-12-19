"""Tests for app.services.journaled - journal-wrapped move/tag and J-5 playlist
replay."""

import json
import os
from pathlib import Path

from app.services.journaled import replay_playlist_moves


def _write_journal(crate, records, seed_cursor=True):
    """Append raw JSONL records to the crate's journal. Tests set
    PLAYLISTS_PATH == crate; by default seed a cursor at offset 0 (replay has
    run before) because a missing cursor means "don't backfill"."""
    cp = os.path.join(crate, ".journal_cursor.json")
    if seed_cursor and not os.path.exists(cp):
        with open(cp, "w", encoding="utf-8") as f:
            json.dump({"offset": 0}, f)
    jp = os.path.join(crate, ".organize_journal.jsonl")
    with open(jp, "a", encoding="utf-8") as f:
        for rec in records:
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")


def _make_local_playlist(pl_dir, name, entries, source=""):
    """Write a local .m3u8 playlist with the given entries."""
    from lib.m3u import write_m3u8

    pl_path = os.path.join(pl_dir, name)
    write_m3u8(pl_path, entries, source=source, edited=False)
    return pl_path


def _read_playlist_paths(pl_dir, name):
    """Return the path lines from a .m3u8 playlist."""
    from lib.m3u import read_entries

    pl_path = os.path.join(pl_dir, name)
    entries, source, _edited = read_entries(pl_path)
    return [e.get("path") for e in entries if e.get("path")]


def test_replay_no_journal_returns_zero(tmp_path, monkeypatch):
    """No journal file -> no moves, cursor stays at 0."""
    crate = tmp_path / "crate"
    crate.mkdir()
    monkeypatch.setenv("ARCHIVE_PATH", str(crate))
    monkeypatch.setenv("PLAYLISTS_PATH", str(crate))

    updated = replay_playlist_moves(str(crate))
    assert updated == 0
    # cursor file created at offset 0
    cursor = os.path.join(str(crate), ".journal_cursor.json")
    assert os.path.exists(cursor)
    data = json.loads(open(cursor, encoding="utf-8").read())
    assert data["offset"] == 0


def test_replay_empty_journal_returns_zero(tmp_path, monkeypatch):
    """Journal exists but has no move records -> no updates."""
    crate = tmp_path / "crate"
    crate.mkdir()
    monkeypatch.setenv("ARCHIVE_PATH", str(crate))
    monkeypatch.setenv("PLAYLISTS_PATH", str(crate))

    _write_journal(
        str(crate),
        [
            {"t": "run", "run": "r1", "label": "cleanup", "ts": "2026-01-01T00:00:00"},
            {"t": "end", "run": "r1", "ok": True},
        ],
    )

    updated = replay_playlist_moves(str(crate))
    assert updated == 0


def test_replay_skips_app_moves(tmp_path, monkeypatch):
    """Moves from app-* runs are skipped (journaled_move already handled them)."""
    crate = tmp_path / "crate"
    (crate / "albums").mkdir(parents=True)
    monkeypatch.setenv("ARCHIVE_PATH", str(crate))
    monkeypatch.setenv("PLAYLISTS_PATH", str(crate))

    src = str(crate / "albums" / "old.mp3")
    dst = str(crate / "albums" / "new.mp3")
    Path(src).write_bytes(b"x")
    Path(dst).write_bytes(b"x")

    _write_journal(
        str(crate),
        [
            {"t": "run", "run": "app1", "label": "app-move", "ts": "2026-01-01T00:00:00"},
            {"t": "move", "run": "app1", "op": 1, "st": "done", "src": src, "dst": dst},
            {"t": "end", "run": "app1", "ok": True},
        ],
    )

    # Playlist inside crate; rel resolves against crate dir -> crate/albums/old.mp3 = src
    _make_local_playlist(
        str(crate),
        "local.m3u8",
        [
            {"path": src, "rel": "albums/old.mp3", "artist": "A", "title": "T"},
        ],
        source="",
    )

    updated = replay_playlist_moves(str(crate))
    # app-* moves are skipped, playlist unchanged
    assert updated == 0
    paths = _read_playlist_paths(str(crate), "local.m3u8")
    assert paths == [src]


def test_replay_updates_local_playlist(tmp_path, monkeypatch):
    """Moves from cleanup runs update local .m3u8 playlist entries."""
    crate = tmp_path / "crate"
    (crate / "albums").mkdir(parents=True)
    monkeypatch.setenv("ARCHIVE_PATH", str(crate))
    monkeypatch.setenv("PLAYLISTS_PATH", str(crate))

    src = str(crate / "albums" / "old.mp3")
    dst = str(crate / "albums" / "new.mp3")
    Path(src).write_bytes(b"x")
    Path(dst).write_bytes(b"x")

    _write_journal(
        str(crate),
        [
            {"t": "run", "run": "c1", "label": "cleanup", "ts": "2026-01-01T00:00:00"},
            {"t": "move", "run": "c1", "op": 1, "st": "done", "src": src, "dst": dst},
            {"t": "end", "run": "c1", "ok": True},
        ],
    )

    _make_local_playlist(
        str(crate),
        "local.m3u8",
        [
            {"path": src, "rel": "albums/old.mp3", "artist": "A", "title": "T"},
        ],
        source="",
    )

    updated = replay_playlist_moves(str(crate))
    assert updated == 1
    paths = _read_playlist_paths(str(crate), "local.m3u8")
    assert paths == [dst]


def test_replay_skips_undone_run(tmp_path, monkeypatch):
    """Moves from an undone run are not replayed."""
    crate = tmp_path / "crate"
    (crate / "albums").mkdir(parents=True)
    monkeypatch.setenv("ARCHIVE_PATH", str(crate))
    monkeypatch.setenv("PLAYLISTS_PATH", str(crate))

    src = str(crate / "albums" / "old.mp3")
    dst = str(crate / "albums" / "new.mp3")
    Path(src).write_bytes(b"x")
    Path(dst).write_bytes(b"x")

    _write_journal(
        str(crate),
        [
            {"t": "run", "run": "c1", "label": "cleanup", "ts": "2026-01-01T00:00:00"},
            {"t": "move", "run": "c1", "op": 1, "st": "done", "src": src, "dst": dst},
            {"t": "end", "run": "c1", "ok": True},
            {"t": "undone", "run": "u1", "of": "c1"},
        ],
    )

    _make_local_playlist(
        str(crate),
        "local.m3u8",
        [
            {"path": src, "rel": "albums/old.mp3", "artist": "A", "title": "T"},
        ],
        source="",
    )

    updated = replay_playlist_moves(str(crate))
    assert updated == 0
    paths = _read_playlist_paths(str(crate), "local.m3u8")
    assert paths == [src]


def test_replay_respects_cursor(tmp_path, monkeypatch):
    """Second call doesn't replay moves already processed by cursor."""
    crate = tmp_path / "crate"
    (crate / "albums").mkdir(parents=True)
    monkeypatch.setenv("ARCHIVE_PATH", str(crate))
    monkeypatch.setenv("PLAYLISTS_PATH", str(crate))

    src1 = str(crate / "albums" / "a.mp3")
    dst1 = str(crate / "albums" / "a2.mp3")
    src2 = str(crate / "albums" / "b.mp3")
    dst2 = str(crate / "albums" / "b2.mp3")
    Path(src1).write_bytes(b"x")
    Path(src2).write_bytes(b"y")
    Path(dst1).write_bytes(b"x")
    Path(dst2).write_bytes(b"y")

    _write_journal(
        str(crate),
        [
            {"t": "run", "run": "c1", "label": "cleanup", "ts": "2026-01-01T00:00:00"},
            {"t": "move", "run": "c1", "op": 1, "st": "done", "src": src1, "dst": dst1},
            {"t": "end", "run": "c1", "ok": True},
            {"t": "run", "run": "c2", "label": "cleanup", "ts": "2026-01-02T00:00:00"},
            {"t": "move", "run": "c2", "op": 1, "st": "done", "src": src2, "dst": dst2},
            {"t": "end", "run": "c2", "ok": True},
        ],
    )

    _make_local_playlist(
        str(crate),
        "local.m3u8",
        [
            {"path": src1, "rel": "albums/a.mp3", "artist": "A", "title": "T"},
            {"path": src2, "rel": "albums/b.mp3", "artist": "B", "title": "U"},
        ],
        source="",
    )

    # First replay: processes both moves
    updated = replay_playlist_moves(str(crate))
    assert updated == 1  # one playlist rewritten (single pass for both moves)
    paths = _read_playlist_paths(str(crate), "local.m3u8")
    assert paths == [dst1, dst2]

    # Second replay: nothing new, cursor prevents re-processing
    updated = replay_playlist_moves(str(crate))
    assert updated == 0


def test_replay_ignores_synced_playlists(tmp_path, monkeypatch):
    """Synced playlists (spotify:/soundcloud: source) are not rewritten."""
    crate = tmp_path / "crate"
    (crate / "albums").mkdir(parents=True)
    monkeypatch.setenv("ARCHIVE_PATH", str(crate))
    monkeypatch.setenv("PLAYLISTS_PATH", str(crate))

    src = str(crate / "albums" / "old.mp3")
    dst = str(crate / "albums" / "new.mp3")
    Path(src).write_bytes(b"x")
    Path(dst).write_bytes(b"x")

    _write_journal(
        str(crate),
        [
            {"t": "run", "run": "c1", "label": "cleanup", "ts": "2026-01-01T00:00:00"},
            {"t": "move", "run": "c1", "op": 1, "st": "done", "src": src, "dst": dst},
            {"t": "end", "run": "c1", "ok": True},
        ],
    )

    _make_local_playlist(
        str(crate),
        "synced.m3u8",
        [
            {"path": src, "rel": "albums/old.mp3", "artist": "A", "title": "T"},
        ],
        source="spotify:playlist:abc123",
    )

    updated = replay_playlist_moves(str(crate))
    assert updated == 0
    paths = _read_playlist_paths(str(crate), "synced.m3u8")
    assert paths == [src]


def test_replay_cursor_saved_at_end(tmp_path, monkeypatch):
    """Cursor file stores the byte offset just past the last complete line."""
    crate = tmp_path / "crate"
    crate.mkdir()
    monkeypatch.setenv("ARCHIVE_PATH", str(crate))
    monkeypatch.setenv("PLAYLISTS_PATH", str(crate))

    _write_journal(
        str(crate),
        [
            {"t": "run", "run": "c1", "label": "cleanup", "ts": "2026-01-01T00:00:00"},
            {"t": "end", "run": "c1", "ok": True},
        ],
    )

    replay_playlist_moves(str(crate))

    cursor = os.path.join(str(crate), ".journal_cursor.json")
    data = json.loads(open(cursor, encoding="utf-8").read())
    # Offset should equal the full journal file size
    jp = os.path.join(str(crate), ".organize_journal.jsonl")
    assert data["offset"] == os.path.getsize(jp)


def test_replay_updates_playlist_when_src_already_gone(tmp_path, monkeypatch):
    """Real runs replay AFTER the move, so src no longer exists on disk."""
    crate = tmp_path / "crate"
    (crate / "albums").mkdir(parents=True)
    monkeypatch.setenv("ARCHIVE_PATH", str(crate))
    monkeypatch.setenv("PLAYLISTS_PATH", str(crate))

    src = str(crate / "albums" / "old.mp3")
    mid = str(crate / "albums" / "mid.mp3")
    dst = str(crate / "albums" / "new.mp3")
    Path(dst).write_bytes(b"x")  # only the final file exists

    _write_journal(
        str(crate),
        [
            {"t": "run", "run": "c1", "label": "cleanup", "ts": "2026-01-01T00:00:00"},
            {"t": "move", "run": "c1", "op": 1, "st": "done", "src": src, "dst": mid},
            {"t": "move", "run": "c1", "op": 2, "st": "done", "src": mid, "dst": dst},
            {"t": "end", "run": "c1", "ok": True},
        ],
    )
    _make_local_playlist(
        str(crate),
        "local.m3u8",
        [
            {"path": src, "rel": "albums/old.mp3", "artist": "A", "title": "T"},
        ],
        source="",
    )

    assert replay_playlist_moves(str(crate)) == 1
    assert _read_playlist_paths(str(crate), "local.m3u8") == [dst]


def test_replay_first_run_does_not_backfill(tmp_path, monkeypatch):
    """No cursor yet: history is NOT replayed; cursor starts at journal end."""
    crate = tmp_path / "crate"
    (crate / "albums").mkdir(parents=True)
    monkeypatch.setenv("ARCHIVE_PATH", str(crate))
    monkeypatch.setenv("PLAYLISTS_PATH", str(crate))

    src = str(crate / "albums" / "old.mp3")
    dst = str(crate / "albums" / "new.mp3")
    Path(dst).write_bytes(b"x")
    _write_journal(
        str(crate),
        [
            {"t": "run", "run": "c1", "label": "cleanup", "ts": "2026-01-01T00:00:00"},
            {"t": "move", "run": "c1", "op": 1, "st": "done", "src": src, "dst": dst},
            {"t": "end", "run": "c1", "ok": True},
        ],
        seed_cursor=False,
    )
    _make_local_playlist(
        str(crate),
        "local.m3u8",
        [
            {"path": src, "rel": "albums/old.mp3", "artist": "A", "title": "T"},
        ],
        source="",
    )

    assert replay_playlist_moves(str(crate)) == 0
    cur = json.load(open(os.path.join(crate, ".journal_cursor.json")))
    assert cur["offset"] == os.path.getsize(os.path.join(crate, ".organize_journal.jsonl"))
    # entry untouched (still the old rel)
    from lib.m3u import read_entries

    entries, _s, _e = read_entries(str(crate / "local.m3u8"))
    assert entries[0]["rel"] == "albums/old.mp3"


def test_replay_ignores_quarantine_and_non_music_moves(tmp_path, monkeypatch):
    crate = tmp_path / "crate"
    (crate / "albums").mkdir(parents=True)
    (crate / "duplicates").mkdir()
    monkeypatch.setenv("ARCHIVE_PATH", str(crate))
    monkeypatch.setenv("PLAYLISTS_PATH", str(crate))

    src = str(crate / "albums" / "dup.mp3")
    dup = str(crate / "duplicates" / "dup.mp3")
    Path(dup).write_bytes(b"x")
    _write_journal(
        str(crate),
        [
            {"t": "run", "run": "p1", "label": "preimport", "ts": "2026-01-01T00:00:00"},
            {"t": "move", "run": "p1", "op": 1, "st": "done", "src": src, "dst": dup},
            {
                "t": "move",
                "run": "p1",
                "op": 2,
                "st": "done",
                "src": str(crate / "unorganized" / "x.mp3"),
                "dst": str(crate / "albums" / "x.mp3"),
            },
            {"t": "end", "run": "p1", "ok": True},
        ],
    )
    _make_local_playlist(
        str(crate),
        "local.m3u8",
        [
            {"path": src, "rel": "albums/dup.mp3", "artist": "A", "title": "T"},
        ],
        source="",
    )
    assert replay_playlist_moves(str(crate)) == 0
