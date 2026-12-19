"""Tests for playlists.build - TEST_PLANS.md 'playlists/build.py' section.

Written against the actual current source. playlists.build imports its
heavy dependencies (lib.catalog.indexer/matcher, lib.m3u, lib.spotify_auth,
download.spotify_api/spotify_export) directly by name, and every one of
those already has (or will have) its own real coverage elsewhere - so
build_playlists()'s own orchestration tests below fake all of them at the
playlists.build module level, the same isolation boundary used for
organize.beets_import's subprocess/preimport fakes. Only build.py's own
logic (scope selection, grouping, the rescrape-patches-only-named-rows
path, unmatched aggregation, the apply/covers gating) is under test here.
"""
import os

import pytest

import playlists.build as build_module
from playlists.build import (
    _csv_escape,
    _group_tracks_by_playlist,
    _read_csv,
    _scope_rescrape,
    _select_playlists,
    _write_csv,
    _write_unmatched,
    build_playlists,
    plan_playlist,
)


PLAYLISTS_HEADER = "id,name,description,owner,owner_id,public,track_count,playlist_url,snapshot_id\n"


# --- _select_playlists -------------------------------------------------

class TestSelectPlaylistsDefaultScope:
    def test_default_scope_matches_by_id_not_display_name(self, tmp_path, monkeypatch):
        """Regression test for a historical bug (TEST_PLANS.md §4 /
        PACKAGE_OVERVIEW.md): the default "mine" scope used to compare
        'owner' (a display name) directly against SPOTIFY_USER_ID (a real
        user id), so a playlist genuinely owned by the authenticated user
        (display name 'Jordan Smith', id '1137489201') never matched its
        own id. Fixed by adding a dedicated 'owner_id' column
        (see PLAYLIST_META_FIELDS / _scope_rescrape() in build.py) that
        _select_playlists() filters on instead of 'owner' - no longer
        xfail."""
        monkeypatch.setenv("SPOTIFY_USER_ID", "1137489201")

        playlists_csv = tmp_path / "playlists.csv"
        playlists_csv.write_text(
            PLAYLISTS_HEADER + "PID1,My Playlist,,Jordan Smith,1137489201,True,3,url1\n",
            encoding="utf-8",
        )

        selected = _select_playlists(str(playlists_csv), names=[], all_playlists=False)

        assert {row["id"] for row in selected} == {"PID1"}

    def test_default_scope_excludes_playlists_owned_by_someone_else(self, tmp_path, monkeypatch):
        """Same fixture shape as above, but with a second playlist whose
        display name happens to collide with nothing but whose owner_id
        genuinely isn't the authenticated user - makes sure the fix
        filters *by id*, not just "matches everything now"."""
        monkeypatch.setenv("SPOTIFY_USER_ID", "1137489201")

        playlists_csv = tmp_path / "playlists.csv"
        playlists_csv.write_text(
            PLAYLISTS_HEADER
            + "PID1,Mine,,Jordan Smith,1137489201,True,3,url1\n"
            + "PID2,Not Mine,,Someone Else,999999999,True,2,url2\n",
            encoding="utf-8",
        )

        selected = _select_playlists(str(playlists_csv), names=[], all_playlists=False)

        assert {row["id"] for row in selected} == {"PID1"}

    def test_default_scope_without_user_id_warns_and_returns_everything(
        self, tmp_path, monkeypatch, capsys
    ):
        monkeypatch.delenv("SPOTIFY_USER_ID", raising=False)
        playlists_csv = tmp_path / "playlists.csv"
        playlists_csv.write_text(
            PLAYLISTS_HEADER
            + "PID1,A,,me,,True,1,url1\n"
            + "PID2,B,,someone_else,,True,1,url2\n",
            encoding="utf-8",
        )

        selected = _select_playlists(str(playlists_csv), names=[], all_playlists=False)

        assert {row["id"] for row in selected} == {"PID1", "PID2"}
        assert "SPOTIFY_USER_ID not set" in capsys.readouterr().out


