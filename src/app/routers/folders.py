"""app.routers.folders - playlist folder sidecar.

Playlist folders live in ``<playlists>/.folders.json`` as a JSON tree of
folder/playlist nodes. ``GET /api/folders`` reads the tree; ``PUT /api/folders``
replaces it atomically (temp file + rename) with an etag and a ``.history``
snapshot. Corrupt JSON falls back to a flat list (all top-level playlists, no
folders) so the frontend can render something sane and show a banner.
"""

import json
import os
import threading
import time
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Body, Header, HTTPException
from pydantic import BaseModel

from lib.paths import playlists_path

router = APIRouter()

HISTORY_DIR = ".history"
_ETAG = [0]  # monotonically bumped on each successful write
_LOCK = threading.RLock()


def _folders_file() -> str:
    return os.path.join(playlists_path(), ".folders.json")


def _history_dir() -> str:
    return os.path.join(playlists_path(), HISTORY_DIR)


class PlaylistNode(BaseModel):
    id: str
    name: str
    type: Literal["playlist"]
    playlist: str  # playlist file name (with or without .m3u8)


class FolderNode(BaseModel):
    id: str
    name: str
    type: Literal["folder"]
    children: list["FolderNode | PlaylistNode"]


FolderNode.model_rebuild()


class FoldersTree(BaseModel):
    folders: list[FolderNode | PlaylistNode]


def _read_folders() -> FoldersTree:
    """Read the folders tree. Corrupt/missing JSON -> flat list of playlists."""
    path = _folders_file()
    if not os.path.isfile(path):
        return _flat_tree()
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        return FoldersTree.model_validate(data)
    except (json.JSONDecodeError, ValueError):
        # Corrupt JSON: fall back to a flat list so the UI still renders.
        return _flat_tree()


def _flat_tree() -> FoldersTree:
    """Build a flat tree listing every .m3u8 playlist at the top level."""
    pl_dir = playlists_path()
    nodes: list[FolderNode | PlaylistNode] = []
    if os.path.isdir(pl_dir):
        for entry in sorted(os.listdir(pl_dir)):
            if entry.endswith(".m3u8"):
                nodes.append(PlaylistNode(
                    id=f"pl:{entry}",
                    name=entry[:-5],  # strip .m3u8
                    type="playlist",
                    playlist=entry,
                ))
    return FoldersTree(folders=nodes)


def _write_folders_atomic(tree: FoldersTree) -> str:
    """Atomically write the folders tree, snapshot to .history, return new etag."""
    pl_dir = playlists_path()
    os.makedirs(pl_dir, exist_ok=True)
    os.makedirs(_history_dir(), exist_ok=True)

    path = _folders_file()
    tmp = path + f".tmp-{os.getpid()}"

    payload = tree.model_dump(mode="json")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(payload, f, indent=2)
        f.write("\n")
    os.replace(tmp, path)

    # Snapshot to .history
    ts = int(time.time() * 1000)
    snap_path = os.path.join(_history_dir(), f"folders-{ts}.json")
    with open(snap_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, indent=2)
        f.write("\n")

    with _LOCK:
        _ETAG[0] += 1
    return str(_ETAG[0])


# ------------------------------------------------------------------ routes

@router.get("/api/folders")
def get_folders():
    """Return the playlist folders tree."""
    return _read_folders()


@router.put("/api/folders")
def save_folders(
    tree: FoldersTree = Body(...),
    if_match: str | None = Header(default=None, alias="If-Match"),
):
    """Replace the folders tree atomically.

    Supports etag via ``If-Match`` header: if the current etag doesn't match,
    return 409 so the caller can retry with the latest tree.
    """
    current_etag = str(_ETAG[0])
    if if_match is not None and if_match != current_etag:
        raise HTTPException(
            status_code=409,
            detail={"error": "folder tree changed", "etag": current_etag},
        )
    new_etag = _write_folders_atomic(tree)
    return {"ok": True, "etag": new_etag}


@router.get("/api/folders/etag")
def folders_etag():
    """Return the current folders etag."""
    with _LOCK:
        return {"etag": str(_ETAG[0])}
