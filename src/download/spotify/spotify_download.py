"""download.spotify_download - download audio from spotify urls via spotdl.

was download_spotify.py. changes from the original beyond the cli.py split:
- organize.library.resolve_library_root() -> lib.paths.archive_path()
- organize.library.build_library_index()/scan_existing_fuzzy() ->
  download.existing (see that module's docstring for why this stayed
  download-package-local instead of moving into lib/)
- organize.library._normalize() -> lib.text.normalize_key()
- the FFMPEG_PATH/ffmpeg_path dual-case getenv -> lib.paths.ffmpeg_path()
  (dual-case fallback dropped project-wide, see REFACTOR_PLAN.md)
- sanitize_filename()/_predict_output_filename()/csv-metadata-reading moved
  out to download.manifest, shared with retry.py (see that module's
  docstring - this was the second near-identical copy of the same csv
  reader, now consolidated).
"""

import os
import sys
import subprocess
import csv
import glob
import time


from lib import config
from lib.env_defaults import apply_if_default
from lib.paths import archive_path, ffmpeg_path
from lib.text import normalize_key
from download.existing import build_library_index, scan_existing_fuzzy, resolve_output_dir
from download.manifest import predict_output_filename, read_csv_metadata
from download import fallback
from download import fallback as _fallback_mod  # alias to avoid shadowing by the `fallback` parameter


def _read_urls_from_source(url_file, verbose):
    """Read URLs from file, directory, or CSV source."""
    urls = []
    try:
        if os.path.isdir(url_file):
            # spotify_manifest.csv is already deduplicated across liked songs + playlists;
            # using it avoids triple-counting urls
            manifest = os.path.join(url_file, "spotify_manifest.csv")
            if os.path.exists(manifest):
                if verbose:
                    print("  using manifest: spotify_manifest.csv")
                urls.extend(_extract_urls_from_csv(manifest))
            else:
                csv_files = glob.glob(os.path.join(url_file, "*.csv"))
                if not csv_files:
                    print(f"no csv files found in directory: {url_file}")
                    return []
                for csv_file in csv_files:
                    if verbose:
                        print(f"  reading urls from: {os.path.basename(csv_file)}")
                    urls.extend(_extract_urls_from_csv(csv_file))
        elif url_file.lower().endswith(".csv"):
            urls = _extract_urls_from_csv(url_file)
        else:
            with open(url_file, "r", encoding="utf-8") as f:
                urls = [line.strip() for line in f if line.strip()]
    except Exception as e:
        print(f"error reading url source: {e}")
        return []
    return urls


def _deduplicate_urls(urls):
    """Remove duplicate URLs while preserving order."""
    seen = set()
    deduped_urls = []
    for url in urls:
        if url not in seen:
            seen.add(url)
            deduped_urls.append(url)
    return deduped_urls


def _process_manual_mode(
    urls,
    metadata,
    output_dir,
    format,
    overwrite_errors,
    batch_size,
    cookies_from_browser,
    verbose,
    cookie_file=None,
    url_file=None,
):
    """Process URLs in manual mode via fallback."""
    # Process URLs in batches via fallback
    overall_success = True
    num_batches = (len(urls) + batch_size - 1) // batch_size
    if verbose:
        print(f"\nprocessing {len(urls)} urls in {num_batches} batch(es) of up to {batch_size}")
        print(f"output directory: {resolve_output_dir(output_dir)}")

    resolved_output_dir = resolve_output_dir(output_dir)
    resolved_ffmpeg = ffmpeg_path()

    for batch_idx in range(num_batches):
        start = batch_idx * batch_size
        end = min(start + batch_size, len(urls))
        batch = urls[start:end]
        batch_num = batch_idx + 1
        if verbose:
            print(f"\n--- batch {batch_num}/{num_batches} ({len(batch)} urls) ---")

        fallback_succeeded, fallback_failed, batch_succeeded = fallback.process_fallback(
            batch=batch,
            metadata=metadata,
            output_dir=resolved_output_dir,
            format=format,
            overwrite_errors=overwrite_errors,
            cookies_from_browser=cookies_from_browser,
            cookie_file=cookie_file,
            resolved_ffmpeg=resolved_ffmpeg,
            library_index={},  # manual mode doesn't use library index
            unmatched_csv_path=url_file,
        )

        if not batch_succeeded:
            overall_success = False
            # Log the failed URLs from fallback
            fallback._log_urls("soft_failures.txt", fallback_failed, reason="manual_fallback_failed")
        else:
            print(f"  Batch {batch_num} succeeded via fallback.")

    if overall_success:
        if verbose:
            print(f"\nall batches processed. total: {len(urls)}")
    else:
        print("\ncompleted with some failures. check soft_failures.txt")
    return overall_success


