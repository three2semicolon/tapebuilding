"""Behavioral tests for the library routes added in Phase 0: tag edits, moves,
cover art, and path confinement against ``ARCHIVE_PATH``.

The scan cache is monkeypatched so these tests never touch a real crate; the
``write_tag``/``read_tags`` helpers are stubbed at the router module so no real
audio metadata is read or written. Real empty files are created on disk only so
that ``resolve_in`` (which requires an existing file) resolves them.
"""

from pathlib import Path

from app.routers import library as library_module
from lib.paths import path_key


def _stub_tags(monkeypatch, entries, write_ok=True):
    """stub read_tags/journaled_tag on the router module and seed the scan cache."""
    monkeypatch.setattr(
        library_module,
        "read_tags",
        lambda path: next((dict(e) for e in entries if path_key(e["path"]) == path_key(path)), None),
    )

    def _journaled_tag(crate, path, **fields):
        for e in entries:
            if path_key(e["path"]) == path_key(path):
                if not write_ok:
                    raise OSError("tag write boom")
                e.update(fields)
                return "done"
        return "failed"

    monkeypatch.setattr(library_module, "journaled_tag", _journaled_tag)


def _seed_index(entries):
    rows = [dict(e, _path_key=path_key(e["path"])) for e in entries]
    lib_index = library_module._lib_index
    lib_index._rows = rows
    lib_index._by_path = {path_key(e["path"]): e for e in rows}
    lib_index._state = "ready"
    lib_index._error = None


def test_library_file_outside_crate_is_404(client, monkeypatch, tmp_path):
    root = tmp_path / "crate"
    (root / "albums").mkdir(parents=True)
    track = root / "albums" / "inside.mp3"
    track.write_bytes(b"x")
    outside = tmp_path / "escape.txt"
    outside.write_bytes(b"secret")
    monkeypatch.setenv("ARCHIVE_PATH", str(root))

    assert client("GET", "/api/library/file", params={"path": str(outside)}).status_code == 404
    assert (
        client("GET", "/api/library/file", params={"path": str(root / "albums" / "../escape.txt")})
        .status_code
        == 404
    )
    # a real file inside the crate resolves (read_tags is stubbed -> dict)
    assert client("GET", "/api/library/file", params={"path": str(track)}).status_code == 200


def test_library_cover_outside_crate_is_204(client, monkeypatch, tmp_path):
    root = tmp_path / "crate"
    root.mkdir()
    outside = tmp_path / "escape.jpg"
    outside.write_bytes(b"fake")
    monkeypatch.setenv("ARCHIVE_PATH", str(root))

    assert client("GET", "/api/library/cover", params={"path": str(outside)}).status_code == 204


def test_tag_write_success_patches_cache(client, monkeypatch, tmp_path):
    root = tmp_path / "crate"
    (root / "albums").mkdir(parents=True)
    track = str(root / "albums" / "A - T.mp3")
    Path(track).write_bytes(b"x")
    entries = [{"path": track, "artist": "A", "album": "Album", "title": "T"}]
    _stub_tags(monkeypatch, entries, write_ok=True)
    _seed_index(entries)
    monkeypatch.setenv("ARCHIVE_PATH", str(root))

    resp = client(
        "PATCH",
        "/api/library/file",
        params={"path": track},
        json={"artist": "B", "album": "New Album"},
    )
    assert resp.status_code == 200
    assert resp.json() == {"ok": True, "changed": True}
    # index entry reflects the new tags
    cached = library_module._lib_index.by_path(track)
    assert cached["artist"] == "B"
    assert cached["album"] == "New Album"


def test_tag_write_failure_reports_500(client, monkeypatch, tmp_path):
    root = tmp_path / "crate"
    (root / "albums").mkdir(parents=True)
    track = str(root / "albums" / "A - T.mp3")
    Path(track).write_bytes(b"x")
    entries = [{"path": track, "artist": "A", "album": "Album", "title": "T"}]
    _stub_tags(monkeypatch, entries, write_ok=False)
    monkeypatch.setenv("ARCHIVE_PATH", str(root))

    resp = client(
        "PATCH",
        "/api/library/file",
        params={"path": track},
        json={"artist": "B"},
    )
    assert resp.status_code == 500
    assert "tag write failed" in resp.json()["error"]


