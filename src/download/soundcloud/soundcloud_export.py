"""download.soundcloud_export - export soundcloud sets + liked songs to csv,
and build a deduplicated manifest of track urls for `download soundcloud`.

"""

import hashlib
import json
import os
import re
import csv
import time
from urllib.parse import urlparse

import yt_dlp
from lib import config
from lib.catalog.links import link_key
from lib.text import normalize_key

# Cache for SoundCloud display names to avoid repeated requests
_soundcloud_display_name_cache = {}

# Change-detection cache for SoundCloud set exports.
# Tracks are cached on disk keyed on set URL + track-count fingerprint,
# so re-running `download export --service soundcloud` only re-fetches
# sets whose track count actually changed. Cache lives in
# SOUNDCLOUD_CACHE_DIR (default <repo>/.soundcloud_cache); entries expire
# after 14 days; SOUNDCLOUD_NO_CACHE=1 forces a full refetch.
_CACHE_MAX_AGE = 14 * 86400


def _soundcloud_cache_dir():
    return config.SOUNDCLOUD_CACHE_DIR or os.path.join(
        os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
        ".soundcloud_cache",
    )


def _cache_enabled():
    return not config.SOUNDCLOUD_NO_CACHE


def _cache_read(set_url, fingerprint):
    """cached tracks for `set_url` if the stored fingerprint matches and
    entry is fresh, else None."""
    if not _cache_enabled():
        return None
    try:
        name = hashlib.md5(set_url.encode()).hexdigest()
        path = os.path.join(_soundcloud_cache_dir(), name + ".json")
        with open(path, encoding="utf-8") as f:
            blob = json.load(f)
        if blob.get("fingerprint") != fingerprint or time.time() - blob.get("saved_at", 0) > _CACHE_MAX_AGE:
            return None
        return blob.get("tracks")
    except (OSError, ValueError, json.JSONDecodeError):
        return None


def _cache_write(set_url, fingerprint, tracks):
    if not _cache_enabled():
        return
    name = hashlib.md5(set_url.encode()).hexdigest()
    path = os.path.join(_soundcloud_cache_dir(), name + ".json")
    try:
        os.makedirs(_soundcloud_cache_dir(), exist_ok=True)
        with open(path + ".tmp", "w", encoding="utf-8") as f:
            json.dump({"fingerprint": fingerprint, "saved_at": time.time(), "tracks": tracks}, f)
        os.replace(path + ".tmp", path)
    except OSError as e:
        print(f"  warning: could not write soundcloud cache {path}: {e}")


def _set_fingerprint(info):
    """derive a change fingerprint from flat set info: track_count if
    available, else entry count."""
    tc = info.get("track_count") or info.get("playlist_count")
    if tc:
        return ("count", int(tc))
    return ("count", len(info.get("entries", [])))


def _get_soundcloud_display_name(username):
    """Fetch the display name for a SoundCloud username via the oEmbed endpoint.
    Returns the display name if found, otherwise None.
    """
    if not username:
        return None
    if username in _soundcloud_display_name_cache:
        return _soundcloud_display_name_cache[username]
    # Try to fetch from SoundCloud oEmbed endpoint
    # Format: https://soundcloud.com/oembed?format=json&url=https://soundcloud.com/{username}
    url = f"https://soundcloud.com/oembed?format=json&url=https://soundcloud.com/{username}"
    try:
        # Try to use requests if available, otherwise fallback to urllib
        try:
            import requests
            response = requests.get(url, timeout=5)
            if response.status_code == 200:
                data = response.json()
                display_name = data.get('author_name')
                if display_name:
                    _soundcloud_display_name_cache[username] = display_name
                    return display_name
        except ImportError:
            # Fallback to urllib
            from urllib.request import urlopen
            with urlopen(url, timeout=5) as response:
                if response.status == 200:
                    data = json.load(response)
                    display_name = data.get('author_name')
                    if display_name:
                        _soundcloud_display_name_cache[username] = display_name
                        return display_name
    except Exception:
        # Log the error but don't fail; we'll fall back to username
        pass
    return None


