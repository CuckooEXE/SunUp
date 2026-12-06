#!/usr/bin/env python3
"""Distil the raw trade download into the small files the Cargo builder reads.

This is a one-off / once-a-year refresh step. The site build (tools/build.py) does NOT run it
and does NOT need the raw download: it only reads the two files this script writes,

    data/cargo/exports.json     per country: iso2, name, lat, lon, year, total_usd, products[]
    data/cargo/countries.json   the guess table: iso2, name, lat, lon, independent, alt[]

Inputs (see SOURCES.md for where they come from and their licences):

    --baci       BACI zip from CEPII (e.g. BACI_HS22_V202601.zip) or a folder with its CSVs.
                 Needs BACI_<rev>_Y<year>_V<version>.csv (columns t,i,j,k,v,q; v in thousand USD),
                 country_codes_V<version>.csv and product_codes_<rev>_V<version>.csv.
    --countries  countries.json from github.com/mledoze/countries (names, ISO codes, lat/lng).
    --year       trade year to use (default 2023).

    python3 -I data/cargo/distill.py --baci /path/BACI_HS22_V202601.zip --countries /path/countries.json

Hand-edited inputs that live next to this script:

    hs4_names.json   short plain-English names for 4-digit HS headings. A heading without an entry
                     falls back to a name cut from the official 6-digit descriptions; the script
                     lists those so they can be named properly.

Standard library only (Python 3.9+). Downloads are treated as data: nothing in them is executed.
"""
import argparse
import csv
import io
import json
import re
import sys
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent

TOP_N = 30            # at most this many named products per country ...
MIN_SHARE = 0.0025    # ... and only those worth at least 0.25% of the country's exports
MIN_TOTAL_USD = 5e6   # countries exporting less than this are left out of exports.json
TERRITORY_MIN_USD = 1e8   # a non-sovereign territory joins the guess table only above this

# Sector = a run of HS chapters (first two digits of the code). Order here is display order.
SECTORS = [
    ("animal", "Animal products", [(1, 5)]),
    ("crops", "Crops & plants", [(6, 14)]),
    ("food", "Food & drink", [(15, 24)]),
    ("minerals", "Ores & minerals", [(25, 26)]),
    ("fuels", "Fuels", [(27, 27)]),
    ("chemicals", "Chemicals & pharma", [(28, 38)]),
    ("plastics", "Plastics & rubber", [(39, 40)]),
    ("wood", "Wood, paper & leather", [(41, 49)]),
    ("textiles", "Textiles, clothing & shoes", [(50, 67)]),
    ("gems", "Gems & precious metals", [(71, 71)]),
    ("metals", "Metals", [(72, 83)]),
    ("machinery", "Machinery", [(84, 84)]),
    ("electronics", "Electronics & electrical", [(85, 85)]),
    ("vehicles", "Vehicles, ships & aircraft", [(86, 89)]),
    ("other", "Other goods", [(68, 70), (90, 99)]),
]
# Name of the block that collects a sector's smaller products.
OTHER_NAMES = {
    "animal": "Other animal products", "crops": "Other crops & plants", "food": "Other food & drink",
    "minerals": "Other ores & minerals", "fuels": "Other fuels", "chemicals": "Other chemicals",
    "plastics": "Other plastics & rubber", "wood": "Other wood, paper & leather",
    "textiles": "Other textiles & clothing", "gems": "Other gems & precious metals",
    "metals": "Other metals", "machinery": "Other machinery", "electronics": "Other electronics",
    "vehicles": "Other vehicles", "other": "Other goods",
}

# BACI reporter codes whose ISO-3 code is not a real one. 490 is "Other Asia, not elsewhere
# specified", the label under which UN trade statistics carry Taiwan's trade.
BACI_ISO3_OVERRIDES = {"490": "TWN"}

