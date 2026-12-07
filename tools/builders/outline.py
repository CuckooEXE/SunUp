"""Outline — name the country from its silhouette.

Source content (data/outline/):
    countries.json   one row per country: code, name, lat, lon, daily[, alt]
                     lat/lon is a rough centre point; "daily": true puts the country in the
                     answer pool; "alt" lists other names the type-ahead should accept.
    shapes/<cc>.svg  one silhouette per country: a single black path in a 1024x1024 box,
                     traced from png/ by data/outline/trace.py
    png/             the source outline images and country list (tools/fetch.py outline)
    SOURCES.md       where it all came from

    facts.json       bonus rounds: one row of sourced facts per country (data/outline/distill_facts.py)
    atlas.json       bonus rounds: country outlines for the neighbour map and the capital pin
    flags/<cc>.png   bonus rounds: one flag per country that has a flag of its own

build() writes, under resources/outline/:
    countries.json   the guess table the page loads (every country that has a shape), in file order
    shapes/<cc>.svg  the silhouettes, checked and copied unchanged
    facts.json, atlas.json, flags/   the bonus-round files, checked and packed (left out, with a
                     printed note, when data/outline/facts.json is not there)
and returns one puzzle per day, the "daily" countries in a fixed shuffle: {"code": "fr"}.
"""
import json
import random
import re
import unicodedata
from pathlib import Path
try:
    from builders.common import write_if_changed
except ImportError:  # run directly as a script
    from common import write_if_changed

SEED = 0

# What data/outline/trace.py writes, and nothing else: one path, path characters only.
_SVG = re.compile(r'^<svg xmlns="http://www\.w3\.org/2000/svg" viewBox="0 0 1024 1024">'
                  r'<path d="([MmLlHhVvCcSsQqTtAaZz0-9., -]+)"/></svg>$')


def fold(text):
    """Accent- and punctuation-insensitive key; the page uses the same rule for matching."""
    text = unicodedata.normalize("NFD", text)
    text = "".join(ch for ch in text if not unicodedata.combining(ch)).lower()
    return re.sub(r"[^a-z0-9]+", " ", text).strip()


def load_countries(data_dir):
    rows = json.loads((Path(data_dir) / "countries.json").read_text(encoding="utf-8"))
    problems = []
    codes, names = set(), {}
    for row in rows:
        code = row.get("code")
        if not isinstance(code, str) or not re.match(r"^[a-z]{2}$", code):
            problems.append("bad code: %r" % (code,))
            continue
        if code in codes:
            problems.append("duplicate code: %s" % code)
        codes.add(code)
        name = row.get("name")
        if not isinstance(name, str) or not name.strip():
            problems.append("%s: missing name" % code)
            continue
        lat, lon = row.get("lat"), row.get("lon")
        if isinstance(lat, bool) or not isinstance(lat, (int, float)) or not -90 <= lat <= 90:
            problems.append("%s: bad lat %r" % (code, lat))
        if isinstance(lon, bool) or not isinstance(lon, (int, float)) or not -180 <= lon <= 180:
            problems.append("%s: bad lon %r" % (code, lon))
        if not isinstance(row.get("daily"), bool):
            problems.append("%s: daily must be true or false" % code)
        alt = row.get("alt", [])
        if not isinstance(alt, list) or any(not isinstance(a, str) or not a.strip() for a in alt):
            problems.append("%s: alt must be a list of names" % code)
            alt = []
        for label in [name] + alt:
            key = fold(label)
            if not key:
                problems.append("%s: name %r has no letters" % (code, label))
            elif names.get(key, code) != code:
                problems.append("%r is used by both %s and %s" % (label, names[key], code))
            names[key] = code
    if problems:
        raise SystemExit("outline: data/outline/countries.json\n  " + "\n  ".join(problems))
    return rows


def check_svg(text, label):
    if not _SVG.match(text.strip()):
        raise SystemExit("outline: %s is not a single-path silhouette (run data/outline/trace.py)" % label)
    return text.strip()


