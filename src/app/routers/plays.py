"""app.routers.plays - play logging and stats.

Plays are appended to ``<playlists>/.plays.jsonl`` as JSONL records.
A play counts as "completed" when the listener has heard at least 30 s or
50% of the track, whichever comes first.
"""

import json
import os
import time
from pathlib import Path

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from lib.paths import playlists_path

router = APIRouter()


def _plays_file() -> str:
    """Resolve the play log path lazily so per-request env overrides take effect."""
    return os.path.join(playlists_path(), ".plays.jsonl")


class PlayRecord(BaseModel):
    path: str          # crate-relative path
    duration_played: float  # seconds actually played
    completed: bool    # True if >= 30s or >= 50% of track
    ts: float | None = None  # unix epoch, defaults to now


class PlayStats(BaseModel):
    total_plays: int
    completed_plays: int
    by_path: dict[str, int]   # path -> play count
    by_completed: dict[str, int]  # path -> completed count


def _append_play(record: dict):
    """Append a single play record to the JSONL play log."""
    line = json.dumps(record, separators=(",", ":"))
    with open(_plays_file(), "a", encoding="utf-8") as f:
        f.write(line + "\n")


def _read_plays() -> list[dict]:
    """Read all play records from the JSONL log."""
    records: list[dict] = []
    p = Path(_plays_file())
    if not p.is_file():
        return records
    with open(p, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                records.append(json.loads(line))
            except json.JSONDecodeError:
                continue
    return records


# ------------------------------------------------------------------ routes

@router.post("/api/plays")
def log_play(record: PlayRecord):
    """Record that a track was played. Call from the frontend when the
    audio element fires `ended`, `pause`, or `error`, with how long the
    listener heard."""
    ts = record.ts if record.ts is not None else time.time()
    _append_play({
        "ts": ts,
        "path": record.path,
        "duration_played": record.duration_played,
        "completed": record.completed,
    })
    return {"ok": True}


@router.get("/api/plays/stats")
def plays_stats():
    """Aggregate play stats: total plays, completed plays, per-path counts."""
    records = _read_plays()
    by_path: dict[str, int] = {}
    by_completed: dict[str, int] = {}
    total = 0
    completed = 0
    for r in records:
        path = r.get("path", "")
        by_path[path] = by_path.get(path, 0) + 1
        total += 1
        if r.get("completed"):
            by_completed[path] = by_completed.get(path, 0) + 1
            completed += 1
    return PlayStats(
        total_plays=total,
        completed_plays=completed,
        by_path=by_path,
        by_completed=by_completed,
    )
