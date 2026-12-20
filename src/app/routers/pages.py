"""app.routers.pages - page routes and the config endpoint.

In Phase 4 the HTML page routes (/library, /download, /playlists, /jobs)
are replaced by the React SPA fallback in app.main. This module keeps only
/api/config and /favicon.ico.
"""
import csv
import os
from pathlib import Path

from fastapi import APIRouter
from fastapi.responses import FileResponse, Response

from app.config import APP_TITLE
from lib import config as lib_config
from lib.config import HOST, PORT
from lib.exclusion import load_exclude_names, build_exclude_tokens, apply_exclude_filter
from lib.paths import archive_path, crate_root, exports_dir, playlists_path

router = APIRouter()


@router.get("/api/config")
def config():
    exclude_names = load_exclude_names()
    matched, unmatched = _compute_token_match(exclude_names)
    # resolved paths, best-effort (PLAYLISTS_PATH is required and may be unset)
    try:
        pl_path = playlists_path()
    except Exception:
        pl_path = None
    return {
        "title": APP_TITLE,
        "host": HOST,
        "port": PORT,
        "archive_path": archive_path(),
        "playlists_path": pl_path,
        "crate_root": crate_root(),
        "spotify_sp_dc_set": bool(lib_config.SPOTIFY_SP_DC),
        "soundcloud_cookies_file_set": bool(lib_config.SOUNDCLOUD_COOKIES_FILE),
        "download_format": lib_config.DOWNLOAD_FORMAT,
        "download_quality": lib_config.DOWNLOAD_QUALITY,
        "sync_exclude": {
            "tokens": exclude_names,
            "unmatched_tokens": sorted(unmatched),
            "source": "env",
        },
    }


def _compute_token_match(exclude_names):
    """Return (matched_tokens, unmatched_tokens) by checking playlists.csv."""
    if not exclude_names:
        return set(), set()
    exclude_tokens = build_exclude_tokens(exclude_names)
    exports = exports_dir()
    # try spotify subdir first, then flat
    for cand in (os.path.join(exports, "spotify", "playlists.csv"),
                 os.path.join(exports, "playlists.csv")):
        if os.path.isfile(cand):
            rows = _read_playlist_rows(cand)
            _, matched_tokens = apply_exclude_filter(
                rows, exclude_names, match_url=True, warn_unmatched=False
            )
            unmatched = {t for t, _, _ in exclude_tokens if t not in matched_tokens}
            return matched_tokens, unmatched
    return set(), {t for t, _, _ in exclude_tokens}


def _read_playlist_rows(path):
    rows = []
    with open(path, "r", encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            rows.append(row)
    return rows


_FAVICON = Path(__file__).resolve().parent.parent / "ui" / "dist" / "favicon.ico"


@router.get("/favicon.ico")
def favicon():
    """The built tapedeck icon; 204 when the SPA hasn't been built."""
    if _FAVICON.is_file():
        return FileResponse(str(_FAVICON), media_type="image/x-icon")
    return Response(status_code=204)