def build(data_dir, out_dir):
    data_dir, out_dir = Path(data_dir), Path(out_dir)
    rows = load_countries(data_dir)
    codes = set(row["code"] for row in rows)

    src = data_dir / "shapes"
    have = set(p.stem for p in src.glob("*.svg"))
    if codes - have:
        raise SystemExit("outline: no shape for %s" % ", ".join(sorted(codes - have)))
    if have - codes:
        raise SystemExit("outline: shape without a countries.json row: %s" % ", ".join(sorted(have - codes)))

    dst = out_dir / "shapes"
    dst.mkdir(parents=True, exist_ok=True)
    for old in dst.glob("*.svg"):
        if old.stem not in codes:
            old.unlink()
    for code in sorted(codes):
        svg = check_svg((src / (code + ".svg")).read_text(encoding="utf-8"), "shapes/%s.svg" % code)
        write_if_changed((dst / (code + ".svg")), svg, encoding="utf-8")

    table = []
    for row in rows:
        entry = {"code": row["code"], "name": row["name"], "lat": row["lat"], "lon": row["lon"]}
        if row.get("alt"):
            entry["alt"] = row["alt"]
        table.append(entry)
    write_if_changed((out_dir / "countries.json"),
                     json.dumps(table, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    build_bonus(data_dir, out_dir, rows)

    pool = sorted(row["code"] for row in rows if row["daily"])
    if not pool:
        raise SystemExit("outline: nothing is marked \"daily\": true")
    random.Random(SEED).shuffle(pool)
    return [{"code": code} for code in pool]


# ---------------------------------------------------------------------------------------
# bonus rounds
# ---------------------------------------------------------------------------------------

_PNG = b"\x89PNG\r\n\x1a\n"
_TEXT_LISTS = ("capital", "capitalAlt", "languages", "borders", "flagTwins", "alt")


def _is_num(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def check_facts(doc, flags):
    """The problems in a facts document, as a list of strings (empty when it is sound)."""
    problems = []
    rows = doc.get("countries") if isinstance(doc, dict) else None
    if not isinstance(rows, list) or not isinstance(doc.get("sources"), dict):
        return ["facts.json must be {\"sources\": {...}, \"countries\": [...]}"]
    codes, sides = set(), {}
    for row in rows:
        code = row.get("code") if isinstance(row, dict) else None
        if not isinstance(code, str) or not re.match(r"^[a-z]{2}$", code) or code in codes:
            problems.append("bad or repeated code: %r" % (code,))
            continue
        codes.add(code)
        sides[code] = row.get("borders") if isinstance(row.get("borders"), list) else []
    for row in rows:
        code = row.get("code") if isinstance(row, dict) else None
        if code not in codes:
            continue
        if not isinstance(row.get("name"), str) or not row["name"].strip():
            problems.append("%s: missing name" % code)
        for key in _TEXT_LISTS:
            value = row.get(key, [])
            if not isinstance(value, list) or any(not isinstance(v, str) or not v.strip() for v in value):
                problems.append("%s: %s must be a list of text" % (code, key))
        for key in ("borders", "flagTwins"):
            for other in row.get(key, []) if isinstance(row.get(key, []), list) else []:
                if other not in codes or other == code:
                    problems.append("%s: %s names %r, which is not another country here" % (code, key, other))
                elif key == "borders" and code not in sides[other]:
                    problems.append("%s: borders %s, but %s does not border it back" % (code, other, other))
        if "area" in row and not (_is_num(row["area"]) and row["area"] > 0):
            problems.append("%s: bad area" % code)
        for key in ("population", "gdp"):
            if key in row:
                v = row[key]
                if not (isinstance(v, dict) and _is_num(v.get("value")) and v["value"] > 0 and isinstance(v.get("year"), int)):
                    problems.append("%s: %s must be {value, year}" % (code, key))
        pin = row.get("pin")
        if pin is not None and not (isinstance(pin, dict) and isinstance(pin.get("name"), str)
                                    and _is_num(pin.get("lat")) and -90 <= pin["lat"] <= 90
                                    and _is_num(pin.get("lon")) and -180 <= pin["lon"] <= 180):
            problems.append("%s: bad pin" % code)
        money = row.get("currencies", [])
        if not isinstance(money, list) or any(not isinstance(m, dict) or not isinstance(m.get("code"), str)
                                              or not isinstance(m.get("name"), str) for m in money):
            problems.append("%s: currencies must be [{code, name}]" % code)
        towns = row.get("cities", [])
        if not isinstance(towns, list) or any(not (isinstance(t, list) and len(t) == 2 and isinstance(t[0], str)
                                                   and _is_num(t[1]) and t[1] > 0) for t in towns):
            problems.append("%s: cities must be [[name, population]]" % code)
        elif [t[1] for t in towns] != sorted((t[1] for t in towns), reverse=True):
            problems.append("%s: cities must be largest first" % code)
        elif len(towns) > 1 and towns[0][1] == towns[1][1]:
            problems.append("%s: the two largest cities are the same size, so there is no one answer" % code)
        if not isinstance(row.get("flag"), bool):
            problems.append("%s: flag must be true or false" % code)
        elif row["flag"] != (code in flags):
            problems.append("%s: flag is %s but flags/%s.png %s" % (code, str(row["flag"]).lower(), code,
                                                                   "exists" if code in flags else "is missing"))
    return problems


def pack_atlas(atlas, codes):
    """The atlas the page loads: rings as a start point followed by steps (which is also how an
    SVG path is written), and only for countries the facts know."""
    shapes = {}
    for code, rings in sorted(atlas["shapes"].items()):
        if code not in codes:
            continue
        packed = []
        for ring in rings:
            if len(ring) < 6 or len(ring) % 2 or any(not isinstance(v, int) or isinstance(v, bool) for v in ring):
                raise SystemExit("outline: atlas.json: %s has a ring that is not whole-number points" % code)
            out = [ring[0], ring[1]]
            for i in range(2, len(ring), 2):
                out.extend((ring[i] - ring[i - 2], ring[i + 1] - ring[i - 1]))
            packed.append(out)
        shapes[code] = packed
    views = {}
    for code, view in sorted(atlas["views"].items()):
        if code not in shapes:
            continue
        for key in ("main", "near"):
            box = view.get(key)
            if box is not None and not (isinstance(box, list) and len(box) == 4 and box[0] < box[2] and box[1] < box[3]):
                raise SystemExit("outline: atlas.json: %s has a bad %s box" % (code, key))
        if "main" not in view or ("near" in view) != ("pins" in view):
            raise SystemExit("outline: atlas.json: %s needs main, and near together with pins" % code)
        for pin in view.get("pins", []):
            if not (isinstance(pin, list) and len(pin) in (1, 3) and pin[0] in codes):
                raise SystemExit("outline: atlas.json: %s has a bad pin %r" % (code, pin))
        views[code] = view
    return {"unit": atlas["unit"], "shapes": shapes, "views": views}


def build_bonus(data_dir, out_dir, rows):
    facts_path = data_dir / "facts.json"
    if not facts_path.exists():
        for stale in [out_dir / "facts.json", out_dir / "atlas.json"] + sorted((out_dir / "flags").glob("*.png")):
            if stale.exists():
                stale.unlink()
        print("  %-12s no bonus rounds (data/outline/facts.json is missing)" % "outline")
        return
    doc = json.loads(facts_path.read_text(encoding="utf-8"))
    src = data_dir / "flags"
    flags = dict((p.stem, p.read_bytes()) for p in sorted(src.glob("*.png"))) if src.is_dir() else {}
    problems = check_facts(doc, flags)
    problems += ["flags/%s.png is not a PNG" % code for code, blob in sorted(flags.items()) if blob[:8] != _PNG]
    known = set(r.get("code") for r in doc.get("countries", []) if isinstance(r, dict)) if not problems else set()
    if not problems:
        problems += ["%s: no facts row" % row["code"] for row in rows if row["code"] not in known]
    if problems:
        raise SystemExit("outline: data/outline/facts.json\n  " + "\n  ".join(problems))

    # The names people see and type are the game's own (countries.json), so an edit there
    # reaches the bonus rounds without running the distil step again.
    game = dict((row["code"], row) for row in rows)
    table = []
    for row in doc["countries"]:
        entry = dict(row)
        mine = game.get(row["code"])
        if mine:
            entry["name"] = mine["name"]
            entry.pop("alt", None)
            if mine.get("alt"):
                entry["alt"] = mine["alt"]
        table.append(entry)
    write_if_changed(out_dir / "facts.json", json.dumps({"sources": doc["sources"], "countries": table},
                                                        ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    dst = out_dir / "flags"
    dst.mkdir(parents=True, exist_ok=True)
    for old in dst.glob("*.png"):
        if old.stem not in flags:
            old.unlink()
    for code, blob in flags.items():
        path = dst / (code + ".png")
        if not path.exists() or path.read_bytes() != blob:
            path.write_bytes(blob)

    atlas_path = data_dir / "atlas.json"
    if atlas_path.exists():
        atlas = pack_atlas(json.loads(atlas_path.read_text(encoding="utf-8")), known)
        write_if_changed(out_dir / "atlas.json", json.dumps(atlas, separators=(",", ":")), encoding="utf-8")
    elif (out_dir / "atlas.json").exists():
        (out_dir / "atlas.json").unlink()
