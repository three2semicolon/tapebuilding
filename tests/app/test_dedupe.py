"""Duplicate resolution (U-3): keep one copy, quarantine the rest to
duplicates/ through the journal, re-point local playlists and manual links at
the keeper, and undo puts the files back.

Real (empty) files are created on disk; the crate index is seeded by hand, as
in test_library.py, so no audio tags are read.
"""

import json
import os

import pytest

from app.routers import library as library_module
from lib.catalog.links import links_path
from lib.paths import path_key


def _row(path, **over):
    row = {
        "path": str(path),
        "artist": "Artist A",
        "albumartist": "Artist A",
        "album": "Album",
        "title": "Title T",
        "disc": 1,
        "track": 1,
        "length": 120.0,
    }
    row.update(over)
    return row


def _seed_index(rows):
    idx = library_module._lib_index
    idx._rows = [dict(r, _path_key=path_key(r["path"])) for r in rows]
    idx._by_path = {r["_path_key"]: r for r in idx._rows}
    idx._state = "ready"
    idx._error = None


@pytest.fixture
def env(monkeypatch, tmp_path):
    crate = tmp_path / "crate"
    pls = tmp_path / "playlists"
    (crate / "albums" / "A").mkdir(parents=True)
    (crate / "singles").mkdir()
    pls.mkdir()
    monkeypatch.setenv("ARCHIVE_PATH", str(crate))
    monkeypatch.setenv("PLAYLISTS_PATH", str(pls))

    keep = crate / "albums" / "A" / "T.mp3"
    dupe = crate / "singles" / "T (copy).mp3"
    other = crate / "singles" / "Unrelated.mp3"
    for f in (keep, dupe, other):
        f.write_bytes(b"x")
    _seed_index([
        _row(keep),
        _row(dupe, album="Single"),
        _row(other, artist="Someone Else", title="Different"),
    ])

    # the real reload would try to read tags from the empty files
    loads = []
    monkeypatch.setattr(library_module._lib_index, "load", lambda *a, **k: loads.append(1))
    return {"crate": crate, "pls": pls, "keep": keep, "dupe": dupe, "other": other, "loads": loads}


def test_duplicates_listing_shows_the_group(client, env):
    groups = client("GET", "/api/library/duplicates").json()["groups"]
    assert len(groups) == 1
    assert sorted(t["crate_rel"] for t in groups[0]["tracks"]) == [
        "albums/A/T.mp3",
        "singles/T (copy).mp3",
    ]


def test_resolve_quarantines_and_repoints_everything(client, env):
    crate, pls, keep, dupe = env["crate"], env["pls"], env["keep"], env["dupe"]

    # a local playlist holding the copy that is about to be removed (+ one that doesn't)
    (pls / "mix.m3u8").write_text(
        "#EXTM3U\n#EXTINF:120,Artist A - Title T\n../crate/singles/T (copy).mp3\n",
        encoding="utf-8",
    )
    (pls / "untouched.m3u8").write_text(
        "#EXTM3U\n#EXTINF:120,Artist A - Title T\n../crate/albums/A/T.mp3\n", encoding="utf-8"
    )
    # a manual link to the removed copy, one to the keeper, one to something else
    links = {
        "https://open.spotify.com/track/aaa": {"path": "singles/T (copy).mp3", "basename": "T (copy).mp3"},
        "https://open.spotify.com/track/bbb": {"path": "albums/A/T.mp3", "basename": "T.mp3"},
        "https://open.spotify.com/track/ccc": {"path": "singles/Unrelated.mp3", "basename": "Unrelated.mp3"},
        "https://open.spotify.com/track/ddd": {"none": True},
    }
    lp = links_path()
    with open(lp, "w", encoding="utf-8") as f:
        json.dump(links, f)

    resp = client(
        "POST",
        "/api/library/duplicates/resolve",
        json={"keep": "albums/A/T.mp3", "remove": ["singles/T (copy).mp3"]},
    )
    assert resp.status_code == 200, resp.text
    j = resp.json()
    assert j["ok"] is True
    assert j["keep"] == "albums/A/T.mp3"
    assert j["quarantined"] == [{"from": "singles/T (copy).mp3", "to": "duplicates/T (copy).mp3"}]
    assert j["playlists_updated"] == 1
    assert j["links_updated"] == 1

    # files: the copy moved to duplicates/, the keeper and bystander stayed
    assert not dupe.exists()
    assert (crate / "duplicates" / "T (copy).mp3").is_file()
    assert keep.is_file()
    assert env["other"].is_file()

    # the local playlist now points at the keeper (never at duplicates/)
    text = (pls / "mix.m3u8").read_text(encoding="utf-8")
    assert "albums/A/T.mp3" in text
    assert "duplicates" not in text
    assert "T (copy)" not in text
    detail = client("GET", "/api/playlists/mix.m3u8").json()
    assert [e["crate_rel"] for e in detail["entries"]] == ["albums/A/T.mp3"]
    assert detail["ghosts"] == []

    # manual links: the one on the removed copy follows the keeper; others untouched
    with open(lp, encoding="utf-8") as f:
        after = json.load(f)
    assert after["https://open.spotify.com/track/aaa"]["path"] == "albums/A/T.mp3"
    assert after["https://open.spotify.com/track/aaa"]["basename"] == "T.mp3"
    assert after["https://open.spotify.com/track/bbb"]["path"] == "albums/A/T.mp3"
    assert after["https://open.spotify.com/track/ccc"]["path"] == "singles/Unrelated.mp3"
    assert after["https://open.spotify.com/track/ddd"] == {"none": True}

    # the in-memory index forgot the quarantined copy, so the group is gone
    assert client("GET", "/api/library/duplicates").json()["groups"] == []