def _check_existing(urls, metadata, output_dir, fmt):
    # returns (existing, new, no_meta, library_root, library_index)
    # Scan both the output dir (where new downloads land, e.g. unorganized/)
    # and the full crate root (archive_path) so pre-skip finds existing files
    # in albums/ / singles/ regardless of where new downloads go.
    roots = []
    explicit_root = output_dir or archive_path()
    roots.append(explicit_root)
    crate_root = archive_path()
    if crate_root not in roots:
        roots.append(crate_root)

    merged = {"stems": set(), "paths": []}
    for root in roots:
        idx = build_library_index(root)
        merged["stems"].update(idx["stems"])
        merged["paths"].extend(idx["paths"])

    print(f"scanning {len(roots)} crate location(s) for existing files...")
    print(f"found {len(merged['stems'])} audio files on disk.")
    candidates = []
    no_meta = 0
    for url in urls:
        meta = metadata.get(url) or {}
        artist_names, track_name = meta.get("artist", ""), meta.get("track", "")
        if not artist_names or not track_name:
            no_meta += 1
        else:
            candidates.append(predict_output_filename(artist_names, track_name, fmt))
    existing, new = scan_existing_fuzzy(candidates, merged)
    return existing, new + no_meta, no_meta, explicit_root, merged


def _validate_and_prepare_urls(url_file, verbose):
    """Validate URL file and prepare URLs for processing."""
    if not os.path.exists(url_file):
        print(f"error: url file/path not found: {url_file}")
        return None, 0

    urls = _read_urls_from_source(url_file, verbose)
    if not urls:
        return None, 0

    # Deduplicate URLs
    urls = _deduplicate_urls(urls)
    url_count = len(urls)

    if url_count == 0:
        print("no urls found")
        return None, 0

    print(f"url validation complete: {url_count} unique urls.")
    return urls, url_count


def _resolve_urls_and_metadata(url_file, urls, manual, pre_skip_existing, verbose):
    """Determine the URL list and metadata, either from direct input or a file."""
    if urls is not None:
        urls = _deduplicate_urls(list(urls))
        if not urls:
            print("no urls provided")
            return None, 0, {}
        url_count = len(urls)
        print(f"url validation complete: {url_count} unique urls.")
        return urls, url_count, {}  # no csv metadata for direct url input

    # File-based URL source
    if not os.path.exists(url_file):
        print(f"error: url file/path not found: {url_file}")
        return None, 0, None
    urls, url_count = _validate_and_prepare_urls(url_file, verbose)
    if urls is None:
        return None, 0, None

    metadata = None
    if manual or pre_skip_existing:
        metadata = _read_metadata_if_needed(url_file, manual, pre_skip_existing)
    if not metadata:
        print("warning: no csv metadata available - skipping existence check and fallback metadata.")
        metadata = {}
    return urls, url_count, metadata