def test_tag_write_unknown_path_is_404(client, monkeypatch, tmp_path):
    root = tmp_path / "crate"
    root.mkdir(parents=True)
    monkeypatch.setenv("ARCHIVE_PATH", str(root))
    assert client("PATCH", "/api/library/file", params={"path": "nope.mp3"}, json={}).status_code == 404


def test_move_outside_crate_is_400(client, monkeypatch, tmp_path):
    root = tmp_path / "crate"
    (root / "albums").mkdir(parents=True)
    src = root / "albums" / "inside.mp3"
    src.write_bytes(b"x")
    outside = str(tmp_path / "escape.mp3")  # absolute, outside the crate
    monkeypatch.setenv("ARCHIVE_PATH", str(root))

    # source exists inside the crate; destination absolute-outside -> 400
    assert client("POST", "/api/library/move", params={"src": str(src), "dst": outside}).status_code == 400


def test_move_success_patches_cache_path(client, monkeypatch, tmp_path):
    root = tmp_path / "crate"
    (root / "albums").mkdir(parents=True)
    src = root / "albums" / "old.mp3"
    src.write_bytes(b"x")
    dst = str(root / "albums" / "new.mp3")
    entries = [{"path": str(src), "artist": "A", "title": "T"}]
    _stub_tags(monkeypatch, entries)
    _seed_index(entries)
    monkeypatch.setenv("ARCHIVE_PATH", str(root))

    resp = client("POST", "/api/library/move", params={"src": str(src), "dst": dst})
    assert resp.status_code == 200
    assert resp.json()["actual"] == dst
    cached = library_module._lib_index.by_path(dst)
    assert cached["path"] == dst


def test_library_duplicates_groups_near_duplicates(client, monkeypatch, tmp_path):
    root = tmp_path / "crate"
    (root / "albums").mkdir(parents=True)
    for name in ("A - T.mp3", "A - T (2).mp3", "B - X.mp3"):
        (root / "albums" / name).write_bytes(b"x")
    entries = [
        {"path": str(root / "albums" / "A - T.mp3"), "artist": "A", "title": "T", "disc": 1, "length": 123.4},
        {"path": str(root / "albums" / "A - T (2).mp3"), "artist": "A", "title": "T", "disc": 1, "length": 123.6},
        {"path": str(root / "albums" / "B - X.mp3"), "artist": "B", "title": "X", "disc": 1, "length": 100.0},
    ]
    _seed_index(entries)
    monkeypatch.setenv("ARCHIVE_PATH", str(root))

    resp = client("GET", "/api/library/duplicates")
    assert resp.status_code == 200
    body = resp.json()
    assert len(body["groups"]) == 1
    group = body["groups"][0]
    assert len(group["tracks"]) == 2
    assert {t["title"] for t in group["tracks"]} == {"T"}
    assert {t["crate_rel"] for t in group["tracks"]} == {
        "albums/A - T.mp3",
        "albums/A - T (2).mp3",
    }


def test_library_duplicates_empty_when_no_duplicates(client, monkeypatch, tmp_path):
    root = tmp_path / "crate"
    (root / "albums").mkdir(parents=True)
    entries = [
        {"path": str(root / "albums" / "A - T.mp3"), "artist": "A", "title": "T", "disc": 1, "length": 123.4},
        {"path": str(root / "albums" / "B - X.mp3"), "artist": "B", "title": "X", "disc": 1, "length": 100.0},
    ]
    _seed_index(entries)
    monkeypatch.setenv("ARCHIVE_PATH", str(root))

    resp = client("GET", "/api/library/duplicates")
    assert resp.status_code == 200
    assert resp.json() == {"groups": []}


def test_config_endpoint_returns_shape(client):
    resp = client("GET", "/api/config")
    assert resp.status_code == 200
    body = resp.json()
    for key in (
        "title", "host", "port", "archive_path", "playlists_path",
        "crate_root", "spotify_sp_dc_set", "soundcloud_cookies_file_set",
        "download_format", "download_quality", "sync_exclude",
    ):
        assert key in body, key
    assert isinstance(body["spotify_sp_dc_set"], bool)
    assert isinstance(body["soundcloud_cookies_file_set"], bool)
    assert isinstance(body["sync_exclude"], dict)
    assert body["sync_exclude"]["source"] == "env"


