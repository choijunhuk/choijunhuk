"""Extract glyph outlines for the profile tile generator.

The tiles embed their lettering as SVG paths, so every visitor sees the same
typefaces without the fonts being installed or downloaded. This helper is
build-time only: generate-profile-tiles.mjs pipes a JSON request to it and
commits the resulting SVGs, so CI never needs the fonts.

Request (stdin):
  {"fonts": {"display": {"file": "BlackHanSans-Regular.ttf"},
             "body": {"file": "NotoSansKR-VF.ttf", "wght": 500}},
   "chars": {"display": "최준혁", "body": "안녕하세요"}}

Response (stdout):
  {"display": {"upm": 1000, "glyphs": {"최": {"d": "M..", "adv": 1000}}}, ...}

Font files are looked up in PROFILE_FONT_DIRS (os.pathsep separated), then in
the usual per-user and system font folders. Requires: pip install fonttools
"""

import json
import os
import sys
from pathlib import Path

from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer


def font_dirs():
    configured = os.environ.get("PROFILE_FONT_DIRS", "")
    dirs = [Path(entry) for entry in configured.split(os.pathsep) if entry]
    local = os.environ.get("LOCALAPPDATA")
    if local:
        dirs.append(Path(local) / "Microsoft" / "Windows" / "Fonts")
    dirs.append(Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts")
    dirs += [Path.home() / "Library" / "Fonts", Path("/Library/Fonts"),
             Path.home() / ".local" / "share" / "fonts", Path("/usr/share/fonts")]
    return dirs


def locate(file_name):
    for directory in font_dirs():
        if not directory.is_dir():
            continue
        direct = directory / file_name
        if direct.is_file():
            return direct
        for match in directory.rglob(file_name):
            return match
    raise SystemExit(f"Font not found: {file_name}. Install it or set PROFILE_FONT_DIRS.")


def load(spec):
    font = TTFont(locate(spec["file"]))
    if "fvar" in font:
        axes = {"wght": spec.get("wght", 400)}
        font = instancer.instantiateVariableFont(font, axes, inplace=False)
    return font


def outline(font, chars):
    glyph_set = font.getGlyphSet()
    cmap = font.getBestCmap()
    glyphs = {}
    for char in sorted(set(chars)):
        name = cmap.get(ord(char))
        if name is None:
            raise SystemExit(f"Glyph missing for {char!r} (U+{ord(char):04X})")
        pen = SVGPathPen(glyph_set, ntos=lambda value: str(round(value)))
        glyph_set[name].draw(pen)
        glyphs[char] = {"d": pen.getCommands(), "adv": glyph_set[name].width}
    return {"upm": font["head"].unitsPerEm, "glyphs": glyphs}


def main():
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    request = json.load(sys.stdin)
    response = {}
    for key, spec in request["fonts"].items():
        response[key] = outline(load(spec), request["chars"].get(key, ""))
    json.dump(response, sys.stdout, ensure_ascii=False)


if __name__ == "__main__":
    main()
