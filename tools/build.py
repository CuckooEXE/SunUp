#!/usr/bin/env python3
"""Regenerate the daily puzzle files under resources/.

Standard library only (Python 3.9+). Nothing here is needed to *serve* the site:
the generated files are committed, so GitHub Pages just serves the repo as-is.

    python3 tools/build.py            # rebuild every game that is built from data/
    python3 tools/build.py cargo      # rebuild one game
    python3 tools/build.py --imported fiver   # also rebuild an imported game from data/

The games in IMPORTED take their puzzles from an outside corpus, copied into
resources/ as finished files. data/ does not hold them, so a build would replace
them with the older puzzles from data/. The build skips those games unless
--imported is given.

Each game has tools/builders/<slug>.py exposing build(data_dir, out_dir) -> list of puzzles
(JSON-serialisable, one per day). This script writes them to resources/<slug>/<n>.json
and resources/<slug>/meta.json ({"count": N}). Builders may also write their own static
files (word lists, SVGs, ...) into out_dir under non-numeric names.
"""
import importlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))

GAMES = ["fiver", "minigrid", "fourfold", "insideout", "outline", "cargo", "whereabouts", "deepcut", "toscale", "opcode"]
# Games whose resources/ files are imported, not built from data/ (see the docstring).
IMPORTED = {"fiver", "minigrid", "fourfold", "insideout", "outline", "deepcut"}


def write_if_changed(path, text):
    if path.exists() and path.read_text(encoding="utf-8") == text:
        return
    path.write_text(text, encoding="utf-8")


def build_game(slug):
    try:
        mod = importlib.import_module("builders." + slug)
    except ModuleNotFoundError as exc:
        if exc.name != "builders." + slug:
            raise
        print("  %-12s skipped (no tools/builders/%s.py)" % (slug, slug))
        return
    out = ROOT / "resources" / slug
    out.mkdir(parents=True, exist_ok=True)
    puzzles = mod.build(ROOT / "data" / slug, out)
    if not puzzles:
        raise SystemExit("%s: builder returned no puzzles" % slug)
    # Write only what changed and delete only what is stale: rewriting every file makes
    # sync tools (iCloud, Dropbox) spawn conflict copies, and keeps git diffs small.
    for i, puzzle in enumerate(puzzles):
        write_if_changed(out / ("%d.json" % i), json.dumps(puzzle, ensure_ascii=False, separators=(",", ":")))
    for old in out.glob("*.json"):
        if old.stem.isdigit() and int(old.stem) >= len(puzzles):
            old.unlink()
    meta = {"count": len(puzzles)}
    meta.update(getattr(mod, "META", {}))
    write_if_changed(out / "meta.json", json.dumps(meta, ensure_ascii=False))
    print("  %-12s %d days" % (slug, len(puzzles)))


def main(argv):
    args = argv[1:]
    imported = "--imported" in args
    targets = [a for a in args if a != "--imported"] or GAMES
    unknown = [t for t in targets if t not in GAMES]
    if unknown:
        raise SystemExit("unknown game(s): %s" % ", ".join(unknown))
    print("Building resources/")
    for slug in targets:
        if slug in IMPORTED and not imported:
            print("  %-12s skipped (imported puzzles; use --imported to rebuild from data/)" % slug)
            continue
        build_game(slug)


if __name__ == "__main__":
    main(sys.argv)
