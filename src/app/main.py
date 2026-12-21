"""app.main - FastAPI app for the tapebuilding crate-management web UI.

Thin import layer over `lib/` and the domain packages: no subprocess, no
shelling out to CLIs it doesn't own. Routes live in `app.routers.*`; the
scan cache and the runner names the HTTP tests poke live here.

Run:

    uv run app

(equivalently `PYTHONPATH=src uv run uvicorn app.main:app --reload --port 8000`)

The site title comes from the TITLE env var (default "the crate").
"""

from contextlib import asynccontextmanager
from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles

import html
import logging
import os
from pathlib import Path

from app.config import APP_TITLE, STATIC_DIR
from app.routers import files, folders, jobs as jobs_router, library, pages, playlists, plays
# The real runner implementations live in app.runners; re-export them here so
# app.routers.jobs (which does `from app.main import _run_*`) and the test
# suite (which patches main_module._run_*) both work.
from app.runners import (  # noqa: F401
    _run_beetsdb,
    _run_cleanup,
    _run_download,
    _run_import,
    _run_organize,
    _run_preimport,
    _run_sync,
    _run_unmatched_soundcloud,
    _run_unmatched_spotify,
    _run_validate,
)
from lib import config
from lib.exclusion import build_exclude_tokens, load_exclude_names
from lib.paths import archive_path, playlists_path, strict_crate_root
from organize.cleanup.apply import get_beets_db_stale_since

logger = logging.getLogger("tapedeck.app")

_startup_problems: list[str] = []


def startup_checks() -> list[str]:
    """Run crate/config health checks at startup and log the results.

    Returns the list of problem strings (empty when healthy). Problems are
    also stored on ``_startup_problems`` so the health endpoint and the
    mutating-route guard can report them without re-running the checks.
    """
    global _startup_problems
    problems: list[str] = []

    # 1. crate root (strict: no guessing at ~/music/tapebuilding)
    try:
        crate = strict_crate_root()
        logger.info("crate root OK: %s", crate)
    except ValueError as exc:
        problems.append(str(exc))
        logger.warning("crate root: %s", exc)

    # 2. playlists path
    try:
        pl = playlists_path()
        if not os.path.isdir(pl):
            problems.append(f"playlists dir not found: {pl}")
            logger.warning("playlists dir not found: %s", pl)
        else:
            logger.info("playlists path OK: %s", pl)
    except ValueError as exc:
        problems.append(str(exc))
        logger.warning("playlists path: %s", exc)

    # 3. sync exclusions: count tokens and classify name vs id
    try:
        exclude_names = load_exclude_names()
        tokens = build_exclude_tokens(exclude_names)
        name_count = sum(1 for _, _, is_id in tokens if not is_id)
        id_count = sum(1 for _, _, is_id in tokens if is_id)
        logger.info(
            "sync exclusions: %d tokens (%d name, %d id)",
            len(tokens),
            name_count,
            id_count,
        )
    except Exception as exc:  # never let exclusion logging break startup
        logger.warning("sync exclusions: could not read PLAYLISTS_EXCLUDE: %s", exc)

    # 4. sync available (SPOTIFY_SP_DC set)
    sync_available = bool(os.getenv("SPOTIFY_SP_DC"))
    logger.info("sync available: %s", sync_available)

    _startup_problems = problems
    return problems


@asynccontextmanager
async def lifespan(app: FastAPI):
    startup_checks()
    yield


app = FastAPI(title=APP_TITLE, lifespan=lifespan)


@app.middleware("http")
async def refuse_when_unhealthy(request: Request, call_next):
    """Refuse mutating API routes when the crate isn't configured.

    Startup may run with a missing/blank ARCHIVE_PATH or a missing
    PLAYLISTS_PATH; in that state mutating routes must not silently target
    a guessed folder. Read routes and /api/health are still served so the
    operator can diagnose the problem.
    """
    if (
        request.method in {"POST", "PATCH", "PUT", "DELETE"}
        and request.url.path.startswith("/api/")
    ):
        problems = list(_startup_problems)
        # Re-check lazily so per-request env overrides (e.g. tests) take effect.
        try:
            strict_crate_root()
        except ValueError as exc:
            if str(exc) not in problems:
                problems.append(str(exc))
        try:
            pl = playlists_path()
            if not os.path.isdir(pl):
                msg = f"playlists dir not found: {pl}"
                if msg not in problems:
                    problems.append(msg)
        except ValueError as exc:
            if str(exc) not in problems:
                problems.append(str(exc))
        if problems:
            return JSONResponse(
                {"error": "service unhealthy", "problems": problems},
                status_code=503,
            )
    return await call_next(request)

@app.middleware("http")
async def block_path_traversal(request: Request, call_next):
    """Block path traversal attempts that may bypass route matching after URL
    normalization.

    httpx (and some HTTP clients) resolve ``..`` segments in URL paths before
    they reach the ASGI app, so ``/files/../escape.txt`` becomes ``/escape.txt``
    and never matches the ``/files/`` route.  We check the raw ASGI path for
    traversal segments and return 404 for any request that would escape its
    intended directory prefix.
    """
    from urllib.parse import unquote

    raw_path = request.scope.get("raw_path", b"")
    if isinstance(raw_path, bytes):
        raw_path = raw_path.decode("utf-8", errors="replace")
    if raw_path:
        decoded = unquote(raw_path)
        if ".." in decoded.split("/"):
            return Response(status_code=404)

    return await call_next(request)


