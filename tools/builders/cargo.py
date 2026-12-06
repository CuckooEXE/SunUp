"""Cargo — one country per day, shown as a treemap of its goods exports.

Reads (both written by data/cargo/distill.py, see data/cargo/SOURCES.md):
    data/cargo/exports.json     {"meta": {...}, "countries": [{iso2, name, lat, lon, year, total_usd,
                                 products: [{code, name, sector, share}]}]}
    data/cargo/countries.json   [{iso2, name, lat, lon, independent, alt?}]   every accepted guess

Writes:
    resources/cargo/<n>.json          {answer, year, total_usd, products: [{code, name, sector, share}]}
    resources/cargo/countries.json    [{code, name, lat, lon, alt?}]
    resources/cargo/meta.json         count + META below (sector labels, data credit)
"""
import json
import random
import re
import unicodedata
try:
    from builders.common import write_if_changed
except ImportError:  # run directly as a script
    from common import write_if_changed

SEED = 20260427
MIN_TOTAL_USD = 1e9            # a country needs at least this much in goods exports to be an answer
EXTRA_ANSWERS = {"HK", "MO", "TW"}   # economies that are not UN members but have their own trade data
SKIP_ANSWERS = set()           # iso2 codes to keep out of the daily rotation (still valid guesses)

# Merged into meta.json by tools/build.py; filled in by build().
META = {}


def _fold(text):
    """Same folding as game.js: lower-case, no accents, no punctuation."""
    text = unicodedata.normalize("NFD", text.lower())
    text = "".join(ch for ch in text if not unicodedata.combining(ch))
    for a, b in (("ø", "o"), ("æ", "ae"), ("œ", "oe"), ("ð", "d"), ("þ", "th"), ("ß", "ss"), ("ł", "l"), ("đ", "d"), ("ı", "i")):
        text = text.replace(a, b)
    return re.sub(r"[^a-z0-9]+", " ", text).strip()


def _check_place(entry, where):
    lat, lon = entry.get("lat"), entry.get("lon")
    if not isinstance(lat, (int, float)) or not isinstance(lon, (int, float)):
        raise SystemExit("cargo: %s has no coordinates" % where)
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise SystemExit("cargo: %s has coordinates out of range (%r, %r)" % (where, lat, lon))
    if lat == 0 and lon == 0:
        raise SystemExit("cargo: %s sits at 0,0" % where)


def build(data_dir, out_dir):
    data = json.loads((data_dir / "exports.json").read_text(encoding="utf-8"))
    table = json.loads((data_dir / "countries.json").read_text(encoding="utf-8"))
    meta = data["meta"]
    sector_ids = [s["id"] for s in meta["sectors"]]

    # ----- guess table -----
    guesses = []
    seen_codes = set()
    seen_keys = {}
    for c in table:
        code, name = c.get("iso2"), c.get("name")
        if not (isinstance(code, str) and re.match(r"^[A-Z]{2}$", code)) or not name:
            raise SystemExit("cargo: bad country entry %r" % (c,))
        if code in seen_codes:
            raise SystemExit("cargo: duplicate country code %s" % code)
        seen_codes.add(code)
        _check_place(c, name)
        for label in [name] + list(c.get("alt") or []):
            key = _fold(label)
            if not key:
                raise SystemExit("cargo: empty name for %s" % code)
            if seen_keys.get(key, code) != code:
                raise SystemExit("cargo: %r is used by both %s and %s" % (label, seen_keys[key], code))
            seen_keys[key] = code
        entry = {"code": code, "name": name, "lat": c["lat"], "lon": c["lon"]}
        if c.get("alt"):
            entry["alt"] = c["alt"]
        guesses.append(entry)
    guesses.sort(key=lambda e: _fold(e["name"]))
    independent = dict((c["iso2"], bool(c.get("independent"))) for c in table)

    # ----- answers -----
    pool = []
    for c in data["countries"]:
        code = c["iso2"]
        if code not in seen_codes:
            raise SystemExit("cargo: %s has exports but is not in countries.json" % code)
        products = c["products"]
        total = sum(p["share"] for p in products)
        if abs(total - 1.0) > 0.002:
            raise SystemExit("cargo: shares for %s sum to %.4f" % (code, total))
        for p in products:
            if not (0 < p["share"] <= 1) or p["sector"] not in sector_ids or not p["name"] or not p["code"]:
                raise SystemExit("cargo: bad product for %s: %r" % (code, p))
        if not c["total_usd"] > 0:
            raise SystemExit("cargo: %s has no export total" % code)
        if c["total_usd"] < MIN_TOTAL_USD or code in SKIP_ANSWERS:
            continue
        if not (independent[code] or code in EXTRA_ANSWERS):
            continue
        pool.append(c)
    if len(pool) < 30:
        raise SystemExit("cargo: only %d countries qualify as answers" % len(pool))

    pool.sort(key=lambda c: c["iso2"])
    random.Random(SEED).shuffle(pool)

    puzzles = []
    for c in pool:
        products = sorted(c["products"], key=lambda p: (-p["share"], p["code"]))
        puzzles.append({
            "answer": c["iso2"],
            "year": c["year"],
            "total_usd": c["total_usd"],
            "products": [{"code": p["code"], "name": p["name"], "sector": p["sector"], "share": p["share"]} for p in products],
        })

    write_if_changed((out_dir / "countries.json"), 
        json.dumps(guesses, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    META.clear()
    META.update({
        "sectors": meta["sectors"],
        "year": meta["year"],
        "credit": "Trade data: BACI %s (%s, year %d), CEPII — Gaulier & Zignago (2010) — Etalab Open Licence 2.0. "
                  "Country names and coordinates: mledoze/countries, ODbL 1.0."
                  % (meta.get("version", ""), meta.get("revision", ""), meta["year"]),
        "source_url": meta["source_url"],
    })
    return puzzles