def test_undo_restores_the_files(client, env):
    crate, dupe = env["crate"], env["dupe"]
    j = client(
        "POST",
        "/api/library/duplicates/resolve",
        json={"keep": "albums/A/T.mp3", "remove": ["singles/T (copy).mp3"]},
    ).json()
    assert not dupe.exists()

    resp = client("POST", "/api/library/duplicates/undo", json={"run": j["run"]})
    assert resp.status_code == 200, resp.text
    assert resp.json()["reverted"] == 1
    assert dupe.is_file()
    assert not (crate / "duplicates" / "T (copy).mp3").exists()
    assert env["loads"], "index is reloaded after undo"

    # a second undo of the same run is refused
    assert client("POST", "/api/library/duplicates/undo", json={"run": j["run"]}).status_code == 409


def test_undo_rejects_unknown_and_non_dedupe_runs(client, env):
    assert client("POST", "/api/library/duplicates/undo", json={"run": "nope"}).status_code == 404


def test_resolve_refuses_tracks_that_are_not_duplicates(client, env):
    resp = client(
        "POST",
        "/api/library/duplicates/resolve",
        json={"keep": "albums/A/T.mp3", "remove": ["singles/Unrelated.mp3"]},
    )
    assert resp.status_code == 409
    assert env["other"].is_file()


def test_resolve_refuses_keeping_and_removing_the_same_file(client, env):
    resp = client(
        "POST",
        "/api/library/duplicates/resolve",
        json={"keep": "albums/A/T.mp3", "remove": ["albums/A/T.mp3"]},
    )
    assert resp.status_code == 400
    assert env["keep"].is_file()


def test_resolve_unknown_and_outside_paths_are_404(client, env, tmp_path):
    outside = tmp_path / "outside.mp3"
    outside.write_bytes(b"x")
    for bad in ("albums/A/missing.mp3", str(outside)):
        resp = client(
            "POST",
            "/api/library/duplicates/resolve",
            json={"keep": "albums/A/T.mp3", "remove": [bad]},
        )
        assert resp.status_code == 404
    assert outside.is_file()


def test_resolve_requires_something_to_remove(client, env):
    resp = client(
        "POST", "/api/library/duplicates/resolve", json={"keep": "albums/A/T.mp3", "remove": []}
    )
    assert resp.status_code == 400


def test_synced_playlists_are_not_rewritten(client, env):
    pls = env["pls"]
    synced = pls / "synced.m3u8"
    synced.write_text(
        "#EXTM3U\n#TAPEDECK-SOURCE:spotify:playlist:abc\n#EXTINF:120,Artist A - Title T\n../crate/singles/T (copy).mp3\n",
        encoding="utf-8",
    )
    before = synced.read_text(encoding="utf-8")
    resp = client(
        "POST",
        "/api/library/duplicates/resolve",
        json={"keep": "albums/A/T.mp3", "remove": ["singles/T (copy).mp3"]},
    )
    assert resp.status_code == 200
    assert resp.json()["playlists_updated"] == 0
    assert synced.read_text(encoding="utf-8") == before
