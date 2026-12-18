"""Tests for download.soundcloud_export - TEST_PLANS.md
'download/soundcloud_export.py' section. Written against the actual
current source.

No real yt-dlp calls are made - fake implementations are used instead.
"""
import csv
from unittest import mock


from download.soundcloud.soundcloud_export import (
    export_set,
    export_specific_set,
    export_sets,
    list_user_likes,
    list_user_sets,
    merge_and_deduplicate,
    _soundcloud_track_key,
    _fetch_metadata_if_needed,
    _title_looks_like_url_slug,
    _convert_to_playlist_meta,
    _convert_to_playlist_track,
    create_playlist_format_files,
)


class TestSoundcloudTrackKey:
    def test_track_key_uses_url_when_available(self):
        track = {
            'track_url': 'https://soundcloud.com/artist/track',
            'title': 'Track Title',
            'uploader': 'Artist Name'
        }
        key = _soundcloud_track_key(track)
        assert key == ('url', 'https://soundcloud.com/artist/track')

    def test_track_key_falls_back_to_title_uploader(self):
        track = {
            'track_url': '',  # No URL
            'title': 'Track Title',
            'uploader': 'Artist Name'
        }
        key = _soundcloud_track_key(track)
        assert key == ('fallback', 'tracktitle|artistname')

    def test_track_key_handles_empty_values(self):
        track = {
            'track_url': '',
            'title': '',
            'uploader': ''
        }
        key = _soundcloud_track_key(track)
        assert key == ('fallback', '|')  # Two empty strings normalized to empty, separated by |


class TestMergeAndDeduplicate:
    def test_merges_and_deduplicates_by_track_key(self):
        track1 = {'track_url': 'url1', 'title': 'Track 1', 'uploader': 'Artist A'}
        track2 = {'track_url': 'url2', 'title': 'Track 2', 'uploader': 'Artist B'}  # Different URL
        track3 = {'track_url': 'url1', 'title': 'Track 1', 'uploader': 'Artist A'}  # Duplicate of track1
        track4 = {'track_url': '', 'title': 'Track 3', 'uploader': 'Artist C'}  # No URL, fallback key

        result = merge_and_deduplicate([[track1, track2], [track3, track4]])

        # Should have 3 unique tracks: track1, track2, track4 (track3 is duplicate of track1)
        assert len(result) == 3
        track_urls = {t.get('track_url', '') for t in result}
        assert track_urls == {'url1', 'url2', ''}

    def test_preserves_order_of_first_appearance(self):
        track_a = {'track_url': 'url-a', 'title': 'Track A', 'uploader': 'Artist A'}
        track_b = {'track_url': 'url-b', 'title': 'Track B', 'uploader': 'Artist B'}
        track_a_duplicate = {'track_url': 'url-a', 'title': 'Track A', 'uploader': 'Artist A'}  # Duplicate

        result = merge_and_deduplicate([[track_a, track_b], [track_a_duplicate, track_b]])

        # Should be [track_a, track_b] - preserving first appearance order
        assert len(result) == 2
        assert result[0]['track_url'] == 'url-a'
        assert result[1]['track_url'] == 'url-b'


class TestListUserSets:
    def test_extracts_sets_from_yt_dlp_info(self):
        # Mock the _extract_info function to return test data
        with mock.patch('download.soundcloud.soundcloud_export._extract_info') as mock_extract:
            mock_extract.return_value = {
                'entries': [
                    {
                        'title': 'My Favorite Set',
                        'url': 'https://soundcloud.com/user/sets/favorite',
                        'track_count': 10
                    },
                    {
                        'title': 'Chill Vibes',
                        'url': 'https://soundcloud.com/user/sets/chill',
                        'track_count': 5
                    }
                ]
            }

            result = list_user_sets('https://soundcloud.com/user')
            assert len(result) == 2
            assert result[0]['name'] == 'My Favorite Set'
            assert result[0]['url'] == 'https://soundcloud.com/user/sets/favorite'
            assert result[0]['track_count'] == 10
            assert result[1]['name'] == 'Chill Vibes'
            assert result[1]['url'] == 'https://soundcloud.com/user/sets/chill'
            assert result[1]['track_count'] == 5

    def test_handles_username_input(self):
        with mock.patch('download.soundcloud.soundcloud_export._extract_info') as mock_extract:
            mock_extract.return_value = {
                'entries': [
                    {
                        'title': 'My Set',
                        'url': 'https://soundcloud.com/me/sets/myset',
                        'track_count': 3
                    }
                ]
            }

            result = list_user_sets('me')  # Username without https://
            assert len(result) == 1
            assert result[0]['name'] == 'My Set'
            # Should have normalized to full URL
            assert result[0]['url'] == 'https://soundcloud.com/me/sets/myset'


