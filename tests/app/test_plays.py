"""Tests for POST /api/plays and GET /api/plays/stats."""

import json
import os


def test_log_play_then_stats(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))

    resp = client("POST", "/api/plays", json={
        "path": "singles/Artist - Song.mp3",
        "duration_played": 45.0,
        "completed": True,
    })
    assert resp.status_code == 200
    assert resp.json() == {"ok": True}

    stats = client("GET", "/api/plays/stats")
    assert stats.status_code == 200
    body = stats.json()
    assert body["total_plays"] == 1
    assert body["completed_plays"] == 1
    assert body["by_path"] == {"singles/Artist - Song.mp3": 1}
    assert body["by_completed"] == {"singles/Artist - Song.mp3": 1}


def test_stats_empty_when_no_plays(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))

    stats = client("GET", "/api/plays/stats")
    assert stats.status_code == 200
    body = stats.json()
    assert body["total_plays"] == 0
    assert body["completed_plays"] == 0
    assert body["by_path"] == {}
    assert body["by_completed"] == {}


def test_plays_persist_to_jsonl(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))

    client("POST", "/api/plays", json={
        "path": "singles/A - One.mp3",
        "duration_played": 10.0,
        "completed": False,
    })
    client("POST", "/api/plays", json={
        "path": "singles/A - One.mp3",
        "duration_played": 40.0,
        "completed": True,
    })
    client("POST", "/api/plays", json={
        "path": "albums/B - Two.mp3",
        "duration_played": 60.0,
        "completed": True,
    })

    plays_path = os.path.join(tmp_path, ".plays.jsonl")
    assert os.path.isfile(plays_path)

    with open(plays_path, "r", encoding="utf-8") as f:
        records = [json.loads(line) for line in f if line.strip()]

    assert len(records) == 3
    assert records[0]["path"] == "singles/A - One.mp3"
    assert records[0]["completed"] is False
    assert records[1]["path"] == "singles/A - One.mp3"
    assert records[1]["completed"] is True
    assert records[2]["path"] == "albums/B - Two.mp3"
    assert records[2]["completed"] is True


def test_stats_counts_by_path(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))

    client("POST", "/api/plays", json={
        "path": "singles/X.mp3",
        "duration_played": 5.0,
        "completed": False,
    })
    client("POST", "/api/plays", json={
        "path": "singles/X.mp3",
        "duration_played": 40.0,
        "completed": True,
    })
    client("POST", "/api/plays", json={
        "path": "singles/Y.mp3",
        "duration_played": 40.0,
        "completed": True,
    })

    stats = client("GET", "/api/plays/stats").json()
    assert stats["total_plays"] == 3
    assert stats["completed_plays"] == 2
    assert stats["by_path"] == {"singles/X.mp3": 2, "singles/Y.mp3": 1}
    assert stats["by_completed"] == {"singles/X.mp3": 1, "singles/Y.mp3": 1}