app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

# ------------------------------------------------------------------ SPA build
# The React UI (Vite) builds to ``src/app/ui/dist``. Mount its asset
# subdirectory so hashed JS/CSS are served with proper headers, then fall
# through to ``dist/index.html`` for any non-API path so client-side routing
# works (refresh on /playlists/foo, etc.). The mount only happens if dist
# exists (it's produced by `npm run build`, which requires `npm install`).
_DIST_DIR = Path(__file__).resolve().parent.parent / "app" / "ui" / "dist"
if _DIST_DIR.is_dir():
    _ASSETS_DIR = _DIST_DIR / "assets"
    if _ASSETS_DIR.is_dir():
        app.mount("/assets", StaticFiles(directory=str(_ASSETS_DIR)), name="spa-assets")

app.include_router(pages.router)
app.include_router(library.router)
app.include_router(files.router)
app.include_router(playlists.router)
app.include_router(plays.router)
app.include_router(folders.router)
app.include_router(jobs_router.router)

# runner names kept as module attributes so the test suite can patch
# main_module._run_download etc. to no-ops.

# ------------------------------------------------------------------ health

@app.get("/api/health")
def health():
    problems = list(_startup_problems)
    crate = archive_path()
    if not crate or not os.path.isdir(crate):
        msg = f"crate not found: {crate}"
        if msg not in problems:
            problems.append(msg)
    try:
        pl = playlists_path()
        if not os.path.isdir(pl):
            msg = f"playlists dir not found: {pl}"
            if msg not in problems:
                problems.append(msg)
    except ValueError as exc:
        if str(exc) not in problems:
            problems.append(str(exc))
    # sync exclusions + sync availability, mirroring startup_checks
    try:
        exclude_names = load_exclude_names()
        tokens = build_exclude_tokens(exclude_names)
        sync_exclude = {
            "count": len(tokens),
            "name": sum(1 for _, _, is_id in tokens if not is_id),
            "id": sum(1 for _, _, is_id in tokens if is_id),
        }
    except Exception:
        sync_exclude = None
    return {
        "ok": not problems,
        "crate": crate,
        "playlists": playlists_path() if not problems else None,
        "problems": problems,
        "sync_exclude": sync_exclude,
        "sync_available": bool(os.getenv("SPOTIFY_SP_DC")),
        "beets_db_stale_since": get_beets_db_stale_since(crate) if crate else None,
    }


# ---------------------------------------------------------------- SPA fallback
# Client routes whose last segment is a user-supplied name that may contain
# dots (playlist files end in .m3u8; albums/artists can be "Vol. 2", "Mr. X").
_SPA_NAME_ROUTES = ("playlist/", "album/", "artist/")


def _is_spa_route(full_path: str) -> bool:
    """True if ``full_path`` should be answered with the SPA's index.html.

    A dotted segment normally means a file-like path (``/escape.txt`` left
    over from a traversal payload) and is refused, but not under the name
    routes above. ``.`` / ``..`` segments are always refused.
    """
    segments = full_path.split("/")
    if any(seg in (".", "..") for seg in segments):
        return False
    if full_path.startswith(_SPA_NAME_ROUTES):
        return True
    return not any("." in seg for seg in segments)


# Files Vite copies from ``ui/public`` to the root of ``dist``. Only these are
# served from the root: the fallback below refuses any other dotted path.
_ROOT_PUBLIC_FILES = frozenset({
    "favicon.svg", "favicon.ico", "favicon-32.png", "apple-touch-icon.png",
})


def _spa_index():
    """index.html with the configured TITLE filled in."""
    title = html.escape(config.TITLE.strip() or "the crate")
    page = (_DIST_DIR / "index.html").read_text(encoding="utf-8")
    return HTMLResponse(page.replace("the crate", title))


# Serve the built React SPA for any route not handled by the API routers.
# Registered LAST so /api, /files, /static, /assets all take precedence.
if _DIST_DIR.is_dir():

    @app.get("/{full_path:path}", response_class=HTMLResponse)
    async def spa_fallback_get(full_path: str):
        """Serve index.html for any non-API path so client-side routing works."""
        if full_path.startswith(("api/", "files/", "static/", "assets/")):
            return Response(status_code=404)
        if full_path in _ROOT_PUBLIC_FILES:
            public_file = _DIST_DIR / full_path
            if public_file.is_file():
                return FileResponse(str(public_file))
            return Response(status_code=404)
        # Path traversal payloads that survive URL normalization (e.g. httpx
        # resolves /files/../escape.txt to /escape.txt) can reach here, as
        # can file-like paths. See _is_spa_route for what counts as a route.
        if not _is_spa_route(full_path):
            return Response(status_code=404)
        return _spa_index()

    @app.api_route("/{full_path:path}", methods=["POST", "PUT", "PATCH", "DELETE"])
    async def spa_fallback_other(full_path: str):
        """Non-GET requests to non-API paths return 404."""
        return Response(status_code=404)