class TestListUserLikes:
    def test_extracts_likes_from_yt_dlp_info(self):
        with mock.patch('download.soundcloud.soundcloud_export._extract_info') as mock_extract:
            mock_extract.return_value = {
                'entries': [
                    {
                        'title': 'Liked Track 1',
                        'url': 'https://soundcloud.com/artist/track1'
                    },
                    {
                        'title': 'Liked Track 2',
                        'url': 'https://soundcloud.com/artist/track2'
                    }
                ]
            }

            result = list_user_likes('https://soundcloud.com/user')
            assert len(result) == 2
            assert result[0]['name'] == 'Liked Track 1'
            assert result[0]['url'] == 'https://soundcloud.com/artist/track1'
            assert result[0]['track_count'] == 1  # Each like counts as 1 track
            assert result[1]['name'] == 'Liked Track 2'
            assert result[1]['url'] == 'https://soundcloud.com/artist/track2'
            assert result[1]['track_count'] == 1

    def test_returns_empty_list_when_no_entries(self):
        with mock.patch('download.soundcloud.soundcloud_export._extract_info') as mock_extract:
            mock_extract.return_value = {'entries': []}  # Empty entries list

            result = list_user_likes('https://soundcloud.com/user')
            assert result == []


class TestExportSet:
    def test_exports_set_to_track_dicts(self):
        with mock.patch('download.soundcloud.soundcloud_export._extract_info') as mock_extract:
            mock_extract.return_value = {
                'entries': [
                    {
                        'title': 'First Track',
                        'uploader': 'Artist One',
                        'url': 'https://soundcloud.com/artist/track1'
                    },
                    {
                        'title': 'Second Track',
                        'uploader': 'Artist Two',
                        'url': 'https://soundcloud.com/artist/track2'
                    }
                ]
            }

            result = export_set('https://soundcloud.com/artist/set')
            assert len(result) == 2
            assert result[0]['title'] == 'First Track'
            assert result[0]['uploader'] == 'Artist One'
            assert result[0]['track_url'] == 'https://soundcloud.com/artist/track1'
            assert result[0]['position'] == 1
            assert result[1]['title'] == 'Second Track'
            assert result[1]['uploader'] == 'Artist Two'
            assert result[1]['track_url'] == 'https://soundcloud.com/artist/track2'
            assert result[1]['position'] == 2

    def test_returns_empty_list_on_extract_failure(self):
        with mock.patch('download.soundcloud.soundcloud_export._extract_info') as mock_extract:
            mock_extract.return_value = None  # Extraction failed

            result = export_set('https://soundcloud.com/artist/badset')
            assert result == []


class TestExportSpecificSet:
    def test_calls_export_set_and_writes_files(self, tmp_path):
        with mock.patch('download.soundcloud.soundcloud_export._extract_info') as mock_extract, \
             mock.patch('download.soundcloud.soundcloud_export.export_set') as mock_export_set:
            # Mock the set info extraction
            mock_extract.return_value = {
                'title': 'Test Set',  # This will be used to generate the filename
                'entries': []  # We don't need entries since we're mocking export_set directly
            }

            mock_export_set.return_value = [
                {'title': 'Track 1', 'uploader': 'Artist', 'track_url': 'https://soundcloud.com/artist/track1', 'position': 1}
            ]

            result = export_specific_set(
                sp=None,  # Not used for SoundCloud
                set_identifier='https://soundcloud.com/artist/set',
                export_dir=str(tmp_path)
            )

            # Should return the tracks
            assert len(result) == 1
            assert result[0]['title'] == 'Track 1'

            # Should have created the CSV and TXT files in the soundcloud subdirectory
            csv_file = tmp_path / 'soundcloud' / 'set_Test_Set.csv'  # Filename is derived from set name
            txt_file = tmp_path / 'soundcloud' / 'set_Test_Set_urls.txt'
            assert csv_file.exists()
            assert txt_file.exists()

            # Check CSV contents - read and parse it
            with open(csv_file, 'r', encoding='utf-8-sig') as f:  # Note: utf-8-sig to handle BOM
                reader = csv.DictReader(f)
                rows = list(reader)
                assert len(rows) == 1
                assert rows[0]['title'] == 'Track 1'
                assert rows[0]['uploader'] == 'Artist'
                assert rows[0]['track_url'] == 'https://soundcloud.com/artist/track1'
                assert rows[0]['position'] == '1'

            # Check TXT contents
            assert txt_file.read_text(encoding='utf-8').strip() == 'https://soundcloud.com/artist/track1'