def _check_cookie_file(cookie_file, cookies_from_browser):
    """Resolve and sanity-check the cookies.txt handed to spotdl/yt-dlp.

    yt-dlp silently runs with no cookies if the `cookiefile` path doesn't
    exist (typo, relative path from another cwd, the `.env.example` placeholder),
    which looks exactly like "cookies aren't being passed". So say which file
    is in use, and warn loudly when it isn't usable.

    Cookies must be opt-in: the visionos client has no `SUPPORTS_COOKIES`, so
    when cookies are present yt-dlp drops visionos and falls back to web
    clients, which 403 on YouTube without a PO token. Warn whenever cookies
    are in use so the operator knows they can cause 403s.
    """
    if cookies_from_browser:
        print("note: browser cookies disable visionos client, causing 403s on YouTube; age-gated/members tracks only")
        return cookie_file
    if not cookie_file:
        return cookie_file
    resolved = os.path.abspath(os.path.expanduser(cookie_file))
    if not os.path.isfile(resolved):
        print(f"warning: cookies file not found: {resolved} - yt-dlp will run WITHOUT cookies")
        return None
    if os.path.getsize(resolved) == 0:
        print(f"warning: cookies file is empty: {resolved} - yt-dlp will run WITHOUT cookies")
    else:
        print(f"using cookies file: {resolved}")
        print("  note: cookies disable yt-dlp's visionos client (403s on YouTube); age-gated/members tracks only")
    return resolved


def download_spotify(
    url_file=None,
    urls=None,
    output_dir=None,
    format="mp3",
    bitrate="320k",
    overwrite_errors=False,
    skip_existing=False,
    validate_only=False,
    batch_size=1,
    pre_skip_existing=False,
    retries=3,
    retry_delay=3,
    cookies_from_browser=None,
    cookie_file=None,
    debug=False,
    spotdl_fallback=False,
    fallback=False,
    manual=False,
    verbose=False,
    clean=False,
):
    # Apply environment variable defaults
    pre_skip_existing = apply_if_default(pre_skip_existing, config.DOWNLOAD_PRE_SKIP_EXISTING, False)
    cookie_file = (
        config.DOWNLOAD_COOKIES_FILE
        if (cookie_file is None or cookie_file == "") and config.DOWNLOAD_COOKIES_FILE
        else cookie_file
    )
    retries = apply_if_default(retries, config.DOWNLOAD_RETRIES, 3)
    cookie_file = _check_cookie_file(cookie_file, cookies_from_browser)

    if verbose:
        source = "single url" if urls is not None else (url_file or "<default manifest>")
        print(f"processing spotify source: {source}")

    urls, url_count, metadata = _resolve_urls_and_metadata(url_file, urls, manual or spotdl_fallback, pre_skip_existing, verbose)
    if urls is None:
        return False

    # Filter out songs previously marked as lost (via backspace in manual mode).
    urls, metadata, url_count = _fallback_mod.apply_lost_song_filter(urls, metadata, url_file)

    # Filter out songs already covered by a manual link (.manual_links.json).
    urls, metadata, url_count = _fallback_mod.apply_manual_link_filter(urls, metadata)

    # Pre-skip existence check
    if pre_skip_existing and metadata:
        should_continue, urls, url_count = _handle_pre_skip_existence(urls, metadata, output_dir, format, validate_only, verbose)
        if not should_continue:
            return True  # Either validated only or no URLs left to process
    elif validate_only:
        print("use without --validate-only to download.")
        return True

    # If manual, process via fallback and return
    if manual:
        return _process_manual_mode(
            urls,
            metadata,
            output_dir,
            format,
            overwrite_errors,
            batch_size,
            cookies_from_browser,
            verbose,
            cookie_file=cookie_file,
            url_file=url_file,
        )

    # Otherwise, proceed with spotdl processing (original logic)
    return _process_spotdl_mode(
        urls,
        metadata,
        output_dir,
        format,
        bitrate,
        overwrite_errors,
        skip_existing,
        batch_size,
        retries,
        retry_delay,
        cookies_from_browser,
        cookie_file,
        debug,
        spotdl_fallback or fallback,
        verbose,
    )


def _extract_urls_from_csv(csv_path):
    urls = []
    try:
        with open(csv_path, "r", encoding="utf-8") as f:
            reader = csv.DictReader(f)
            for row in reader:
                url = row.get("spotify_url")
                if url and url.strip():
                    urls.append(url.strip())
    except Exception as e:
        print(f"warning: failed to read csv {csv_path}: {e}")
    return urls


