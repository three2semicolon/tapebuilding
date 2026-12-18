"""Tests for MatchIndex none/reject link handling (M-5).

A {"none": true} entry makes match() return (None, MANUAL_LINK_TIER) without
running any tiers. A {"reject": [...]} entry makes match() skip tiers whose
matched entry resolves to a rejected crate path.
"""

from lib.catalog.match_index import MatchIndex, MANUAL_LINK_TIER


def _entry(**kw):
    base = {
        "path": "/crate/track.mp3",
        "artist": "",
        "albumartist": "",
        "album": "",
        "title": "",
        "track": 0,
        "length": 0.0,
    }
    base.update(kw)
    return base


def _row(**kw):
    base = {"track_name": "", "artist_names": "", "spotify_url": ""}
    base.update(kw)
    return base


class TestNoneLink:
    def test_none_link_skips_all_tiers(self):
        """A {"none": true} link makes match() return (None, MANUAL_LINK_TIER)
        even when tier 1 would otherwise match."""
        catalog = [_entry(title="Midnight Drive", artist="Nova", path="/crate/nova.mp3")]
        links = {"https://open.spotify.com/track/abc123": {"none": True}}
        idx = MatchIndex(catalog, links=links, library_root="/crate")
        entry, tier = idx.match(_row(
            track_name="Midnight Drive", artist_names="Nova",
            spotify_url="https://open.spotify.com/track/abc123",
        ))
        assert entry is None
        assert tier == MANUAL_LINK_TIER

    def test_none_link_applies_even_when_tier_would_match(self):
        """none takes priority over tier 1 exact match."""
        catalog = [_entry(title="Midnight Drive", artist="Nova", path="/crate/nova.mp3")]
        links = {"https://open.spotify.com/track/abc123": {"none": True}}
        idx = MatchIndex(catalog, links=links, library_root="/crate")
        entry, tier = idx.match(_row(
            track_name="Midnight Drive", artist_names="Nova",
            spotify_url="https://open.spotify.com/track/abc123",
        ))
        assert entry is None
        assert tier == MANUAL_LINK_TIER

    def test_no_none_link_matches_normally(self):
        """Without a none link, matching proceeds as usual."""
        catalog = [_entry(title="Midnight Drive", artist="Nova", path="/crate/nova.mp3")]
        idx = MatchIndex(catalog, links={}, library_root="/crate")
        entry, tier = idx.match(_row(
            track_name="Midnight Drive", artist_names="Nova",
            spotify_url="https://open.spotify.com/track/abc123",
        ))
        assert entry is not None
        assert tier == 1
        assert entry["path"] == "/crate/nova.mp3"


class TestRejectLink:
    def test_reject_link_skips_rejected_path(self):
        """A {"reject": [...]} link makes match() skip tiers whose matched
        entry resolves to a path in the reject set."""
        catalog = [_entry(title="Midnight Drive", artist="Nova", path="/crate/rejected.mp3")]
        links = {"https://open.spotify.com/track/abc123": {"reject": ["rejected.mp3"]}}
        idx = MatchIndex(catalog, links=links, library_root="/crate")
        entry, tier = idx.match(_row(
            track_name="Midnight Drive", artist_names="Nova",
            spotify_url="https://open.spotify.com/track/abc123",
        ))
        assert entry is None
        assert tier is None

    def test_reject_link_does_not_skip_unrejected_path(self):
        """A reject list that doesn't contain the matched path still matches
        normally via tier 1."""
        catalog = [_entry(title="Midnight Drive", artist="Nova", path="/crate/nova.mp3")]
        links = {"https://open.spotify.com/track/abc123": {"reject": ["other.mp3"]}}
        idx = MatchIndex(catalog, links=links, library_root="/crate")
        entry, tier = idx.match(_row(
            track_name="Midnight Drive", artist_names="Nova",
            spotify_url="https://open.spotify.com/track/abc123",
        ))
        assert entry is not None
        assert tier == 1
        assert entry["path"] == "/crate/nova.mp3"

    def test_reject_link_with_multiple_paths(self):
        """reject can list several paths; only those are skipped."""
        catalog = [
            _entry(title="Midnight Drive", artist="Nova", path="/crate/a.mp3"),
            _entry(title="Midnight Drive", artist="Nova", path="/crate/b.mp3"),
        ]
        links = {"https://open.spotify.com/track/abc123": {"reject": ["a.mp3", "b.mp3"]}}
        idx = MatchIndex(catalog, links=links, library_root="/crate")
        entry, tier = idx.match(_row(
            track_name="Midnight Drive", artist_names="Nova",
            spotify_url="https://open.spotify.com/track/abc123",
        ))
        assert entry is None
        assert tier is None

    def test_no_reject_link_matches_normally(self):
        """Without a reject link, matching proceeds as usual."""
        catalog = [_entry(title="Midnight Drive", artist="Nova", path="/crate/nova.mp3")]
        idx = MatchIndex(catalog, links={}, library_root="/crate")
        entry, tier = idx.match(_row(
            track_name="Midnight Drive", artist_names="Nova",
            spotify_url="https://open.spotify.com/track/abc123",
        ))
        assert entry is not None
        assert tier == 1
