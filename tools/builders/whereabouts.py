"""Whereabouts builder: three geotagged photos per day, plus the world map the game draws.

Reads   data/whereabouts/photos.json   photo records (see data/whereabouts/SOURCES.md)
        data/whereabouts/world.json    simplified Natural Earth country outlines
Checks  resources/whereabouts/photos/<id>.jpg exists for every record (the JPEGs are committed;
        data/whereabouts/fetch_photos.py is the one-off tool that puts them there)
Writes  resources/whereabouts/world.svg      equirectangular map: x = (lon + 180) * 100, y = (90 - lat) * 100
        resources/whereabouts/credits.json   attribution for every photo, for the in-game credits list
Returns one puzzle per day: {"rounds": [three photos from different continents and countries]}.

Every photo is used once per cycle; each new cycle deals the photos into new triples. If the number
of photos is not a multiple of three, one or two photos sit a cycle out (a different one each time).
"""
import json
import math
import random
import re
from pathlib import Path
try:
    from builders.common import write_if_changed
except ImportError:  # run directly as a script
    from common import write_if_changed

SEED = 20260101
MIN_DAYS = 180
MIN_PHOTOS = 30
MAX_PER_COUNTRY = 4
MAX_PHOTO_BYTES = 260 * 1000
ATTEMPTS = 300          # shuffles tried per cycle; the best-scoring one is kept
CONTINENTS = ("AF", "AS", "EU", "NA", "SA", "OC")
LICENCE_RE = re.compile(r"^(CC0|Public domain|CC BY(-SA)? [1-4]\.\d( [A-Za-z-]+)?)$")
REQUIRED = ("id", "file", "lat", "lon", "place", "country", "continent", "title", "author",
            "license", "license_url", "source_url")

META = {}


# ---------- photos ----------