class TestExportSets:
    def test_exports_multiple_sets_and_creates_manifest(self, tmp_path):
        with mock.patch('download.soundcloud.soundcloud_export.export_specific_set') as mock_export_specific, \
             mock.patch('download.soundcloud.soundcloud_export._extract_info') as mock_extract_info:
            # Mock return values for two different sets
            mock_export_specific.side_effect = [
                [  # First set
                    {
                        'title': 'Track A',
                        'uploader': 'Artist A',
                        'track_url': 'https://soundcloud.com/artist/tracka',
                        'position': 1
                    }
                ],
                [  # Second set
                    {
                        'title': 'Track B',
                        'uploader': 'Artist B',
                        'track_url': 'https://soundcloud.com/artist/trackb',
                        'position': 1
                    },
                    {
                        'title': 'Track A',
                        'uploader': 'Artist A',
                        'track_url': 'https://soundcloud.com/artist/tracka',
                        'position': 2
                    }  # Duplicate track
                ]
            ]

            # Mock the _extract_info function to return set names
            def mock_extract_info_side_effect(url, cookies_from_browser=None, cookie_file=None):
                if 'set1' in url:
                    return {'title': 'Set One'}
                elif 'set2' in url:
                    return {'title': 'Set Two'}
                return {'title': 'Unknown Set'}

            mock_extract_info.side_effect = mock_extract_info_side_effect

            result = export_sets(
                sp=None,
                set_identifiers=['https://soundcloud.com/artist/set1', 'https://soundcloud.com/artist/set2'],
                export_dir=str(tmp_path)
            )

            # Should return deduplicated tracks (Track A should appear only once)
            assert len(result) == 2
            track_urls = {t['track_url'] for t in result}
            assert track_urls == {
                'https://soundcloud.com/artist/tracka',
                'https://soundcloud.com/artist/trackb'
            }

            # Should have created manifest files in the soundcloud subdirectory
            manifest_csv = tmp_path / 'soundcloud' / 'soundcloud_manifest.csv'
            manifest_txt = tmp_path / 'soundcloud' / 'soundcloud_manifest_urls.txt'
            assert manifest_csv.exists()
            assert manifest_txt.exists()

            # Check manifest CSV has 2 unique tracks
            with open(manifest_csv, 'r', encoding='utf-8') as f:
                reader = csv.DictReader(f)
                rows = list(reader)
                assert len(rows) == 2
                manifest_urls = {r['track_url'] for r in rows}
                assert manifest_urls == {
                    'https://soundcloud.com/artist/tracka',
                    'https://soundcloud.com/artist/trackb'
                }

            # Check manifest TXT has 2 URLs
            manifest_txt_lines = manifest_txt.read_text(encoding='utf-8').strip().split('\n')
            assert len(manifest_txt_lines) == 2
            assert set(manifest_txt_lines) == {
                'https://soundcloud.com/artist/tracka',
                'https://soundcloud.com/artist/trackb'
            }


# --- URL slug detection -----------------------------------------------------------

class TestTitleLooksLikeUrlSlug:
    def test_url_slug_matches_title(self):
        assert _title_looks_like_url_slug(
            'charizard',
            'https://soundcloud.com/shamanabeats/charizard'
        ) is True

    def test_real_title_does_not_match_slug(self):
        assert _title_looks_like_url_slug(
            'Lost My First Edition Holographic Charizard',
            'https://soundcloud.com/shamanabeats/charizard'
        ) is False

    def test_empty_title_returns_false(self):
        assert _title_looks_like_url_slug(
            '',
            'https://soundcloud.com/shamanabeats/charizard'
        ) is False

    def test_empty_url_returns_false(self):
        assert _title_looks_like_url_slug(
            'charizard',
            ''
        ) is False

    def test_non_soundcloud_url_returns_false(self):
        assert _title_looks_like_url_slug(
            'track',
            'https://youtube.com/watch?v=abc123'
        ) is False


# --- _fetch_metadata_if_needed ---------------------------------------------------

