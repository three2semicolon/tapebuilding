"""U-12: artist list and artist pages split credits on '/' only."""

from urllib.parse import quote

import app.routers.library as library_module
from app.services.artists import build_artist_list, build_artist_page, credited_artists
from lib.paths import path_key


def _seed_index(entries):
    rows = [dict(e, _path_key=path_key(e["path"])) for e in entries]
    idx = library_module._lib_index
    idx._rows = rows
    idx._by_path = {path_key(e["path"]): e for e in rows}
    idx._state = "ready"
    idx._error = None


def _row(n, artist, album="", albumartist=None, title=None, track=1, disc=1, year=0):
    return {
        "path": f"/c/{n}.mp3", "artist": artist,
        "albumartist": artist if albumartist is None else albumartist,
        "album": album, "title": title or f"t{n}", "track": track, "disc": disc, "year": year,
    }


def _library():
    return [
        # a two-track album and a one-track "album" (a single) by A
        _row("a1", "A", "One", title="a-one", track=1, year=1994),
        _row("a2", "A", "One", title="a-two", track=2, year=1994),
        _row("a3", "A", "Solo", title="a-solo", year=2001),
        # a track with no album at all
        _row("a4", "A", "", title="a-loose"),
        # a shared credit: both A and B
        _row("ab1", "A/B", "Joint", title="j1", track=1, year=2010),
        _row("ab2", "A/B", "Joint", title="j2", track=2, year=2010),
        # AC/DC is one artist
        _row("ac1", "AC/DC", "Back", title="b1", track=1, year=1980),
        _row("ac2", "AC/DC", "Back", title="b2", track=2, year=1980),
        # a comma credit is NOT split here
        _row("sg1", "Simon & Garfunkel", "Bridge", title="s1", track=1),
        _row("sg2", "Simon & Garfunkel", "Bridge", title="s2", track=2),
        # B is a guest on a compilation credited to someone else
        _row("v1", "B", "Mix", albumartist="Various", title="v-b", track=3, year=2005),
        _row("v2", "C", "Mix", albumartist="Various", title="v-c", track=4, year=2005),
    ]


# ------------------------------------------------------------ pure functions

def test_credited_artists_splits_on_slash_only():
    assert credited_artists("A/B") == ["A", "B"]
    assert credited_artists("AC/DC") == ["AC/DC"]
    assert credited_artists("AC/DC/Someone") == ["AC/DC", "Someone"]
    assert credited_artists("Simon & Garfunkel") == ["Simon & Garfunkel"]
    assert credited_artists("A/A") == ["A"]
    assert credited_artists("") == []


def test_artist_list_counts_a_shared_credit_under_each_artist():
    by_name = {a["name"]: a for a in build_artist_list(_library())}
    assert "A/B" not in by_name
    assert by_name["A"] == {"name": "A", "track_count": 6, "album_count": 3}  # 4 own + 2 joint
    assert by_name["B"] == {"name": "B", "track_count": 2, "album_count": 1}  # joint only
    assert by_name["AC/DC"]["track_count"] == 2
    assert by_name["Simon & Garfunkel"]["track_count"] == 2
    assert by_name["Various"]["track_count"] == 2
    assert "C" not in by_name  # only a guest, no album of their own


def test_artist_page_sections():
    page = build_artist_page(_library(), "A")
    # albums: more than one track, oldest first
    assert [a["album"] for a in page["albums"]] == ["One", "Joint"]
    assert [r["title"] for r in page["albums"][0]["rows"]] == ["a-one", "a-two"]
    assert page["albums"][0]["year"] == 1994
    # singles: the one-track album and the track with no album; no-year last
    assert [r["title"] for r in page["singles"]] == ["a-solo", "a-loose"]
    assert page["appears_on"] == []


def test_artist_page_appears_on_lists_only_the_artists_tracks():
    page = build_artist_page(_library(), "B")
    assert [a["album"] for a in page["albums"]] == ["Joint"]
    assert len(page["appears_on"]) == 1
    guest = page["appears_on"][0]
    assert (guest["artist"], guest["album"]) == ("Various", "Mix")
    assert [r["title"] for r in guest["rows"]] == ["v-b"]