# Display names where the source's common name is not the one most players would type.
NAME_OVERRIDES = {
    "CD": "DR Congo",
    "CG": "Congo",
    "CI": "Côte d'Ivoire",
    "CV": "Cape Verde",
    "CZ": "Czechia",
    "MK": "North Macedonia",
    "PS": "Palestine",
    "ST": "São Tomé and Príncipe",
    "SZ": "Eswatini",
    "TL": "Timor-Leste",
    "TR": "Türkiye",
    "VA": "Vatican City",
}
# Extra spellings accepted in the guess box (own list; matching is accent- and case-insensitive).
ALIASES = {
    "US": ["USA", "United States of America", "America"],
    "GB": ["UK", "Great Britain", "Britain"],
    "AE": ["UAE", "Emirates"],
    "CD": ["Democratic Republic of the Congo", "Congo Kinshasa", "DRC"],
    "CG": ["Republic of the Congo", "Congo Brazzaville"],
    "CI": ["Ivory Coast"],
    "CV": ["Cabo Verde"],
    "CZ": ["Czech Republic"],
    "KR": ["Korea South", "Republic of Korea"],
    "KP": ["Korea North", "DPRK"],
    "MM": ["Burma"],
    "MK": ["Macedonia"],
    "NL": ["Holland", "The Netherlands"],
    "RU": ["Russian Federation"],
    "SZ": ["Swaziland"],
    "TL": ["East Timor"],
    "TR": ["Turkey"],
    "VA": ["Holy See"],
    "VN": ["Viet Nam"],
    "LA": ["Lao PDR"],
    "BN": ["Brunei Darussalam"],
    "BA": ["Bosnia"],
    "TT": ["Trinidad"],
    "AG": ["Antigua"],
    "KN": ["St Kitts and Nevis", "St Kitts"],
    "LC": ["St Lucia"],
    "VC": ["St Vincent and the Grenadines", "St Vincent"],
    "ST": ["Sao Tome"],
    "GM": ["The Gambia"],
    "BS": ["The Bahamas"],
    "FM": ["Federated States of Micronesia"],
    "PS": ["State of Palestine", "Palestinian Territories"],
    "HK": ["Hong Kong SAR"],
    "MO": ["Macao"],
    "SY": ["Syrian Arab Republic"],
    "IR": ["Islamic Republic of Iran"],
    "MD": ["Republic of Moldova"],
    "TZ": ["United Republic of Tanzania"],
    "BO": ["Plurinational State of Bolivia"],
    "VE": ["Bolivarian Republic of Venezuela"],
}


def sector_of(hs4):
    chapter = int(hs4[:2])
    for sid, _label, ranges in SECTORS:
        for lo, hi in ranges:
            if lo <= chapter <= hi:
                return sid
    return "other"


class Source:
    """Read members of the BACI download whether it is still zipped or already unpacked."""

    def __init__(self, path):
        self.path = Path(path)
        self.zip = zipfile.ZipFile(self.path) if self.path.is_file() else None
        if self.zip is not None:
            self.names = self.zip.namelist()
        else:
            self.names = sorted(p.name for p in self.path.iterdir() if p.is_file())

    def find(self, pattern):
        hits = [n for n in self.names if re.search(pattern, Path(n).name)]
        if len(hits) != 1:
            raise SystemExit("expected exactly one file matching %r in %s, found %r" % (pattern, self.path, hits))
        return hits[0]

    def open_text(self, name):
        if self.zip is not None:
            return io.TextIOWrapper(self.zip.open(name), encoding="utf-8", newline="")
        return open(self.path / name, encoding="utf-8", newline="")


def read_flows(src, year):
    """Sum export value (thousand USD) by (BACI exporter code, 4-digit HS heading)."""
    name = src.find(r"^BACI_HS\d\d_Y%d_V\d+\.csv$" % year)
    totals = {}
    rows = 0
    with src.open_text(name) as fh:
        reader = csv.reader(fh)
        header = next(reader)
        col = dict((h.strip(), n) for n, h in enumerate(header))
        ci, ck, cv, ct = col["i"], col["k"], col["v"], col["t"]
        for row in reader:
            if int(row[ct]) != year:
                continue
            try:
                value = float(row[cv])
            except ValueError:
                continue
            key = (row[ci].strip(), row[ck].strip().zfill(6)[:4])
            totals[key] = totals.get(key, 0.0) + value
            rows += 1
    print("  %s: %d rows" % (name, rows), file=sys.stderr)
    return totals, name


