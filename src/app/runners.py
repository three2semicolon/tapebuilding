"""app.runners - background job runners for crate operations.

Each runner receives the job dict and can append to ``job["log"]``, set
``job["progress"]`` and ``job["result"]``. The runners are intentionally
thin: the real work lives in the domain packages they import lazily so the
web app imports light and the CLI is untouched.

After a crate-changing job finishes, ``after_job(job_type)`` refreshes the
crate index, heals moved manual links, rebuilds the membership cache and
emits a "library changed" event. After an import it also rebuilds synced
playlists that had unmatched tracks offline (rescrape=False, merge on).
"""
import datetime
import os
import shutil

from lib.catalog.links import check_links
from lib.paths import exports_dir, playlists_path, strict_crate_root
from app.services.library_index import default_index
from app.services.membership import invalidate_index

# Library-changed notification: callbacks registered here are invoked after
# any file-moving job completes, so the SPA can invalidate its library /
# playlists / playlist views.
_library_changed_listeners: list = []


def on_library_changed(callback):
    """Register a callback to be notified after a file-moving job completes."""
    _library_changed_listeners.append(callback)


def _emit_library_changed():
    for cb in _library_changed_listeners:
        try:
            cb()
        except Exception:  # never let a listener break the job
            pass


def after_job(job_type):
    """Post-job upkeep after a crate-changing job completes.

    Always: reload the in-memory library index, check_links(fix=True), rebuild membership,
    emit library-changed event. After import: also rebuild synced
    playlists that had unmatched tracks offline.
    """
    try:
        crate = strict_crate_root()
    except ValueError:
        return  # no crate configured; nothing to upkeep

    exports = exports_dir()

    # 1. Reload the index the server is serving from (incremental - cheap if
    # nothing changed). Refreshing only the on-disk cache would leave the
    # library stale until a restart.
    try:
        default_index.load(crate, exports)
    except Exception as exc:  # noqa: BLE001
        print(f"after_job: library reload failed: {exc}")

    # 2. Heal moved manual links
    try:
        check_links(library_root=crate, fix=True)
    except Exception as exc:  # noqa: BLE001
        print(f"after_job: check_links failed: {exc}")

    # 3. Rebuild membership cache
    try:
        invalidate_index()
    except Exception as exc:  # noqa: BLE001
        print(f"after_job: invalidate_index failed: {exc}")

    # 4. Emit library-changed event
    _emit_library_changed()

    # 5. After import: rebuild synced playlists with unmatched tracks offline
    if job_type == "import":
        _rebuild_synced_playlists_offline(crate)


def _rebuild_synced_playlists_offline(crate):
    """Rebuild synced playlists that had unmatched tracks, using cached data only."""
    try:
        from playlists.build import build_playlists
        from lib.exclusion import effective_exclude_names, load_exclude_names
    except Exception as exc:  # noqa: BLE001
        print(f"after_job: could not import build_playlists: {exc}")
        return

    try:
        exports = exports_dir()

        # Find which synced playlists had unmatched tracks.
        # Unmatched tracks are logged to unmatched.csv per playlist.
        playlists_with_unmatched = set()
        unmatched_csv = os.path.join(exports, "spotify", "unmatched.csv")
        if not os.path.exists(unmatched_csv):
            unmatched_csv = os.path.join(exports, "unmatched.csv")
        if os.path.exists(unmatched_csv):
            import csv
            with open(unmatched_csv, "r", encoding="utf-8-sig") as f:
                for row in csv.DictReader(f):
                    pid = row.get("playlist_id") or row.get("playlist")
                    if pid:
                        playlists_with_unmatched.add(pid)

        if not playlists_with_unmatched:
            return

        # Read playlists.csv to filter to synced playlists only (not local/detached)
        playlists_csv = os.path.join(exports, "spotify", "playlists.csv")
        if not os.path.exists(playlists_csv):
            playlists_csv = os.path.join(exports, "playlists.csv")
        if not os.path.exists(playlists_csv):
            return

        import csv
        with open(playlists_csv, "r", encoding="utf-8-sig") as f:
            metas = list(csv.DictReader(f))

        synced_ids = []
        for m in metas:
            pid = m.get("id")
            source = m.get("source", "")
            if pid and pid in playlists_with_unmatched and source in ("spotify", "soundcloud"):
                synced_ids.append(pid)

        if not synced_ids:
            return

        # Rebuild each offline (rescrape=False, merge on)
        exclude_names = effective_exclude_names(load_exclude_names())
        for pid in synced_ids:
            try:
                build_playlists(
                    apply=True,
                    names=[pid],
                    rescrape=False,
                    keep_local=True,
                    exclude_names=exclude_names,
                    respect_env_exclude_for_names=True,
                    archive_path=crate,
                    exports_dir=exports,
                )
            except Exception as exc:  # noqa: BLE001
                print(f"after_job: offline rebuild of playlist {pid} failed: {exc}")

    except Exception as exc:  # noqa: BLE001
        print(f"after_job: offline playlist rebuild failed: {exc}")