def _extract_artist_title_from_url(url):
    """Extract artist and title from a SoundCloud URL as fallback.

    Expected format: https://soundcloud.com/ARTIST/TITLE
    Returns tuple (artist, title) or (None, None) if pattern doesn't match.
    """
    match = re.match(r'https?://soundcloud\.com/([^/]+)/([^/?#]+)', url)
    if match:
        artist = match.group(1)
        title = match.group(2)
        # Clean up common URL encoding issues
        artist = artist.replace('-', ' ').replace('_', ' ')
        title = title.replace('-', ' ').replace('_', ' ')
        return artist, title
    return None, None


def _extract_info(url, cookies_from_browser=None, cookie_file=None):
    """Extract info from url using yt-dlp with extract_flat=True."""
    ydl_opts = {
        'quiet': True,
        'extract_flat': True,
        'skip_download': True,
        'extractor_retries': 3,
        'sleep_interval_requests': 0.5,
    }
    if cookies_from_browser:
        ydl_opts['cookiesfrombrowser'] = (cookies_from_browser,)
    if cookie_file:
        ydl_opts['cookies'] = cookie_file
    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        return ydl.extract_info(url, download=False)


def _extract_info_full(url, cookies_from_browser=None, cookie_file=None):
    """Extract info from url using yt-dlp without extract_flat (full metadata).

    Used to resolve real SoundCloud track titles when flat extraction only
    returned the URL slug.
    """
    ydl_opts = {
        'quiet': True,
        'skip_download': True,
        'extractor_retries': 3,
        'sleep_interval_requests': 0.5,
    }
    if cookies_from_browser:
        ydl_opts['cookiesfrombrowser'] = (cookies_from_browser,)
    if cookie_file:
        ydl_opts['cookies'] = cookie_file
    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        return ydl.extract_info(url, download=False)


def _url_slug(url):
    """Extract the last path component from a URL as a potential slug."""
    if not url:
        return ''
    path = urlparse(url).path
    return path.rstrip('/').split('/')[-1]


def _title_looks_like_url_slug(title, url):
    """Check if title appears to be a URL slug rather than a real track title.

    yt-dlp's flat extraction for SoundCloud sometimes returns the URL's last
    path component (e.g. "charizard" from .../shamanabeats/charizard) as the
    title instead of the actual track title.
    """
    if not title or not url:
        return False
    slug = _url_slug(url)
    if not slug:
        return False
    title_norm = title.lower().replace('-', ' ').replace('_', ' ').strip()
    slug_norm = slug.lower().replace('-', ' ').replace('_', ' ').strip()
    return title_norm == slug_norm and title_norm != ''


def list_user_sets(profile_url_or_username, cookies_from_browser=None, cookie_file=None):
    """Return list of dicts for each set: {'name', 'url', 'track_count'}."""
    # Normalize to URL
    if not profile_url_or_username.startswith('http'):
        profile_url_or_username = f'https://soundcloud.com/{profile_url_or_username}/sets'
    try:
        info = _extract_info(profile_url_or_username, cookies_from_browser, cookie_file)
    except Exception as e:
        print(f"warning: failed to fetch sets for user {profile_url_or_username}: {e}")
        return []
    if not info or 'entries' not in info:
        return []
    sets = []
    for entry in info.get('entries', []):
        try:
            sets.append({
                'name': entry.get('title', ''),
                'url': entry.get('url', ''),
                'track_count': entry.get('track_count', 0) or entry.get('playlist_count', 0),
            })
        except Exception as e:
            # Log the error and skip this set
            print(f"warning: failed to process set for user {profile_url_or_username}: {e}")
            continue
    return sets