def read_baci_countries(src):
    name = src.find(r"^country_codes_V\d+\.csv$")
    out = {}
    with src.open_text(name) as fh:
        for row in csv.DictReader(fh):
            code = row["country_code"].strip()
            out[code] = BACI_ISO3_OVERRIDES.get(code, (row.get("country_iso3") or "").strip())
    return out


def read_hs6_descriptions(src):
    name = src.find(r"^product_codes_HS\d\d_V\d+\.csv$")
    by_hs4 = {}
    with src.open_text(name) as fh:
        for row in csv.DictReader(fh):
            code = row["code"].strip().zfill(6)
            by_hs4.setdefault(code[:4], []).append(row["description"].strip())
    return by_hs4


def fallback_name(descriptions):
    """A rough heading name cut from the official 6-digit descriptions (used only when
    hs4_names.json has no entry): the shared text before the first colon or semicolon."""
    if not descriptions:
        return "Unnamed product"
    heads = [re.split(r"[:;]", d, 1)[0].strip() for d in descriptions]
    head = max(set(heads), key=heads.count)
    head = re.sub(r"\s*\(.*?\)", "", head)
    if len(head) > 42:
        head = head[:40].rsplit(" ", 1)[0].rstrip(",") + "…"
    return head[:1].upper() + head[1:]