def _snapshot_playlists(pl_dir):
    """copy current playlists into ``<pl_dir>/.history/<timestamp>/`` before a
    sync rewrites them, and prune older snapshots so only the ~10 most recent
    are kept."""
    try:
        stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
        dest = os.path.join(pl_dir, ".history", stamp)
        os.makedirs(dest, exist_ok=True)
        if os.path.isdir(pl_dir):
            for name in os.listdir(pl_dir):
                if not name.lower().endswith((".m3u", ".m3u8")):
                    continue
                src = os.path.join(pl_dir, name)
                if os.path.isfile(src):
                    shutil.copy2(src, os.path.join(dest, name))
    except OSError:
        # a snapshot failure must never block a sync
        return
    # prune: keep the 10 most recent history snapshots
    try:
        history_dir = os.path.join(pl_dir, ".history")
        snaps = sorted(
            (d for d in os.listdir(history_dir)
             if os.path.isdir(os.path.join(history_dir, d))),
            reverse=True,
        )
        for old in snaps[10:]:
            shutil.rmtree(os.path.join(history_dir, old), ignore_errors=True)
    except OSError:
        pass


def _run_download(job, url, organize=""):
    """download_spotify / download_ytdl under a job.

    without ``organize`` the file lands in <crate>/unorganized (the staging
    drop) instead of the crate root - queue a preimport + import job to
    file it into the crate proper. when ``organize`` is set, runs the full
    pipeline (core.download.run_download_songs: download -> import ->
    playlists refresh) which already stages through unorganized/.
    """
    job["log"].append(f"url: {url}")
    crate = strict_crate_root()
    unorganized_dir = os.path.join(crate, "unorganized")
    os.makedirs(unorganized_dir, exist_ok=True)
    if organize:
        job["log"].append("organize after download: running full pipeline ...")
        from core.download import run_download_songs
        try:
            result = run_download_songs(source=url, apply=True)
        finally:
            after_job("download")
        job["result"] = {"ok": result["ok"], "steps": result.get("steps", [])}
        if not result["ok"]:
            raise RuntimeError("download pipeline returned errors")
    elif "spotify.com" in url or url.startswith("spotify:"):
        from download.spotify.spotify_download import download_spotify
        job["log"].append("routing to download_spotify (spotdl)")
        ok = download_spotify(urls=[url], output_dir=unorganized_dir, debug=True, verbose=True)
    else:
        from download.ytdl import download_ytdl
        job["log"].append("routing to download_ytdl (yt-dlp)")
        ok = download_ytdl(url, output_dir=unorganized_dir)
    if not organize:
        job["result"] = {"ok": ok}
        if not ok:
            raise RuntimeError("download returned False")


def _run_sync(job):
    # snapshot playlists before the sync rewrites them, so a bad sync can be
    # rolled back from <playlists>/.history/<timestamp>/
    try:
        _snapshot_playlists(playlists_path())
    except ValueError:
        job["log"].append("sync: PLAYLISTS_PATH not set, skipping playlist snapshot")
    from core.sync import run_sync
    job["log"].append("running core sync ...")
    try:
        run_sync(verbose=True)
    finally:
        after_job("sync")
    job["log"].append("sync complete.")