def list_user_likes(profile_url_or_username, cookies_from_browser=None, cookie_file=None):
    """Return list of dicts for each liked track: analogous to a set of one track."""
    # Normalize the profile URL
    profile_url = _normalize_profile_url(profile_url_or_username)

    # Fetch user info
    info = _fetch_user_info(profile_url, cookies_from_browser, cookie_file)
    if not info:
        return []

    # Process entries
    likes = []
    for entry in info.get('entries', []):
        like = _process_like_entry(entry, profile_url_or_username, cookies_from_browser, cookie_file)
        if like:
            likes.append(like)
    return likes


def _normalize_profile_url(profile_url_or_username):
    """Normalize profile URL or username to a full likes URL.

    Args:
        profile_url_or_username: Either a full URL or just a username

    Returns:
        Normalized full URL for the user's likes page
    """
    if not profile_url_or_username.startswith('http'):
        return f'https://soundcloud.com/{profile_url_or_username}/likes'
    return profile_url_or_username


def _fetch_user_info(profile_url, cookies_from_browser=None, cookie_file=None):
    """Fetch user info from SoundCloud API.

    Args:
        profile_url: Normalized profile URL
        cookies_from_browser: Browser to get cookies from
        cookie_file: Path to Netscape-format cookies file

    Returns:
        Info dictionary or None if failed
    """
    try:
        info = _extract_info(profile_url, cookies_from_browser, cookie_file)
    except Exception as e:
        print(f"warning: failed to fetch likes for user {profile_url}: {e}")
        return None

    if not info or 'entries' not in info:
        return None
    return info


def _process_like_entry(entry, profile_url_or_username, cookies_from_browser=None, cookie_file=None):
    """Process a single like entry and return a formatted like dictionary.

    Args:
        entry: Entry dictionary from yt-dlp extraction
        profile_url_or_username: Original profile URL or username for error messages
        cookies_from_browser: Browser to get cookies from
        cookie_file: Path to Netscape-format cookies file

    Returns:
        Formatted like dictionary or None if processing failed
    """
    try:
        # Extract basic info
        name = entry.get('title', '')
        uploader = entry.get('uploader', '')
        url = entry.get('url', '')

        # Duration from flat extraction, if available
        duration_ms = 0
        dur = entry.get('duration')
        if dur:
            try:
                duration_ms = int(float(dur)) * 1000
            except (TypeError, ValueError):
                duration_ms = 0

        # Apply fallback extraction from URL
        name, uploader = _apply_url_fallback(name, uploader, url)

        # Fetch metadata for API URLs if needed
        name, uploader, meta_duration_ms = _fetch_metadata_if_needed(name, uploader, url, cookies_from_browser, cookie_file)
        if not duration_ms and meta_duration_ms:
            duration_ms = meta_duration_ms

        # Get artist name
        artist_name = _get_artist_name(entry.get('artist', ''), uploader)

        return {
            'name': name,
            'uploader': artist_name,
            'url': url,
            'track_count': 1,  # each like is a single track
            'duration_ms': duration_ms,
        }
    except Exception as e:
        # Log the error and skip this track
        print(f"warning: failed to process like for user {profile_url_or_username}: {e}")
        return None


def _apply_url_fallback(name, uploader, url):
    """Apply fallback extraction from URL if needed.

    Args:
        name: Current track name
        uploader: Current uploader
        url: Track URL

    Returns:
        Tuple of (updated_name, updated_uploader)
    """
    if url:
        fallback_artist, fallback_title = _extract_artist_title_from_url(url)
        if not name and fallback_title:
            name = fallback_title
        if not uploader and fallback_artist:
            uploader = fallback_artist
    return name, uploader


