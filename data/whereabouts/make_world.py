#!/usr/bin/env python3
"""Whereabouts content tool: distil Natural Earth admin-0 countries into data/whereabouts/world.json.

One-off, not part of the site build. Python 3.9+, standard library only.

    curl -A "static-puzzle-builder/1.0" -o /scratch/ne_50m.geojson \
      https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson
    python3 data/whereabouts/make_world.py /scratch/ne_50m.geojson

What it does:
  * snaps every vertex to a 0.01 degree grid (about 1.1 km),
  * cuts the rings into arcs at the points where borders meet, and simplifies each arc once
    (Douglas-Peucker), so neighbouring countries keep exactly the same shared border,
  * drops specks (tiny islands) unless they are the largest piece of their country.

Output: {"unit": 0.01, "countries": [{"name", "iso", "rings": [[x0, y0, x1, y1, ...], ...]}]}
with x = lon / unit and y = lat / unit as integers; rings are closed implicitly.
"""
import json
import math
import sys
from pathlib import Path

UNIT = 0.01            # degrees per integer step
TOLERANCE = 2.2        # simplification tolerance, in integer steps
MIN_AREA_KM2 = 12.0    # drop smaller rings (except a country's largest)

NAMES = {               # friendlier forms of some Natural Earth NAME_LONG values
    "Russian Federation": "Russia", "Republic of Korea": "South Korea", "Dem. Rep. Korea": "North Korea",
    "Lao PDR": "Laos", "Brunei Darussalam": "Brunei", "Republic of the Congo": "Republic of the Congo",
    "Kingdom of eSwatini": "Eswatini", "eSwatini": "Eswatini", "The Gambia": "Gambia",
    "Macao": "Macau", "Federated States of Micronesia": "Micronesia", "Timor-Leste": "Timor-Leste",
    "Czech Republic": "Czechia", "Republic of Cabo Verde": "Cape Verde", "Cabo Verde": "Cape Verde",
    "Faeroe Islands": "Faroe Islands", "Türkiye": "Turkey", "Vatican": "Vatican City",
    "Saint-Martin": "Saint Martin", "Åland Islands": "Åland", "Somaliland": "Somaliland",
}


def ring_area_km2(pts):
    """Approximate area of a ring given as [(x, y), ...] in integer steps."""
    area, n = 0.0, len(pts)
    for i in range(n):
        x1, y1 = pts[i]
        x2, y2 = pts[(i + 1) % n]
        area += (x2 - x1) * UNIT * math.cos(math.radians((y1 + y2) * UNIT / 2)) * (y1 + y2) * UNIT / 2
    return abs(area) * 111.19 * 111.19


def simplify_line(pts, tol):
    """Douglas-Peucker on an open polyline; endpoints are kept."""
    if len(pts) < 3:
        return list(pts)
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        ax, ay = pts[a]
        bx, by = pts[b]
        dx, dy = bx - ax, by - ay
        norm = math.hypot(dx, dy)
        best, where = -1.0, -1
        for i in range(a + 1, b):
            px, py = pts[i]
            if norm == 0:
                d = math.hypot(px - ax, py - ay)
            else:
                d = abs(dx * (py - ay) - dy * (px - ax)) / norm
            if d > best:
                best, where = d, i
        if best > tol:
            keep[where] = True
            stack.append((a, where))
            stack.append((where, b))
    return [p for p, k in zip(pts, keep) if k]


def simplify_arc(pts, tol):
    """Direction-independent simplification, so both countries sharing an arc get the same result."""
    if pts[0] > pts[-1]:
        return simplify_line(pts[::-1], tol)[::-1]
    return simplify_line(pts, tol)


def simplify_closed(pts, tol):
    """A ring with no junctions (an island): split at two far-apart vertices and simplify both halves."""
    if len(pts) < 5:
        return list(pts)
    a = min(range(len(pts)), key=lambda i: pts[i])
    ax, ay = pts[a]
    b = max(range(len(pts)), key=lambda i: (pts[i][0] - ax) ** 2 + (pts[i][1] - ay) ** 2)
    lo, hi = min(a, b), max(a, b)
    one = simplify_line(pts[lo:hi + 1], tol)
    two = simplify_line(pts[hi:] + pts[:lo + 1], tol)
    return one[:-1] + two[:-1]


def main(argv):
    if len(argv) != 2:
        raise SystemExit(__doc__)
    data = json.loads(Path(argv[1]).read_text(encoding="utf-8"))
    countries = []
    for feat in data["features"]:
        props, geom = feat["properties"], feat["geometry"]
        polys = geom["coordinates"] if geom["type"] == "MultiPolygon" else [geom["coordinates"]]
        rings = []
        for poly in polys:
            for ring in poly[:1]:                      # outer rings only: holes are other countries or lakes
                pts = []
                for lon, lat in ring:
                    p = (int(round(max(-180.0, min(180.0, lon)) / UNIT)), int(round(max(-90.0, min(90.0, lat)) / UNIT)))
                    if not pts or pts[-1] != p:
                        pts.append(p)
                if len(pts) > 1 and pts[0] == pts[-1]:
                    pts.pop()
                if len(pts) >= 3:
                    rings.append(pts)
        name = props.get("NAME_LONG") or props.get("ADMIN") or props.get("NAME")
        countries.append({"name": NAMES.get(name, name), "iso": props.get("ADM0_A3") or "", "rings": rings})

    # Junctions: vertices whose set of neighbouring vertices (over all rings) is not exactly two.
    neighbours = {}
    for c in countries:
        for pts in c["rings"]:
            n = len(pts)
            for i, p in enumerate(pts):
                s = neighbours.setdefault(p, set())
                s.add(pts[i - 1])
                s.add(pts[(i + 1) % n])
    junction = set(p for p, s in neighbours.items() if len(s) != 2)

    total_in = total_out = dropped = 0
    out = []
    for c in countries:
        done = []
        for pts in c["rings"]:
            total_in += len(pts)
            cuts = [i for i, p in enumerate(pts) if p in junction]
            if not cuts:
                simple = simplify_closed(pts, TOLERANCE)
            else:
                simple = []
                rot = pts[cuts[0]:] + pts[:cuts[0]]
                idx = [i - cuts[0] for i in cuts] + [len(rot)]
                rot.append(rot[0])
                for a, b in zip(idx[:-1], idx[1:]):
                    simple.extend(simplify_arc(rot[a:b + 1], TOLERANCE)[:-1])
            if len(simple) >= 3:
                done.append(simple)
        if not done:
            continue
        done.sort(key=ring_area_km2, reverse=True)
        kept = [done[0]] + [r for r in done[1:] if ring_area_km2(r) >= MIN_AREA_KM2]
        dropped += len(done) - len(kept)
        total_out += sum(len(r) for r in kept)
        out.append({"name": c["name"], "iso": c["iso"], "rings": [[v for p in r for v in p] for r in kept]})

    out.sort(key=lambda c: c["name"])
    dest = Path(__file__).resolve().parent / "world.json"
    doc = {
        "source": "Natural Earth 1:50m Admin 0 - Countries (public domain), naturalearthdata.com",
        "unit": UNIT,
        "countries": out,
    }
    dest.write_text(json.dumps(doc, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print("%d countries, %d -> %d vertices, %d specks dropped, %d KB" % (
        len(out), total_in, total_out, dropped, dest.stat().st_size // 1000))


if __name__ == "__main__":
    main(sys.argv)