def load_photos(data_dir, out_dir):
    photos = json.loads((data_dir / "photos.json").read_text(encoding="utf-8"))
    seen, per_country, problems = set(), {}, []
    for p in photos:
        tag = p.get("id", "?")
        for key in REQUIRED:
            if p.get(key) in (None, ""):
                problems.append("%s: missing %s" % (tag, key))
        if problems and problems[-1].startswith(tag + ":"):
            continue
        if not re.match(r"^[a-z0-9]+$", p["id"]) or p["file"] != p["id"] + ".jpg":
            problems.append("%s: bad id / file name" % tag)
        if p["id"] in seen:
            problems.append("%s: duplicate id" % tag)
        seen.add(p["id"])
        if not (isinstance(p["lat"], (int, float)) and -90 <= p["lat"] <= 90):
            problems.append("%s: latitude out of range" % tag)
        if not (isinstance(p["lon"], (int, float)) and -180 <= p["lon"] <= 180):
            problems.append("%s: longitude out of range" % tag)
        if p["continent"] not in CONTINENTS:
            problems.append("%s: unknown continent %r" % (tag, p["continent"]))
        if not LICENCE_RE.match(p["license"]):
            problems.append("%s: licence %r is not allowed" % (tag, p["license"]))
        if not p["source_url"].startswith("https://commons.wikimedia.org/wiki/File:"):
            problems.append("%s: source_url is not a Commons file page" % tag)
        if not p["license_url"].startswith("https://"):
            problems.append("%s: bad license_url" % tag)
        if "<" in p["author"] or "<" in p["title"]:
            problems.append("%s: markup in author/title" % tag)
        path = out_dir / "photos" / p["file"]
        if not path.is_file():
            problems.append("%s: resources/whereabouts/photos/%s is missing" % (tag, p["file"]))
        else:
            with path.open("rb") as fh:
                magic = fh.read(3)
            if magic != b"\xff\xd8\xff":
                problems.append("%s: not a JPEG" % tag)
            if path.stat().st_size > MAX_PHOTO_BYTES:
                problems.append("%s: larger than %d KB" % (tag, MAX_PHOTO_BYTES // 1000))
        per_country[p["country"]] = per_country.get(p["country"], 0) + 1
    for country, n in sorted(per_country.items()):
        if n > MAX_PER_COUNTRY:
            problems.append("%s: %d photos (max %d per country)" % (country, n, MAX_PER_COUNTRY))
    if len(photos) < MIN_PHOTOS:
        problems.append("only %d photos (need at least %d)" % (len(photos), MIN_PHOTOS))
    if problems:
        raise SystemExit("whereabouts: photos.json problems:\n  " + "\n  ".join(problems))
    return sorted(photos, key=lambda p: p["id"])


# ---------- dealing photos into days ----------

def deal(photos, rng):
    """One attempt at splitting `photos` (count divisible by 3) into triples from three different
    continents and three different countries. Returns a list of triples, or None if it got stuck."""
    buckets = {}
    for p in photos:
        buckets.setdefault(p["continent"], []).append(p)
    for group in buckets.values():
        rng.shuffle(group)
    days = []
    for _ in range(len(photos) // 3):
        # Always draw from the three fullest continents, so none is left over at the end.
        order = sorted(buckets, key=lambda c: (-len(buckets[c]), rng.random()))
        order = [c for c in order if buckets[c]][:3]
        if len(order) < 3:
            return None
        day, countries = [], set()
        for c in order:
            pick = None
            for i in range(len(buckets[c]) - 1, -1, -1):
                if buckets[c][i]["country"] not in countries:
                    pick = buckets[c].pop(i)
                    break
            if pick is None:
                return None
            day.append(pick)
            countries.add(pick["country"])
        days.append(day)
    rng.shuffle(days)
    return days


def penalty(days, seen_pairs):
    """Lower is better: avoid pairing the same two photos again, and days of uniform difficulty."""
    score = 0
    for day in days:
        ids = sorted(p["id"] for p in day)
        for a in range(3):
            for b in range(a + 1, 3):
                if (ids[a], ids[b]) in seen_pairs:
                    score += 10
        levels = [p.get("level", 2) for p in day]
        if levels[0] == levels[1] == levels[2]:
            score += 2 if levels[0] == 2 else 4
    return score


def schedule(photos):
    rng = random.Random(SEED)
    per_cycle = len(photos) // 3
    spare = len(photos) % 3
    cycles = max(2, int(math.ceil(MIN_DAYS / float(per_cycle))))
    sat_out = dict((p["id"], 0) for p in photos)
    last_day, seen_pairs, all_days = {}, set(), []
    for _ in range(cycles):
        pool = list(photos)
        if spare:
            rng.shuffle(pool)
            pool.sort(key=lambda p: sat_out[p["id"]])       # stable: least-rested photos first
            for p in pool[:spare]:
                sat_out[p["id"]] += 1
            pool = sorted(pool[spare:], key=lambda p: p["id"])
        best, best_score = None, None
        for _ in range(ATTEMPTS):
            days = deal(pool, rng)
            if days is None:
                continue
            score = penalty(days, seen_pairs)
            if best is None or score < best_score:
                best, best_score = days, score
            if score == 0:
                break
        if best is None:
            raise SystemExit("whereabouts: cannot deal the photos into days of three different continents "
                             "(is one continent more than a third of the photos?)")
        # Order the cycle so that photos seen most recently come back last (plus a little shuffle):
        # nobody meets the same photo twice within a few weeks.
        slack = max(1.0, per_cycle / 4.0)
        keyed = [(max(last_day.get(p["id"], -1) for p in day) + rng.random() * slack, i) for i, day in enumerate(best)]
        best = [best[i] for _, i in sorted(keyed)]
        for day in best:
            n = len(all_days)
            ids = sorted(p["id"] for p in day)
            for a in range(3):
                for b in range(a + 1, 3):
                    seen_pairs.add((ids[a], ids[b]))
            for p in day:
                last_day[p["id"]] = n
            # Warm up with the most recognisable place, finish with the most obscure.
            day.sort(key=lambda p: (p.get("level", 2), rng.random()))
            all_days.append(day)
    return all_days


def round_record(p):
    return {
        "id": p["id"],
        "photo": "resources/whereabouts/photos/" + p["file"],
        "lat": round(float(p["lat"]), 5), "lon": round(float(p["lon"]), 5),
        "place": p["place"], "country": p["country"],
        "title": p["title"], "author": p["author"],
        "license": p["license"], "license_url": p["license_url"], "source_url": p["source_url"],
    }


# ---------- map ----------

def write_world_svg(data_dir, out_dir):
    world = json.loads((data_dir / "world.json").read_text(encoding="utf-8"))
    scale = int(round(1 / world["unit"]))                    # integer steps per degree (100)
    if scale != 100:
        raise SystemExit("whereabouts: world.json unit must be 0.01")
    width, height = 360 * scale, 180 * scale
    parts = [
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d">' % (width, height),
        "<!-- Country outlines: Natural Earth (public domain). Equirectangular: "
        "x = (lon + 180) * %d, y = (90 - lat) * %d. -->" % (scale, scale),
        '<rect width="%d" height="%d" fill="#cfe3ee"/>' % (width, height),
        '<g id="countries" fill="#ece5d3" stroke="#8a8778" stroke-width="12" stroke-linejoin="round">',
    ]
    vertices = 0

    def extent(country):
        """Bounding-box area: big countries are drawn first, so enclaves (Lesotho, San Marino) end up on top."""
        xs = [v for ring in country["rings"] for v in ring[0::2]]
        ys = [v for ring in country["rings"] for v in ring[1::2]]
        return (max(xs) - min(xs)) * (max(ys) - min(ys))

    for country in sorted(world["countries"], key=lambda c: (-extent(c), c["name"])):
        d = []
        for ring in country["rings"]:
            if len(ring) < 6 or len(ring) % 2:
                raise SystemExit("whereabouts: bad ring in %s" % country["name"])
            px = py = None
            seg = []
            for i in range(0, len(ring), 2):
                lon, lat = ring[i], ring[i + 1]
                if not (-180 * scale <= lon <= 180 * scale and -90 * scale <= lat <= 90 * scale):
                    raise SystemExit("whereabouts: vertex out of range in %s" % country["name"])
                x, y = lon + 180 * scale, 90 * scale - lat
                if px is None:
                    seg.append("M%d %d" % (x, y))
                    seg.append("l")
                else:
                    dx, dy = x - px, y - py
                    pair = "%d%s%d" % (dx, "" if dy < 0 else " ", dy)
                    if len(seg) > 2 and not pair.startswith("-"):
                        pair = " " + pair
                    seg.append(pair)
                px, py = x, y
                vertices += 1
            seg.append("z")
            d.append("".join(seg))
        name = (country["name"].replace("&", "&amp;").replace('"', "&quot;").replace("<", "&lt;"))
        parts.append('<path data-n="%s" d="%s"/>' % (name, "".join(d)))
    parts.append("</g>")
    parts.append("</svg>")
    write_if_changed((out_dir / "world.svg"), "\n".join(parts) + "\n", encoding="utf-8")
    return len(world["countries"]), vertices


# ---------- entry point ----------

def build(data_dir, out_dir):
    data_dir, out_dir = Path(data_dir), Path(out_dir)
    photos = load_photos(data_dir, out_dir)

    by_continent = {}
    for p in photos:
        by_continent[p["continent"]] = by_continent.get(p["continent"], 0) + 1
    if max(by_continent.values()) * 3 > len(photos) - len(photos) % 3:
        raise SystemExit("whereabouts: one continent has more than a third of the photos: %r" % by_continent)

    days = schedule(photos)
    for day in days:
        assert len(day) == 3
        assert len(set(p["continent"] for p in day)) == 3 and len(set(p["country"] for p in day)) == 3

    write_world_svg(data_dir, out_dir)

    credits = [{"title": p["title"], "author": p["author"], "license": p["license"],
                "license_url": p["license_url"], "source_url": p["source_url"]} for p in photos]
    credits.sort(key=lambda c: (c["author"].lower(), c["title"].lower()))
    write_if_changed((out_dir / "credits.json"), 
        json.dumps({"photos": credits, "map": "Country outlines: Natural Earth (public domain)."},
                   ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    stray = sorted(f.name for f in (out_dir / "photos").glob("*") if f.name not in set(p["file"] for p in photos))
    if stray:
        print("  whereabouts: note: %d file(s) in photos/ are not in photos.json: %s" % (len(stray), ", ".join(stray[:5])))

    META.clear()
    META.update({"photos": len(photos), "countries": len(set(p["country"] for p in photos))})
    return [{"rounds": [round_record(p) for p in day]} for day in days]