def _fetch_metadata_if_needed(name, uploader, url, cookies_from_browser=None, cookie_file=None):
    """Fetch metadata for SoundCloud URLs if needed.

    When yt-dlp's flat extraction returns a URL slug as the title (or no title
    or uploader at all), do a full extraction to get the real track title and
    uploader. Applies to both regular SoundCloud URLs and API-v2 track URLs.
    Errors are caught and swallowed so a bad track doesn't fail the whole set.

    Returns (name, uploader, duration_ms) where duration_ms is the track
    duration in milliseconds from full metadata, or 0 if unavailable.
    """
    duration_ms = 0
    if url and 'soundcloud.com' in url:
        title_is_slug = _title_looks_like_url_slug(name, url)
        if not name or not uploader or title_is_slug:
            try:
                meta = _extract_info_full(url, cookies_from_browser, cookie_file)
            except Exception:
                return name, uploader, duration_ms
            if meta:
                if not name or title_is_slug:
                    name = meta.get('title', '')
                if not uploader or title_is_slug:
                    uploader = meta.get('uploader', '')
                dur = meta.get('duration')
                if dur:
                    try:
                        duration_ms = int(float(dur)) * 1000
                    except (TypeError, ValueError):
                        duration_ms = 0
    return name, uploader, duration_ms


def _get_artist_name(artist_field, uploader):
    """Get artist name from available fields.

    Args:
        artist_field: Artist field from entry
        uploader: Uploader field from entry

    Returns:
        Artist name string
    """
    artist_name = artist_field
    if not artist_name and uploader:
        artist_name = _get_soundcloud_display_name(uploader)
    if not artist_name:
        artist_name = uploader
    return artist_name


def export_set(set_url, cookies_from_browser=None, cookie_file=None):
    """Export one set to track rows: each dict with 'title', 'uploader', 'track_url', 'position'."""
    # Extract and validate info
    info = _extract_and_validate_set_info(set_url, cookies_from_browser, cookie_file)
    if not info:
        return []

    # Change detection: if track count hasn't changed since last export,
    # reuse cached tracks instead of re-fetching every track's metadata.
    fingerprint = _set_fingerprint(info)
    cached = _cache_read(set_url, fingerprint)
    if cached is not None:
        print(f"  cached set (track count: {fingerprint[1]})")
        return cached

    # Process tracks
    tracks = []
    for i, entry in enumerate(info.get('entries', []), start=1):
        track = _process_set_entry(entry, i, set_url, cookies_from_browser, cookie_file)
        if track:
            tracks.append(track)

    _cache_write(set_url, fingerprint, tracks)
    return tracks


def _extract_and_validate_set_info(set_url, cookies_from_browser=None, cookie_file=None):
    """Extract and validate set info from SoundCloud API.

    Args:
        set_url: URL of the set to export
        cookies_from_browser: Browser to get cookies from
        cookie_file: Path to Netscape-format cookies file

    Returns:
        Info dictionary or None if failed/empty
    """
    try:
        info = _extract_info(set_url, cookies_from_browser, cookie_file)
    except Exception as e:
        print(f"warning: failed to fetch set info for {set_url}: {e}")
        return None
    if not info or 'entries' not in info:
        return None
    return info


def _process_set_entry(entry, position, set_url, cookies_from_browser=None, cookie_file=None):
    """Process a single set entry and return a formatted track dictionary.

    Args:
        entry: Entry dictionary from yt-dlp extraction
        position: Position/track number in the set
        set_url: Set URL for error messages
        cookies_from_browser: Browser to get cookies from
        cookie_file: Path to Netscape-format cookies file

    Returns:
        Formatted track dictionary or None if processing failed
    """
    try:
        # Extract basic info
        title = entry.get('title', '')
        uploader = entry.get('uploader', '')
        track_url = entry.get('url', '')

        # Duration from flat extraction, if available
        duration_ms = 0
        dur = entry.get('duration')
        if dur:
            try:
                duration_ms = int(float(dur)) * 1000
            except (TypeError, ValueError):
                duration_ms = 0

        # Apply fallback extraction from URL
        title, uploader = _apply_url_fallback(title, uploader, track_url)

        # Fetch metadata for API URLs if needed
        title, uploader, meta_duration_ms = _fetch_metadata_if_needed(title, uploader, track_url, cookies_from_browser, cookie_file)
        if not duration_ms and meta_duration_ms:
            duration_ms = meta_duration_ms

        # Get artist name
        artist_name = _get_artist_name(entry.get('artist', ''), uploader)

        return {
            'title': title,
            'uploader': artist_name,
            'track_url': track_url,
            'position': position,
            'duration_ms': duration_ms,
        }
    except Exception as e:
        # Log the error and skip this track
        print(f"warning: failed to process track in set {set_url}: {e}")
        return None