def _read_metadata_if_needed(url_file, manual, pre_skip_existing):
    """Read metadata if needed for manual mode or pre-skip existence check."""
    if manual or pre_skip_existing:
        return read_csv_metadata(url_file)
    return None


def _handle_pre_skip_existence(urls, metadata, output_dir, format, validate_only, verbose):
    """Handle pre-skip existence check logic."""
    existing, new, no_meta, library_root, library_index = _check_existing(urls, metadata, output_dir, format)
    if verbose:
        print(f"\nexistence check against: {library_root}")
        print(f"  already downloaded : {existing}")
        print(f"  new (to download)  : {new - no_meta}")
        if no_meta:
            print(f"  no metadata        : {no_meta} (will attempt download)")
        print(f"  total unique urls  : {len(urls)}")

    if validate_only:
        print("\nuse without --validate-only to download.")
        return False, [], 0  # Don't continue processing

    # Pass 1: filename-stem match (fast, no tag reads)
    stems = library_index["stems"] if isinstance(library_index, dict) else library_index
    new_urls = []
    for url in urls:
        meta = metadata.get(url) or {}
        a, t = meta.get("artist", ""), meta.get("track", "")
        if not a or not t:
            new_urls.append(url)
        else:
            predicted = predict_output_filename(a, t, format)
            stem = os.path.splitext(predicted)[0]
            if normalize_key(stem) not in stems:
                new_urls.append(url)

    # Pass 2: tag-based fallback for filename misses.
    # Reads tags via mediafile (same approach preimport's find_duplicates uses)
    # so files with track-number prefixes ("01 - Title.mp3"), parentheticals,
    # remix tags, etc. are still recognized as already-on-disk.
    if new_urls:
        from download.existing import build_tag_index

        tag_index = build_tag_index(library_index["paths"] if isinstance(library_index, dict) else [])
        tag_new_urls = []
        for url in new_urls:
            meta = metadata.get(url) or {}
            a, t = meta.get("artist", ""), meta.get("track", "")
            if not a or not t:
                tag_new_urls.append(url)
            else:
                tag_key = normalize_key(a) + "|" + normalize_key(t)
                if tag_key not in tag_index:
                    tag_new_urls.append(url)
        new_urls = tag_new_urls

    skipped = len(urls) - len(new_urls)
    if verbose:
        print(f"\npre-skip: skipping {skipped} existing files, {len(new_urls)} to download.")

    return True, new_urls, len(new_urls)  # Continue processing with new URLs


def _build_spotdl_command(
    batch, format, bitrate, output_dir, overwrite_errors, skip_existing, cookie_file, cookies_from_browser, debug
):
    """Build the spotdl command with all necessary options."""
    cmd = [sys.executable, "-m", "spotdl", "download"] + batch
    cmd.extend(["--format", format, "--bitrate", bitrate])
    cmd.extend(["--output", os.path.join(output_dir, "{artists} - {title}.{output-ext}")])

    if overwrite_errors:
        cmd.append("--overwrite")
    if skip_existing:
        cmd.append("--skip-existing")
    # No forced --user-agent/--referer by default: googlevideo URLs are bound to
    # the client yt-dlp used to fetch them, and a spoofed (old) Chrome UA is a
    # common cause of 403s. Opt in via DOWNLOAD_YTDLP_ARGS if you really need it.
    yt_dlp_extra_args = (config.DOWNLOAD_YTDLP_ARGS or "").strip()
    if cookies_from_browser:
        yt_dlp_extra_args = f"{yt_dlp_extra_args} --cookies-from-browser {cookies_from_browser}".strip()
    elif cookie_file:
        cmd.extend(["--cookie-file", cookie_file])
    cmd.append("--lyrics")
    log_level = "DEBUG" if debug else "INFO"
    cmd.extend(["--log-level", log_level, "--print-errors"])
    if yt_dlp_extra_args:
        cmd.extend(["--yt-dlp-args", yt_dlp_extra_args])
    resolved_ffmpeg = ffmpeg_path()
    if resolved_ffmpeg:
        cmd.extend(["--ffmpeg", resolved_ffmpeg])
    return cmd