class TestSelectPlaylistsOtherScopes:
    def test_raises_when_playlists_csv_missing(self, tmp_path):
        with pytest.raises(ValueError):
            _select_playlists(str(tmp_path / "playlists.csv"), names=[], all_playlists=False)

    def test_all_playlists_flag_returns_every_row_regardless_of_owner(
        self, tmp_path, monkeypatch
    ):
        monkeypatch.setenv("SPOTIFY_USER_ID", "me")
        playlists_csv = tmp_path / "playlists.csv"
        playlists_csv.write_text(
            PLAYLISTS_HEADER
            + "PID1,A,,me,,True,1,url1\n"
            + "PID2,B,,someone_else,,True,1,url2\n",
            encoding="utf-8",
        )

        selected = _select_playlists(str(playlists_csv), names=[], all_playlists=True)

        assert {row["id"] for row in selected} == {"PID1", "PID2"}

    def test_names_scope_matches_by_id_token_and_by_name_token(self, tmp_path, monkeypatch):
        # extract_playlist_id_from_url is download.spotify_export's own
        # concern (tested there); fake it here so this test only exercises
        # _select_playlists()'s own id-vs-name branching.
        monkeypatch.setattr(
            build_module, "extract_playlist_id_from_url",
            lambda token: token[3:] if token.startswith("ID:") else "",
        )

        playlists_csv = tmp_path / "playlists.csv"
        playlists_csv.write_text(
            PLAYLISTS_HEADER
            + "37i9dQZF1DXcBWIGoYBM5Mabc,By Id,,me,,True,1,url1\n"
            + "PID2,By Name,,me,,True,1,url2\n"
            + "PID3,Not Selected,,me,,True,1,url3\n",
            encoding="utf-8",
        )

        selected = _select_playlists(
            str(playlists_csv),
            names=["ID:37i9dQZF1DXcBWIGoYBM5Mabc", "By Name"],
            all_playlists=False,
        )

        assert {row["id"] for row in selected} == {"37i9dQZF1DXcBWIGoYBM5Mabc", "PID2"}

    def test_names_scope_overrides_all_playlists_flag(self, tmp_path, monkeypatch):
        monkeypatch.setattr(build_module, "extract_playlist_id_from_url", lambda token: "")
        playlists_csv = tmp_path / "playlists.csv"
        playlists_csv.write_text(
            PLAYLISTS_HEADER
            + "PID1,Wanted,,me,,True,1,url1\n"
            + "PID2,Not Wanted,,me,,True,1,url2\n",
            encoding="utf-8",
        )

        selected = _select_playlists(str(playlists_csv), names=["Wanted"], all_playlists=True)

        assert {row["id"] for row in selected} == {"PID1"}


# --- _select_playlists -- exclude ---------------------------------------

class TestSelectPlaylistsExclude:
    PLAYLISTS_HEADER = "id,name,description,owner,owner_id,public,track_count,playlist_url,snapshot_id\n"

    def test_exclude_by_id_filters_out_the_matching_playlist(self, tmp_path):
        """uses a long id (>=16 chars) so the id-vs-name heuristic triggers as id."""
        playlists_csv = tmp_path / "playlists.csv"
        playlists_csv.write_text(
            self.PLAYLISTS_HEADER
            + "37i9dQZF1DXcBWIGoYBM5Mabc,Wanted,,me,,True,1,url1\n"
            + "37i9dQZF1DXcBWIGoYBM5Mdef,Not Wanted,,me,,True,1,url2\n",
            encoding="utf-8",
        )
        selected = _select_playlists(str(playlists_csv), names=[], all_playlists=True,
                                     exclude_names=["37i9dQZF1DXcBWIGoYBM5Mdef"])
        assert {row["id"] for row in selected} == {"37i9dQZF1DXcBWIGoYBM5Mabc"}

    def test_exclude_by_name_filters_out_the_matching_playlist(self, tmp_path):
        playlists_csv = tmp_path / "playlists.csv"
        playlists_csv.write_text(
            self.PLAYLISTS_HEADER
            + "PID1,Wanted,,me,,True,1,url1\n"
            + "PID2,Not Wanted,,me,,True,1,url2\n",
            encoding="utf-8",
        )
        selected = _select_playlists(str(playlists_csv), names=[], all_playlists=True,
                                     exclude_names=["Not Wanted"])
        assert {row["id"] for row in selected} == {"PID1"}

    def test_exclude_url_matches_by_id(self, tmp_path, monkeypatch):
        """url extracts to a long id (>=16 chars) so the id-vs-name heuristic triggers."""
        monkeypatch.setattr(
            build_module, "extract_playlist_id_from_url",
            lambda token: "37i9dQZF1DXcBWIGoYBM5Mdef" if "spotify" in token else "",
        )
        playlists_csv = tmp_path / "playlists.csv"
        playlists_csv.write_text(
            self.PLAYLISTS_HEADER
            + "37i9dQZF1DXcBWIGoYBM5Mabc,Wanted,,me,,True,1,url1\n"
            + "37i9dQZF1DXcBWIGoYBM5Mdef,Not Wanted,,me,,True,1,url2\n",
            encoding="utf-8",
        )
        selected = _select_playlists(
            str(playlists_csv), names=[], all_playlists=True,
            exclude_names=["https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5Mdef"],
        )
        assert {row["id"] for row in selected} == {"37i9dQZF1DXcBWIGoYBM5Mabc"}

    def test_exclude_with_names_scope_returns_only_non_excluded_names(self, tmp_path, monkeypatch):
        monkeypatch.setattr(build_module, "extract_playlist_id_from_url", lambda token: "")
        playlists_csv = tmp_path / "playlists.csv"
        playlists_csv.write_text(
            self.PLAYLISTS_HEADER
            + "PID1,Playlist A,,me,,True,1,url1\n"
            + "PID2,Playlist B,,me,,True,1,url2\n"
            + "PID3,Playlist C,,me,,True,1,url3\n",
            encoding="utf-8",
        )
        selected = _select_playlists(
            str(playlists_csv), names=["Playlist A", "Playlist B"], all_playlists=False,
            exclude_names=["Playlist B"],
        )
        assert {row["id"] for row in selected} == {"PID1"}

    def test_exclude_on_default_scope_filters_out_unwanted_owned_playlist(self, tmp_path, monkeypatch):
        monkeypatch.setenv("SPOTIFY_USER_ID", "me")
        playlists_csv = tmp_path / "playlists.csv"
        playlists_csv.write_text(
            self.PLAYLISTS_HEADER
            + "PID1,Wanted,,me,me,True,1,url1\n"
            + "PID2,Unwanted,,me,me,True,1,url2\n",
            encoding="utf-8",
        )
        selected = _select_playlists(str(playlists_csv), names=[], all_playlists=False,
                                     exclude_names=["Unwanted"])
        assert {row["id"] for row in selected} == {"PID1"}

    def test_exclude_with_no_match_warns_and_returns_all(self, tmp_path, capsys):
        playlists_csv = tmp_path / "playlists.csv"
        playlists_csv.write_text(
            self.PLAYLISTS_HEADER + "PID1,Something,,me,,True,1,url1\n",
            encoding="utf-8",
        )
        selected = _select_playlists(str(playlists_csv), names=[], all_playlists=True,
                                     exclude_names=["Nonexistent"])
        assert {row["id"] for row in selected} == {"PID1"}
        out = capsys.readouterr().out
        assert "warning: --exclude 'Nonexistent'" in out

    def test_exclude_with_no_match_still_warns_when_some_tokens_match(self, tmp_path, capsys):
        playlists_csv = tmp_path / "playlists.csv"
        playlists_csv.write_text(
            self.PLAYLISTS_HEADER
            + "PID1,Real,,me,,True,1,url1\n"
            + "PID2,Also Real,,me,,True,1,url2\n",
            encoding="utf-8",
        )
        selected = _select_playlists(
            str(playlists_csv), names=[], all_playlists=True,
            exclude_names=["Real", "Phantom"],
        )
        assert {row["id"] for row in selected} == {"PID2"}
        out = capsys.readouterr().out
        assert "warning: --exclude 'Phantom'" in out


