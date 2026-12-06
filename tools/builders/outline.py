"""Outline — name the country from its silhouette.

Source content (data/outline/):
    countries.json   one row per country: code, name, lat, lon, daily[, alt]
                     lat/lon is a rough centre point; "daily": true puts the country in the
                     answer pool; "alt" lists other names the type-ahead should accept.
    shapes/<cc>.svg  silhouettes exactly as published by the mapsicon project
    SOURCES.md       where both came from, and their licences

build() writes, under resources/outline/:
    countries.json   the guess table the page loads (every country that has a shape)
    shapes/<cc>.svg  cleaned, single-line SVGs with no colour of their own
and returns one puzzle per day: {"code": "fr"}.

The data folder was filled once from the upstream downloads with

    python3 tools/builders/outline.py import <mapsicon>/all <mledoze>/countries.json

which is kept here so the provenance is reproducible. Re-running it overwrites hand edits
made to data/outline/countries.json.
"""
import json
import random
import re
import shutil
import sys
import unicodedata
from pathlib import Path
try:
    from builders.common import write_if_changed
except ImportError:  # run directly as a script
    from common import write_if_changed

SEED = 20260607

# ---------------------------------------------------------------------------------------
# build
# ---------------------------------------------------------------------------------------

_NUM = re.compile(r"-?\d*\.\d+|-?\d+\.?")
_PATH_OK = re.compile(r"^[MmLlHhVvCcSsQqTtAaZz0-9.,\s-]+$")
_TRANSFORM_OK = re.compile(r"^[a-z0-9.,\s()+-]+$")


def _num(text, places=1):
    """Shortest sensible spelling of a number: '1024.000000' -> '1024', '402.498047' -> '402.5'."""
    value = round(float(text), places)
    if value == int(value):
        return str(int(value))
    return ("%.*f" % (places, value)).rstrip("0")


def _tidy_path(d):
    d = _NUM.sub(lambda m: _num(m.group(0)), d)
    d = re.sub(r"[\s,]+", " ", d).strip()
    d = re.sub(r"\s*([A-Za-z])\s*", r"\1", d)     # no spaces needed around command letters
    return d.replace(" -", "-")                    # a minus sign separates numbers by itself