def _soundcloud_track_key(track):
    """Return a deduplication key for a SoundCloud track.
    Primary: track URL. Secondary: normalized title + normalized uploader.
    """
    track_url = track.get('track_url', '')
    if track_url:
        return ('url', track_url)
    # Fallback to normalized title + uploader
    title = normalize_key(track.get('title', ''))
    uploader = normalize_key(track.get('uploader', ''))
    return ('fallback', f'{title}|{uploader}')


def merge_and_deduplicate(track_lists):
    """Merge multiple lists of track dicts, deduplicating by _soundcloud_track_key.
    Returns list of unique tracks, preserving order of first appearance.
    """
    seen = set()
    unique_tracks = []
    for track_list in track_lists:
        for track in track_list:
            key = _soundcloud_track_key(track)
            if key not in seen:
                seen.add(key)
                unique_tracks.append(track)
    return unique_tracks


def export_specific_set(sp, set_identifier, export_dir, cookies_from_browser=None, cookie_file=None):
    """Export a specific set (url or identifier) to per-set csv/txt.
    Similar to export_specific_playlist in spotify_export.
    """
    print(f"exporting set: {set_identifier}")
    # For SoundCloud, we don't have an API client `sp`; we'll ignore it.
    # We'll treat set_identifier as a URL or a username/set name?
    # For simplicity, we assume set_identifier is a URL.
    set_url = set_identifier
    if not set_url.startswith('http'):
        # Assume it's a set name under the user? We'll need a username.
        # Since we don't have a username, we'll treat it as a URL directly.
        # This is a limitation; we'll need to improve later.
        set_url = f'https://soundcloud.com/{set_identifier}'
    try:
        info = _extract_info(set_url, cookies_from_browser, cookie_file)
    except Exception as e:
        print(f"warning: could not fetch set info for {set_identifier}: {e}, skipping")
        return []
    if not info:
        print(f"error: could not fetch set info for {set_identifier}")
        return []
    set_name = info.get('title', 'Unknown Set')
    print(f"found set: {set_name}")
    try:
        tracks = export_set(set_url, cookies_from_browser, cookie_file)
    except Exception as e:
        print(f"warning: could not export tracks for set {set_identifier}: {e}, skipping")
        return []
    print(f"found {len(tracks)} tracks")
    # Create safe filename
    safe_name = "".join(c for c in set_name if c.isalnum() or c in (' ', '-', '_')).rstrip()
    safe_name = safe_name.replace(' ', '_')

    # Create soundcloud subdirectory for service-specific organization
    soundcloud_dir = os.path.join(export_dir, 'soundcloud')
    os.makedirs(soundcloud_dir, exist_ok=True)

    # Write CSV and TXT files to the soundcloud subdirectory
    filename = f"set_{safe_name}.csv"
    _write_csv(tracks, filename, soundcloud_dir, fields=('title', 'uploader', 'track_url', 'position'))
    txt_filename = f"set_{safe_name}_urls.txt"
    txt_filepath = os.path.join(soundcloud_dir, txt_filename)
    with open(txt_filepath, 'w', encoding='utf-8') as f:
        for track in tracks:
            f.write(track.get('track_url', '') + '\n')
    print(f"exported {len(tracks)} track urls to {txt_filepath}")
    return tracks