# --- _group_tracks_by_playlist ------------------------------------------

class TestGroupTracksByPlaylist:
    def test_groups_preserving_first_seen_playlist_order(self):
        rows = [
            {"playlist_id": "B", "track_id": "1"},
            {"playlist_id": "A", "track_id": "2"},
            {"playlist_id": "B", "track_id": "3"},
        ]
        groups = _group_tracks_by_playlist(rows)
        assert list(groups.keys()) == ["B", "A"]
        assert [r["track_id"] for r in groups["B"]] == ["1", "3"]

    def test_rows_without_a_playlist_id_are_skipped(self):
        rows = [{"playlist_id": "", "track_id": "1"}, {"track_id": "2"}]
        assert _group_tracks_by_playlist(rows) == {}


# --- _csv_escape ----------------------------------------------------------

class TestCsvEscape:
    def test_plain_value_is_left_unquoted(self):
        assert _csv_escape("hello") == "hello"

    def test_value_with_a_comma_is_quoted(self):
        assert _csv_escape("a,b") == '"a,b"'

    def test_embedded_quote_is_doubled(self):
        assert _csv_escape('say "hi"') == '"say ""hi"""'


# --- _read_csv / _write_csv -----------------------------------------------

class TestReadWriteCsv:
    def test_read_csv_missing_file_returns_empty_list(self, tmp_path):
        assert _read_csv(str(tmp_path / "nope.csv")) == []

    def test_write_csv_round_trips(self, tmp_path):
        path = str(tmp_path / "out.csv")
        rows = [{"id": "P1", "name": "One", "owner": "me"}]
        _write_csv(path, rows, ("id", "name", "owner"))
        assert _read_csv(path) == rows

    def test_write_csv_failure_is_non_fatal(self, tmp_path, monkeypatch, capsys):
        path = str(tmp_path / "out.csv")

        def fail_open(*a, **kw):
            raise OSError("locked")
        monkeypatch.setattr("builtins.open", fail_open)

        _write_csv(path, [{"id": "P1"}], ("id",))  # must not raise

        assert "warning" in capsys.readouterr().out
        assert not os.path.exists(path)


# --- _write_unmatched -------------------------------------------------------

