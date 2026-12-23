"""The release workflow names everything after VERSION: an empty or odd one breaks the build."""

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def test_version_has_release_notes():
    version = (ROOT / "VERSION").read_text(encoding="utf-8").strip()
    assert re.fullmatch(r"\d+\.\d+\.\d+", version)
    notes = ROOT / ".github" / "release-notes"
    if notes.is_dir():  # not part of the program folder
        assert (notes / f"v{version}.md").is_file()
