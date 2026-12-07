#!/usr/bin/env python3
"""Distil the downloads behind Outline's bonus rounds into the files its builder reads.

A one-off / once-a-year refresh. The site build (tools/build.py) does NOT run it and needs no
network: it only reads the three things this script writes,

    data/outline/facts.json    one row per country: capital, neighbours, languages, currencies,
                               area, population, GDP per person, largest cities, flag twins
    data/outline/atlas.json    country outlines for the neighbour map and the capital pin
    data/outline/flags/<cc>.png  one flag per country that has a flag of its own

Every fact in those files is copied from a download. Nothing is typed in from memory; the few
rules written here (what counts as a twin flag, which rings of France are French Guiana, ...)
are listed in SOURCES.md.

Inputs (SOURCES.md has the licences):

    --countries   countries.json from github.com/mledoze/countries
    --population  World Bank indicator SP.POP.TOTL, latest value per country (JSON)
    --gdp         World Bank indicator NY.GDP.PCAP.CD, latest value per country (JSON)
    --cities      cities15000.zip from download.geonames.org
    --flags       w320.zip from flagcdn.com (Flagpedia)
    --world       simplified Natural Earth outlines (default: data/whereabouts/world.json)

    D=/some/scratch/folder
    A='static-puzzle-builder/1.0'
    curl -A "$A" -o $D/countries.json https://raw.githubusercontent.com/mledoze/countries/master/countries.json
    curl -A "$A" -o $D/pop.json 'https://api.worldbank.org/v2/country/all/indicator/SP.POP.TOTL?format=json&per_page=20000&mrnev=1'
    curl -A "$A" -o $D/gdp.json 'https://api.worldbank.org/v2/country/all/indicator/NY.GDP.PCAP.CD?format=json&per_page=20000&mrnev=1'
    curl -A "$A" -o $D/cities15000.zip https://download.geonames.org/export/dump/cities15000.zip
    curl -A "$A" -o $D/w320.zip https://flagcdn.com/w320.zip
    python3 -I data/outline/distill_facts.py --countries $D/countries.json --population $D/pop.json \
        --gdp $D/gdp.json --cities $D/cities15000.zip --flags $D/w320.zip

Standard library only (Python 3.9+). Downloads are treated as data: nothing in them is executed.
"""
import argparse
import colorsys
import csv
import io
import json
import math
import re
import struct
import unicodedata
import zipfile
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent

STALE_YEARS = 5          # a World Bank value this much older than the newest one is left out
CITY_COUNT = 4           # largest cities kept per country
SUBURB_KM = 40           # a city this close to a larger one already kept counts as part of it
TWIN_MATCH = 0.95        # flags are "twins" when this share of their 16x12 thumbnail cells has the same kind of colour

# Natural Earth codes that are not ISO 3166 alpha-3. A country listed twice is one shape here.
NE_CODES = {"KOS": "xk", "PSX": "ps", "SAH": "eh", "SDS": "ss", "ALD": "ax",
            "SOL": "so", "CYN": "cy", "IOA": "cx"}
NE_DROP = {"KAS", "ATC"}                      # Siachen Glacier, Ashmore and Cartier Islands
# Places Natural Earth draws as part of another country. A ring of the parent whose middle is
# within SPLIT_DEG of the place's centre point (and nearer to it than to any other) moves over.
SPLITS = {"fr": ["gf", "gp", "mq", "re", "yt"], "no": ["sj"], "nl": ["bq"]}
SPLIT_DEG = 6.0

MAIN_SHARE = 0.03        # a ring this big next to the largest one is part of the "main" view ...
MAIN_REACH = 45.0        # ... if its middle is within this many degrees of the largest ring's
NEAR_PAD = 0.4           # neighbour map: the main view grown by this share of its longer side


def fold(text):
    """Accent- and punctuation-insensitive key; the page and the builder use the same rule."""
    text = unicodedata.normalize("NFD", text)
    text = "".join(ch for ch in text if not unicodedata.combining(ch)).lower()
    return re.sub(r"[^a-z0-9]+", " ", text).strip()


# ---------------------------------------------------------------------------------------
# facts
# ---------------------------------------------------------------------------------------