class TestWriteUnmatched:
    def test_writes_csv_and_deduped_urls(self, tmp_path):
        rows = [
            {"playlist_name": "P1", "track_id": "t1", "track_name": "Song",
             "artist_names": "Artist", "album_name": "Album", "tier_tried": 3,
             "spotify_url": "https://open.spotify.com/track/1"},
            {"playlist_name": "P1", "track_id": "t2", "track_name": "Song2",
             "artist_names": "Artist", "album_name": "Album", "tier_tried": 4,
             "spotify_url": "https://open.spotify.com/track/1"},  # dup url
        ]

        n = _write_unmatched(str(tmp_path), rows)

        assert n == 2
        csv_text = (tmp_path / "unmatched.csv").read_text(encoding="utf-8-sig")
        assert csv_text.count("\n") == 3  # header + 2 rows
        urls = (tmp_path / "unmatched_urls.txt").read_text(encoding="utf-8-sig").splitlines()
        assert urls == ["https://open.spotify.com/track/1"]

    def test_no_rows_writes_empty_files_without_erroring(self, tmp_path):
        n = _write_unmatched(str(tmp_path), [])
        assert n == 0
        assert (tmp_path / "unmatched.csv").exists()
        assert (tmp_path / "unmatched_urls.txt").read_text(encoding="utf-8-sig") == ""

    def test_write_failure_is_non_fatal(self, tmp_path, monkeypatch, capsys):
        def fail_open(*a, **kw):
            raise OSError("locked")
        monkeypatch.setattr("builtins.open", fail_open)

        n = _write_unmatched(str(tmp_path), [{"spotify_url": "x"}])  # must not raise

        assert n == 1
        assert "warning" in capsys.readouterr().out


# --- _scope_rescrape ---------------------------------------------------------

class TestScopeRescrape:
    def test_patches_only_named_playlists_leaving_others_untouched(
        self, tmp_path, monkeypatch
    ):
        exports = tmp_path
        (exports / "playlists.csv").write_text(
            PLAYLISTS_HEADER + "OLD1,Old One,,me,,True,2,url1\nOLD2,Old Two,,me,,True,1,url2\n",
            encoding="utf-8",
        )
        (exports / "playlist_tracks.csv").write_text(
            "playlist_id,track_id\nOLD1,t1\nOLD1,t2\nOLD2,t3\n",
            encoding="utf-8",
        )

        class FakeSp:
            def playlist(self, pid):
                return {
                    "id": pid,
                    "name": "Old One Renamed",
                    "description": "",
                    "owner": {"display_name": "me", "id": "1137489201"},
                    "public": True,
                    "tracks": {"total": 1},
                    "external_urls": {"spotify": "url1-new"},
                }

        monkeypatch.setattr(
            build_module, "get_playlist_tracks",
            lambda sp, pid, name: [{"playlist_id": pid, "track_id": "t99"}],
        )

        _scope_rescrape(FakeSp(), ["Old One"], str(exports))

        metas = {m["id"]: m for m in _read_csv(str(exports / "playlists.csv"))}
        assert metas["OLD1"]["name"] == "Old One Renamed"
        assert metas["OLD1"]["owner_id"] == "1137489201"  # populated from the fetch
        assert metas["OLD2"]["name"] == "Old Two"  # untouched

        tracks_by_playlist = {}
        for t in _read_csv(str(exports / "playlist_tracks.csv")):
            tracks_by_playlist.setdefault(t["playlist_id"], []).append(t["track_id"])
        assert tracks_by_playlist["OLD1"] == ["t99"]  # replaced
        assert tracks_by_playlist["OLD2"] == ["t3"]   # untouched

    def test_unresolvable_name_token_warns_and_writes_nothing(
        self, tmp_path, monkeypatch, capsys
    ):
        monkeypatch.setattr(build_module, "extract_playlist_id_from_url", lambda token: "")
        exports = tmp_path
        (exports / "playlists.csv").write_text(PLAYLISTS_HEADER, encoding="utf-8")

        write_calls = []
        monkeypatch.setattr(build_module, "_write_csv", lambda *a, **kw: write_calls.append(a))

        _scope_rescrape(object(), ["Nonexistent"], str(exports))

        assert write_calls == []
        out = capsys.readouterr().out
        assert "can't rescrape by name" in out
        assert "Nonexistent" in out


# --- build_playlists() orchestration ----------------------------------------