def export_sets(sp, set_identifiers, export_dir, cookies_from_browser=None, cookie_file=None, include_likes=False):
    """Export a list of specific sets (urls or identifiers) -
    each to its own per-set csv/txt, then merge all their tracks into one deduped
    'soundcloud_manifest.csv' + urls txt.
    Also creates playlist-format files for use with playlists command."""
    seen = set()
    deduped = []
    for identifier in set_identifiers:
        if identifier not in seen:
            seen.add(identifier)
            deduped.append(identifier)

    print(f"exporting {len(deduped)} set(s)...")
    all_tracks = []
    # Data for playlist-format files: map set_id to list of tracks
    tracks_by_set = {}
    # Data for playlist-format files: map set_id to set name
    set_names = {}

    for identifier in deduped:
        try:
            # Get set info to retrieve the actual set name
            info = _extract_info(identifier, cookies_from_browser, cookie_file)
            set_name = info.get('title', 'Unknown Set') if info else 'Unknown Set'

            tracks = export_specific_set(sp, identifier, export_dir, cookies_from_browser, cookie_file)
            all_tracks.extend(tracks)
            tracks_by_set[identifier] = tracks
            set_names[identifier] = set_name
        except Exception as e:
            print(f"warning: could not process set {identifier}: {e}, skipping")

    # Deduplicate across sets
    manifest_tracks = merge_and_deduplicate([all_tracks])
    print(f"created soundcloud manifest with {len(manifest_tracks)} unique tracks")

    # Create soundcloud subdirectory for service-specific organization
    soundcloud_dir = os.path.join(export_dir, 'soundcloud')
    os.makedirs(soundcloud_dir, exist_ok=True)

    # Write manifest files to the soundcloud subdirectory
    _write_csv(manifest_tracks, 'soundcloud_manifest.csv', soundcloud_dir,
               fields=('title', 'uploader', 'track_url', 'position'))
    _write_manifest_as_txt(manifest_tracks, soundcloud_dir, filename='soundcloud_manifest_urls.txt')

    # Create playlist-format files for playlists command
    create_playlist_format_files(tracks_by_set, export_dir, set_names)

    return manifest_tracks


def export_likes(sp, username, export_dir, cookies_from_browser=None, cookie_file=None):
    """Export soundcloud likes for a user to CSV and TXT files.
    """
    print(f"fetching soundcloud likes for user: {username}")

    # Get likes for the user
    likes = list_user_likes(username, cookies_from_browser, cookie_file)  # 'me' refers to the authenticated user
    if not likes:
        print("warning: no likes found for user")
        return []

    print(f"found {len(likes)} liked tracks")

    # Create soundcloud subdirectory for service-specific organization
    soundcloud_dir = os.path.join(export_dir, 'soundcloud')
    os.makedirs(soundcloud_dir, exist_ok=True)

    # Write likes to CSV file
    likes_csv_path = os.path.join(soundcloud_dir, 'likes.csv')
    try:
        with open(likes_csv_path + '.tmp', 'w', newline='', encoding='utf-8-sig') as f:
            writer = csv.DictWriter(f, fieldnames=['title', 'uploader', 'track_url'])
            writer.writeheader()
            for track in likes:
                writer.writerow({
                    'title': track.get('name', ''),
                    'uploader': track.get('uploader', ''),
                    'track_url': track.get('url', '')
                })
        os.replace(likes_csv_path + '.tmp', likes_csv_path)
        print(f"exported {len(likes)} likes to {likes_csv_path}")
    except Exception as e:
        print(f"warning: could not write {likes_csv_path}: {e}")
        return likes  # Still return the data even if file write failed

    # Also create URL manifest for download
    likes_txt_path = os.path.join(soundcloud_dir, 'likes_urls.txt')
    try:
        with open(likes_txt_path + '.tmp', 'w', encoding='utf-8') as f:
            for track in likes:
                url = track.get('url', '')
                if url:
                    f.write(url + '\n')
        os.replace(likes_txt_path + '.tmp', likes_txt_path)
        print(f"created url manifest: {likes_txt_path}")
    except Exception as e:
        print(f"warning: could not write {likes_txt_path}: {e}")

    return likes


