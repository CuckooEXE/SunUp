"""To Scale — daily puzzle builder.

Reads data/toscale/objects.json (the object bank) and returns one puzzle per day:

    {"rounds": [{"reference": <object>, "target": <object>, "ratio": target.size / reference.size}, ... x5]}

Every object carries everything the page needs to draw and describe it, so the game only ever
fetches the day's own file:

    {"id", "name", "dimension": "height"|"length", "measure", "size" (metres), "note",
     "glyph": "🦒" [, "straighten": true]   -- or --   "svg": {"box": [w, h], "d": "<path>"}}

Rules for a day (checked again after generation; the build fails loudly if any is broken):
  * five pairs, no object used twice in the day;
  * target/reference is between 1/6 and 6 and at least 15% away from 1;
  * the two objects of a pair never share the same artwork (no disc-next-to-disc rounds);
  * one pair is anchored in each fifth of the size range, so every day runs from small to huge.

Deterministic: random.Random(SEED). Python 3.9, standard library only.
"""
import json
import math
import random
import re
import unicodedata
from pathlib import Path

SEED = 20260112
DAYS = 180
ROUNDS = 5
MAX_RATIO = 6.0       # the larger of a pair is at most 6x the smaller ...
MIN_RATIO_GAP = 1.15  # ... and at least 15% bigger, so it is never "about the same"
MIN_OBJECTS = 120
MIN_PARTNERS = 3      # every object must have at least this many legal partners

DIMENSIONS = ("height", "length")
MEASURES = ("height", "length", "width", "diameter", "wingspan")
OBJECT_KEYS = {"id", "name", "glyph", "shape", "straighten", "dimension", "measure", "size", "note"}
ID_RE = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$")
PATH_RE = re.compile(r"^[Mm][0-9MmLlHhVvCcSsQqTtAaZz .,\-]*$")
INVISIBLE = {"️", "‍"}  # variation selector 16, zero-width joiner

META = {"rounds": ROUNDS}


