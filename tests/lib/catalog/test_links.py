"""Tests for lib.catalog.links - add_none_link, add_reject_link, lock serialization,
and path_key (M-6).

These exercise the M-5 additions: {"none": true} and {"reject": [...]} entries
in .manual_links.json, plus the threading.RLock that serializes concurrent
read-modify-write cycles.

M-6: path_key uses lexical normcase(normpath) instead of realpath, matching
lib.paths.path_key - no disk I/O, no symlink resolution.
"""

import json
import os
import threading

from lib.catalog.links import (
    add_none_link,
    add_reject_link,
    load_links,
    path_key,
    save_links,
)
from lib.paths import path_key as lib_paths_path_key


def _write_links_file(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(data, f)


# ---------------------------------------------------------------- add_none_link

def test_add_none_link_creates_none_entry(tmp_path):
    links_file = str(tmp_path / ".manual_links.json")
    key = add_none_link("https://open.spotify.com/track/abc123", links_file=links_file)
    assert key == "https://open.spotify.com/track/abc123"
    data = load_links(links_file)
    assert data == {key: {"none": True}}


def test_add_none_link_empty_url_raises(tmp_path):
    links_file = str(tmp_path / ".manual_links.json")
    try:
        add_none_link("", links_file=links_file)
    except Exception as e:
        assert "no track URL" in str(e)
    else:
        assert False, "expected LinkRejected for empty URL"


def test_add_none_link_overwrites_previous_link(tmp_path):
    links_file = str(tmp_path / ".manual_links.json")
    _write_links_file(links_file, {
        "https://open.spotify.com/track/abc123": {
            "path": "albums/A/1.mp3"
        }
    })
    key = add_none_link("https://open.spotify.com/track/abc123", links_file=links_file)
    data = load_links(links_file)
    assert data == {key: {"none": True}}


# ---------------------------------------------------------------- add_reject_link

def test_add_reject_link_creates_reject_entry(tmp_path):
    links_file = str(tmp_path / ".manual_links.json")
    key = add_reject_link(
        "https://open.spotify.com/track/abc123",
        "albums/Some Artist/Some Album/03 - Song.flac",
        links_file=links_file,
    )
    assert key == "https://open.spotify.com/track/abc123"
    data = load_links(links_file)
    assert data == {
        key: {"reject": ["albums/Some Artist/Some Album/03 - Song.flac"]}
    }


def test_add_reject_link_appends_to_existing(tmp_path):
    links_file = str(tmp_path / ".manual_links.json")
    _write_links_file(links_file, {
        "https://open.spotify.com/track/abc123": {
            "reject": ["albums/A/1.mp3"]
        }
    })
    key = add_reject_link(
        "https://open.spotify.com/track/abc123",
        "albums/B/2.mp3",
        links_file=links_file,
    )
    data = load_links(links_file)
    assert data[key]["reject"] == ["albums/A/1.mp3", "albums/B/2.mp3"]


def test_add_reject_link_deduplicates(tmp_path):
    links_file = str(tmp_path / ".manual_links.json")
    _write_links_file(links_file, {
        "https://open.spotify.com/track/abc123": {
            "reject": ["albums/A/1.mp3"]
        }
    })
    key = add_reject_link(
        "https://open.spotify.com/track/abc123",
        "albums/A/1.mp3",
        links_file=links_file,
    )
    data = load_links(links_file)
    assert data[key]["reject"] == ["albums/A/1.mp3"]


def test_add_reject_link_empty_url_raises(tmp_path):
    links_file = str(tmp_path / ".manual_links.json")
    try:
        add_reject_link("", "albums/A/1.mp3", links_file=links_file)
    except Exception as e:
        assert "no track URL" in str(e)
    else:
        assert False, "expected LinkRejected for empty URL"


# ---------------------------------------------------------------- save_links atomicity

def test_save_links_is_atomic(tmp_path):
    """save_links writes to .tmp then os.replace, so no .tmp lingers and a
    crash mid-write leaves the old file intact."""
    links_file = str(tmp_path / ".manual_links.json")
    _write_links_file(links_file, {"old": {"path": "old.mp3"}})

    save_links({"new": {"none": True}}, links_file)

    assert not os.path.exists(links_file + ".tmp")
    data = load_links(links_file)
    assert data == {"new": {"none": True}}


# ---------------------------------------------------------------- lock serialization

def test_lock_serializes_concurrent_writes(tmp_path):
    """10 threads writing distinct keys concurrently must not clobber each
    other - every key ends up in the file exactly once."""
    links_file = str(tmp_path / ".manual_links.json")
    _write_links_file(links_file, {})

    errors = []

    def worker(i):
        try:
            key = add_none_link(f"https://open.spotify.com/track/track{i}",
                                links_file=links_file)
            assert key == f"https://open.spotify.com/track/track{i}"
        except Exception as exc:  # pragma: no cover - should not happen
            errors.append(exc)

    threads = [threading.Thread(target=worker, args=(i,)) for i in range(10)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()

    assert not errors, f"errors under concurrency: {errors}"
    data = load_links(links_file)
    assert len(data) == 10
    for i in range(10):
        k = f"https://open.spotify.com/track/track{i}"
        assert k in data
        assert data[k] == {"none": True}


# ---------------------------------------------------------------- path_key (M-6)

class TestPathKeyLexical:
    """M-6: path_key must be lexical (normcase + normpath), not realpath.
    No disk I/O, no symlink resolution - matches lib.paths.path_key."""

    def test_matches_lib_paths_path_key(self):
        """links.path_key and lib.paths.path_key must produce identical keys
        for the same input, so lookups across modules are consistent."""
        paths = [
            r"Y:/Music/Crate/albums/Song.mp3",
            r"y:/music/crate/albums/SONG.MP3",
            r"/home/user/crate/albums/Song.mp3",
            r"/home/user/crate/../crate/albums/Song.mp3",
            r"C:\Users\joebo\Music\Crate\albums\Song.mp3",
        ]
        for p in paths:
            assert path_key(p) == lib_paths_path_key(p), f"mismatch for {p!r}"

    def test_no_disk_io_for_nonexistent_path(self):
        """realpath would stat the disk; normpath doesn't. A path that
        doesn't exist must still produce a key."""
        nonexistent = "/no/such/dir/albums/Song.mp3"
        key = path_key(nonexistent)
        assert key == os.path.normcase(os.path.normpath(nonexistent))

    def test_case_folding_on_windows(self):
        """normcase folds case - Y:/.../Song.mp3 and y:/.../song.mp3 match."""
        assert path_key(r"Y:/Music/Crate/Song.mp3") == path_key(r"y:/music/crate/song.mp3")

    def test_dotdot_resolved(self):
        """normpath resolves '..' so /a/b/../c == /a/c."""
        assert path_key("/a/b/../c/d.mp3") == path_key("/a/c/d.mp3")

    def test_trailing_separator_normalized(self):
        """trailing separators are stripped by normpath."""
        assert path_key("/a/b/") == path_key("/a/b")