def _execute_spotdl_batch(cmd, batch, batch_num, retries, retry_delay, verbose, hard_failure_patterns, soft_failure_patterns):
    """Execute a single batch of URLs with spotdl and handle retries."""
    attempt = 0
    batch_succeeded = False
    hard_failure_detected = False
    while attempt <= retries and not batch_succeeded:
        returncode, combined_output = _run_spotdl_process(cmd)

        if returncode is None:  # Error occurred running spotdl
            break  # exit while loop to go to fallback

        if _is_hard_failure(combined_output, hard_failure_patterns, verbose, batch):
            hard_failure_detected = True
            break  # exit while loop to go to fallback

        if returncode != 0 or _is_soft_failure(combined_output, soft_failure_patterns, verbose, batch, attempt, retries):
            attempt += 1
            if attempt <= retries:
                if verbose:
                    print(f"exit code {returncode}, retrying ({attempt}/{retries})...")
                time.sleep(retry_delay)
                continue
            else:
                if verbose:
                    print(f"batch failed after {retries} retries")
                break  # exit while loop to go to fallback
        else:
            # Success: returncode == 0 and not a soft failure
            if verbose:
                print(f"batch {batch_num} downloaded successfully")
            batch_succeeded = True
            break  # exit while loop

    return batch_succeeded, hard_failure_detected


def _is_hard_failure(combined_output, hard_failure_patterns, verbose, batch):
    """Check if output indicates a hard failure."""
    if any(p in combined_output for p in hard_failure_patterns):
        if verbose:
            print(f"hard failure (track unavailable): {batch}")
        return True
    return False


def _is_soft_failure(combined_output, soft_failure_patterns, verbose, batch, max_retries, current_attempt):
    """Check if output indicates a soft failure and handle retry logic."""
    if any(p in combined_output for p in soft_failure_patterns):
        if current_attempt < max_retries:
            if verbose:
                print(f"soft failure detected, retrying ({current_attempt + 1}/{max_retries})...")
            return False  # Continue retrying
        else:
            reason = next((p for p in soft_failure_patterns if p in combined_output), "soft_failure")
            if verbose:
                print(f"soft failure after {max_retries} retries ({reason}): {batch}")
            return True  # Stop retrying, proceed to fallback
    return False  # Not a soft failure


def _run_spotdl_process(cmd):
    """Run spotdl process and return returncode and combined output."""
    try:
        proc = subprocess.Popen(
            cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace"
        )
        captured_lines = []
        for line in proc.stdout:
            print(line, end="", flush=True)
            captured_lines.append(line)
        proc.wait()
        returncode = proc.returncode
        combined_output = "".join(captured_lines)
        return returncode, combined_output
    except Exception as e:
        print(f"error running spotdl: {e}")
        return None, None  # Indicate error occurred


