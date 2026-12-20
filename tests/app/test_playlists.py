"""Behavioral tests for the playlist endpoints (app/main.py).

PLAYLISTS_PATH is pointed at a temp dir so nothing touches the real crate.
The new /api/playlists (create) endpoint takes a JSON body, matching what the
playlists.html frontend sends - the old POST /api/playlist read path/query
params and never matched the frontend's call.
"""

import os
from urllib.parse import quote


def test_list_playlists_empty(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    resp = client("GET", "/api/playlists")
    assert resp.status_code == 200
    assert resp.json() == {"playlists": []}


def test_create_playlist(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    name = "my playlist.m3u8"
    resp = client("POST", "/api/playlists", json={"path": name, "entries": []})
    assert resp.status_code == 200
    assert resp.json() == {"ok": True}

    # the file was written into the playlists dir
    assert (tmp_path / name).is_file()

    # and it shows up in the listing
    listed = client("GET", "/api/playlists").json()["playlists"]
    assert [p["name"] for p in listed] == [name]


def test_create_then_read_playlist(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    name = "tracks.m3u8"
    client("POST", "/api/playlists", json={"path": name, "entries": []})

    got = client("GET", "/api/playlist", params={"path": str(tmp_path / name)})
    assert got.status_code == 200
    assert got.json()["existing"] == []


def test_rename_playlist(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    name = "old.m3u8"
    client("POST", "/api/playlists", json={"path": name, "entries": []})

    resp = client("PATCH", f"/api/playlists/{name}", json={"new_name": "new.m3u8"})
    assert resp.status_code == 200
    assert resp.json()["name"] == "new.m3u8"

    listed = client("GET", "/api/playlists").json()["playlists"]
    assert [p["name"] for p in listed] == ["new.m3u8"]
    assert not (tmp_path / name).exists()
    assert (tmp_path / "new.m3u8").exists()


def test_update_playlist_tracks(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    name = "tracks.m3u8"
    client("POST", "/api/playlists", json={"path": name, "entries": []})

    one = tmp_path / "one.mp3"
    two = tmp_path / "two.mp3"
    entries = [{"path": str(one)}, {"path": str(two)}]
    resp = client(
        "POST", f"/api/playlists/{name}/tracks", json=entries
    )
    assert resp.status_code == 200
    assert resp.json() == {"ok": True}

    got = client("GET", "/api/playlist", params={"path": str(tmp_path / name)})
    assert got.status_code == 200
    assert got.json()["missing"] == ["one.mp3", "two.mp3"]


def test_delete_playlist(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    name = "gone.m3u8"
    client("POST", "/api/playlists", json={"path": name, "entries": []})

    assert client("DELETE", f"/api/playlists/{name}").status_code == 200
    assert client("DELETE", f"/api/playlists/{name}").status_code == 404

    listed = client("GET", "/api/playlists").json()["playlists"]
    assert listed == []


def test_create_playlist_requires_body(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    resp = client("POST", "/api/playlists", json={})
    assert resp.status_code == 422


def test_playlists_listing_includes_cover_field(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    # a playlist with no cover -> cover is None
    client("POST", "/api/playlists", json={"path": "no-cover.m3u8", "entries": []})
    # a playlist with a cover jpg next to it -> cover url is set
    (tmp_path / "with-cover.m3u8").write_bytes(b"#EXTM3U\n")
    (tmp_path / "with-cover.jpg").write_bytes(b"\xff\xd8\xff\xe0fake-jpeg")
    listed = client("GET", "/api/playlists").json()["playlists"]
    by_name = {p["name"]: p for p in listed}
    assert by_name["no-cover.m3u8"]["cover"] is None
    assert by_name["with-cover.m3u8"]["cover"] == "/api/playlists/with-cover.m3u8/cover"


def test_playlist_cover_returns_204_when_no_cover(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    client("POST", "/api/playlists", json={"path": "no-cover.m3u8", "entries": []})
    resp = client("GET", "/api/playlists/no-cover.m3u8/cover")
    assert resp.status_code == 204


def test_playlist_cover_returns_200_when_cover_exists(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    (tmp_path / "with-cover.m3u8").write_bytes(b"#EXTM3U\n")
    (tmp_path / "with-cover.jpg").write_bytes(b"\xff\xd8\xff\xe0fake-jpeg")
    resp = client("GET", "/api/playlists/with-cover.m3u8/cover")
    assert resp.status_code == 200
    assert resp.content == b"\xff\xd8\xff\xe0fake-jpeg"
    assert resp.headers["content-type"].startswith("image/")


def test_tracks_playlists_membership(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    t1 = tmp_path / "track1.mp3"
    t2 = tmp_path / "track2.mp3"
    t3 = tmp_path / "track3.mp3"
    t1.write_bytes(b"fake audio")
    t2.write_bytes(b"fake audio")
    t3.write_bytes(b"fake audio")
    (tmp_path / "a.m3u8").write_text("#EXTM3U\ntrack1.mp3\ntrack2.mp3\n", encoding="utf-8")
    (tmp_path / "b.m3u8").write_text("#EXTM3U\ntrack2.mp3\ntrack3.mp3\n", encoding="utf-8")
    resp = client(
        "POST",
        "/api/tracks/playlists",
        json={"paths": [str(t1), str(t2), str(tmp_path / "track4.mp3")]},
    )
    assert resp.status_code == 200
    membership = resp.json()["playlists"]
    assert membership[str(t1)] == ["a.m3u8"]
    assert set(membership[str(t2)]) == {"a.m3u8", "b.m3u8"}
    assert membership[str(tmp_path / "track4.mp3")] == []


def test_single_track_playlists_endpoint(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    t1 = tmp_path / "track1.mp3"
    t1.write_bytes(b"fake audio")
    (tmp_path / "a.m3u8").write_text("#EXTM3U\ntrack1.mp3\n", encoding="utf-8")
    resp = client("GET", f"/api/tracks/{quote(str(t1))}/playlists")
    assert resp.status_code == 200
    assert resp.json()["playlists"] == ["a.m3u8"]


def test_playlist_cover_traversal_does_not_escape(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    (tmp_path / "a.m3u8").write_text("#EXTM3U\n", encoding="utf-8")
    # a secret file sitting outside the playlists dir
    escape = tmp_path.parent / "secret.jpg"
    escape.write_bytes(b"top-secret")
    # traversal via the cover name must not leak the outside file:
    # multi-segment traversal never matches the route (404), and a handler-level
    # name is confined to the playlists dir (204 when no cover).
    resp = client("GET", "/api/playlists/../../secret.jpg/cover")
    assert resp.status_code in (204, 404)
    assert escape.read_bytes() == b"top-secret"


def test_delete_playlist_traversal_does_not_delete_outside_file(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    (tmp_path / "keep.m3u8").write_text("#EXTM3U\n", encoding="utf-8")
    escape = tmp_path.parent / "escape.txt"
    escape.write_bytes(b"secret")
    assert client("DELETE", "/api/playlists/../../escape.txt").status_code == 404
    assert escape.read_bytes() == b"secret"
    # the in-crate playlist is untouched
    listed = client("GET", "/api/playlists").json()["playlists"]
    assert [p["name"] for p in listed] == ["keep.m3u8"]


def test_rename_playlist_rejects_traversal_target(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    (tmp_path / "old.m3u8").write_text("#EXTM3U\n", encoding="utf-8")
    resp = client(
        "PATCH", "/api/playlists/old.m3u8", json={"new_name": "../../escape.m3u8"}
    )
    assert resp.status_code == 400
    assert not (tmp_path.parent / "escape.m3u8").exists()
    assert (tmp_path / "old.m3u8").exists()


# ---------------------------------------------------------------- Phase 3: enhanced listing

def test_listing_enhanced_kind_source_count_duration_edited(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))

    # synced playlist with source header + one track (file exists)
    (tmp_path / "albums").mkdir()
    (tmp_path / "albums" / "song.mp3").write_bytes(b"fake audio")
    (tmp_path / "synced.m3u8").write_text(
        "#EXTM3U\n#TAPEDECK-SOURCE:spotify:abc123\n"
        "#EXTINF:203,Artist - Title\nalbums/song.mp3\n",
        encoding="utf-8",
    )
    # local playlist, empty
    client("POST", "/api/playlists", json={"path": "local.m3u8", "entries": []})

    listed = client("GET", "/api/playlists").json()["playlists"]
    by_name = {p["name"]: p for p in listed}

    synced = by_name["synced.m3u8"]
    assert synced["kind"] == "synced"
    assert synced["source_id"] == "spotify:abc123"
    assert synced["count"] == 1
    assert synced["duration"] == 203.0
    assert synced["edited"] is False

    local = by_name["local.m3u8"]
    assert local["kind"] == "local"
    assert local["source_id"] is None
    assert local["count"] == 0
    assert local["duration"] == 0.0
    assert local["edited"] is False


# ---------------------------------------------------------------- Phase 3: full playlist read

def test_full_read_entries_ghosts_duration(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))

    (tmp_path / "albums").mkdir()
    (tmp_path / "albums" / "existing.mp3").write_bytes(b"fake audio")

    name = "tracks.m3u8"
    (tmp_path / name).write_text(
        "#EXTM3U\n"
        "#EXTINF:203,Artist - Title\n"
        "albums/existing.mp3\n"
        "#EXTINF:150,Missing - Song\n"
        "albums/missing.mp3\n",
        encoding="utf-8",
    )

    resp = client("GET", f"/api/playlists/{name}")
    assert resp.status_code == 200
    j = resp.json()
    assert j["name"] == name
    assert "etag" in j
    assert j["kind"] == "local"
    assert j["source_id"] is None
    assert len(j["entries"]) == 1
    assert j["entries"][0]["exists"] is True
    assert j["entries"][0]["artist"] == "Artist"
    assert j["entries"][0]["title"] == "Title"
    assert len(j["ghosts"]) == 1
    assert j["ghosts"][0]["exists"] is False
    assert j["ghosts"][0]["artist"] == "Missing"
    assert j["ghosts"][0]["title"] == "Song"
    assert j["duration"] == 353.0


def test_full_read_etag_mismatch(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    name = "tracks.m3u8"
    (tmp_path / name).write_text("#EXTM3U\n#EXTINF:100,A - T\nalbums/a.mp3\n", encoding="utf-8")

    # wrong etag -> 409
    resp = client("GET", f"/api/playlists/{name}", headers={"If-Match": "wrong_etag"})
    assert resp.status_code == 409

    # correct etag -> 200
    resp = client("GET", f"/api/playlists/{name}")
    etag = resp.json()["etag"]
    resp = client("GET", f"/api/playlists/{name}", headers={"If-Match": etag})
    assert resp.status_code == 200


# ---------------------------------------------------------------- Phase 3: ops

def test_ops_add(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    monkeypatch.setenv("ARCHIVE_PATH", str(tmp_path))

    name = "tracks.m3u8"
    (tmp_path / name).write_text("#EXTM3U\n", encoding="utf-8")

    # create a track file inside the crate
    track = tmp_path / "albums" / "song.mp3"
    track.parent.mkdir(parents=True)
    track.write_bytes(b"fake audio")

    resp = client("POST", f"/api/playlists/{name}/ops", json={
        "ops": [{"op": "add", "paths": [str(track)]}]
    })
    assert resp.status_code == 200
    j = resp.json()
    assert "etag" in j
    assert j["ops"][0]["op"] == "add"
    assert j["ops"][0]["added"] == 1

    # verify the entry was added
    resp = client("GET", f"/api/playlists/{name}")
    assert resp.status_code == 200
    j = resp.json()
    assert len(j["entries"]) == 1


def test_ops_remove(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    name = "tracks.m3u8"
    (tmp_path / "albums").mkdir()
    for fn in ("a.mp3", "b.mp3", "c.mp3"):
        (tmp_path / "albums" / fn).write_bytes(b"fake audio")
    (tmp_path / name).write_text(
        "#EXTM3U\n#EXTINF:100,A - T1\nalbums/a.mp3\n"
        "#EXTINF:200,B - T2\nalbums/b.mp3\n"
        "#EXTINF:300,C - T3\nalbums/c.mp3\n",
        encoding="utf-8",
    )

    resp = client("POST", f"/api/playlists/{name}/ops", json={
        "ops": [{"op": "remove", "ids": [0, 2]}]
    })
    assert resp.status_code == 200
    j = resp.json()
    assert j["ops"][0]["removed"] == 2

    resp = client("GET", f"/api/playlists/{name}")
    assert resp.status_code == 200
    j = resp.json()
    assert len(j["entries"]) == 1
    assert j["entries"][0]["title"] == "T2"


def test_ops_move(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    name = "tracks.m3u8"
    (tmp_path / "albums").mkdir()
    for fn in ("a.mp3", "b.mp3", "c.mp3"):
        (tmp_path / "albums" / fn).write_bytes(b"fake audio")
    (tmp_path / name).write_text(
        "#EXTM3U\n#EXTINF:100,A - T1\nalbums/a.mp3\n"
        "#EXTINF:200,B - T2\nalbums/b.mp3\n"
        "#EXTINF:300,C - T3\nalbums/c.mp3\n",
        encoding="utf-8",
    )

    # move entry at index 0 to position 2
    resp = client("POST", f"/api/playlists/{name}/ops", json={
        "ops": [{"op": "move", "ids": [0], "to": 2}]
    })
    assert resp.status_code == 200

    resp = client("GET", f"/api/playlists/{name}")
    assert resp.status_code == 200
    j = resp.json()
    assert [e["title"] for e in j["entries"]] == ["T2", "T3", "T1"]


def _make_playlist(tmp_path, name="tracks.m3u8", count=5):
    (tmp_path / name).write_text(
        "".join(
            f"#EXTINF:{100 + i * 100},A{i} - T{i}\nalbums/t{i}.mp3\n"
            for i in range(count)
        ),
        encoding="utf-8",
    )


def _titles(client, name):
    resp = client("GET", f"/api/playlists/{name}")
    assert resp.status_code == 200
    return [e["title"] for e in resp.json()["entries"]]


def test_ops_move_down(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    name = "tracks.m3u8"
    (tmp_path / "albums").mkdir()
    for i in range(5):
        (tmp_path / "albums" / f"t{i}.mp3").write_bytes(b"fake audio")
    _make_playlist(tmp_path, name, 5)
    # move T1 (index 1) down to index 3 -> [T0, T2, T3, T1, T4]
    resp = client("POST", f"/api/playlists/{name}/ops", json={
        "ops": [{"op": "move", "ids": [1], "to": 3}],
    })
    assert resp.status_code == 200
    assert _titles(client, name) == ["T0", "T2", "T3", "T1", "T4"]


def test_ops_move_up(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    name = "tracks.m3u8"
    (tmp_path / "albums").mkdir()
    for i in range(5):
        (tmp_path / "albums" / f"t{i}.mp3").write_bytes(b"fake audio")
    _make_playlist(tmp_path, name, 5)
    # move T3 (index 3) up to index 1 -> [T0, T3, T1, T2, T4]
    resp = client("POST", f"/api/playlists/{name}/ops", json={
        "ops": [{"op": "move", "ids": [3], "to": 1}],
    })
    assert resp.status_code == 200
    assert _titles(client, name) == ["T0", "T3", "T1", "T2", "T4"]


def test_ops_move_multi(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    name = "tracks.m3u8"
    (tmp_path / "albums").mkdir()
    for i in range(5):
        (tmp_path / "albums" / f"t{i}.mp3").write_bytes(b"fake audio")
    _make_playlist(tmp_path, name, 5)
    # move T1 and T3 (indices 1, 3) to the front -> [T1, T3, T0, T2, T4]
    resp = client("POST", f"/api/playlists/{name}/ops", json={
        "ops": [{"op": "move", "ids": [1, 3], "to": 0}],
    })
    assert resp.status_code == 200
    assert _titles(client, name) == ["T1", "T3", "T0", "T2", "T4"]


def test_ops_move_to_top(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    name = "tracks.m3u8"
    (tmp_path / "albums").mkdir()
    for i in range(5):
        (tmp_path / "albums" / f"t{i}.mp3").write_bytes(b"fake audio")
    _make_playlist(tmp_path, name, 5)
    # move T3 and T4 to the top via `to` -> [T3, T4, T0, T1, T2]
    resp = client("POST", f"/api/playlists/{name}/ops", json={
        "ops": [{"op": "move", "ids": [3, 4], "to": 0}],
    })
    assert resp.status_code == 200
    assert _titles(client, name) == ["T3", "T4", "T0", "T1", "T2"]


def test_ops_move_to_bottom(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    name = "tracks.m3u8"
    (tmp_path / "albums").mkdir()
    for i in range(5):
        (tmp_path / "albums" / f"t{i}.mp3").write_bytes(b"fake audio")
    _make_playlist(tmp_path, name, 5)
    # move T0 and T1 to the bottom via `to` = len - n = 3 -> [T2, T3, T4, T0, T1]
    resp = client("POST", f"/api/playlists/{name}/ops", json={
        "ops": [{"op": "move", "ids": [0, 1], "to": 3}],
    })
    assert resp.status_code == 200
    assert _titles(client, name) == ["T2", "T3", "T4", "T0", "T1"]


def test_ops_move_noop(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    name = "tracks.m3u8"
    (tmp_path / "albums").mkdir()
    for i in range(5):
        (tmp_path / "albums" / f"t{i}.mp3").write_bytes(b"fake audio")
    _make_playlist(tmp_path, name, 5)
    # move an item to its own position -> unchanged
    resp = client("POST", f"/api/playlists/{name}/ops", json={
        "ops": [{"op": "move", "ids": [2], "to": 2}],
    })
    assert resp.status_code == 200
    assert _titles(client, name) == ["T0", "T1", "T2", "T3", "T4"]


def test_ops_etag_mismatch(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    name = "tracks.m3u8"
    (tmp_path / name).write_text("#EXTM3U\n", encoding="utf-8")

    resp = client("POST", f"/api/playlists/{name}/ops", json={
        "etag": "wrong_etag",
        "ops": [{"op": "add", "paths": []}]
    })
    assert resp.status_code == 409


# ---------------------------------------------------------------- Phase 3: undo

def test_undo_after_ops(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    monkeypatch.setenv("ARCHIVE_PATH", str(tmp_path))
    name = "tracks.m3u8"
    (tmp_path / name).write_text("#EXTM3U\n", encoding="utf-8")

    track = tmp_path / "song.mp3"
    track.write_bytes(b"fake audio")

    # add a track
    client("POST", f"/api/playlists/{name}/ops", json={
        "ops": [{"op": "add", "paths": [str(track)]}]
    })

    # verify it's there
    resp = client("GET", f"/api/playlists/{name}")
    assert len(resp.json()["entries"]) == 1

    # undo
    resp = client("POST", f"/api/playlists/{name}/undo")
    assert resp.status_code == 200
    assert resp.json()["ok"] is True

    # verify it's gone
    resp = client("GET", f"/api/playlists/{name}")
    assert len(resp.json()["entries"]) == 0


def test_undo_nothing(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    name = "no_snaps.m3u8"
    (tmp_path / name).write_text("#EXTM3U\n", encoding="utf-8")

    resp = client("POST", f"/api/playlists/{name}/undo")
    assert resp.status_code == 409


# ---------------------------------------------------------------- Phase 3: detach

def test_detach(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    name = "synced.m3u8"
    (tmp_path / name).write_text(
        "#EXTM3U\n#TAPEDECK-SOURCE:spotify:abc123\n#EXTINF:100,A - T\nalbums/a.mp3\n",
        encoding="utf-8",
    )

    resp = client("POST", f"/api/playlists/{name}/detach")
    assert resp.status_code == 200
    assert resp.json()["kind"] == "detached"
    assert resp.json()["source_id"] == "spotify:abc123"

    # verify the headers persisted
    resp = client("GET", f"/api/playlists/{name}")
    assert resp.json()["kind"] == "detached"
    assert resp.json()["source_id"] == "spotify:abc123"


def test_detach_already_detached(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    name = "detached.m3u8"
    (tmp_path / name).write_text(
        "#EXTM3U\n#TAPEDECK-SOURCE:local\n#TAPEDECK-DETACHED:spotify:abc123\n",
        encoding="utf-8",
    )

    resp = client("POST", f"/api/playlists/{name}/detach")
    assert resp.status_code == 400


def test_detach_not_synced(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    name = "local.m3u8"
    (tmp_path / name).write_text("#EXTM3U\n#TAPEDECK-SOURCE:local\n", encoding="utf-8")

    resp = client("POST", f"/api/playlists/{name}/detach")
    assert resp.status_code == 400


# ---------------------------------------------------------------- Phase 3: reattach

def test_reattach_merge(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    name = "detached.m3u8"
    (tmp_path / name).write_text(
        "#EXTM3U\n#TAPEDECK-SOURCE:local\n#TAPEDECK-DETACHED:spotify:abc123\n"
        "#EXTINF:100,Local - Track\nalbums/local.mp3\n",
        encoding="utf-8",
    )

    import app.routers.playlists as pl_module
    monkeypatch.setattr(pl_module, "build_playlists", lambda **kw: {"written": 1})
    monkeypatch.setattr(pl_module, "get_index", lambda *a, **k: [])
    monkeypatch.setattr(pl_module, "plan_playlist", lambda *a, **k: ([], []))

    resp = client("POST", f"/api/playlists/{name}/reattach", json={"mode": "merge"})
    assert resp.status_code == 200
    assert resp.json()["kind"] == "synced"

    # verify DETACHED header is gone, playlist is synced again
    resp = client("GET", f"/api/playlists/{name}")
    assert resp.json()["kind"] == "synced"
    assert resp.json()["source_id"] == "spotify:abc123"


def test_reattach_replace(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    name = "detached.m3u8"
    (tmp_path / name).write_text(
        "#EXTM3U\n#TAPEDECK-SOURCE:local\n#TAPEDECK-DETACHED:spotify:abc123\n"
        "#EXTINF:100,Local - Track\nalbums/local.mp3\n",
        encoding="utf-8",
    )

    import app.routers.playlists as pl_module
    monkeypatch.setattr(pl_module, "build_playlists", lambda **kw: {"written": 1})
    monkeypatch.setattr(pl_module, "get_index", lambda *a, **k: [])
    monkeypatch.setattr(pl_module, "plan_playlist", lambda *a, **k: ([], []))

    resp = client("POST", f"/api/playlists/{name}/reattach", json={"mode": "replace"})
    assert resp.status_code == 200


def test_reattach_invalid_mode(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    name = "detached.m3u8"
    (tmp_path / name).write_text(
        "#EXTM3U\n#TAPEDECK-SOURCE:local\n#TAPEDECK-DETACHED:spotify:abc123\n",
        encoding="utf-8",
    )

    resp = client("POST", f"/api/playlists/{name}/reattach", json={"mode": "invalid"})
    assert resp.status_code == 400


def test_reattach_not_detached(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    name = "local.m3u8"
    (tmp_path / name).write_text("#EXTM3U\n#TAPEDECK-SOURCE:local\n", encoding="utf-8")

    resp = client("POST", f"/api/playlists/{name}/reattach", json={"mode": "merge"})
    assert resp.status_code == 400


# ---------------------------------------------------------------- Phase 3: delete + undo

def test_delete_to_history(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    name = "gone.m3u8"
    client("POST", "/api/playlists", json={"path": name, "entries": []})

    resp = client("DELETE", f"/api/playlists/{name}")
    assert resp.status_code == 200
    assert "history" in resp.json()

    # file moved to .history
    assert not (tmp_path / name).exists()
    hdir = tmp_path / ".history"
    assert hdir.is_dir()
    hist_files = list(hdir.iterdir())
    assert len(hist_files) == 1
    assert hist_files[0].name.endswith("_" + name)

    # listing doesn't include it
    listed = client("GET", "/api/playlists").json()["playlists"]
    assert listed == []


def test_undo_after_delete(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    name = "gone.m3u8"
    (tmp_path / name).write_text("#EXTM3U\n#EXTINF:100,A - T\nalbums/a.mp3\n", encoding="utf-8")

    client("DELETE", f"/api/playlists/{name}")
    assert not (tmp_path / name).exists()

    resp = client("POST", f"/api/playlists/{name}/undo")
    assert resp.status_code == 200
    assert resp.json()["ok"] is True

    # file restored
    assert (tmp_path / name).exists()


# ---------------------------------------------------------------- Phase 3: relink

def test_relink(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    monkeypatch.setenv("ARCHIVE_PATH", str(tmp_path))
    name = "tracks.m3u8"
    # playlist with a ghost entry (file doesn't exist at the recorded path)
    (tmp_path / name).write_text(
        "#EXTM3U\n"
        "#EXTINF:203,Artist - Title\n"
        "albums/missing.mp3\n",
        encoding="utf-8",
    )
    # the actual file exists at the same relative path
    actual = tmp_path / "albums" / "missing.mp3"
    actual.parent.mkdir(parents=True)
    actual.write_bytes(b"fake audio")

    import app.routers.playlists as pl_module
    fake_index = [{
        "path": str(actual),
        "artist": "Artist",
        "title": "Title",
        "album": "Album",
        "track": 1,
        "disc": 0,
        "year": 2000,
        "length": 203.0,
    }]
    monkeypatch.setattr(pl_module, "get_index", lambda *a, **k: fake_index)

    resp = client("POST", f"/api/playlists/{name}/relink")
    assert resp.status_code == 200
    j = resp.json()
    assert "relocated" in j
    assert "ambiguous" in j
    assert "missing" in j


# ---------------------------------------------------------------- M3U import/export

M3U_CONTENT = (
    "#EXTM3U\n"
    "#EXTINF:203,Artist One - Song One\n"
    "albums/song1.mp3\n"
    "#EXTINF:150,Artist Two - Song Two\n"
    "albums/song2.mp3\n"
)


def test_import_m3u_creates_playlist(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    name = "imported.m3u8"

    # create the referenced audio files so entries resolve
    (tmp_path / "albums").mkdir()
    (tmp_path / "albums" / "song1.mp3").write_bytes(b"fake audio")
    (tmp_path / "albums" / "song2.mp3").write_bytes(b"fake audio")

    resp = client(
        "POST",
        f"/api/playlists/{name}/import-m3u",
        files={"file": (name, M3U_CONTENT, "text/plain")},
    )
    assert resp.status_code == 200
    assert resp.json() == {"ok": True, "entries": 2}

    # verify the playlist exists and has both entries
    listed = client("GET", "/api/playlists").json()["playlists"]
    assert [p["name"] for p in listed] == [name]

    got = client("GET", f"/api/playlists/{name}")
    assert got.status_code == 200
    j = got.json()
    assert j["kind"] == "local"
    assert j["source_id"] is None
    assert len(j["entries"]) == 2
    assert j["entries"][0]["title"] == "Song One"
    assert j["entries"][0]["artist"] == "Artist One"
    assert j["entries"][1]["title"] == "Song Two"
    assert j["entries"][1]["artist"] == "Artist Two"


def test_import_m3u_overwrites_existing(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    name = "existing.m3u8"
    (tmp_path / name).write_text(
        "#EXTM3U\n#EXTINF:100,Old - Track\nalbums/old.mp3\n", encoding="utf-8"
    )
    (tmp_path / "albums").mkdir()
    (tmp_path / "albums" / "song1.mp3").write_bytes(b"fake audio")
    (tmp_path / "albums" / "song2.mp3").write_bytes(b"fake audio")
    (tmp_path / "albums" / "old.mp3").write_bytes(b"fake audio")

    resp = client(
        "POST",
        f"/api/playlists/{name}/import-m3u",
        files={"file": (name, M3U_CONTENT, "text/plain")},
    )
    assert resp.status_code == 200
    assert resp.json()["entries"] == 2

    got = client("GET", f"/api/playlists/{name}")
    j = got.json()
    assert len(j["entries"]) == 2
    assert j["entries"][0]["title"] == "Song One"
    # old entry is gone
    assert not any(e["title"] == "Track" for e in j["entries"])


def test_import_m3u_invalid_name(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    # FastAPI rejects path-traversal route segments at the routing level (404);
    # confine() is the secondary defense inside the handler.
    resp = client(
        "POST",
        "/api/playlists/../../escape.m3u8/import-m3u",
        files={"file": ("escape.m3u8", M3U_CONTENT, "text/plain")},
    )
    assert resp.status_code == 404


def test_export_m3u(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    name = "exported.m3u8"
    (tmp_path / name).write_text(M3U_CONTENT, encoding="utf-8")

    resp = client("GET", f"/api/playlists/{name}/export-m3u")
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("application/x-mpegURL")
    assert "attachment" in resp.headers.get("content-disposition", "")
    assert resp.text == M3U_CONTENT


def test_export_m3u_not_found(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    resp = client("GET", "/api/playlists/nope.m3u8/export-m3u")
    assert resp.status_code == 404


def test_export_m3u_traversal(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    escape = tmp_path.parent / "secret.m3u8"
    escape.write_text("#EXTM3U\n", encoding="utf-8")
    try:
        resp = client("GET", "/api/playlists/../../secret.m3u8/export-m3u")
        assert resp.status_code == 404
        assert escape.read_text(encoding="utf-8") == "#EXTM3U\n"
    finally:
        escape.unlink(missing_ok=True)


# ---------------------------------------------------------------- Phase 3: refresh / rebuild

def test_refresh(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    name = "synced.m3u8"
    (tmp_path / name).write_text(
        "#EXTM3U\n#TAPEDECK-SOURCE:spotify:abc123\n",
        encoding="utf-8",
    )

    import app.routers.playlists as pl_module
    monkeypatch.setattr(pl_module, "build_playlists", lambda **kw: {"written": 1, "skipped": 0})

    resp = client("POST", f"/api/playlists/{name}/refresh")
    assert resp.status_code == 200
    assert resp.json()["ok"] is True
    assert resp.json()["kind"] == "synced"
    assert resp.json()["source_id"] == "spotify:abc123"


def test_refresh_not_synced(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    name = "local.m3u8"
    (tmp_path / name).write_text("#EXTM3U\n#TAPEDECK-SOURCE:local\n", encoding="utf-8")

    resp = client("POST", f"/api/playlists/{name}/refresh")
    assert resp.status_code == 400


def test_rebuild(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    name = "synced.m3u8"
    (tmp_path / name).write_text(
        "#EXTM3U\n#TAPEDECK-SOURCE:spotify:abc123\n",
        encoding="utf-8",
    )

    import app.routers.playlists as pl_module
    monkeypatch.setattr(pl_module, "build_playlists", lambda **kw: {"written": 1})

    resp = client("POST", f"/api/playlists/{name}/rebuild")
    assert resp.status_code == 200
    assert resp.json()["ok"] is True


# ---------------------------------------------------------------- Phase 3: sync preview

def test_sync_preview(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    (tmp_path / "synced.m3u8").write_text(
        "#EXTM3U\n#TAPEDECK-SOURCE:spotify:abc123\n#EXTINF:100,A - T\nalbums/a.mp3\n",
        encoding="utf-8",
    )

    import app.routers.playlists as pl_module
    monkeypatch.setattr(pl_module, "get_index", lambda *a, **k: [])
    monkeypatch.setattr(pl_module, "plan_playlist", lambda *a, **k: ([], []))

    resp = client("GET", "/api/sync/preview")
    assert resp.status_code == 200
    j = resp.json()
    assert "playlists" in j


# ---------------------------------------------------------------- Phase 3: links

def test_links_api(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    monkeypatch.setenv("ARCHIVE_PATH", str(tmp_path))

    track = tmp_path / "song.mp3"
    track.write_bytes(b"fake audio")

    resp = client("POST", "/api/links", json={
        "url": "https://open.spotify.com/track/abc123",
        "path": str(track),
        "artist": "Artist",
        "title": "Title",
    })
    assert resp.status_code == 200
    assert resp.json()["ok"] is True


def test_create_playlist_without_extension_is_listed(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    resp = client("POST", "/api/playlists", json={"path": "bare name", "entries": []})
    assert resp.status_code == 200

    # a bare name gets .m3u8 so the playlist is actually listed
    assert (tmp_path / "bare name.m3u8").is_file()
    assert not (tmp_path / "bare name").exists()
    listed = client("GET", "/api/playlists").json()["playlists"]
    assert [p["name"] for p in listed] == ["bare name.m3u8"]


def test_create_playlist_refuses_to_overwrite(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    client("POST", "/api/playlists", json={"path": "dup.m3u8", "entries": []})
    resp = client("POST", "/api/playlists", json={"path": "dup", "entries": []})
    assert resp.status_code == 409


# ---------------------------------------------------------------- track path base

import pytest


@pytest.mark.parametrize("layout", ["sibling", "inside", "same"])
@pytest.mark.parametrize("mode", ["abs", "rel"])
def test_ops_add_rel_is_playlist_relative(client, monkeypatch, tmp_path, layout, mode):
    crate = tmp_path / "crate"
    pl = {"sibling": tmp_path / "playlists", "inside": crate / "playlists", "same": crate}[layout]
    track = crate / "albums" / "x" / "s.flac"
    track.parent.mkdir(parents=True)
    pl.mkdir(parents=True, exist_ok=True)
    track.write_bytes(b"fake audio")
    monkeypatch.setenv("ARCHIVE_PATH", str(crate))
    monkeypatch.setenv("PLAYLISTS_PATH", str(pl))
    assert client("POST", "/api/playlists", json={"path": "t", "entries": []}).status_code == 200

    p = str(track) if mode == "abs" else "albums/x/s.flac"
    resp = client("POST", "/api/playlists/t.m3u8/ops", json={"ops": [{"op": "add", "paths": [p]}]})
    assert resp.json()["ops"][0]["added"] == 1

    j = client("GET", "/api/playlists/t.m3u8").json()
    assert len(j["entries"]) == 1
    assert len(j["ghosts"]) == 0


def test_ops_add_rejects_absolute_path_outside_crate(client, monkeypatch, tmp_path):
    crate = tmp_path / "crate"
    crate.mkdir()
    outside = tmp_path / "outside.flac"
    outside.write_bytes(b"x")
    monkeypatch.setenv("ARCHIVE_PATH", str(crate))
    monkeypatch.setenv("PLAYLISTS_PATH", str(crate))
    (crate / "t.m3u8").write_text("#EXTM3U\n", encoding="utf-8")
    resp = client("POST", "/api/playlists/t.m3u8/ops", json={"ops": [{"op": "add", "paths": [str(outside)]}]})
    assert resp.json()["ops"][0]["added"] == 0


# ---------------------------------------------------------------- crate_rel on entries (U-1)


def test_entries_carry_crate_rel_when_playlist_folder_is_outside_crate(client, monkeypatch, tmp_path):
    crate = tmp_path / "crate"
    pls = tmp_path / "playlists"
    (crate / "singles").mkdir(parents=True)
    pls.mkdir()
    (crate / "singles" / "x.mp3").write_bytes(b"fake audio")
    monkeypatch.setenv("ARCHIVE_PATH", str(crate))
    monkeypatch.setenv("PLAYLISTS_PATH", str(pls))

    name = "mix.m3u8"
    (pls / name).write_text(
        "#EXTM3U\n"
        "#EXTINF:100,A - Here\n../crate/singles/x.mp3\n"
        "#EXTINF:100,B - Gone\n../crate/singles/gone.mp3\n",
        encoding="utf-8",
    )

    j = client("GET", f"/api/playlists/{name}").json()
    assert len(j["entries"]) == 1
    entry = j["entries"][0]
    # `rel` stays playlist-relative; `crate_rel` is what /files/ wants
    assert entry["rel"] == "../crate/singles/x.mp3"
    assert entry["crate_rel"] == "singles/x.mp3"
    # a missing file has nothing to play
    assert len(j["ghosts"]) == 1
    assert j["ghosts"][0]["crate_rel"] == ""


def test_entries_carry_albumartist_from_the_index(client, monkeypatch, tmp_path):
    """The player bar links a track's title to its album page, which is keyed by album artist."""
    from app.routers import playlists as pl_router

    crate = tmp_path / "crate"
    pls = tmp_path / "playlists"
    (crate / "singles").mkdir(parents=True)
    pls.mkdir()
    (crate / "singles" / "x.mp3").write_bytes(b"fake audio")
    monkeypatch.setenv("ARCHIVE_PATH", str(crate))
    monkeypatch.setenv("PLAYLISTS_PATH", str(pls))
    (pls / "mix.m3u8").write_text(
        "#EXTM3U\n#EXTINF:100,A - Here\n../crate/singles/x.mp3\n", encoding="utf-8"
    )

    # not indexed: no album artist, the UI falls back to the track artist
    assert "albumartist" not in client("GET", "/api/playlists/mix.m3u8").json()["entries"][0]

    monkeypatch.setattr(
        pl_router._lib_index,
        "by_path",
        lambda p: {"artist": "A", "title": "Here", "album": "Alb", "albumartist": "Various", "length": 100},
    )
    entry = client("GET", "/api/playlists/mix.m3u8").json()["entries"][0]
    assert entry["albumartist"] == "Various"


# ---------------------------------------------------------------- move with ghost rows (U-2)
#
# Repro (read from code, then pinned here): a playlist file holds
#   t0, GHOST, t2, GHOST, t4, t5
# but GET returns `entries` = [t0, t2, t4, t5] (ghosts split out), each with
# its index in the FULL file as `id` (0, 2, 4, 5). The UI used to send
# `to = <position in entries>`, which the op reads as a position in the full
# list, so with a ghost above the target the track landed too early.


def _make_ghosted_playlist(tmp_path, name="g.m3u8"):
    (tmp_path / "albums").mkdir(exist_ok=True)
    lines = []
    for i, ghost in enumerate([False, True, False, True, False, False]):
        if not ghost:
            (tmp_path / "albums" / f"t{i}.mp3").write_bytes(b"fake audio")
        lines.append(f"#EXTINF:100,A{i} - {'G' if ghost else 'T'}{i}\nalbums/t{i}.mp3\n")
    (tmp_path / name).write_text("#EXTM3U\n" + "".join(lines), encoding="utf-8")
    return name


def test_ids_are_full_file_indices_with_ghosts(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    name = _make_ghosted_playlist(tmp_path)
    j = client("GET", f"/api/playlists/{name}").json()
    assert [(e["title"], e["id"]) for e in j["entries"]] == [("T0", 0), ("T2", 2), ("T4", 4), ("T5", 5)]
    assert [(g["title"], g["id"]) for g in j["ghosts"]] == [("G1", 1), ("G3", 3)]


@pytest.mark.parametrize("from_pos,to_pos", [(f, t) for f in range(4) for t in range(4) if f != t])
def test_ops_move_with_ghost_rows_lands_where_dropped(client, monkeypatch, tmp_path, from_pos, to_pos):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    name = _make_ghosted_playlist(tmp_path)
    entries = client("GET", f"/api/playlists/{name}").json()["entries"]
    titles = [e["title"] for e in entries]

    # what the UI does: move the row to where it was dropped, as displayed
    expected = list(titles)
    expected.insert(to_pos, expected.pop(from_pos))

    # ...sent as the dropped-on entry's file index, not its display position
    op = {"op": "move", "ids": [entries[from_pos]["id"]], "to": entries[to_pos]["id"]}
    resp = client("POST", f"/api/playlists/{name}/ops", json={"ops": [op]})
    assert resp.status_code == 200
    assert _titles(client, name) == expected

    # ghosts are all still there
    assert [g["title"] for g in client("GET", f"/api/playlists/{name}").json()["ghosts"]] == ["G1", "G3"]


def test_ops_move_display_position_as_to_misplaces_with_ghosts(client, monkeypatch, tmp_path):
    """Documents the original bug: `to` = display position is wrong with ghosts above."""
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    name = _make_ghosted_playlist(tmp_path)
    resp = client("POST", f"/api/playlists/{name}/ops", json={"ops": [{"op": "move", "ids": [0], "to": 2}]})
    assert resp.status_code == 200
    # dropping T0 on display row 2 should give T2, T4, T0, T5
    assert _titles(client, name) != ["T2", "T4", "T0", "T5"]