def export_all_data(
    sp, username, export_dir, cookies_from_browser=None, cookie_file=None,
    include_likes=False, my_sets_only=True,
):
    """Export all sets (and optionally likes) for a user.
    Similar to export_all_data in spotify_export.
    """
    # For SoundCloud, we need a username to fetch sets/likes.
    # We'll use the provided cookies_from_browser or default to fetching for the authenticated user.
    # If we need to specify a particular user, we would need additional parameters.
    print(f"fetching all soundcloud sets for user: {username}")

    # Get all sets for the user
    sets = list_user_sets(username, cookies_from_browser, cookie_file)  # 'me' refers to the authenticated user
    if not sets:
        print("warning: no sets found for user")
        sets = []

    print(f"found {len(sets)} sets")

    # Extract set identifiers (URLs) for export
    set_identifiers = [s['url'] for s in sets if s.get('url')]

    # Export all sets and get the manifest tracks
    manifest_tracks = []
    if set_identifiers:
        manifest_tracks = export_sets(sp, set_identifiers, export_dir, cookies_from_browser, cookie_file, include_likes=False)
        print(f"created manifest from sets with {len(manifest_tracks)} unique tracks")

    # Optionally include likes
    if include_likes:
        print("fetching soundcloud likes...")
        likes = list_user_likes(username, cookies_from_browser, cookie_file)
        if likes:
            print(f"found {len(likes)} liked tracks")
            # Convert likes to the format expected by merge_and_deduplicate
            like_tracks = []
            for like in likes:
                like_tracks.append({
                    'title': like.get('name', ''),
                    'uploader': like.get('uploader', ''),
                    'track_url': like.get('url', '')
                })

            # Merge manifest tracks with likes
            if manifest_tracks:
                manifest_tracks = merge_and_deduplicate([manifest_tracks, like_tracks])
                print(f"created manifest with likes: {len(manifest_tracks)} unique tracks")
            else:
                manifest_tracks = like_tracks
                print(f"manifest consists only of likes: {len(manifest_tracks)} tracks")

    # If we have no tracks at all, return empty list
    if not manifest_tracks:
        print("warning: no tracks found to export")
        return []

    # Create soundcloud subdirectory for service-specific organization
    soundcloud_dir = os.path.join(export_dir, 'soundcloud')
    os.makedirs(soundcloud_dir, exist_ok=True)

    # Write manifest files to the soundcloud subdirectory
    _write_csv(manifest_tracks, 'soundcloud_manifest.csv', soundcloud_dir,
               fields=('title', 'uploader', 'track_url', 'position'))
    _write_manifest_as_txt(manifest_tracks, soundcloud_dir, filename='soundcloud_manifest_urls.txt')

    print(f"export complete! files saved in: {soundcloud_dir}")
    print("- soundcloud_manifest.csv: deduplicated master manifest")
    print("- soundcloud_manifest_urls.txt: soundcloud urls for download")

    return manifest_tracks


def _write_csv(rows, filename, export_dir, fields):
    """Write rows to CSV file in export_dir."""
    if not rows:
        # Still write header?
        pass
    os.makedirs(export_dir, exist_ok=True)
    path = os.path.join(export_dir, filename)
    # atomic write via temp
    tmp = path + '.tmp'
    try:
        with open(tmp, 'w', encoding='utf-8-sig', newline='') as f:
            import csv
            w = csv.DictWriter(f, fieldnames=fields, extrasaction='ignore')
            w.writeheader()
            w.writerows(rows)
        os.replace(tmp, path)
    except Exception as e:
        print(f"warning: could not write {path}: {e}")


def _write_manifest_as_txt(rows, export_dir, filename):
    """Write track URLs to a text file."""
    os.makedirs(export_dir, exist_ok=True)
    path = os.path.join(export_dir, filename)
    tmp = path + '.tmp'
    try:
        with open(tmp, 'w', encoding='utf-8') as f:
            for row in rows:
                f.write(row.get('track_url', '') + '\n')
        os.replace(tmp, path)
    except Exception as e:
        print(f"warning: could not write {path}: {e}")