def world_bank(path):
    """{ISO3: (value, year)} from a World Bank API answer, without out-of-date values."""
    doc = json.loads(Path(path).read_text(encoding="utf-8"))
    rows = [r for r in doc[1] if r.get("value") is not None and re.match(r"^\d{4}$", r.get("date") or "")]
    newest = max(int(r["date"]) for r in rows)
    return dict((r["countryiso3code"], (r["value"], int(r["date"]))) for r in rows
                if r.get("countryiso3code") and int(r["date"]) > newest - STALE_YEARS)


def km(a, b):
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    x = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(b[1] - a[1]) / 2) ** 2
    return 2 * 6371 * math.asin(min(1.0, math.sqrt(x)))


def read_cities(path):
    """{cc: [city, ...]} largest first. city = {name, ascii, alt, lat, lon, kind, pop}."""
    with zipfile.ZipFile(path) as z:
        text = z.read("cities15000.txt").decode("utf-8")
    out = {}
    for row in csv.reader(io.StringIO(text), delimiter="\t", quoting=csv.QUOTE_NONE):
        out.setdefault(row[8].lower(), []).append({
            "name": row[1], "ascii": row[2], "alt": row[3].split(",") if row[3] else [],
            "lat": float(row[4]), "lon": float(row[5]), "kind": row[7], "pop": int(row[14])})
    for rows in out.values():
        rows.sort(key=lambda c: (-c["pop"], c["name"]))
    return out


def largest_cities(rows):
    """The biggest places, without districts of a city (PPLX) or suburbs of one already kept."""
    kept = []
    for c in rows:
        if c["kind"] == "PPLX" or c["pop"] <= 0:
            continue
        if any(km((c["lat"], c["lon"]), (k["lat"], k["lon"])) < SUBURB_KM for k in kept):
            continue
        kept.append(c)
        if len(kept) == CITY_COUNT:
            break
    return kept


def capital_pin(names, rows):
    """Where the capital is: the place GeoNames marks as the capital, else the place in the
    country that carries one of the capital's names."""
    for c in rows:
        if c["kind"] == "PPLC":
            return c
    keys = set(fold(n) for n in names)
    for c in rows:
        if keys & set(fold(n) for n in [c["name"], c["ascii"]] + c["alt"]):
            return c
    return None


def build_facts(upstream, game_rows, pop, gdp, cities):
    game = dict((r["code"], r) for r in game_rows)
    a3 = dict((c["cca3"], c["cca2"].lower()) for c in upstream)
    mutual = dict((c["cca3"], set(c.get("borders") or [])) for c in upstream)
    rows = []
    for c in sorted(upstream, key=lambda c: c["cca2"]):
        code = c["cca2"].lower()
        known = game.get(code)
        row = {"code": code, "name": known["name"] if known else c["name"]["common"]}
        if known and known.get("alt"):
            row["alt"] = known["alt"]
        row["region"] = c.get("region") or ""
        row["subregion"] = c.get("subregion") or ""
        row["sovereign"] = bool(c.get("independent"))
        capital = [n for n in (c.get("capital") or []) if n]
        places = cities.get(code, [])
        if capital:
            row["capital"] = capital
            pin = capital_pin(capital, places)
            if pin:
                row["pin"] = {"name": pin["name"], "lat": round(pin["lat"], 3), "lon": round(pin["lon"], 3)}
                if fold(pin["name"]) not in set(fold(n) for n in capital):
                    row["capitalAlt"] = [pin["name"]]
        # A land border has two sides: one that only one of the two countries lists is left out
        # (the table gives Sri Lanka a border with India, but not India one with Sri Lanka).
        borders = sorted(a3[b] for b in (c.get("borders") or []) if b in a3 and c["cca3"] in mutual.get(b, ()))
        if borders:
            row["borders"] = borders
        if isinstance(c.get("area"), (int, float)) and c["area"] > 0:
            row["area"] = int(c["area"]) if float(c["area"]).is_integer() else c["area"]
        if c.get("languages"):
            row["languages"] = list(c["languages"].values())
        if c.get("currencies"):
            row["currencies"] = [{"code": k, "name": v["name"]} for k, v in c["currencies"].items()]
        if c["cca3"] in pop:
            row["population"] = {"value": int(round(pop[c["cca3"]][0])), "year": pop[c["cca3"]][1]}
        if c["cca3"] in gdp:
            row["gdp"] = {"value": int(round(gdp[c["cca3"]][0])), "year": gdp[c["cca3"]][1]}
        top = largest_cities(places)
        if len(top) >= 3:
            row["cities"] = [[t["name"], t["pop"]] for t in top]
        rows.append(row)
    return rows


