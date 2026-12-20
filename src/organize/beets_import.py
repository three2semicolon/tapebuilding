"""organize.beets_import - two-pass beets importer:
  pass 1 - album mode:    groups multi-track albums, moves to albums/Artist - Album/
  pass 2 - singles mode:  remaining loose tracks move to singles/Artist - Title

when running both passes on a crate root like <crate>/unorganized whose layout
is "loose tracks at the root + ready-made album folders under albums/", the
album pass auto-targets <input>/albums (so each folder is one album) and the
singles pass sweeps <input> for the leftover loose files. running both passes on
a flat directory imports everything as one giant album - avoid that by keeping
album folders under an albums/ subdir (or use --pass to target a specific subtree).

cli.py owns argument parsing / exit codes; run_import() below is the plain,
import-safe entry point (also what organize.cli calls). organize.preimport's
stage() is called directly here, not through preimport's own cli - so this
doesn't shell out or depend on preimport's argument parsing at all.

usage (via organize's cli):
  uv run organize import -i <crate>/unorganized -o <crate>
  uv run organize import -i ... -o ... --dry-run
  uv run organize import -i ... -o ... --pass albums   # album pass only
  uv run organize import -i ... -o ... --pass singles  # singles pass only
  uv run organize import --export-csv                   # dump library to csv
"""

import os
import re
import subprocess
import sys
import time
import csv

from lib.paths import resolve as resolve_path, config_path
from lib.tags import EXTENSIONS

# Match beets' import summary line: "N imported, M skipped" or "N imported, M skipped, K as-is"
_IMPORT_SUMMARY_RE = re.compile(
    r'(\d+)\s+imported(?:,\s*(\d+)\s+skipped)?(?:,\s*(\d+)\s+as-is)?'
)


def _parse_import_summary(output):
    """Parse 'N imported, M skipped, K as-is' from beets import output.

    Returns {'imported': int, 'skipped': int, 'as_is': int}.
    """
    matches = _IMPORT_SUMMARY_RE.findall(output or '')
    if not matches:
        return {'imported': 0, 'skipped': 0, 'as_is': 0}
    imported, skipped, as_is = matches[-1]
    return {
        'imported': int(imported),
        'skipped': int(skipped) if skipped else 0,
        'as_is': int(as_is) if as_is else 0,
    }


def _beets_cmd(output_dir, extra_args):
    """build a beet command pointing at our config."""
    config = config_path()
    library = os.path.join(output_dir, 'beets.db')
    return [
        sys.executable, '-m', 'beets',
        '--config', config,
        '--directory', output_dir,
        '--library', library,
    ] + extra_args


def _resolve_albums_input(input_dir):
    """pass 1 target: <input>/albums if it exists (each folder is one album),
    else <input> itself. lets you point the importer at a crate root whose
    album folders live under an albums/ subdir and still get one-folder-per-album
    grouping instead of beets treating the whole root as one album."""
    albums_subdir = os.path.join(input_dir, 'albums')
    if os.path.isdir(albums_subdir):
        return albums_subdir
    return input_dir


def _album_pass_target(input_dir, preimport_ran, staged_folders):
    """where (if anywhere) the album pass should point.

    when preimport staged the drop, import only <input>/albums/ - the new album
    folders staging created - and only if it actually holds some. never let the
    album pass fall through to <input>/ itself when preimport ran: a flat dir of
    loose singletons would be grouped by beets as one bogus multi-track album.
    empty staging (all stray tracks merged into existing crate albums, or only
    singletons present) returns None -> the dispatch skips the album pass.

    without preimport (--no-preimport), fall back to the legacy resolution."""
    if preimport_ran:
        if not staged_folders:
            return None
        return os.path.join(input_dir, 'albums')
    return _resolve_albums_input(input_dir)


def _warn_singles_after_albums(input_dir):
    """if the albums/ subdir still has audio files, a singles-only run would
    import those multi-track albums track-by-track into singles/ - usually not
    what you want. warn loudly rather than guessing."""
    albums_subdir = os.path.join(input_dir, 'albums')
    if not os.path.isdir(albums_subdir):
        return
    has_audio = any(
        f.lower().endswith(EXTENSIONS)
        for _0, _1, files in os.walk(albums_subdir) for f in files
    )
    if has_audio:
        print(
            f"warning: {albums_subdir} still contains audio files. the singles "
            f"pass is recursive and will import them as singletons (one per track). "
            f"run the album pass first (--pass albums) so they move to albums/, "
            f"or point -i directly at the loose files."
        )


