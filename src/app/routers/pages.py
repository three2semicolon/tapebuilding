"""app.routers.pages - page routes and the config endpoint.

In Phase 4 the HTML page routes (/library, /download, /playlists, /jobs)
are replaced by the React SPA fallback in app.main. This module keeps only
/api/config and /favicon.ico.
"""
import csv
import os

from fastapi import APIRouter
from fastapi.responses import Response

from app.config import APP_TITLE
from lib.config import HOST, PORT
from lib.exclusion import load_exclude_names, build_exclude_tokens, apply_exclude_filter
from lib.paths import exports_dir

router = APIRouter()


@router.get("/api/config")
def config():
    exclude_names = load_exclude_names()
    matched, unmatched = _compute_token_match(exclude_names)
    return {
        "title": APP_TITLE,
        "host": HOST,
        "port": PORT,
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


@router.get("/favicon.ico")
def favicon():
    return Response(status_code=204)