def main(argv):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--baci", required=True)
    ap.add_argument("--countries", required=True)
    ap.add_argument("--year", type=int, default=2023)
    ap.add_argument("--out", default=str(HERE))
    args = ap.parse_args(argv[1:])
    out_dir = Path(args.out)

    src = Source(args.baci)
    version = ""
    m = re.search(r"V(\d{6})", " ".join(src.names))
    if m:
        version = m.group(1)
    revision = ""
    m = re.search(r"BACI_(HS\d\d)_", " ".join(src.names))
    if m:
        revision = m.group(1)

    print("reading %s" % args.baci, file=sys.stderr)
    flows, _flow_file = read_flows(src, args.year)
    baci_iso3 = read_baci_countries(src)
    hs6 = read_hs6_descriptions(src)
    names = json.loads((HERE / "hs4_names.json").read_text(encoding="utf-8"))
    names = dict((k, v) for k, v in names.items() if not k.startswith("_"))

    world = json.loads(Path(args.countries).read_text(encoding="utf-8"))
    by_iso3 = {}
    for c in world:
        latlng = c.get("latlng") or []
        if len(latlng) != 2 or not c.get("cca2") or not c.get("cca3"):
            continue
        iso2 = c["cca2"]
        by_iso3[c["cca3"]] = {
            "iso2": iso2,
            "name": NAME_OVERRIDES.get(iso2, c["name"]["common"]),
            "lat": round(float(latlng[0]), 2),
            "lon": round(float(latlng[1]), 2),
            "independent": bool(c.get("independent")),
        }

    # exporter -> {hs4: thousand USD}
    per_country = {}
    unmapped = {}
    for (code, hs4), value in flows.items():
        iso3 = baci_iso3.get(code, "")
        if iso3 not in by_iso3:
            unmapped[code] = unmapped.get(code, 0.0) + value
            continue
        per_country.setdefault(iso3, {})
        per_country[iso3][hs4] = per_country[iso3].get(hs4, 0.0) + value
    for code, value in sorted(unmapped.items(), key=lambda kv: -kv[1]):
        print("  no country for BACI code %s (iso3 %r): $%.0fM skipped" % (code, baci_iso3.get(code), value / 1e3), file=sys.stderr)

    used_fallback = {}
    countries_out = []
    totals_usd = {}
    for iso3 in sorted(per_country, key=lambda k: by_iso3[k]["iso2"]):
        info = by_iso3[iso3]
        goods = per_country[iso3]
        total = sum(goods.values())
        total_usd = total * 1000.0
        if total_usd < MIN_TOTAL_USD:
            continue
        totals_usd[info["iso2"]] = total_usd
        ranked = sorted(goods.items(), key=lambda kv: (-kv[1], kv[0]))
        products = []
        rest = {}
        for hs4, value in ranked:
            share = value / total
            if len(products) < TOP_N and share >= MIN_SHARE:
                name = names.get(hs4)
                if not name:
                    name = fallback_name(hs6.get(hs4, []))
                    used_fallback[hs4] = max(used_fallback.get(hs4, 0.0), share)
                products.append({"code": hs4, "name": name, "sector": sector_of(hs4), "share": share})
            else:
                sid = sector_of(hs4)
                rest[sid] = rest.get(sid, 0.0) + share
        for sid, _label, _ranges in SECTORS:
            if rest.get(sid, 0.0) > 0:
                products.append({"code": "x-" + sid, "name": OTHER_NAMES[sid], "sector": sid, "share": rest[sid]})
        # Round, then push the rounding remainder into the largest block so shares sum to exactly 1.
        for p in products:
            p["share"] = round(p["share"], 5)
        products = [p for p in products if p["share"] > 0]
        drift = round(1.0 - sum(p["share"] for p in products), 5)
        biggest = max(products, key=lambda p: p["share"])
        biggest["share"] = round(biggest["share"] + drift, 5)
        countries_out.append({
            "iso2": info["iso2"], "name": info["name"], "lat": info["lat"], "lon": info["lon"],
            "year": args.year, "total_usd": int(round(total_usd, -3)), "products": products,
        })

    table = []
    for iso3, info in by_iso3.items():
        has = totals_usd.get(info["iso2"], 0.0)
        if not (info["independent"] or has >= TERRITORY_MIN_USD):
            continue
        entry = {"iso2": info["iso2"], "name": info["name"], "lat": info["lat"], "lon": info["lon"],
                 "independent": info["independent"]}
        if info["iso2"] in ALIASES:
            entry["alt"] = ALIASES[info["iso2"]]
        table.append(entry)
    table.sort(key=lambda e: e["name"])
    known = set(e["iso2"] for e in table)
    countries_out = [c for c in countries_out if c["iso2"] in known]

    meta = {
        "source": "BACI, CEPII",
        "source_url": "https://www.cepii.fr/CEPII/en/bdd_modele/bdd_modele_item.asp?id=37",
        "citation": "Gaulier, G. and Zignago, S. (2010) BACI: International Trade Database at the Product-Level. The 1994-2007 Version. CEPII Working Paper, N°2010-23.",
        "licence": "Etalab Open Licence 2.0",
        "version": version,
        "revision": revision,
        "year": args.year,
        "classification": "HS 4-digit headings (summed from 6-digit BACI products)",
        "sectors": [{"id": sid, "label": label} for sid, label, _r in SECTORS],
        "country_table": "mledoze/countries (ODbL 1.0)",
    }
    (out_dir / "exports.json").write_text(
        json.dumps({"meta": meta, "countries": countries_out}, ensure_ascii=False, separators=(",", ":")) + "\n",
        encoding="utf-8")
    (out_dir / "countries.json").write_text(
        "[\n" + ",\n".join(json.dumps(e, ensure_ascii=False, separators=(",", ":")) for e in table) + "\n]\n",
        encoding="utf-8")

    print("wrote %d countries with exports, %d in the guess table" % (len(countries_out), len(table)), file=sys.stderr)
    if used_fallback:
        print("%d headings have no entry in hs4_names.json (largest share seen):" % len(used_fallback), file=sys.stderr)
        for hs4, share in sorted(used_fallback.items(), key=lambda kv: -kv[1]):
            print("  %s  %5.1f%%  %s" % (hs4, share * 100, fallback_name(hs6.get(hs4, []))), file=sys.stderr)


if __name__ == "__main__":
    main(sys.argv)