def _process_spotdl_mode(
    urls,
    metadata,
    output_dir,
    format,
    bitrate,
    overwrite_errors,
    skip_existing,
    batch_size,
    retries,
    retry_delay,
    cookies_from_browser,
    cookie_file,
    debug,
    spotdl_fallback,
    verbose,
):
    """Process URLs using spotdl (original logic)."""
    # spotdl exits 0 even when nothing downloads - scan output for these markers
    SOFT_FAILURE_PATTERNS = [
        "AudioProviderError",
        "LookupError",
        "PermissionError",
        "No results found",
        "YT-DLP download error",
        "returned no usable results",
    ]
    # track is genuinely gone, no point retrying
    HARD_FAILURE_PATTERNS = [
        "Track no longer exists",
        "SongError",
    ]

    # resolve once so it matches whatever the pre-skip existence check used
    resolved_output_dir, resolved_ffmpeg = _resolve_paths_and_ffmpeg(output_dir)

    overall_success = True
    num_batches = (len(urls) + batch_size - 1) // batch_size
    if verbose:
        print(f"\nprocessing {len(urls)} urls in {num_batches} batch(es) of up to {batch_size}")
        print(f"output directory: {resolved_output_dir}")

    for batch_idx in range(num_batches):
        start = batch_idx * batch_size
        end = min(start + batch_size, len(urls))
        batch = urls[start:end]
        batch_num = batch_idx + 1
        if verbose:
            print(f"\n--- batch {batch_num}/{num_batches} ({len(batch)} urls) ---")

        cmd = _build_spotdl_command(
            batch=batch,
            format=format,
            bitrate=bitrate,
            output_dir=resolved_output_dir,
            overwrite_errors=overwrite_errors,
            skip_existing=skip_existing,
            cookie_file=cookie_file,
            cookies_from_browser=cookies_from_browser,
            debug=debug,
        )

        print(f"running spotdl for: {batch}")

        batch_succeeded, hard_failure_detected = _execute_spotdl_batch(
            cmd=cmd,
            batch=batch,
            batch_num=batch_num,
            retries=retries,
            retry_delay=retry_delay,
            verbose=verbose,
            hard_failure_patterns=HARD_FAILURE_PATTERNS,
            soft_failure_patterns=SOFT_FAILURE_PATTERNS,
        )

        overall_success = _handle_batch_result(
            hard_failure_detected=hard_failure_detected,
            batch_succeeded=batch_succeeded,
            spotdl_fallback=spotdl_fallback,
            verbose=verbose,
            batch=batch,
            batch_num=batch_num,
            overall_success=overall_success,
            metadata=metadata,
            resolved_output_dir=resolved_output_dir,
            format=format,
            overwrite_errors=overwrite_errors,
            cookies_from_browser=cookies_from_browser,
            resolved_ffmpeg=resolved_ffmpeg,
            fallback=fallback,
        )

    if overall_success:
        if verbose:
            print(f"\nall batches processed. total: {len(urls)}")
    else:
        if verbose:
            print("\ncompleted with some failures. check failed_downloads.txt and soft_failures.txt")
    return overall_success


def _resolve_paths_and_ffmpeg(output_dir):
    """Resolve output directory and ffmpeg path."""
    resolved_output_dir = resolve_output_dir(output_dir)
    resolved_ffmpeg = ffmpeg_path()
    return resolved_output_dir, resolved_ffmpeg


def _handle_batch_result(
    hard_failure_detected,
    batch_succeeded,
    spotdl_fallback,
    verbose,
    batch,
    batch_num,
    overall_success,
    metadata,
    resolved_output_dir,
    format,
    overwrite_errors,
    cookies_from_browser,
    resolved_ffmpeg,
    fallback,
):
    """Handle the result of a batch processing attempt."""
    # Handle hard failures specially - log to failed_downloads.txt and skip fallback
    if hard_failure_detected:
        if verbose:
            print(f"  Batch {batch_num} had hard failure (track unavailable).")
        overall_success = False
        # Log the failed URLs to failed_downloads.txt with track_unavailable reason
        _fallback_mod._log_urls("failed_downloads.txt", batch, reason="track_unavailable")
    elif not batch_succeeded and spotdl_fallback:
        # Process fallback using the fallback module
        fallback_succeeded, fallback_failed, batch_succeeded = _fallback_mod.process_fallback(
            batch=batch,
            metadata=metadata,
            output_dir=resolved_output_dir,
            format=format,
            overwrite_errors=overwrite_errors,
            cookies_from_browser=cookies_from_browser,
            resolved_ffmpeg=resolved_ffmpeg,
            library_index={},
        )
        # Update overall_success based on fallback results
        if not batch_succeeded:
            overall_success = False
            # Log the failed URLs from fallback
            _fallback_mod._log_urls("soft_failures.txt", fallback_failed, reason="spotdl_fallback_failed")
    elif not batch_succeeded:
        # No fallback or fallback not enabled, log failure
        if verbose:
            print(f"  Batch {batch_num} failed after all retries.")
        overall_success = False
        # Determine if it was hard or soft failure? We don't have reason here.
        # For simplicity, log to soft_failures.txt (could be either)
        _fallback_mod._log_urls("soft_failures.txt", batch, reason="spotdl_exhausted_retries")

    return overall_success
