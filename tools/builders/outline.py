"""Outline — name the country from its silhouette.

Source content (data/outline/):
    countries.json   one row per country: code, name, lat, lon, daily[, alt]
                     lat/lon is a rough centre point; "daily": true puts the country in the
                     answer pool; "alt" lists other names the type-ahead should accept.
    shapes/<cc>.svg  one silhouette per country: a single black path in a 1024x1024 box,
                     traced from png/ by data/outline/trace.py
    png/             the source outline images and country list (tools/fetch.py outline)
    SOURCES.md       where it all came from

build() writes, under resources/outline/:
    countries.json   the guess table the page loads (every country that has a shape), in file order
    shapes/<cc>.svg  the silhouettes, checked and copied unchanged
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

    pool = sorted(row["code"] for row in rows if row["daily"])
    if not pool:
        raise SystemExit("outline: nothing is marked \"daily\": true")
    random.Random(SEED).shuffle(pool)
    return [{"code": code} for code in pool]