class TestBuildPlaylistsOrchestration:
    def _fixture_dirs(self, tmp_path, monkeypatch):
        # isolate from the real environment's SPOTIFY_USER_ID (loaded via
        # .env by the root conftest) - these fixtures' playlists.csv always
        # sets owner="me", which would never match a real numeric user id
        # and would silently zero out the default "my playlists only" scope
        # via the known _select_playlists() bug pinned in
        # TestSelectPlaylistsDefaultScope above. Every test in this class
        # wants the "no SPOTIFY_USER_ID -> build everything" fallback, not
        # whatever happens to be in the developer's own .env.
        monkeypatch.delenv("SPOTIFY_USER_ID", raising=False)
        exports = tmp_path / "exports"
        exports.mkdir()
        playlists_path = tmp_path / "playlists"
        playlists_path.mkdir()
        crate = tmp_path / "crate"
        crate.mkdir()
        (exports / "playlists.csv").write_text(
            PLAYLISTS_HEADER
            + "P1,Playlist One,,me,,True,2,url1\n"
            + "P2,Playlist Two,,me,,True,1,url2\n",
            encoding="utf-8",
        )
        (exports / "playlist_tracks.csv").write_text(
            "playlist_id,track_id,track_name,artist_names,album_name,spotify_url\n"
            "P1,t1,Song A,Artist A,Album A,u1\n"
            "P1,t2,Song B,Artist B,Album B,u2\n"
            "P2,t3,Song C,Artist C,Album C,u3\n",
            encoding="utf-8",
        )
        return exports, playlists_path, crate

    def _wire_common_fakes(self, monkeypatch, match_map, m3u8_calls):
        # get_index/MatchIndex come from lib.catalog.indexer/matcher, which
        # get their own real coverage - here they're just pass-throughs so
        # match_rows() below is the only thing build_playlists() sees.
        monkeypatch.setattr(build_module, "get_index", lambda *a, **kw: "INDEX")
        monkeypatch.setattr(build_module, "MatchIndex", lambda index, **kw: index)
        monkeypatch.setattr(build_module, "safe_name", lambda name: name)

        def fake_match_rows(rows, index=None, verbose=False):
            return [match_map[r["track_id"]](r) for r in rows]
        monkeypatch.setattr(build_module, "match_rows", fake_match_rows)

        def fake_write_m3u8(path, entries, source=None, edited=False):
            m3u8_calls.append((path, entries, source))
            with open(path, "w", encoding="utf-8") as f:
                f.write("stub")
        monkeypatch.setattr(build_module, "write_m3u8", fake_write_m3u8)

    @staticmethod
    def _matched(row):
        return {"row": row, "path": f"/crate/{row['track_id']}.mp3", "length": 200, "tier": 1}

    @staticmethod
    def _unmatched(row):
        return {"row": row, "path": None, "length": 0, "tier": 6}

    def test_apply_writes_m3u8_for_all_playlists_including_zero_match(self, tmp_path, monkeypatch):
        """M-7: with apply=True, every selected playlist gets a .m3u8 written
        even when it has zero matches - this clears stale entries from a
        previous run instead of leaving an outdated file in place."""
        exports, playlists_path, crate = self._fixture_dirs(tmp_path, monkeypatch)
        m3u8_calls = []
        match_map = {"t1": self._matched, "t2": self._unmatched, "t3": self._unmatched}
        self._wire_common_fakes(monkeypatch, match_map, m3u8_calls)

        build_playlists(apply=True, playlists_path=str(playlists_path),
                         archive_path=str(crate), exports_dir=str(exports))

        assert len(m3u8_calls) == 2  # both P1 and P2 get written, even though P2 has zero matches
        p1_path, p1_entries, p1_source = m3u8_calls[0]
        assert p1_path == os.path.join(str(playlists_path), "Playlist One.m3u8")
        assert [e["track_id"] for e in p1_entries] == ["t1"]
        assert p1_source == "spotify:P1"

        p2_path, p2_entries, p2_source = m3u8_calls[1]
        assert p2_path == os.path.join(str(playlists_path), "Playlist Two.m3u8")
        assert p2_entries == []  # zero matches -> empty playlist clears stale entries
        assert p2_source == "spotify:P2"

        unmatched_rows = _read_csv(str(exports / "unmatched.csv"))
        assert {r["track_id"] for r in unmatched_rows} == {"t2", "t3"}

    def test_apply_writes_empty_m3u8_for_zero_match_clears_stale_file(
        self, tmp_path, monkeypatch
    ):
        """M-7: a playlist that previously had a .m3u8 but now has zero matches
        gets overwritten with an empty file, clearing the stale entries."""
        exports, playlists_path, crate = self._fixture_dirs(tmp_path, monkeypatch)
        m3u8_calls = []
        # P2 has zero matches
        match_map = {"t1": self._matched, "t2": self._unmatched, "t3": self._unmatched}
        self._wire_common_fakes(monkeypatch, match_map, m3u8_calls)

        # pre-create a stale P2 playlist with old entries
        stale_path = playlists_path / "Playlist Two.m3u8"
        stale_path.write_text("#EXTM3U\n#EXTINF:100,Old Artist - Old Song\nold.mp3\n",
                              encoding="utf-8")

        build_playlists(apply=True, playlists_path=str(playlists_path),
                         archive_path=str(crate), exports_dir=str(exports))

        assert len(m3u8_calls) == 2
        p2_path, p2_entries, _ = m3u8_calls[1]
        assert p2_path == str(stale_path)
        assert p2_entries == []
        # the file was rewritten (write_m3u8 was called, which overwrites)
        assert os.path.exists(p2_path)

    def test_preview_mode_writes_no_m3u8_files(self, tmp_path, monkeypatch):
        exports, playlists_path, crate = self._fixture_dirs(tmp_path, monkeypatch)
        m3u8_calls = []
        match_map = {"t1": self._matched, "t2": self._matched, "t3": self._matched}
        self._wire_common_fakes(monkeypatch, match_map, m3u8_calls)

        build_playlists(apply=False, playlists_path=str(playlists_path),
                         archive_path=str(crate), exports_dir=str(exports))

        assert m3u8_calls == []
        assert playlists_path.exists()          # the dir itself is still created...
        assert list(playlists_path.iterdir()) == []  # ...but nothing is written into it

    def test_covers_flag_downloads_cover_for_all_written_playlists(
        self, tmp_path, monkeypatch
    ):
        """M-7: with apply=True, every playlist gets a .m3u8 written (even
        zero-match ones), so cover download runs for all selected playlists."""
        exports, playlists_path, crate = self._fixture_dirs(tmp_path, monkeypatch)
        m3u8_calls = []
        cover_calls = []
        match_map = {"t1": self._matched, "t2": self._unmatched, "t3": self._unmatched}
        self._wire_common_fakes(monkeypatch, match_map, m3u8_calls)
        monkeypatch.setattr(build_module, "authenticate_user", lambda: "FAKE_SP")
        monkeypatch.setattr(
            build_module, "_download_cover",
            lambda sp, pid, dest: cover_calls.append((sp, pid, dest)) or True,
        )

        build_playlists(apply=True, covers=True, playlists_path=str(playlists_path),
                         archive_path=str(crate), exports_dir=str(exports))

        # both P1 and P2 get a .m3u8 written now, so both get a cover attempt
        assert cover_calls == [
            ("FAKE_SP", "P1", os.path.join(str(playlists_path), "Playlist One.jpg")),
            ("FAKE_SP", "P2", os.path.join(str(playlists_path), "Playlist Two.jpg")),
        ]

    def test_raises_when_archive_path_does_not_exist(self, tmp_path, monkeypatch):
        exports, playlists_path, _crate = self._fixture_dirs(tmp_path, monkeypatch)
        m3u8_calls = []
        self._wire_common_fakes(monkeypatch, {}, m3u8_calls)

        with pytest.raises(ValueError):
            build_playlists(apply=False, playlists_path=str(playlists_path),
                             archive_path=str(tmp_path / "does_not_exist"),
                             exports_dir=str(exports))

    def test_exclude_names_skips_excluded_playlists(self, tmp_path, monkeypatch):
        # Ensure PLAYLISTS_EXCLUDE is not set to avoid interference
        monkeypatch.delenv('PLAYLISTS_EXCLUDE', raising=False)
        exports, playlists_path, crate = self._fixture_dirs(tmp_path, monkeypatch)
        m3u8_calls = []
        match_map = {"t1": self._matched, "t2": self._unmatched, "t3": self._unmatched}
        self._wire_common_fakes(monkeypatch, match_map, m3u8_calls)

        build_playlists(apply=True, exclude_names=["Playlist Two"],
                         playlists_path=str(playlists_path),
                         archive_path=str(crate), exports_dir=str(exports))

        # P2's tracks should never appear in unmatched (P2 was excluded entirely)
        unmatched_rows = _read_csv(str(exports / "unmatched.csv"))
        assert {r["track_id"] for r in unmatched_rows} == {"t2"}  # only P1's unmatched track


