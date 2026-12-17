"""lib.exclusion - playlist exclusion (PLAYLISTS_EXCLUDE) unit tests.

Covers I5 from the plan:
- load_exclude_names parsing (spaces, trailing comma, empty)
- is_playlist_excluded against fixtures: id token (22 chars), name token
  (__obs vs _obs, case difference does not match), url token, token matching
  nothing
- effective_exclude_names combining explicit + env (dedup, order)
"""
from lib.exclusion import (
    build_exclude_tokens,
    effective_exclude_names,
    is_playlist_excluded,
    load_exclude_names,
)

ID_TOKEN = "7891EGVL0dNKc7OXH08c77"  # 22 chars -> id-mode token


def _playlist(playlist_id="other-id", name="Other Playlist", playlist_url=""):
    return {"id": playlist_id, "name": name, "playlist_url": playlist_url}


# ---------------------------------------------------------------- load_exclude_names

def test_load_exclude_names_splits_on_commas_and_trims(monkeypatch):
    monkeypatch.setenv("PLAYLISTS_EXCLUDE", "__obs, _orc , 7891EGVL0dNKc7OXH08c77")
    assert load_exclude_names() == ["__obs", "_orc", "7891EGVL0dNKc7OXH08c77"]


def test_load_exclude_names_trailing_comma_and_empties_dropped(monkeypatch):
    monkeypatch.setenv("PLAYLISTS_EXCLUDE", "__obs, , ,")
    assert load_exclude_names() == ["__obs"]


def test_load_exclude_names_empty_when_unset(monkeypatch):
    monkeypatch.delenv("PLAYLISTS_EXCLUDE", raising=False)
    assert load_exclude_names() == []


# ---------------------------------------------------------------- build_exclude_tokens / is_playlist_excluded

def test_id_token_matches_playlist_by_id():
    tokens = build_exclude_tokens([ID_TOKEN])
    assert is_playlist_excluded(_playlist(playlist_id=ID_TOKEN), tokens) is True
    assert is_playlist_excluded(_playlist(playlist_id="different-id"), tokens) is False


def test_name_token_exact_match():
    tokens = build_exclude_tokens(["__obs"])
    assert is_playlist_excluded(_playlist(name="__obs"), tokens) is True


def test_name_token_case_does_not_match():
    tokens = build_exclude_tokens(["__obs"])
    assert is_playlist_excluded(_playlist(name="__OBS"), tokens) is False
    assert is_playlist_excluded(_playlist(name="_obs"), tokens) is False


def test_name_token_does_not_match_unrelated_playlist():
    tokens = build_exclude_tokens(["__obs"])
    assert is_playlist_excluded(_playlist(name="Something Else", playlist_id="other-id"), tokens) is False


def test_url_token_matches_by_extracted_id():
    url = f"https://open.spotify.com/playlist/{ID_TOKEN}"
    tokens = build_exclude_tokens([url])
    assert is_playlist_excluded(_playlist(playlist_id=ID_TOKEN), tokens) is True
    assert is_playlist_excluded(_playlist(playlist_id="other-id"), tokens) is False


def test_token_matching_nothing_excludes_nothing():
    tokens = build_exclude_tokens(["__obs"])
    assert is_playlist_excluded(_playlist(name="Something Else"), tokens) is False


def test_match_url_name_token_matches_playlist_url():
    url = "https://open.spotify.com/playlist/shortid"
    tokens = build_exclude_tokens([url])  # "shortid" is 8 chars -> name-mode token
    pl = _playlist(playlist_url=url)
    assert is_playlist_excluded(pl, tokens, match_url=True) is True
    assert is_playlist_excluded(pl, tokens, match_url=False) is False


# ---------------------------------------------------------------- effective_exclude_names

def test_effective_exclude_names_env_only(monkeypatch):
    monkeypatch.setenv("PLAYLISTS_EXCLUDE", "__obs")
    assert effective_exclude_names() == ["__obs"]


def test_effective_exclude_names_empty_when_unset(monkeypatch):
    monkeypatch.delenv("PLAYLISTS_EXCLUDE", raising=False)
    assert effective_exclude_names() == []


def test_effective_exclude_names_combines_explicit_then_env(monkeypatch):
    monkeypatch.setenv("PLAYLISTS_EXCLUDE", "__obs")
    assert effective_exclude_names(["_orc"]) == ["_orc", "__obs"]


def test_effective_exclude_names_dedupes_preserving_order(monkeypatch):
    monkeypatch.setenv("PLAYLISTS_EXCLUDE", "__obs,_orc")
    assert effective_exclude_names(["_orc", "__obs"]) == ["_orc", "__obs"]
