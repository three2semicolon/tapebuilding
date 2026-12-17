"""app.server - console-script entry point for ``uv run app``.

Runs the FastAPI app in :mod:`app.main` with uvicorn:

    uv run app

Bind host/port come from ``HOST`` (default ``127.0.0.1``) and ``PORT``
(default ``8000``); reload is opt-in via ``RELOAD=1`` (every code save
otherwise wipes the in-memory index and kills running jobs).

Equivalent to::

    uv run uvicorn app.main:app --host 127.0.0.1 --port 8000
"""
from __future__ import annotations


def main() -> None:
    import uvicorn
    from lib import config

    uvicorn.run("app.main:app", host=config.HOST, port=config.PORT, reload=config.RELOAD)


if __name__ == "__main__":
    main()