# --- M-8: guard against wiping a good playlist on zero matches -------------

class TestM8RescrapeZeroMatchGuard:
    """M-8: when rescrape=True and Spotify reports track_count > 0 for a
    playlist that matches zero tracks, don't write an empty .m3u8 (it would
    wipe a playlist that Spotify still has tracks for - likely an API hiccup
    or rate limit). Only write empty when track_count == 0 (genuinely empty).
    """

    def _fixture_dirs(self, tmp_path, monkeypatch):
        monkeypatch.delenv("SPOTIFY_USER_ID", raising=False)
        exports = tmp_path / "exports"
        exports.mkdir()
        playlists_path = tmp_path / "playlists"
        playlists_path.mkdir()
        crate = tmp_path / "crate"
        crate.mkdir()
        (exports / "playlists.csv").write_text(
            PLAYLISTS_HEADER
            + "P1,Playlist One,,me,,True,2,url1\n"   # track_count > 0, gets 1 match
            + "P2,Playlist Two,,me,,True,1,url2\n"   # track_count > 0, zero matches -> guard
            + "P3,Playlist Three,,me,,True,0,url3\n", # track_count == 0, zero matches -> write empty
            encoding="utf-8",
        )
        (exports / "playlist_tracks.csv").write_text(
            "playlist_id,track_id,track_name,artist_names,album_name,spotify_url\n"
            "P1,t1,Song A,Artist A,Album A,u1\n"
            "P2,t2,Song B,Artist B,Album B,u2\n"
            "P3,t3,Song C,Artist C,Album C,u3\n",
            encoding="utf-8",
        )
        return exports, playlists_path, crate

    def _wire_common(self, monkeypatch, m3u8_calls):
        monkeypatch.setattr(build_module, "get_index", lambda *a, **kw: "INDEX")
        monkeypatch.setattr(build_module, "MatchIndex", lambda index, **kw: index)
        monkeypatch.setattr(build_module, "safe_name", lambda name: name)
        # skip the real Spotify rescrape/export so our fixture playlists.csv is used
        monkeypatch.setattr(build_module, "_handle_rescrape", lambda *a, **kw: None)

        def fake_match_rows(rows, index=None, verbose=False):
            # P1's t1 matches; P2's t2 and P3's t3 don't match
            return [self._matched(r) if r["track_id"] == "t1" else self._unmatched(r)
                    for r in rows]

        monkeypatch.setattr(build_module, "match_rows", fake_match_rows)

        def fake_write_m3u8(path, entries, source=None, edited=False):
            m3u8_calls.append((path, entries, source))
            os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
            with open(path, "w", encoding="utf-8") as f:
                f.write("stub")
        monkeypatch.setattr(build_module, "write_m3u8", fake_write_m3u8)

    @staticmethod
    def _matched(row):
        return {"row": row, "path": f"/crate/{row['track_id']}.mp3", "length": 200, "tier": 1}

    @staticmethod
    def _unmatched(row):
        return {"row": row, "path": None, "length": 0, "tier": 6}

    def test_rescrape_true_skips_zero_match_playlist_with_tracks_reported(
        self, tmp_path, monkeypatch, capsys
    ):
        """rescrape=True + track_count>0 + zero matches -> do NOT write,
        warn instead (M-8 guard)."""
        exports, playlists_path, crate = self._fixture_dirs(tmp_path, monkeypatch)
        m3u8_calls = []
        self._wire_common(monkeypatch, m3u8_calls)

        build_playlists(apply=True, rescrape=True,
                         playlists_path=str(playlists_path),
                         archive_path=str(crate), exports_dir=str(exports))

        written_paths = {p for p, _, _ in m3u8_calls}
        assert os.path.join(str(playlists_path), "Playlist One.m3u8") in written_paths  # P1 matched -> written
        assert os.path.join(str(playlists_path), "Playlist Two.m3u8") not in written_paths  # P2 guarded
        out = capsys.readouterr().out
        assert "zero matches but Spotify reports" in out
        assert "Playlist Two" in out

    def test_rescrape_true_writes_empty_when_track_count_is_zero(
        self, tmp_path, monkeypatch
    ):
        """rescrape=True + track_count==0 + zero matches -> DO write empty
        (genuinely empty playlist, M-7 behaviour preserved)."""
        exports, playlists_path, crate = self._fixture_dirs(tmp_path, monkeypatch)
        m3u8_calls = []
        self._wire_common(monkeypatch, m3u8_calls)

        build_playlists(apply=True, rescrape=True,
                         playlists_path=str(playlists_path),
                         archive_path=str(crate), exports_dir=str(exports))

        written_paths = {p for p, _, _ in m3u8_calls}
        assert os.path.join(str(playlists_path), "Playlist Three.m3u8") in written_paths

    def test_rescrape_false_still_writes_empty_for_zero_match(
        self, tmp_path, monkeypatch
    ):
        """rescrape=False (default) + zero matches -> still write empty
        (M-7 behaviour preserved regardless of track_count)."""
        exports, playlists_path, crate = self._fixture_dirs(tmp_path, monkeypatch)
        m3u8_calls = []
        self._wire_common(monkeypatch, m3u8_calls)

        build_playlists(apply=True,
                         playlists_path=str(playlists_path),
                         archive_path=str(crate), exports_dir=str(exports))

        written_paths = {p for p, _, _ in m3u8_calls}
        assert os.path.join(str(playlists_path), "Playlist Two.m3u8") in written_paths  # P2 written despite track_count>0
        assert os.path.join(str(playlists_path), "Playlist Three.m3u8") in written_paths  # P3 written too


