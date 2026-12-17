"""app-level exclusion behaviour (I5).

refresh/rebuild pass exclude_names to build_playlists, and excluded playlists
are refused with 409 before build_playlists is ever called.
"""
import app.routers.playlists as pl_module


def _make_synced_playlist(tmp_path, name, source_id):
    (tmp_path / name).write_text(
        f"#EXTM3U\n#TAPEDECK-SOURCE:spotify:{source_id}\n", encoding="utf-8"
    )


def _capturing_build_playlists():
    captured = {}

    def fake_build_playlists(**kw):
        captured.update(kw)
        return {"written": 1}

    return captured, fake_build_playlists


def test_refresh_passes_exclude_names_to_build_playlists(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    monkeypatch.setenv("PLAYLISTS_EXCLUDE", "__obs")
    name = "synced.m3u8"
    _make_synced_playlist(tmp_path, name, "abc123")

    captured, fake = _capturing_build_playlists()
    monkeypatch.setattr(pl_module, "build_playlists", fake)

    resp = client("POST", f"/api/playlists/{name}/refresh")
    assert resp.status_code == 200
    assert resp.json()["ok"] is True
    assert captured["exclude_names"] == ["__obs"]


def test_rebuild_passes_exclude_names_to_build_playlists(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    monkeypatch.setenv("PLAYLISTS_EXCLUDE", "__obs")
    name = "synced.m3u8"
    _make_synced_playlist(tmp_path, name, "abc123")

    captured, fake = _capturing_build_playlists()
    monkeypatch.setattr(pl_module, "build_playlists", fake)

    resp = client("POST", f"/api/playlists/{name}/rebuild")
    assert resp.status_code == 200
    assert resp.json()["ok"] is True
    assert captured["exclude_names"] == ["__obs"]


def test_refresh_refuses_excluded_playlist_without_calling_build(client, monkeypatch, tmp_path):
    """A playlist whose source id is in PLAYLISTS_EXCLUDE gets 409 and
    build_playlists is never invoked (backend refuses too, I3)."""
    monkeypatch.setenv("PLAYLISTS_PATH", str(tmp_path))
    monkeypatch.setenv("PLAYLISTS_EXCLUDE", ID_TOKEN := "7891EGVL0dNKc7OXH08c77")
    name = "synced.m3u8"
    _make_synced_playlist(tmp_path, name, ID_TOKEN)

    called = {"n": 0}

    def fake_build_playlists(**kw):
        called["n"] += 1
        return {"written": 1}

    monkeypatch.setattr(pl_module, "build_playlists", fake_build_playlists)

    resp = client("POST", f"/api/playlists/{name}/refresh")
    assert resp.status_code == 409
    assert "sync-excluded" in resp.json()["error"]
    assert called["n"] == 0