def _convert_to_playlist_track(track, playlist_id, playlist_name, track_number=None):
    """Convert a SoundCloud track dict to the format expected by playlists.build.

    Args:
        track: dict with 'title', 'uploader', 'track_url' keys
        playlist_id: identifier for the playlist/set
        playlist_name: human-readable name of the playlist/set
        track_number: position in playlist (optional, defaults to None)

    Returns:
        dict with keys matching PLAYLIST_TRACKS_FIELDS
    """
    if track_number is None:
        track_number = 0

    track_url = track.get('track_url', '')
    canonical_url = link_key(track_url) if track_url else ''
    return {
        'playlist_id': link_key(playlist_id) if playlist_id else '',
        'playlist_name': playlist_name,
        'track_id': hashlib.sha256(canonical_url.encode()).hexdigest()[:16] if canonical_url else '',
        'track_name': track.get('title', ''),
        'artist_names': track.get('uploader', ''),
        'album_name': '',  # Not typically available for SoundCloud
        'duration_ms': track.get('duration_ms') or 0,  # from yt-dlp metadata when available
        'explicit': False,
        'popularity': 0,  # Unknown
        'added_at': '',  # Unknown
        'added_by': '',  # Unknown
        'spotify_url': track.get('track_url', ''),  # Using SoundCloud URL as placeholder
        'track_number': track_number,
        'disc_number': 0,
        'is_local': False,
    }


def _convert_to_playlist_meta(playlist_id, playlist_name, description='',
                             owner='', owner_id='', public=True,
                             track_count=0, playlist_url=''):
    """Convert SoundCloud set data to the format expected by playlists.build for playlists.csv.

    Returns:
        dict with keys matching PLAYLIST_META_FIELDS
    """
    return {
        'id': link_key(playlist_id) if playlist_id else '',
        'name': playlist_name,
        'description': description,
        'owner': owner,
        'owner_id': owner_id,
        'public': public,
        'track_count': track_count,
        'playlist_url': playlist_url,
    }


def create_playlist_format_files(tracks_by_set, export_dir, set_names=None):
    """Create playlist-format files (playlists.csv and playlist_tracks.csv) for use with playlists command.

    Args:
        tracks_by_set: dict mapping set_id to list of tracks in that set
        export_dir: base export directory where soundcloud/ subdirectory will be created
        set_names: dict mapping set_id to set name (optional)
    """
    # Data for playlist-format files
    playlist_meta_rows = []  # For playlists.csv
    playlist_track_rows = []  # For playlist_tracks.csv

    # Use provided set_names or fallback to set_id
    set_names = set_names or {}

    for set_id, tracks in tracks_by_set.items():
        # Use actual set name if available, otherwise fall back to set_id
        playlist_name = set_names.get(set_id, set_id)

        # Canonicalize the set id: drop tracking query/fragment (?si=, ?utm_=...)
        # so the same set always maps to the same playlist identity across
        # processes and shares.
        canonical_set_id = link_key(set_id) if set_id else set_id

        # Add to playlist metadata
        playlist_meta_rows.append(_convert_to_playlist_meta(
            playlist_id=canonical_set_id,
            playlist_name=playlist_name,
            track_count=len(tracks)
        ))

        # Add tracks to playlist track rows
        for i, track in enumerate(tracks):
            playlist_track_rows.append(_convert_to_playlist_track(
                track=track,
                playlist_id=canonical_set_id,
                playlist_name=playlist_name,
                track_number=i+1
            ))

    # Create playlist-format files for playlists command
    soundcloud_dir = os.path.join(export_dir, 'soundcloud')
    os.makedirs(soundcloud_dir, exist_ok=True)

    if playlist_meta_rows:
        _write_csv(playlist_meta_rows, 'playlists.csv', soundcloud_dir,
                   fields=('id', 'name', 'description', 'owner', 'owner_id', 'public', 'track_count', 'playlist_url'))

    if playlist_track_rows:
        _write_csv(playlist_track_rows, 'playlist_tracks.csv', soundcloud_dir,
                   fields=('playlist_id', 'playlist_name', 'track_id', 'track_name', 'artist_names', 'album_name',
                           'duration_ms', 'explicit', 'popularity', 'added_at', 'added_by', 'spotify_url',
                           'track_number', 'disc_number', 'is_local'))