def _is_number(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def _check_shapes(shapes, errors):
    if not isinstance(shapes, dict):
        errors.append("'shapes' must be an object")
        return
    for key, shape in shapes.items():
        where = "shape %r" % key
        if not isinstance(shape, dict):
            errors.append("%s: must be an object" % where)
            continue
        box = shape.get("box")
        if not (isinstance(box, list) and len(box) == 2 and all(_is_number(v) and v > 0 for v in box)):
            errors.append("%s: 'box' must be [width, height] with positive numbers" % where)
        d = shape.get("d")
        if d is not None and not (isinstance(d, str) and PATH_RE.match(d)):
            errors.append("%s: 'd' must be an SVG path string starting with M" % where)
        extra = set(shape) - {"box", "d"}
        if extra:
            errors.append("%s: unknown key(s) %s" % (where, ", ".join(sorted(extra))))


def _check_glyph(glyph, where, errors):
    if not isinstance(glyph, str) or not glyph or len(glyph) > 8:
        errors.append("%s: 'glyph' must be a single emoji" % where)
        return
    for ch in glyph:
        if ch in INVISIBLE:
            continue
        try:
            unicodedata.name(ch)
        except ValueError:
            errors.append("%s: glyph character U+%04X is not in Unicode %s (keep to Unicode 13 or older)"
                          % (where, ord(ch), unicodedata.unidata_version))


def _check_objects(objects, shapes, errors):
    if not isinstance(objects, list):
        errors.append("'objects' must be a list")
        return
    seen_ids, seen_names, used_shapes = set(), set(), set()
    for n, obj in enumerate(objects):
        if not isinstance(obj, dict):
            errors.append("object #%d: must be an object" % n)
            continue
        oid = obj.get("id")
        where = "object %r" % oid if isinstance(oid, str) else "object #%d" % n
        if not (isinstance(oid, str) and ID_RE.match(oid)):
            errors.append("%s: 'id' must be lower-case words joined by hyphens" % where)
        elif oid in seen_ids:
            errors.append("%s: duplicate id" % where)
        else:
            seen_ids.add(oid)
        name = obj.get("name")
        if not (isinstance(name, str) and name.strip()):
            errors.append("%s: missing 'name'" % where)
        elif name in seen_names:
            errors.append("%s: duplicate name %r" % (where, name))
        else:
            seen_names.add(name)
        extra = set(obj) - OBJECT_KEYS
        if extra:
            errors.append("%s: unknown key(s) %s" % (where, ", ".join(sorted(extra))))
        has_glyph, has_shape = "glyph" in obj, "shape" in obj
        if has_glyph == has_shape:
            errors.append("%s: needs exactly one of 'glyph' or 'shape'" % where)
        if has_glyph:
            _check_glyph(obj["glyph"], where, errors)
        if has_shape:
            if not isinstance(shapes, dict) or obj["shape"] not in shapes:
                errors.append("%s: unknown shape %r" % (where, obj["shape"]))
            else:
                used_shapes.add(obj["shape"])
        if "straighten" in obj and not (obj["straighten"] is True and has_glyph):
            errors.append("%s: 'straighten' may only be true, and only with a glyph" % where)
        if obj.get("dimension") not in DIMENSIONS:
            errors.append("%s: 'dimension' must be one of %s" % (where, ", ".join(DIMENSIONS)))
        if "measure" in obj and obj["measure"] not in MEASURES:
            errors.append("%s: 'measure' must be one of %s" % (where, ", ".join(MEASURES)))
        size = obj.get("size")
        if not (_is_number(size) and size > 0):
            errors.append("%s: 'size' must be a positive number of metres" % where)
        note = obj.get("note")
        if not (isinstance(note, str) and note.strip()):
            errors.append("%s: missing 'note'" % where)
    if isinstance(shapes, dict):
        for key in sorted(set(shapes) - used_shapes):
            errors.append("shape %r is not used by any object" % key)
    if len(objects) < MIN_OBJECTS:
        errors.append("only %d objects; the bank needs at least %d" % (len(objects), MIN_OBJECTS))


def _art_key(obj):
    return "glyph:" + obj["glyph"] if "glyph" in obj else "shape:" + obj["shape"]


def _pair_ok(a, b):
    """May a and b share a round?"""
    if a["id"] == b["id"] or _art_key(a) == _art_key(b):
        return False
    big, small = max(a["size"], b["size"]), min(a["size"], b["size"])
    return MIN_RATIO_GAP <= big / small <= MAX_RATIO


def load_bank(data_dir):
    """Read, validate and return (objects, shapes). Raises SystemExit listing every problem."""
    path = Path(data_dir) / "objects.json"
    try:
        bank = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise SystemExit("toscale: cannot read %s: %s" % (path, exc))
    errors = []
    if not isinstance(bank, dict):
        raise SystemExit("toscale: %s must hold an object with 'shapes' and 'objects'" % path)
    shapes, objects = bank.get("shapes", {}), bank.get("objects")
    _check_shapes(shapes, errors)
    _check_objects(objects, shapes, errors)
    if not errors:
        for obj in objects:
            partners = sum(1 for other in objects if _pair_ok(obj, other))
            if partners < MIN_PARTNERS:
                errors.append("object %r: only %d legal partner(s) within %gx of its size; add neighbours or remove it"
                              % (obj["id"], partners, MAX_RATIO))
    if errors:
        raise SystemExit("toscale: %d problem(s) in %s\n  - %s" % (len(errors), path, "\n  - ".join(errors)))
    return objects, shapes


def _num(v):
    """Compact number for path data: 6.0 -> '6', 2.591 -> '2.591'."""
    return ("%.6f" % v).rstrip("0").rstrip(".")


def _public(obj, shapes):
    """The object as the game receives it."""
    out = {
        "id": obj["id"],
        "name": obj["name"],
        "dimension": obj["dimension"],
        "measure": obj.get("measure", obj["dimension"]),
        "size": obj["size"],
        "note": obj["note"],
    }
    if "glyph" in obj:
        out["glyph"] = obj["glyph"]
        if obj.get("straighten"):
            out["straighten"] = True
    else:
        shape = shapes[obj["shape"]]
        w, h = shape["box"]
        out["svg"] = {"box": [w, h], "d": shape.get("d") or "M0 0H%sV%sH0Z" % (_num(w), _num(h))}
    return out


def _make_days(objects, rng):
    n = len(objects)
    by_size = sorted(range(n), key=lambda i: (objects[i]["size"], objects[i]["id"]))
    bands = [by_size[k * n // ROUNDS:(k + 1) * n // ROUNDS] for k in range(ROUNDS)]
    partners = [[j for j in range(n) if _pair_ok(objects[i], objects[j])] for i in range(n)]
    # Objects with few possible partners (the ant, Everest) are asked for less often,
    # so the same handful of pairings does not come round every week.
    weight = [min(1.0, len(partners[i]) / 10.0) for i in range(n)]
    uses = [0] * n
    pair_uses = {}     # frozenset({i, j}) -> times used
    ordered_uses = {}  # (reference, target) -> times used

    def load(i):
        return uses[i] / weight[i]

    days = []
    for day in range(DAYS):
        taken = set()
        rounds = []
        band_order = list(range(ROUNDS))
        rng.shuffle(band_order)
        for b in band_order:
            anchors = sorted((i for i in bands[b] if i not in taken), key=lambda i: (load(i), rng.random()))
            chosen = None
            for a in anchors:
                options = [j for j in partners[a] if j not in taken]
                if options:
                    mate = min(options, key=lambda j: (pair_uses.get(frozenset((a, j)), 0), load(j), rng.random()))
                    chosen = (a, mate)
                    break
            if chosen is None:
                raise SystemExit("toscale: day %d: no legal pair left in size band %d" % (day, b))
            a, mate = chosen
            first, second = (a, mate) if rng.random() < 0.5 else (mate, a)
            if ordered_uses.get((first, second), 0) > ordered_uses.get((second, first), 0):
                first, second = second, first
            ordered_uses[(first, second)] = ordered_uses.get((first, second), 0) + 1
            key = frozenset((a, mate))
            pair_uses[key] = pair_uses.get(key, 0) + 1
            for i in (a, mate):
                uses[i] += 1
                taken.add(i)
            rounds.append((first, second))
        days.append(rounds)
    return days


def _verify(days, objects):
    for d, rounds in enumerate(days):
        ids = [objects[i]["id"] for pair in rounds for i in pair]
        if len(rounds) != ROUNDS or len(set(ids)) != 2 * ROUNDS:
            raise SystemExit("toscale: day %d repeats an object or has the wrong number of rounds" % d)
        for ref, tgt in rounds:
            if not _pair_ok(objects[ref], objects[tgt]):
                raise SystemExit("toscale: day %d pairs %s with %s illegally"
                                 % (d, objects[ref]["id"], objects[tgt]["id"]))


def build(data_dir, out_dir):
    objects, shapes = load_bank(data_dir)
    days = _make_days(objects, random.Random(SEED))
    _verify(days, objects)
    public = [_public(obj, shapes) for obj in objects]
    puzzles = []
    for rounds in days:
        puzzles.append({"rounds": [
            {"reference": public[ref], "target": public[tgt],
             "ratio": round(objects[tgt]["size"] / objects[ref]["size"], 6)}
            for ref, tgt in rounds
        ]})
    return puzzles


if __name__ == "__main__":
    # Quick bank report:  python3 tools/builders/toscale.py
    root = Path(__file__).resolve().parent.parent.parent
    objs, _shapes = load_bank(root / "data" / "toscale")
    plan = _make_days(objs, random.Random(SEED))
    _verify(plan, objs)
    counts = {}
    pairs = set()
    for rounds in plan:
        for ref, tgt in rounds:
            pairs.add(frozenset((ref, tgt)))
            for i in (ref, tgt):
                counts[i] = counts.get(i, 0) + 1
    sizes = sorted(o["size"] for o in objs)
    print("%d objects, %g m to %g m" % (len(objs), sizes[0], sizes[-1]))
    print("%d days, %d distinct pairings" % (len(plan), len(pairs)))
    print("appearances per object: min %d, max %d, never used: %d"
          % (min(counts.values()), max(counts.values()), len(objs) - len(counts)))
