"""Tests for organize.cleanup.grouping - fit_destination path capping (P-11).

Caps destination paths at ~240 characters by shortening the file stem first,
then the album folder consistently for all files in the album. Keeps the
extension and any ` (N)` collision suffix.
"""

import os

from organize.cleanup.grouping import (
    build_plan,
    fit_destination,
    group_files,
)
from lib.tags import scan_audio


class TestFitDestination:
    def test_returns_unchanged_when_under_limit(self):
        dst = "crate/albums/Artist - Album/01 - Artist - Title.mp3"
        assert fit_destination(dst) == dst

    def test_shortens_stem_when_over_limit(self):
        dst = "crate/albums/Artist - Album/01 - Artist - " + "x" * 300 + ".mp3"
        result = fit_destination(dst)
        assert len(result) <= 240
        assert result.endswith(".mp3")
        # folder was not shortened - only the stem
        assert "Artist - Album" in result

    def test_keeps_extension_and_collision_suffix(self):
        dst = "crate/albums/Artist - Album/01 - Artist - " + "x" * 300 + " (2).mp3"
        result = fit_destination(dst)
        assert len(result) <= 240
        assert result.endswith(" (2).mp3")

    def test_shortens_folder_when_stem_cannot_fit(self):
        # Folder so long that even a 1-char stem doesn't fit
        dst = "crate/albums/" + "y" * 300 + "/a.mp3"
        result = fit_destination(dst)
        assert len(result) <= 240
        assert os.path.basename(result) == "a.mp3"


class TestBuildPlanPathCapping:
    def test_caps_destination_under_240_with_255_char_title(
        self, tmp_path, make_tagged_file
    ):
        long_title = "x" * 255
        make_tagged_file(
            filename="crate/albums/Long Artist - Long Album/01.mp3",
            artist="Long Artist",
            albumartist="Long Artist",
            album="Long Album",
            title=long_title,
            track=1,
        )
        make_tagged_file(
            filename="crate/albums/Long Artist - Long Album/02.mp3",
            artist="Long Artist",
            albumartist="Long Artist",
            album="Long Album",
            title="Second Track",
            track=2,
        )
        crate = str(tmp_path / "crate")
        files = scan_audio(crate)
        groups = group_files(files)
        plan = build_plan(groups, crate)

        for src, dst, aa in plan.album_moves:
            assert len(dst) <= 240, (
                f"Destination too long: {dst} ({len(dst)} chars)"
            )

    def test_shortens_album_folder_consistently(self, tmp_path, make_tagged_file):
        long_title = "x" * 255
        make_tagged_file(
            filename="crate/albums/Same Folder Name/01.mp3",
            artist="Same Artist",
            albumartist="Same Artist",
            album="Same Folder Name",
            title=long_title,
            track=1,
        )
        make_tagged_file(
            filename="crate/albums/Same Folder Name/02.mp3",
            artist="Same Artist",
            albumartist="Same Artist",
            album="Same Folder Name",
            title="y" * 200,
            track=2,
        )
        crate = str(tmp_path / "crate")
        files = scan_audio(crate)
        groups = group_files(files)
        plan = build_plan(groups, crate)

        folders = {
            os.path.basename(os.path.dirname(dst))
            for src, dst, aa in plan.album_moves
        }
        assert len(folders) == 1, f"Expected 1 album folder, got {folders}"
        for src, dst, aa in plan.album_moves:
            assert len(dst) <= 240, (
                f"Destination too long: {dst} ({len(dst)} chars)"
            )
