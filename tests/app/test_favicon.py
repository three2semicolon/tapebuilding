"""U-17: the tapedeck icon is served from the built SPA root.

The SPA fallback refuses dotted paths and only /assets is mounted, so the
icons Vite copies from ui/public to dist/ root need explicit handling.
"""
from pathlib import Path

import pytest

import app.main as main_module
from app.routers import pages

UI = Path(main_module.__file__).resolve().parent / "ui"


def test_public_icons_exist_and_are_whitelisted():
    for name in main_module._ROOT_PUBLIC_FILES:
        assert (UI / "public" / name).is_file(), name
    index = (UI / "index.html").read_text(encoding="utf-8")
    for name in main_module._ROOT_PUBLIC_FILES - {"favicon.ico"}:
        assert f"/{name}" in index, name


def test_favicon_ico_serves_built_icon(client, monkeypatch, tmp_path):
    ico = tmp_path / "favicon.ico"
    ico.write_bytes(b"ICO-BYTES")
    monkeypatch.setattr(pages, "_FAVICON", ico)
    resp = client("GET", "/favicon.ico")
    assert resp.status_code == 200
    assert resp.content == b"ICO-BYTES"


def test_favicon_ico_204_without_build(client, monkeypatch, tmp_path):
    monkeypatch.setattr(pages, "_FAVICON", tmp_path / "missing.ico")
    assert client("GET", "/favicon.ico").status_code == 204


@pytest.mark.skipif(not main_module._DIST_DIR.is_dir(), reason="SPA not built")
def test_fallback_serves_root_icons_but_not_other_dotted_paths(client):
    resp = client("GET", "/favicon.svg")
    if (main_module._DIST_DIR / "favicon.svg").is_file():
        assert resp.status_code == 200
        assert b"<svg" in resp.content
    assert client("GET", "/escape.txt").status_code == 404


def test_index_uses_title_from_env(tmp_path, monkeypatch):
    from app import main

    (tmp_path / "index.html").write_text("<title>the crate</title>", encoding="utf-8")
    monkeypatch.setattr(main, "_DIST_DIR", tmp_path)
    monkeypatch.setenv("TITLE", "Tom & Co")
    assert main._spa_index().body == b"<title>Tom &amp; Co</title>"
    monkeypatch.delenv("TITLE")
    assert main._spa_index().body == b"<title>the crate</title>"