def clean_svg(text, label="svg"):
    """Reduce an upstream silhouette to <svg viewBox><g transform?><path d/>…</g></svg>.

    Drops the XML prolog, doctype, metadata, ids, editor attributes and the hard-coded fill,
    so the page decides the colour. Only path geometry survives, and it is checked against a
    whitelist of path characters so nothing else can ride along.
    """
    box = re.search(r"<svg\b[^>]*\bviewBox=\"([^\"]+)\"", text)
    if not box:
        raise ValueError("%s: no viewBox" % label)
    nums = box.group(1).replace(",", " ").split()
    if len(nums) != 4:
        raise ValueError("%s: odd viewBox %r" % (label, box.group(1)))
    view = " ".join(_num(n, 2) for n in nums)

    transform = ""
    group = re.search(r"<g\b[^>]*\btransform=\"([^\"]+)\"", text)
    if group:
        raw = group.group(1)
        if not _TRANSFORM_OK.match(raw):
            raise ValueError("%s: unexpected transform %r" % (label, raw))
        transform = re.sub(r"\s+", " ", _NUM.sub(lambda m: _num(m.group(0), 4), raw)).strip()
    if len(re.findall(r"<g\b", text)) > 1 or re.search(r"<path\b[^>]*\btransform=", text):
        raise ValueError("%s: nested groups / path transforms are not handled" % label)

    paths = re.findall(r"<path\b[^>]*?\bd=\"([^\"]*)\"", text, flags=re.S)
    if not paths or len(paths) != len(re.findall(r"<path\b", text)):
        raise ValueError("%s: could not read every <path>" % label)
    out = ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="%s">' % view]
    out.append('<g transform="%s">' % transform if transform else "<g>")
    for d in paths:
        if not _PATH_OK.match(d):
            raise ValueError("%s: unexpected characters in path data" % label)
        out.append('<path d="%s"/>' % _tidy_path(d))
    out.append("</g></svg>")
    return "".join(out)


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
        raw = (src / (code + ".svg")).read_text(encoding="utf-8")
        write_if_changed((dst / (code + ".svg")), clean_svg(raw, code), encoding="utf-8")

    table = []
    for row in sorted(rows, key=lambda r: (fold(r["name"]), r["code"])):
        entry = {"code": row["code"], "name": row["name"], "lat": row["lat"], "lon": row["lon"]}
        if row.get("alt"):
            entry["alt"] = row["alt"]
        table.append(entry)
    write_if_changed((out_dir / "countries.json"), 
        json.dumps(table, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    pool = sorted(row["code"] for row in rows if row.get("daily") is True)
    if not pool:
        raise SystemExit("outline: nothing is marked \"daily\": true")
    random.Random(SEED).shuffle(pool)
    return [{"code": code} for code in pool]


# ---------------------------------------------------------------------------------------
# one-off import from the upstream downloads (see the module docstring)
# ---------------------------------------------------------------------------------------

# Answer pool = every sovereign state that has a silhouette, plus these well-known places
# that are not sovereign states in the source table. Everything else is guess-only.
EXTRA_DAILY = ["eh", "fk", "gf", "gl", "hk", "nc", "pr", "tw"]

# Other names people type. "Saint X" also gets "St X" automatically.
ALIASES = {
    "ae": ["UAE", "Emirates"],
    "ba": ["Bosnia"],
    "bn": ["Brunei Darussalam"],
    "bq": ["Bonaire, Sint Eustatius and Saba"],
    "bs": ["The Bahamas"],
    "cd": ["Democratic Republic of the Congo", "Congo-Kinshasa", "Zaire"],
    "cf": ["CAR"],
    "cg": ["Republic of the Congo", "Congo-Brazzaville"],
    "ci": ["Côte d'Ivoire"],
    "cv": ["Cabo Verde"],
    "cz": ["Czech Republic"],
    "fk": ["Malvinas"],
    "gb": ["UK", "Great Britain", "Britain"],
    "gm": ["The Gambia"],
    "ir": ["Persia"],
    "kp": ["DPRK"],
    "kr": ["Republic of Korea"],
    "la": ["Lao PDR"],
    "lk": ["Ceylon"],
    "mk": ["Macedonia"],
    "mm": ["Burma"],
    "mo": ["Macao"],
    "nl": ["Holland"],
    "ru": ["Russian Federation"],
    "st": ["Sao Tome"],
    "sz": ["Swaziland"],
    "tl": ["East Timor"],
    "tr": ["Turkey"],
    "tt": ["Trinidad"],
    "us": ["USA", "United States of America", "America"],
    "va": ["Holy See", "Vatican"],
}


# Centre points in the source table that sit far from the middle of the country.
COORD_FIXES = {
    "cl": (-35.5, -71.5),   # source: -30, -71 (well north of the midpoint of a very long country)
    "so": (5.5, 46.0),      # source: 10, 49 (the north-eastern tip)
}


def _coord(value):
    value = round(float(value), 2)
    return int(value) if value == int(value) else value


def import_sources(shapes_dir, table_path, data_dir):
    shapes_dir, data_dir = Path(shapes_dir), Path(data_dir)
    upstream = json.loads(Path(table_path).read_text(encoding="utf-8"))
    by_code = dict((c["cca2"].lower(), c) for c in upstream)

    out_shapes = data_dir / "shapes"
    out_shapes.mkdir(parents=True, exist_ok=True)
    rows, skipped = [], []
    for folder in sorted(shapes_dir.iterdir()):
        code = folder.name
        svg = folder / "vector.svg"
        if not re.match(r"^[a-z]{2}$", code) or not svg.is_file():
            continue
        info = by_code.get(code)
        if info is None or len(info.get("latlng") or []) != 2:
            skipped.append(code)
            continue
        shutil.copyfile(str(svg), str(out_shapes / (code + ".svg")))
        name = info["name"]["common"]
        alt = list(ALIASES.get(code, []))
        if name.startswith("Saint "):
            alt.append("St " + name[len("Saint "):])
        lat, lon = COORD_FIXES.get(code, info["latlng"])
        row = {
            "code": code, "name": name, "lat": _coord(lat), "lon": _coord(lon),
            "daily": bool(info.get("independent")) or code in EXTRA_DAILY,
        }
        if alt:
            row["alt"] = alt
        rows.append(row)

    lines = [json.dumps(row, ensure_ascii=False, separators=(", ", ": ")) for row in rows]
    (data_dir / "countries.json").write_text("[\n" + ",\n".join(lines) + "\n]\n", encoding="utf-8")
    print("imported %d countries (%d in the daily pool)" % (len(rows), sum(1 for r in rows if r["daily"])))
    if skipped:
        print("no table row for: %s" % ", ".join(skipped))


if __name__ == "__main__":
    if len(sys.argv) == 4 and sys.argv[1] == "import":
        root = Path(__file__).resolve().parent.parent.parent
        import_sources(sys.argv[2], sys.argv[3], root / "data" / "outline")
    else:
        raise SystemExit(__doc__)