def test_album_tracks_sort_by_disc_then_track_then_title():
    rows = [
        _row("d2", "X", "Set", title="b", track=1, disc=2),
        _row("d1b", "X", "Set", title="b", track=2, disc=1),
        _row("d1a", "X", "Set", title="a", track=2, disc=1),
        _row("d1", "X", "Set", title="z", track=1, disc=1),
    ]
    page = build_artist_page(rows, "X")
    assert [r["path"] for r in page["albums"][0]["rows"]] == [
        "/c/d1.mp3", "/c/d1a.mp3", "/c/d1b.mp3", "/c/d2.mp3",
    ]


# ------------------------------------------------------------------- the API

def test_api_artists_splits_shared_credits(client):
    _seed_index(_library())
    names = [a["name"] for a in client("GET", "/api/artists").json()["artists"]]
    assert "A" in names and "B" in names and "AC/DC" in names
    assert "A/B" not in names


def test_api_artist_page_shape(client):
    _seed_index(_library())
    data = client("GET", "/api/artists/A").json()
    assert data["name"] == "A"
    assert data["album_count"] == 2
    assert data["track_count"] == 6
    one = data["albums"][0]
    assert one["name"] == "One" and one["year"] == 1994 and one["track_count"] == 2
    assert one["id"] == library_module._album_id("A", "One")
    first = one["tracks"][0]
    assert first["url"].startswith("/files/") and first["crate_rel"]
    assert first["playlists"] == []
    assert not any(k.startswith("_") for k in first)
    assert one["cover"] == first["crate_rel"]
    assert [r["title"] for r in data["singles"]] == ["a-solo", "a-loose"]


def test_api_joint_album_shows_on_both_pages_with_one_id(client):
    _seed_index(_library())
    a = client("GET", "/api/artists/A").json()
    b = client("GET", "/api/artists/B").json()
    joint_a = next(x for x in a["albums"] if x["name"] == "Joint")
    joint_b = next(x for x in b["albums"] if x["name"] == "Joint")
    assert joint_a["id"] == joint_b["id"]
    # and that id opens the album page, sent the way api.getAlbum sends it
    album = client("GET", "/api/albums/" + quote(joint_a["id"], safe="")).json()
    assert len(album["tracks"]) == 2


def test_api_artist_name_with_a_slash(client):
    _seed_index(_library())
    for url in ("/api/artists/AC%2FDC", "/api/artists/AC/DC", "/api/artists/" + quote("AC/DC", safe="")):
        data = client("GET", url).json()
        assert data["name"] == "AC/DC", url
        assert [a["name"] for a in data["albums"]] == ["Back"], url


def test_api_unknown_artist_is_empty_not_an_error(client):
    _seed_index(_library())
    resp = client("GET", "/api/artists/Nobody")
    assert resp.status_code == 200
    data = resp.json()
    assert data["albums"] == [] and data["singles"] == [] and data["appears_on"] == []
    assert data["track_count"] == 0


# ----------------------------------------------- the frontend's copy of the allowlist

def test_frontend_allowlist_matches_backend():
    """utils/artistCredit.ts mirrors lib.text._LEGITIMATE_SLASH_CREDITS; keep them equal."""
    import re
    from pathlib import Path
    from lib.text import _LEGITIMATE_SLASH_CREDITS

    ts = Path(library_module.__file__).parents[1] / "ui/src/utils/artistCredit.ts"
    block = re.search(r"SLASH_CREDIT_ALLOWLIST[^=]*=\s*\[(.*?)\]", ts.read_text(), re.S).group(1)
    assert set(re.findall(r"'([^']+)'", block)) == set(_LEGITIMATE_SLASH_CREDITS)


def test_spa_serves_artist_routes_with_slashes_and_dots():
    from app.main import _is_spa_route

    assert _is_spa_route("artist/AC/DC")        # %2F is decoded before routing
    assert _is_spa_route("artist/Mr. X")
    assert not _is_spa_route("artist/../etc")


def test_artist_names_match_ignoring_case():
    rows = [
        {"artist": "mastr_g", "title": "a"},
        {"artist": "Mastr_g", "title": "b"},
        {"artist": "Mastr_g", "title": "c"},
    ]
    assert build_artist_list(rows) == [
        {"name": "Mastr_g", "track_count": 3, "album_count": 0}
    ]
    page = build_artist_page(rows, "MASTR_G")
    assert page["name"] == "Mastr_g"
    assert len(page["singles"]) == 3