def _run_cleanup(job):
    from organize.cleanup.apply import run_cleanup
    job["log"].append("running organize cleanup ...")
    rebuild_db = job.get("meta", {}).get("rebuild_db", "") == "1"
    try:
        run_cleanup(crate=strict_crate_root(), apply=True, verbose=True,
                    rebuild_db_flag=rebuild_db)
    finally:
        after_job("cleanup")
    job["log"].append("cleanup complete.")


def _run_validate(job):
    from organize.validate import validate_all
    job["log"].append("running organize validate ...")
    validate_all(crate=strict_crate_root(), apply=True, verbose=True)
    job["log"].append("validation complete.")


def _run_preimport(job):
    """stage <crate>/unorganized for a clean beets import (preimport pass)."""
    from organize.preimport import stage as preimport_stage
    crate = strict_crate_root()
    unorganized = os.path.join(crate, "unorganized")
    job["log"].append(f"preimport: staging {unorganized}")
    result = preimport_stage(unorganized, crate, apply=True, verbose=True)
    job["result"] = {
        "ok": True,
        "staged_folders": len(result.get("staged_folders", [])),
        "merged_folders": len(result.get("merged_folders", [])),
    }
    job["log"].append(
        f"preimport complete: {job['result']['staged_folders']} folders staged, "
        f"{job['result']['merged_folders']} merged"
    )


def _run_import(job):
    """import staged <crate>/unorganized into the crate (beets two-pass
    import). preimport runs inside ``run_import`` itself
    (``no_preimport=False``), so the album pass only targets ``<input>/albums``
    when preimport actually staged album folders - a flat dir of loose singles
    is never grouped as one bogus album (the album-pass hazard). beets
    subprocess output is captured and forwarded line-by-line into the job log.
    ``--timid`` is never used: it prompts on stdin and would hang the job."""
    from organize.beets_import import run_import
    crate = strict_crate_root()
    unorganized = os.path.join(crate, "unorganized")
    job["log"].append(f"import: {unorganized} -> {crate}")

    def log(line):
        job["log"].append(line)

    result = run_import(
        unorganized,
        output_dir=crate,
        no_preimport=False,
        verbose=True,
        log=log,
    )
    job["result"] = {"ok": bool(result.get("ok"))}
    report = result.get("import_report") or {}
    if report:
        job["result"]["staged_folders"] = len(report.get("staged_folders", []))
        job["result"]["merged_folders"] = len(report.get("merged_folders", []))
    stats = result.get("import_stats") or {}
    if stats:
        job["result"]["import_stats"] = stats
    if not result.get("ok"):
        raise RuntimeError("import failed")
    job["log"].append("import complete")
    after_job("import")


def _run_organize(job):
    """full organize pipeline: import (preimport + both beets passes) -> cleanup."""
    _run_import(job)
    from organize.cleanup.apply import run_cleanup
    crate = strict_crate_root()
    job["log"].append("running organize cleanup ...")
    rebuild_db = job.get("meta", {}).get("rebuild_db", "") == "1"
    run_cleanup(crate=crate, apply=True, verbose=True, rebuild_db_flag=rebuild_db)
    job["log"].append("cleanup complete.")
    after_job("organize")


def _run_unmatched(job, service):
    """core process-unmatched for one service: rescrape playlists, download
    what's missing from the crate, import it, rebuild the playlists."""
    try:
        _snapshot_playlists(playlists_path())
    except ValueError:
        job["log"].append("PLAYLISTS_PATH not set, skipping playlist snapshot")
    from core.process_unmatched import run_process_unmatched
    try:
        result = run_process_unmatched(service=service, apply=True, verbose=True)
    finally:
        after_job("unmatched")
    job["result"] = result
    failed = [s["step"] for s in result["steps"] if not s["ok"]]
    if failed:
        raise RuntimeError(f"finished with errors in: {', '.join(failed)} (see log)")


def _run_unmatched_spotify(job):
    _run_unmatched(job, "spotify")


def _run_unmatched_soundcloud(job):
    _run_unmatched(job, "soundcloud")


def _run_beetsdb(job):
    """rebuild beets.db from the files as they are (slow on a big crate)."""
    from organize.cleanup.apply import clear_beets_db_stale, config_path, rebuild_db
    crate = strict_crate_root()
    if not rebuild_db(crate, config_path()):
        raise RuntimeError("beets.db rebuild incomplete (see log)")
    clear_beets_db_stale(crate)