# Windows: a freshly written/downloaded file can stay briefly locked (antivirus
# or indexer scan, ffmpeg/yt-dlp releasing the handle), so beets' move fails
# with "being used by another process" (WinError 32). The failed move leaves the
# file where it was, so simply re-running the import after a short wait works.
_LOCK_ERROR_MARKERS = (
    'being used by another process',
    'winerror 32',
)
_LOCK_RETRIES = 4          # extra attempts after the first
_LOCK_BACKOFF_SECONDS = 3  # wait grows: 3s, 6s, 9s, 12s


def _is_file_lock_error(output):
    text = (output or '').lower()
    return any(marker in text for marker in _LOCK_ERROR_MARKERS)


def _run_beets(cmd, log, retry_on_lock=True):
    """run a beets command, streaming its output to ``log``. Retries when the
    output shows a Windows file-in-use error. Returns (returncode, stdout)."""
    attempts = 1 + (_LOCK_RETRIES if retry_on_lock else 0)
    for attempt in range(1, attempts + 1):
        result = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        if result.stdout:
            for line in result.stdout.splitlines():
                log(line)
        if attempt < attempts and _is_file_lock_error(result.stdout):
            wait = _LOCK_BACKOFF_SECONDS * attempt
            log(f"  file is locked by another process; retrying in {wait}s "
                f"(attempt {attempt + 1}/{attempts}) ...")
            time.sleep(wait)
            continue
        return result.returncode, result.stdout
    return result.returncode, result.stdout  # pragma: no cover


def run_album_pass(input_dir, output_dir, dry_run=False, timid=False, log=print):
    """pass 1: import as albums. beets groups tracks by album and matches
    against musicbrainz. moves matched files to albums/Artist - Album/."""
    log(f"\n{'[dry run] ' if dry_run else ''}=== pass 1: album import ===")
    log(f"  input : {input_dir}")
    log(f"  output: {output_dir}")

    args = ['import']
    if dry_run:
        args.append('--pretend')
    if timid:
        # timid mode: only auto-accept very confident matches, prompt on others
        args.extend(['--timid'])
    else:
        # default: auto-accept strong matches, skip anything uncertain
        args.extend(['--quiet'])

    args.append(input_dir)
    cmd = _beets_cmd(output_dir, args)

    log(f"  running: {' '.join(cmd)}")
    returncode, stdout = _run_beets(cmd, log, retry_on_lock=not dry_run)
    stats = _parse_import_summary(stdout)
    return {'ok': returncode == 0, **stats}


def run_singles_pass(input_dir, output_dir, dry_run=False, log=print):
    """pass 2: import remaining files as singletons (no album grouping).
    moves to singles/Artist - Title."""
    log(f"\n{'[dry run] ' if dry_run else ''}=== pass 2: singles import ===")
    log(f"  input : {input_dir}")
    log(f"  output: {output_dir}")

    args = ['import', '--singletons']
    if dry_run:
        args.append('--pretend')
    else:
        args.append('--quiet')

    args.append(input_dir)
    cmd = _beets_cmd(output_dir, args)

    log(f"  running: {' '.join(cmd)}")
    returncode, stdout = _run_beets(cmd, log, retry_on_lock=not dry_run)
    stats = _parse_import_summary(stdout)
    return {'ok': returncode == 0, **stats}


def export_library_csv(output_dir, csv_path=None):
    """dump the full beets library to a csv file."""
    if csv_path is None:
        csv_path = os.path.join(output_dir, 'library.csv')

    print(f"\nexporting library index to {csv_path}...")

    # beet ls with format string outputs one line per track
    fmt = '$artist\t$albumartist\t$album\t$track\t$title\t$year\t$path'
    args = ['ls', '-f', fmt]
    cmd = _beets_cmd(output_dir, args)

    result = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if result.returncode != 0:
        print(f"error exporting library: {result.stderr}")
        return False

    lines = [line for line in result.stdout.strip().split('\n') if line.strip()]
    with open(csv_path, 'w', newline='', encoding='utf-8') as f:
        writer = csv.writer(f)
        writer.writerow(['artist', 'albumartist', 'album', 'track', 'title', 'year', 'path'])
        for line in lines:
            writer.writerow(line.split('\t'))

    print(f"exported {len(lines)} tracks to {csv_path}")
    return True