def test_config_spotify_sp_dc_set_reflects_env(client, monkeypatch):
    monkeypatch.delenv("SPOTIFY_SP_DC", raising=False)
    assert client("GET", "/api/config").json()["spotify_sp_dc_set"] is False
    monkeypatch.setenv("SPOTIFY_SP_DC", "dc-value")
    assert client("GET", "/api/config").json()["spotify_sp_dc_set"] is True


def test_config_download_format_quality(client, monkeypatch):
    monkeypatch.setenv("DOWNLOAD_FORMAT", "flac")
    monkeypatch.setenv("DOWNLOAD_QUALITY", "24bit")
    body = client("GET", "/api/config").json()
    assert body["download_format"] == "flac"
    assert body["download_quality"] == "24bit"


def test_artists_endpoint_exists(client):
    resp = client("GET", "/api/artists")
    assert resp.status_code == 200
    assert "artists" in resp.json()


# --- U-8: year sort, year filter, album year -------------------------------

def _year_rows():
    return [
        {"path": "/c/a1.mp3", "artist": "A", "albumartist": "A", "album": "One", "title": "x", "track": 1, "disc": 1, "year": 1994},
        {"path": "/c/a2.mp3", "artist": "A", "albumartist": "A", "album": "One", "title": "y", "track": 2, "disc": 1, "year": 1994},
        {"path": "/c/b1.mp3", "artist": "B", "albumartist": "B", "album": "Two", "title": "z", "track": 1, "disc": 1, "year": 2003},
        {"path": "/c/c1.mp3", "artist": "C", "albumartist": "C", "album": "Three", "title": "w", "track": 1, "disc": 1, "year": 0},
        # an index cache from before years were stored has no key at all
        {"path": "/c/d1.mp3", "artist": "D", "albumartist": "D", "album": "Four", "title": "v", "track": 1, "disc": 1},
    ]


def _titles(resp):
    return [r["title"] for r in resp.json()["rows"]]


def test_library_sort_by_year_puts_unknown_last_both_ways(client):
    _seed_index(_year_rows())
    asc = _titles(client("GET", "/api/library?sort=year&dir=asc"))
    desc = _titles(client("GET", "/api/library?sort=year&dir=desc"))
    assert asc == ["x", "y", "z", "w", "v"]
    assert desc == ["z", "x", "y", "w", "v"]


def test_library_year_filter_single_range_and_decade(client):
    _seed_index(_year_rows())
    assert sorted(_titles(client("GET", "/api/library?year=1994"))) == ["x", "y"]
    assert _titles(client("GET", "/api/library?year=2003")) == ["z"]
    assert sorted(_titles(client("GET", "/api/library?year=1990-2005"))) == ["x", "y", "z"]
    assert sorted(_titles(client("GET", "/api/library?year=2005-1990"))) == ["x", "y", "z"]
    assert sorted(_titles(client("GET", "/api/library?year=1990s"))) == ["x", "y"]
    assert _titles(client("GET", "/api/library?year=1980s")) == []


def test_library_unreadable_year_filter_is_ignored(client):
    _seed_index(_year_rows())
    assert client("GET", "/api/library?year=soon").json()["total"] == 5


def test_albums_carry_earliest_year(client):
    _seed_index(_year_rows())
    albums = {a["name"]: a for a in client("GET", "/api/albums").json()["albums"]}
    assert albums["One"]["year"] == 1994
    assert albums["Two"]["year"] == 2003
    assert albums["Three"]["year"] == 0
    assert albums["Four"]["year"] == 0


def test_tag_edit_accepts_the_absolute_path_the_ui_sends(client, monkeypatch, tmp_path):
    """rows carry absolute paths; PATCH used to 404 on them."""
    track = tmp_path / "singles" / "a.mp3"
    track.parent.mkdir()
    track.write_bytes(b"x")
    monkeypatch.setenv("ARCHIVE_PATH", str(tmp_path))
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    monkeypatch.setattr(library_module, "journaled_tag", lambda *a, **k: "skipped")
    resp = client("PATCH", "/api/library/file", params={"path": str(track)}, json={"title": "t"})
    assert resp.status_code == 200