class TestFetchMetadataIfNeeded:
    def test_fetches_full_metadata_when_title_is_slug(self):
        with mock.patch('download.soundcloud.soundcloud_export._extract_info_full') as mock_full:
            mock_full.return_value = {
                'title': 'Lost My First Edition Holographic Charizard',
                'uploader': 'shamana',
                'duration': 245,
            }
            name, uploader, duration_ms = _fetch_metadata_if_needed(
                'charizard', '',
                'https://soundcloud.com/shamanabeats/charizard',
                None, None
            )
            mock_full.assert_called_once_with(
                'https://soundcloud.com/shamanabeats/charizard', None, None
            )
            assert name == 'Lost My First Edition Holographic Charizard'
            assert uploader == 'shamana'
            assert duration_ms == 245000

    def test_does_not_fetch_when_title_is_already_good(self):
        with mock.patch('download.soundcloud.soundcloud_export._extract_info_full') as mock_full:
            name, uploader, duration_ms = _fetch_metadata_if_needed(
                'Real Track Title', 'Real Artist',
                'https://soundcloud.com/artist/track',
                None
            )
            mock_full.assert_not_called()
            assert name == 'Real Track Title'
            assert uploader == 'Real Artist'
            assert duration_ms == 0

    def test_fetches_when_uploader_missing(self):
        with mock.patch('download.soundcloud.soundcloud_export._extract_info_full') as mock_full:
            mock_full.return_value = {
                'title': 'Real Track Title',
                'uploader': 'Real Artist',
                'duration': 180,
            }
            name, uploader, duration_ms = _fetch_metadata_if_needed(
                'Real Track Title', '',
                'https://soundcloud.com/artist/track',
                None
            )
            mock_full.assert_called_once()
            assert uploader == 'Real Artist'
            assert duration_ms == 180000

    def test_handles_api_v2_urls(self):
        with mock.patch('download.soundcloud.soundcloud_export._extract_info_full') as mock_full:
            mock_full.return_value = {
                'title': 'API Track Title',
                'uploader': 'API Artist',
                'duration': 300,
            }
            name, uploader, duration_ms = _fetch_metadata_if_needed(
                '', '',
                'https://api-v2.soundcloud.com/tracks/12345678',
                None
            )
            mock_full.assert_called_once()
            assert name == 'API Track Title'
            assert uploader == 'API Artist'
            assert duration_ms == 300000

    def test_ignores_non_soundcloud_urls(self):
        with mock.patch('download.soundcloud.soundcloud_export._extract_info_full') as mock_full:
            name, uploader, duration_ms = _fetch_metadata_if_needed(
                'Some Track', 'Some Artist',
                'https://youtube.com/watch?v=abc',
                None
            )
            mock_full.assert_not_called()
            assert name == 'Some Track'
            assert uploader == 'Some Artist'
            assert duration_ms == 0


# --- _convert_to_playlist_meta ---------------------------------------------

class TestConvertToPlaylistMeta:
    def test_canonicalizes_playlist_id_dropping_tracking_params(self):
        """A share URL with ?si= / ?utm_= params must be stripped to a stable
        identity so the same set always maps to the same playlist id."""
        meta = _convert_to_playlist_meta(
            playlist_id='https://soundcloud.com/artist/set?si=abc123&utm_source=share',
            playlist_name='My Set',
        )
        assert meta['id'] == 'https://soundcloud.com/artist/set'

    def test_canonicalizes_playlist_id_dropping_fragment(self):
        meta = _convert_to_playlist_meta(
            playlist_id='https://soundcloud.com/artist/set#section',
            playlist_name='My Set',
        )
        assert meta['id'] == 'https://soundcloud.com/artist/set'

    def test_empty_playlist_id_stays_empty(self):
        meta = _convert_to_playlist_meta(
            playlist_id='',
            playlist_name='My Set',
        )
        assert meta['id'] == ''


# --- _convert_to_playlist_track --------------------------------------------

