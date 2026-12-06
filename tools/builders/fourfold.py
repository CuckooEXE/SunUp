"""Fourfold builder: data/fourfold/puzzles.json -> one puzzle per day.

Source format (data/fourfold/puzzles.json):

    [
      {"note": "optional reminder of the intended red herring (ignored by the build)",
       "groups": [
        {"title": "Things with keys", "level": 0, "words": ["PIANO", "MAP", "LAPTOP", "LOCK"]},
        ... exactly four groups, one of each level 0..3 ...
      ]},
      ...
    ]

Output (resources/fourfold/<n>.json):

    {"groups": [{"title": ..., "level": 0, "words": [...]}, ... sorted by level ...]}

The tile layout is NOT decided here: the client shuffles the sixteen words with
Sunup.rng(day) so that everyone sees the same board on the same day.

Every rule below is checked and the build fails loudly on the first bank that breaks one.
"""
import json
import random
import re

SEED = 40404
MAX_WORD_LEN = 12          # characters, including any space / hyphen / apostrophe
MAX_TITLE_LEN = 44
MIN_PUZZLES = 120
WORD_RE = re.compile(r"^[A-Z0-9][A-Z0-9 '&.\-]*$")


def _fail(errors):
    raise SystemExit("fourfold: %d problem(s) in puzzles.json\n  - %s" % (len(errors), "\n  - ".join(errors)))


def validate(bank):
    """Return a list of human-readable problems (empty when the bank is clean)."""
    errors = []
    if not isinstance(bank, list):
        return ["top level must be a list of puzzles"]
    seen_titles = {}
    seen_sets = {}
    for n, puzzle in enumerate(bank):
        where = "puzzle %d" % n
        groups = puzzle.get("groups") if isinstance(puzzle, dict) else None
        if not isinstance(groups, list) or len(groups) != 4:
            errors.append("%s: needs exactly 4 groups" % where)
            continue
        levels = []
        words_seen = {}
        for g in groups:
            if not isinstance(g, dict):
                errors.append("%s: group is not an object" % where)
                continue
            title = g.get("title")
            level = g.get("level")
            words = g.get("words")
            if not isinstance(title, str) or not title.strip():
                errors.append("%s: group without a title" % where)
                title = "?"
            gw = "%s [%s]" % (where, title)
            if title != title.strip():
                errors.append("%s: title has stray whitespace" % gw)
            if len(title) > MAX_TITLE_LEN:
                errors.append("%s: title longer than %d characters" % (gw, MAX_TITLE_LEN))
            if isinstance(level, bool) or not isinstance(level, int) or level not in (0, 1, 2, 3):
                errors.append("%s: level must be 0, 1, 2 or 3" % gw)
            else:
                levels.append(level)
            if not isinstance(words, list) or len(words) != 4:
                errors.append("%s: needs exactly 4 words" % gw)
                continue
            ok = True
            for w in words:
                if not isinstance(w, str) or not w:
                    errors.append("%s: empty or non-text word" % gw)
                    ok = False
                    continue
                if w != w.strip() or "  " in w:
                    errors.append("%s: word %r has stray whitespace" % (gw, w))
                if w != w.upper():
                    errors.append("%s: word %r must be upper case" % (gw, w))
                if len(w) > MAX_WORD_LEN:
                    errors.append("%s: word %r is longer than %d characters" % (gw, w, MAX_WORD_LEN))
                if not WORD_RE.match(w.upper()):
                    errors.append("%s: word %r has unexpected characters" % (gw, w))
                key = w.casefold()
                if key in words_seen:
                    errors.append("%s: word %r appears twice in the puzzle (also in [%s])" % (gw, w, words_seen[key]))
                words_seen[key] = title
            if not ok:
                continue
            tkey = " ".join(title.casefold().split())
            if tkey in seen_titles:
                errors.append("%s: title already used by puzzle %d" % (gw, seen_titles[tkey]))
            else:
                seen_titles[tkey] = n
            skey = frozenset(w.casefold() for w in words)
            if skey in seen_sets:
                errors.append("%s: same four words as a group in puzzle %d" % (gw, seen_sets[skey]))
            else:
                seen_sets[skey] = n
        if sorted(levels) != [0, 1, 2, 3]:
            errors.append("%s: levels must be one each of 0, 1, 2, 3 (got %s)" % (where, sorted(levels)))
        if len(words_seen) != 16 and not any(e.startswith(where) for e in errors):
            errors.append("%s: needs 16 distinct words" % where)
    if len(bank) < MIN_PUZZLES:
        errors.append("only %d puzzles; at least %d are required" % (len(bank), MIN_PUZZLES))
    return errors


def build(data_dir, out_dir):
    src = data_dir / "puzzles.json"
    try:
        bank = json.loads(src.read_text(encoding="utf-8"))
    except ValueError as exc:
        raise SystemExit("fourfold: %s is not valid JSON: %s" % (src, exc))
    errors = validate(bank)
    if errors:
        _fail(errors)
    order = list(range(len(bank)))
    random.Random(SEED).shuffle(order)
    days = []
    for i in order:
        groups = sorted(bank[i]["groups"], key=lambda g: g["level"])
        days.append({"groups": [{"title": g["title"], "level": g["level"], "words": list(g["words"])} for g in groups]})
    return days