def print_library_stats(output_dir):
    """print a quick summary of what's in the beets library."""
    args = ['ls', '-f', '$album']
    cmd = _beets_cmd(output_dir, args)
    result = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if result.returncode != 0:
        return

    lines = [line for line in result.stdout.strip().split('\n') if line.strip()]
    albums = set(lines)
    print("\nlibrary summary:")
    print(f"  tracks : {len(lines)}")
    print(f"  albums : {len(albums)}")


def _validate_and_setup_input(input_dir, output_dir):
    """Validate input directory and resolve output directory.

    Args:
        input_dir: Input directory path
        output_dir: Output directory path (can be None)

    Returns:
        Tuple of (resolved_input_dir, resolved_output_dir) on success,
        or error dict on failure
    """
    resolved_output_dir = output_dir or resolve_path('ARCHIVE_PATH', required=True)

    if not os.path.exists(input_dir):
        print(f"error: input directory not found: {input_dir}")
        return {'ok': False, 'error': 'Input directory not found'}

    return input_dir, resolved_output_dir


def _handle_preimport_staging(input_dir, output_dir, dry_run, no_preimport,
                              no_merge_existing, verbose, only_pass):
    """Handle pre-import staging if needed.

    Args:
        input_dir: Input directory path
        output_dir: Output directory path
        dry_run: Whether to run in dry-run mode
        no_preimport: Whether to skip preimport
        no_merge_existing: Whether to skip merging existing folders
        verbose: Whether to run in verbose mode
        only_pass: Which pass to run ('albums', 'singles', or None for both)

    Returns:
        Tuple of (merged_folders, staged_folders, import_report, preimport_ran)
    """
    merged_folders = []
    staged_folders = []
    import_report = None
    preimport_ran = (not no_preimport and input_dir and only_pass != 'singles')

    if preimport_ran:
        if os.path.abspath(input_dir) == os.path.abspath(output_dir):
            print("preimport: input is the crate root - stage a subfolder "
                  "(e.g. crate/unorganized), skipping staging")
            preimport_ran = False
        else:
            from organize.preimport import stage as stage_drop
            print("\n=== pre-import staging ===")
            import_report = stage_drop(input_dir, output_dir,
                                       apply=not dry_run,
                                       merge_existing=not no_merge_existing,
                                       verbose=verbose)
            merged_folders = list(import_report.get('merged_folders', []))
            staged_folders = list(import_report.get('staged_folders', []))

    return merged_folders, staged_folders, import_report, preimport_ran


def _should_run_album_pass(only_pass, preimport_ran, staged_folders):
    """Determine if album pass should run based on parameters.

    Args:
        only_pass: Which pass to run ('albums', 'singles', or None for both)
        preimport_ran: Whether preimport was executed
        staged_folders: List of folders staged during preimport

    Returns:
        True if album pass should run, False otherwise
    """
    if only_pass == 'albums':
        return True
    elif only_pass == 'singles':
        return False
    else:  # both passes
        return preimport_ran and bool(staged_folders)


def _run_album_pass_if_needed(target, output_dir, dry_run, timid, log):
    """Run album pass if target is specified.

    Args:
        target: Target directory for album pass (None to skip)
        output_dir: Output directory path
        dry_run: Whether to run in dry-run mode
        timid: Whether to run in timid mode
        log: callable receiving each output line

    Returns:
        Dict with 'ok' bool and import stats
    """
    if target is None:
        log("\n=== album pass skipped (nothing staged to import) ===")
        return {'ok': True, 'imported': 0, 'skipped': 0, 'as_is': 0}

    return run_album_pass(target, output_dir, dry_run, timid, log=log)


def _run_singles_pass_if_needed(input_dir, output_dir, dry_run, log):
    """Run singles pass if needed (with warning for albums-after-singles case).

    Args:
        input_dir: Input directory path
        output_dir: Output directory path
        dry_run: Whether to run in dry-run mode
        log: callable receiving each output line

    Returns:
        Dict with 'ok' bool and import stats
    """
    _warn_singles_after_albums(input_dir)
    return run_singles_pass(input_dir, output_dir, dry_run, log=log)