# ---------------------------------------------------------------------------------------
# flags
# ---------------------------------------------------------------------------------------

def png_pixels(data):
    """(width, height, rows of (r, g, b)) for a non-interlaced PNG. Alpha is ignored."""
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("not a PNG")
    pos, idat, palette, head = 8, [], None, None
    while pos < len(data):
        size, kind = struct.unpack(">I4s", data[pos:pos + 8])
        body = data[pos + 8:pos + 8 + size]
        pos += 12 + size
        if kind == b"IHDR":
            head = struct.unpack(">IIBBBBB", body)
        elif kind == b"PLTE":
            palette = [tuple(body[i:i + 3]) for i in range(0, len(body), 3)]
        elif kind == b"IDAT":
            idat.append(body)
    width, height, depth, colour, _, _, interlace = head
    if interlace:
        raise ValueError("interlaced PNG")
    channels = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}[colour]
    step = max(1, channels * depth // 8)
    stride = (width * channels * depth + 7) // 8
    raw = zlib.decompress(b"".join(idat))
    rows, prev = [], bytearray(stride)
    for y in range(height):
        at = y * (stride + 1)
        kind, line = raw[at], bytearray(raw[at + 1:at + 1 + stride])
        for i in range(stride):
            a = line[i - step] if i >= step else 0
            b = prev[i]
            c = prev[i - step] if i >= step else 0
            if kind == 1:
                line[i] = (line[i] + a) & 255
            elif kind == 2:
                line[i] = (line[i] + b) & 255
            elif kind == 3:
                line[i] = (line[i] + ((a + b) >> 1)) & 255
            elif kind == 4:
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                line[i] = (line[i] + (a if pa <= pb and pa <= pc else b if pb <= pc else c)) & 255
        prev = line
        if depth == 16:
            values = [line[i] for i in range(0, stride, 2)]
        elif depth == 8:
            values = list(line)
        else:
            values, mask = [], (1 << depth) - 1
            for i in range(width * channels):
                bit = i * depth
                values.append((line[bit >> 3] >> (8 - depth - (bit & 7))) & mask)
            if colour == 0:
                values = [v * 255 // mask for v in values]
        if colour == 3:
            rows.append([palette[v] for v in values])
        elif colour in (0, 4):
            rows.append([(values[i],) * 3 for i in range(0, len(values), channels)])
        else:
            rows.append([tuple(values[i:i + 3]) for i in range(0, len(values), channels)])
    return width, height, rows


def thumbnail(data, cols=16, lines=12):
    """A flag as cols x lines (r, g, b) cells, each the average of its part of the picture.
    Shape is ignored on purpose: two flags that differ only in proportions look the same side
    by side on a small tile."""
    width, height, rows = png_pixels(data)
    out = []
    for j in range(lines):
        y0, y1 = j * height // lines, max(j * height // lines + 1, (j + 1) * height // lines)
        for i in range(cols):
            x0, x1 = i * width // cols, max(i * width // cols + 1, (i + 1) * width // cols)
            total, n = [0, 0, 0], 0
            for y in range(y0, y1, 2):
                for x in range(x0, x1, 2):
                    px = rows[y][x]
                    total[0] += px[0]; total[1] += px[1]; total[2] += px[2]
                    n += 1
            out.append(tuple(t / n for t in total))
    return out


def colour_kind(rgb):
    """The everyday name of a colour: black, white, grey or one of six hues. Two shades of
    blue are both "blue", which is how Chad and Romania, or Indonesia and Monaco, come out alike."""
    hue, sat, val = colorsys.rgb_to_hsv(rgb[0] / 255.0, rgb[1] / 255.0, rgb[2] / 255.0)
    if val < 0.2:
        return "black"
    if sat < 0.25:
        return "white" if val > 0.75 else "grey"
    deg = hue * 360
    for limit, name in ((20, "red"), (45, "orange"), (70, "yellow"), (170, "green"), (260, "blue"), (340, "purple")):
        if deg < limit:
            return name
    return "red"


def read_flags(path, rows):
    """Flag bytes per country that has a flag of its own, and each row's look-alikes."""
    with zipfile.ZipFile(path) as z:
        names = set(z.namelist())
        data = dict((r["code"], z.read(r["code"] + ".png")) for r in rows if r["code"] + ".png" in names)
    # A territory whose file is byte-for-byte a sovereign state's flag has no flag of its own.
    owner = {}
    for r in sorted(rows, key=lambda r: (not r["sovereign"], r["code"])):
        if r["code"] in data:
            owner.setdefault(data[r["code"]], r["code"])
    own = dict((code, blob) for code, blob in data.items() if owner[blob] == code)
    thumbs = dict((code, [colour_kind(px) for px in thumbnail(blob)]) for code, blob in own.items())
    codes = sorted(thumbs)
    twins = dict((code, []) for code in codes)
    for i, a in enumerate(codes):
        for b in codes[i + 1:]:
            same = sum(1 for x, y in zip(thumbs[a], thumbs[b]) if x == y)
            if same >= TWIN_MATCH * len(thumbs[a]):
                twins[a].append(b)
                twins[b].append(a)
    return own, twins


# ---------------------------------------------------------------------------------------
# atlas
# ---------------------------------------------------------------------------------------

def ring_stats(ring):
    """(area in square steps, middle x, middle y) of a flat [x0, y0, x1, y1, ...] ring."""
    xs, ys = ring[0::2], ring[1::2]
    n, area, cx, cy = len(xs), 0, 0, 0
    for i in range(n):
        j = (i + 1) % n
        cross = xs[i] * ys[j] - xs[j] * ys[i]
        area += cross
        cx += (xs[i] + xs[j]) * cross
        cy += (ys[i] + ys[j]) * cross
    if area == 0:
        return 0.0, float(xs[0]), float(ys[0])
    return abs(area) / 2.0, cx / (3.0 * area), cy / (3.0 * area)


def load_shapes(world, upstream):
    """{cc: [ring, ...]} with Natural Earth's groupings moved onto the ISO list."""
    a3 = dict((c["cca3"], c["cca2"].lower()) for c in upstream)
    centre = dict((c["cca2"].lower(), c["latlng"]) for c in upstream if len(c.get("latlng") or []) == 2)
    unit = world["unit"]
    shapes = {}
    for c in world["countries"]:
        if c["iso"] in NE_DROP:
            continue
        code = NE_CODES.get(c["iso"]) or a3.get(c["iso"])
        if code is None:
            raise SystemExit("atlas: no country for Natural Earth code %s (%s)" % (c["iso"], c["name"]))
        shapes.setdefault(code, []).extend(c["rings"])
    for parent, children in SPLITS.items():
        keep = []
        for ring in shapes.get(parent, []):
            _, x, y = ring_stats(ring)
            best = min(children, key=lambda ch: math.hypot(x * unit - centre[ch][1], y * unit - centre[ch][0]))
            if math.hypot(x * unit - centre[best][1], y * unit - centre[best][0]) <= SPLIT_DEG:
                shapes.setdefault(best, []).append(ring)
            else:
                keep.append(ring)
        shapes[parent] = keep
    return dict((code, rings) for code, rings in shapes.items() if rings)


def main_box(rings, unit, extra=None):
    """Bounding box [x0, y0, x1, y1] of the part of a country a map should frame: the largest
    ring and any sizeable ring near it (so not Alaska, Hawaii or the Canaries), stretched to
    take in `extra` (the capital) when that lies outside."""
    stats = [ring_stats(r) for r in rings]
    top = max(range(len(rings)), key=lambda i: stats[i][0])
    box = None
    for i, ring in enumerate(rings):
        near = math.hypot(stats[i][1] - stats[top][1], stats[i][2] - stats[top][2]) * unit <= MAIN_REACH
        if i != top and not (near and stats[i][0] >= MAIN_SHARE * stats[top][0]):
            continue
        xs, ys = ring[0::2], ring[1::2]
        b = [min(xs), min(ys), max(xs), max(ys)]
        box = b if box is None else [min(box[0], b[0]), min(box[1], b[1]), max(box[2], b[2]), max(box[3], b[3])]
    if extra is not None:
        x, y = extra
        box = [min(box[0], x), min(box[1], y), max(box[2], x), max(box[3], y)]
    return box


def clip_ring(ring, box):
    """Sutherland-Hodgman: the part of a ring inside box, as [(x, y), ...] (may be empty)."""
    pts = list(zip(ring[0::2], ring[1::2]))
    edges = [(0, box[0], 1), (0, box[2], -1), (1, box[1], 1), (1, box[3], -1)]
    for axis, limit, sign in edges:
        if not pts:
            break
        out = []
        for i, cur in enumerate(pts):
            prev = pts[i - 1]
            cur_in = (cur[axis] - limit) * sign >= 0
            prev_in = (prev[axis] - limit) * sign >= 0
            if cur_in != prev_in:
                t = (limit - prev[axis]) / float(cur[axis] - prev[axis])
                out.append((prev[0] + t * (cur[0] - prev[0]), prev[1] + t * (cur[1] - prev[1])))
            if cur_in:
                out.append(cur)
        pts = out
    return pts


def crossings(polys, axis, at):
    """Sorted positions where the line `axis = at` crosses the polygons (even-odd)."""
    other = 1 - axis
    hits = []
    for pts in polys:
        for i, b in enumerate(pts):
            a = pts[i - 1]
            if (a[axis] > at) != (b[axis] > at):
                hits.append(a[other] + (at - a[axis]) * (b[other] - a[other]) / float(b[axis] - a[axis]))
    return sorted(hits)


def label_point(rings, box, k):
    """A point well inside the visible part of a country, for its number on the map. Tries a
    few horizontal lines, takes the middle of each stretch of land, and keeps the candidate
    with the most room around it. k is the map's east-west squeeze."""
    polys = [p for p in (clip_ring(r, box) for r in rings) if len(p) >= 3]
    if not polys:
        return None
    ys = [p[1] for poly in polys for p in poly]
    lo, hi = min(ys), max(ys)
    best, room = None, -1.0
    for step in range(1, 12):
        y = lo + (hi - lo) * step / 12.0 + 0.137          # off-grid, so it never runs along an edge
        xs = crossings(polys, 1, y)
        for i in range(0, len(xs) - 1, 2):
            x = (xs[i] + xs[i + 1]) / 2.0
            ups = crossings(polys, 0, x)
            above = min([v - y for v in ups if v > y] or [0.0])
            below = min([y - v for v in ups if v < y] or [0.0])
            r = min((xs[i + 1] - xs[i]) / 2.0 * k, above, below)
            if r > room:
                best, room = (x, y), r
    return best


def build_atlas(shapes, rows, unit):
    by_code = dict((r["code"], r) for r in rows)
    views = {}
    for code in sorted(shapes):
        row = by_code.get(code)
        if row is None:
            continue
        pin = row.get("pin")
        extra = (pin["lon"] / unit, pin["lat"] / unit) if pin else None
        box = main_box(shapes[code], unit, extra)
        view = {"main": [int(math.floor(box[0])), int(math.floor(box[1])), int(math.ceil(box[2])), int(math.ceil(box[3]))]}
        borders = row.get("borders") or []
        if borders:
            # Frame the country alone (not stretched to an outlying capital), then grow it.
            box = main_box(shapes[code], unit)
            k = math.cos(math.radians((box[1] + box[3]) / 2.0 * unit))
            pad = max(NEAR_PAD * max((box[2] - box[0]) * k, box[3] - box[1]), 0.4 / unit)
            near = [box[0] - pad / k, box[1] - pad, box[2] + pad / k, box[3] + pad]
            near = [int(math.floor(near[0])), int(math.floor(near[1])), int(math.ceil(near[2])), int(math.ceil(near[3]))]
            cx, cy = (near[0] + near[2]) / 2.0, (near[1] + near[3]) / 2.0
            pins = []
            for b in borders:
                at = label_point(shapes[b], near, k) if b in shapes else None
                if at is None:
                    pins.append((720.0, b, None))
                else:
                    bearing = math.degrees(math.atan2((at[0] - cx) * k, at[1] - cy)) % 360
                    pins.append((bearing, b, at))
            # Numbered clockwise from north; neighbours the map cannot show come last.
            view["near"] = near
            view["pins"] = [[b] + ([int(round(at[0])), int(round(at[1]))] if at else []) for _, b, at in sorted(pins)]
        views[code] = view
    return {"unit": unit, "shapes": dict((c, shapes[c]) for c in sorted(shapes) if c in by_code), "views": views}


# ---------------------------------------------------------------------------------------

def dump_rows(path, head, rows):
    lines = [json.dumps(row, ensure_ascii=False, separators=(", ", ": ")) for row in rows]
    text = "{\n" + head + ",\n\"countries\": [\n" + ",\n".join(lines) + "\n]\n}\n"
    Path(path).write_text(text, encoding="utf-8")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    for name in ("countries", "population", "gdp", "cities", "flags"):
        ap.add_argument("--" + name, required=True)
    ap.add_argument("--world", default=str(HERE.parent / "whereabouts" / "world.json"))
    args = ap.parse_args()

    upstream = json.loads(Path(args.countries).read_text(encoding="utf-8"))
    game_rows = json.loads((HERE / "countries.json").read_text(encoding="utf-8"))
    rows = build_facts(upstream, game_rows, world_bank(args.population), world_bank(args.gdp), read_cities(args.cities))

    flags, twins = read_flags(args.flags, rows)
    out = HERE / "flags"
    out.mkdir(exist_ok=True)
    for old in out.glob("*.png"):
        if old.stem not in flags:
            old.unlink()
    for code, blob in sorted(flags.items()):
        path = out / (code + ".png")
        if not path.exists() or path.read_bytes() != blob:
            path.write_bytes(blob)
    for row in rows:
        row["flag"] = row["code"] in flags
        if twins.get(row["code"]):
            row["flagTwins"] = twins[row["code"]]

    world = json.loads(Path(args.world).read_text(encoding="utf-8"))
    atlas = build_atlas(load_shapes(world, upstream), rows, world["unit"])
    (HERE / "atlas.json").write_text(json.dumps(atlas, separators=(",", ":")) + "\n", encoding="utf-8")

    years = lambda key: sorted(set(r[key]["year"] for r in rows if key in r))
    head = '"sources": ' + json.dumps({
        "countries": "mledoze/countries (ODbL 1.0)",
        "population": "World Bank, SP.POP.TOTL (CC BY 4.0), years %s" % ", ".join(map(str, years("population"))),
        "gdp": "World Bank, NY.GDP.PCAP.CD (CC BY 4.0), years %s" % ", ".join(map(str, years("gdp"))),
        "cities": "GeoNames cities15000 (CC BY 4.0)",
        "flags": "Flagpedia / flagcdn.com (public domain)",
        "maps": "Natural Earth 1:50m (public domain)",
    }, ensure_ascii=False)
    dump_rows(HERE / "facts.json", head, rows)

    game = set(r["code"] for r in game_rows)
    count = lambda key: sum(1 for r in rows if r["code"] in game and r.get(key))
    print("facts.json: %d rows (%d in the game)" % (len(rows), len(game)))
    for key in ("capital", "pin", "borders", "area", "languages", "currencies", "population", "gdp", "cities", "flag"):
        print("  %-11s %d" % (key, count(key)))
    print("atlas.json: %d shapes, %d neighbour maps" % (len(atlas["shapes"]), sum(1 for v in atlas["views"].values() if "near" in v)))
    print("flags/: %d files; %d flags have a twin" % (len(flags), sum(1 for t in twins.values() if t)))


if __name__ == "__main__":
    main()