# --- plan_playlist ----------------------------------------------------------

class TestPlanPlaylist:
    def test_returns_matched_entries_and_unmatched_rows(self, tmp_path, monkeypatch):
        monkeypatch.delenv("SPOTIFY_USER_ID", raising=False)
        monkeypatch.setattr(build_module, "get_index", lambda *a, **kw: "INDEX")
        monkeypatch.setattr(build_module, "MatchIndex", lambda index, **kw: index)

        def fake_match_rows(rows, index=None, verbose=False):
            return [
                {"row": rows[0], "path": "/crate/t1.mp3", "length": 200, "tier": 1},
                {"row": rows[1], "path": None, "length": 0, "tier": 6},
            ]
        monkeypatch.setattr(build_module, "match_rows", fake_match_rows)

        meta = {"id": "P1", "name": "Playlist One"}
        rows = [
            {"track_id": "t1", "track_name": "Song A", "artist_names": "Artist A",
             "album_name": "Album A", "spotify_url": "u1"},
            {"track_id": "t2", "track_name": "Song B", "artist_names": "Artist B",
             "album_name": "Album B", "spotify_url": "u2"},
        ]
        entries, unmatched = plan_playlist(meta, rows, "INDEX")

        assert len(entries) == 1
        assert entries[0]["track_id"] == "t1"
        assert entries[0]["path"] == "/crate/t1.mp3"
        assert entries[0]["tier"] == 1
        assert len(unmatched) == 1
        assert unmatched[0]["track_id"] == "t2"
        assert unmatched[0]["tier_tried"] == 6