def _handle_post_import_actions(output_dir, dry_run, merged_folders, stats=False,
                                export_csv=False):
    """Handle post-import actions like stats, CSV export, and merge notifications.

    Args:
        output_dir: Output directory path
        dry_run: Whether to run in dry-run mode
        merged_folders: List of folders that were merged during preimport
        stats: print library summary stats after import
        export_csv: export library index to library.csv after import
    """
    if not dry_run:
        if stats:
            print_library_stats(output_dir)
        if export_csv:
            export_library_csv(output_dir)

        if merged_folders:
            print("\nnote: tracks merged into existing album folders are on disk "
                  "but not in beets.db yet (beets skipped them as duplicates). "
                  "index them with:\n  uv run organize cleanup --rebuild-db")


def _construct_result(success, import_report):
    """Construct the final result dictionary.

    Args:
        success: Whether the import was successful
        import_report: Import report from preimport staging (can be None)

    Returns:
        Result dictionary with success status and optional import report
    """
    result = {'ok': success}
    if import_report is not None:
        result['import_report'] = import_report
    return result


def run_import(input_dir, output_dir=None, dry_run=False, only_pass=None,
               timid=False, no_preimport=False, no_merge_existing=False,
               verbose=False, log=print, stats=False, export_csv=False):
    """the two-pass import orchestration that used to live in main() - plain
    function so cli.py (and anything else) can call it directly without
    going through argparse. returns a structured result with success status
    and detailed information including import leftovers.

    output_dir resolution is required, no fallback - deliberately calls
    lib.paths.resolve('ARCHIVE_PATH', required=True) directly instead of
    going through lib.paths.archive_path()'s convenience default
    (~/music/tapebuilding). run_import() moves and renames files just like
    organize.cleanup's regroup policy, so it now matches
    organize.cleanup.resolve_crate()'s reasoning exactly: silently landing
    on a guessed path instead of erroring is the wrong failure mode for
    anything that moves files on disk.
    """
    # Validate and setup input/output directories
    setup_result = _validate_and_setup_input(input_dir, output_dir)
    if isinstance(setup_result, dict) and not setup_result.get('ok', True):
        return setup_result  # Return error dict

    validated_input_dir, resolved_output_dir = setup_result

    if dry_run:
        print("dry run - no files will be moved")

    # Handle pre-import staging
    merged_folders, staged_folders, import_report, preimport_ran = \
        _handle_preimport_staging(validated_input_dir, resolved_output_dir, dry_run,
                                 no_preimport, no_merge_existing, verbose, only_pass)

    # Determine execution flow based on only_pass parameter
    imported = 0
    skipped = 0
    as_is = 0
    ok = True
    if only_pass == 'albums':
        target = _album_pass_target(validated_input_dir, preimport_ran, staged_folders)
        result = _run_album_pass_if_needed(target, resolved_output_dir, dry_run, timid, log)
        ok = result['ok']
        imported += result['imported']
        skipped += result['skipped']
        as_is += result['as_is']
    elif only_pass == 'singles':
        result = _run_singles_pass_if_needed(validated_input_dir, resolved_output_dir, dry_run, log)
        ok = result['ok']
        imported += result['imported']
        skipped += result['skipped']
        as_is += result['as_is']
    else:
        # Both passes
        target = _album_pass_target(validated_input_dir, preimport_ran, staged_folders)
        r1 = _run_album_pass_if_needed(target, resolved_output_dir, dry_run, timid, log)
        r2 = _run_singles_pass_if_needed(validated_input_dir, resolved_output_dir, dry_run, log)
        ok = r1['ok'] and r2['ok']
        imported += r1['imported'] + r2['imported']
        skipped += r1['skipped'] + r2['skipped']
        as_is += r1['as_is'] + r2['as_is']

    import_stats = {'imported': imported, 'skipped': skipped, 'as_is': as_is}

    # Handle post-import actions
    _handle_post_import_actions(resolved_output_dir, dry_run, merged_folders,
                                stats=stats, export_csv=export_csv)

    # Construct and return final result with import stats
    result = _construct_result(ok, import_report)
    result['import_stats'] = import_stats
    return result
