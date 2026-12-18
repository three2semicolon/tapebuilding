"""Tests for POST /api/links/reject and POST /api/links/none (M-5)."""

import os


def test_links_reject_api(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    monkeypatch.setenv("ARCHIVE_PATH", str(tmp_path))

    resp = client("POST", "/api/links/reject", json={
        "url": "https://open.spotify.com/track/abc123",
        "path": "albums/Some Artist/Some Album/03 - Song.flac",
    })
    assert resp.status_code == 200
    body = resp.json()
    assert body["ok"] is True
    assert body["key"] == "https://open.spotify.com/track/abc123"


def test_links_none_api(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    monkeypatch.setenv("ARCHIVE_PATH", str(tmp_path))

    resp = client("POST", "/api/links/none", json={
        "url": "https://open.spotify.com/track/abc123",
    })
    assert resp.status_code == 200
    body = resp.json()
    assert body["ok"] is True
    assert body["key"] == "https://open.spotify.com/track/abc123"


def test_links_reject_empty_url(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    monkeypatch.setenv("ARCHIVE_PATH", str(tmp_path))

    resp = client("POST", "/api/links/reject", json={
        "url": "",
        "path": "albums/Some Artist/Some Album/03 - Song.flac",
    })
    assert resp.status_code == 400


def test_links_none_empty_url(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    monkeypatch.setenv("ARCHIVE_PATH", str(tmp_path))

    resp = client("POST", "/api/links/none", json={
        "url": "",
    })
    assert resp.status_code == 400


def test_links_reject_and_none_persist_to_sidecar(client, monkeypatch, tmp_path):
    """reject and none write to .manual_links.json in the exports dir."""
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    monkeypatch.setenv("ARCHIVE_PATH", str(tmp_path))

    client("POST", "/api/links/reject", json={
        "url": "https://open.spotify.com/track/abc123",
        "path": "albums/Some Artist/Some Album/03 - Song.flac",
    })
    client("POST", "/api/links/none", json={
        "url": "https://open.spotify.com/track/def456",
    })

    links_path = os.path.join(tmp_path, "exports", ".manual_links.json")
    assert os.path.isfile(links_path)

    import json
    with open(links_path, "r", encoding="utf-8") as f:
        data = json.load(f)

    assert data["https://open.spotify.com/track/abc123"] == {
        "reject": ["albums/Some Artist/Some Album/03 - Song.flac"]
    }
    assert data["https://open.spotify.com/track/def456"] == {"none": True}