class TestConvertToPlaylistTrack:
    def test_canonicalizes_playlist_id_dropping_tracking_params(self):
        track = {'title': 'Song', 'uploader': 'Artist', 'track_url': 'https://soundcloud.com/artist/track'}
        result = _convert_to_playlist_track(
            track=track,
            playlist_id='https://soundcloud.com/artist/set?si=abc123',
            playlist_name='My Set',
        )
        assert result['playlist_id'] == 'https://soundcloud.com/artist/set'

    def test_track_id_is_deterministic_across_calls(self):
        """track_id must not depend on Python's per-process hash randomization.
        The same track URL must always produce the same track_id."""
        track = {'title': 'Song', 'uploader': 'Artist', 'track_url': 'https://soundcloud.com/artist/track'}
        result1 = _convert_to_playlist_track(
            track=track, playlist_id='https://soundcloud.com/artist/set',
            playlist_name='My Set', track_number=1,
        )
        result2 = _convert_to_playlist_track(
            track=track, playlist_id='https://soundcloud.com/artist/set',
            playlist_name='My Set', track_number=1,
        )
        assert result1['track_id'] == result2['track_id']

    def test_track_id_differs_for_different_urls(self):
        track_a = {'title': 'A', 'uploader': 'Artist', 'track_url': 'https://soundcloud.com/artist/track-a'}
        track_b = {'title': 'B', 'uploader': 'Artist', 'track_url': 'https://soundcloud.com/artist/track-b'}
        result_a = _convert_to_playlist_track(
            track=track_a, playlist_id='set', playlist_name='My Set', track_number=1,
        )
        result_b = _convert_to_playlist_track(
            track=track_b, playlist_id='set', playlist_name='My Set', track_number=1,
        )
        assert result_a['track_id'] != result_b['track_id']

    def test_track_id_canonicalizes_track_url(self):
        """A track URL with tracking params produces the same track_id as the
        canonical URL (params stripped)."""
        track_plain = {'title': 'Song', 'uploader': 'Artist', 'track_url': 'https://soundcloud.com/artist/track'}
        track_params = {'title': 'Song', 'uploader': 'Artist', 'track_url': 'https://soundcloud.com/artist/track?si=xyz'}
        result_plain = _convert_to_playlist_track(
            track=track_plain, playlist_id='set', playlist_name='My Set', track_number=1,
        )
        result_params = _convert_to_playlist_track(
            track=track_params, playlist_id='set', playlist_name='My Set', track_number=1,
        )
        assert result_plain['track_id'] == result_params['track_id']

    def test_empty_track_url_produces_empty_track_id(self):
        track = {'title': 'Song', 'uploader': 'Artist', 'track_url': ''}
        result = _convert_to_playlist_track(
            track=track, playlist_id='set', playlist_name='My Set', track_number=1,
        )
        assert result['track_id'] == ''


# --- create_playlist_format_files ------------------------------------------

class TestCreatePlaylistFormatFiles:
    def test_set_id_canonicalized_in_playlist_meta(self, tmp_path):
        """create_playlist_format_files must write the canonical (tracking-free)
        set id into playlists.csv so the same set always has the same identity."""
        tracks_by_set = {
            'https://soundcloud.com/artist/set?si=abc123': [
                {'title': 'Track 1', 'uploader': 'Artist', 'track_url': 'https://soundcloud.com/artist/track1', 'position': 1},
            ]
        }
        set_names = {'https://soundcloud.com/artist/set?si=abc123': 'My Set'}

        create_playlist_format_files(tracks_by_set, str(tmp_path), set_names)

        csv_path = tmp_path / 'soundcloud' / 'playlists.csv'
        text = csv_path.read_text(encoding='utf-8-sig')
        assert 'https://soundcloud.com/artist/set' in text
        assert 'si=' not in text

    def test_set_id_canonicalized_in_playlist_tracks(self, tmp_path):
        """playlist_id column in playlist_tracks.csv must be canonical
        (tracking-free), even when no set name is provided."""
        tracks_by_set = {
            'https://soundcloud.com/artist/set?si=abc123': [
                {'title': 'Track 1', 'uploader': 'Artist', 'track_url': 'https://soundcloud.com/artist/track1', 'position': 1},
            ]
        }
        create_playlist_format_files(tracks_by_set, str(tmp_path))

        csv_path = tmp_path / 'soundcloud' / 'playlist_tracks.csv'
        lines = csv_path.read_text(encoding='utf-8-sig').strip().splitlines()
        # First row after header: playlist_id,playlist_name,...
        first_row = lines[1]
        playlist_id = first_row.split(',')[0]
        assert playlist_id == 'https://soundcloud.com/artist/set'

    def test_track_ids_are_deterministic_across_runs(self, tmp_path):
        """Two separate calls with the same tracks must produce identical
        track_ids (not per-process hash randomization)."""
        tracks_by_set = {
            'https://soundcloud.com/artist/set': [
                {'title': 'Track 1', 'uploader': 'Artist', 'track_url': 'https://soundcloud.com/artist/track1', 'position': 1},
                {'title': 'Track 2', 'uploader': 'Artist', 'track_url': 'https://soundcloud.com/artist/track2', 'position': 2},
            ]
        }
        create_playlist_format_files(tracks_by_set, str(tmp_path / 'run1'))
        create_playlist_format_files(tracks_by_set, str(tmp_path / 'run2'))

        run1 = (tmp_path / 'run1' / 'soundcloud' / 'playlist_tracks.csv').read_text(encoding='utf-8-sig')
        run2 = (tmp_path / 'run2' / 'soundcloud' / 'playlist_tracks.csv').read_text(encoding='utf-8-sig')
        assert run1 == run2