# --- guard: local playlist skip + collision-proof names ---------------------

class TestGuardAndCollision:
    def _fixture_dirs(self, tmp_path, monkeypatch):
        monkeypatch.delenv("SPOTIFY_USER_ID", raising=False)
        exports = tmp_path / "exports"
        exports.mkdir()
        playlists_path = tmp_path / "playlists"
        playlists_path.mkdir()
        crate = tmp_path / "crate"
        crate.mkdir()
        (exports / "playlists.csv").write_text(
            "id,name,description,owner,owner_id,public,track_count,playlist_url,snapshot_id\n"
            + "P1,Playlist One,,me,,True,2,url1,\n",
            encoding="utf-8",
        )
        (exports / "playlist_tracks.csv").write_text(
            "playlist_id,track_id,track_name,artist_names,album_name,spotify_url\n"
            "P1,t1,Song A,Artist A,Album A,u1\n",
            encoding="utf-8",
        )
        return exports, playlists_path, crate

    def _wire_common(self, monkeypatch, m3u8_calls):
        monkeypatch.setattr(build_module, "get_index", lambda *a, **kw: "INDEX")
        monkeypatch.setattr(build_module, "MatchIndex", lambda index, **kw: index)
        monkeypatch.setattr(build_module, "safe_name", lambda name: name)

        def fake_match_rows(rows, index=None, verbose=False):
            return [{"row": r, "path": f"/crate/{r['track_id']}.mp3",
                     "length": 200, "tier": 1} for r in rows]

        monkeypatch.setattr(build_module, "match_rows", fake_match_rows)

        def fake_write_m3u8(path, entries, source=None, edited=False):
            m3u8_calls.append((path, entries, source))
            os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
            with open(path, "w", encoding="utf-8") as f:
                f.write("stub")
        monkeypatch.setattr(build_module, "write_m3u8", fake_write_m3u8)

    def test_skips_local_playlist_not_overwritten_by_sync(self, tmp_path, monkeypatch):
        exports, playlists_path, crate = self._fixture_dirs(tmp_path, monkeypatch)
        m3u8_calls = []
        self._wire_common(monkeypatch, m3u8_calls)

        # pre-create a local playlist file
        m3u8_path = playlists_path / "Playlist One.m3u8"
        m3u8_path.write_text(
            "#EXTM3U\n#TAPEDECK-SOURCE:local\n#SPOTIFY:t9\n#EXTINF:100,X - Y\nx.mp3\n",
            encoding="utf-8",
        )

        build_playlists(apply=True, playlists_path=str(playlists_path),
                         archive_path=str(crate), exports_dir=str(exports))

        assert m3u8_calls == []  # local playlist was skipped, not rewritten

    def test_collision_proof_name_on_different_source(self, tmp_path, monkeypatch):
        exports, playlists_path, crate = self._fixture_dirs(tmp_path, monkeypatch)
        m3u8_calls = []
        self._wire_common(monkeypatch, m3u8_calls)

        # pre-create a file with a different source id at the same path
        m3u8_path = playlists_path / "Playlist One.m3u8"
        m3u8_path.write_text(
            "#EXTM3U\n#TAPEDECK-SOURCE:spotify:OTHERID\n#SPOTIFY:t9\n#EXTINF:100,X - Y\nx.mp3\n",
            encoding="utf-8",
        )

        build_playlists(apply=True, playlists_path=str(playlists_path),
                         archive_path=str(crate), exports_dir=str(exports))

        # wrote to a collision-proof path, not the existing one
        assert len(m3u8_calls) == 1
        path, entries, source = m3u8_calls[0]
        assert "Playlist One (P1).m3u8" in path  # P1[:6] = "P1" (short id)
        assert source == "spotify:P1"
