#!/usr/bin/env python3
"""Whereabouts content tool: find and download geotagged photos from Wikimedia Commons.

This is a one-off content tool, NOT part of the site build (tools/build.py never calls it).
Python 3.9+, standard library only. Resizing uses `sips`, which ships with macOS.

It works through data/whereabouts/targets.txt (a wish list of places). For every target it asks
the Commons search API for geotagged photos near the target, keeps only freely licensed
landscape-format JPEGs that do not look like interiors / portraits / close-ups, and downloads
the best remaining candidate. A human then looks at the downloads and lists the bad ones in
data/whereabouts/rejected.txt; running the tool again moves on to the next candidate.
A line "key | File:Title.jpg" in data/whereabouts/chosen.txt forces a particular candidate.

    python3 data/whereabouts/fetch_photos.py --work /some/scratch/dir candidates   # query the API (cached)
    python3 data/whereabouts/fetch_photos.py --work /some/scratch/dir download     # fetch current picks
    python3 data/whereabouts/fetch_photos.py --work /some/scratch/dir list         # show current picks
    python3 data/whereabouts/fetch_photos.py --work /some/scratch/dir commit       # write photos.json + JPEGs

`--work` is a scratch directory for API caches and raw downloads (kept out of the repository).
`commit` writes data/whereabouts/photos.json and resources/whereabouts/photos/<id>.jpg. It merges:
photos that are already committed stay as they are, so a new scratch directory only has to cover
the targets that still lack a photo. Every step is resumable: finished work is skipped.

To add photos later: add lines to targets.txt, then run candidates, download, (review), commit,
and finally `python3 tools/build.py whereabouts`.
"""
import argparse
import hashlib
import html
import json
import math
import re
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
PHOTO_DIR = ROOT / "resources" / "whereabouts" / "photos"
API = "https://commons.wikimedia.org/w/api.php"
UA = "static-puzzle-builder/1.0"
PAUSE = 1.3                 # seconds between requests
MAX_BYTES = 200 * 1000      # per photo, after resizing
HARD_MAX_BYTES = 250 * 1000 # last resort for very detailed photos
OUT_WIDTH = 1024
MIN_WIDTH = 1600            # of the original
ASPECT = (1.25, 2.1)        # landscape only, no extreme panoramas
ASSESSED = 'incategory:"Quality images|Featured pictures on Wikimedia Commons|Valued images"'

LICENCE_RE = re.compile(r"^(CC0|Public domain|CC BY(-SA)? [1-4]\.\d( [A-Za-z-]+)?)$")

# Words in the title / description / categories that mark a photo as unsuitable.
BAD_WORDS = re.compile(
    r"\b(interiors?|inside|indoors?|portraits?|insects?|birds?|animals?|flowers?|flora|fauna|museums?|"
    r"aircraft|airplanes?|aeroplanes?|helicopters?|maps?|logos?|coats? of arms|details?|close-?ups?|macro|"
    r"fresco(es)?|mosaics?|ceilings?|altars?|organs?|stained glass|paintings?|murals?|graffiti|"
    r"black and white|monochrome|locomotives?|trains?|trams?|buses|bus|automobiles?|cars?|motorcycles?|"
    r"people|men|women|children|girls?|boys?|dancers?|festivals?|protests?|demonstrations?|weddings?|"
    r"musicians?|concerts?|football|sports?|signs?|plaques?|inscriptions?|information boards?|"
    r"food|dishes|markets? stalls?|selfies?|nude|butterfl(y|ies)|lizards?|monkeys?|elephants?|lions?|"
    r"giraffes?|zebras?|penguins?|seals?|tortoises?|iguanas?|whales?|fish|mammals?|reptiles?|lepidoptera|"
    r"moths?|spiders?|beetles?|dragonfl(y|ies)|crabs?|snakes?|frogs?|orchids?|fungi|mushrooms?|"
    r"rooms?|naves?|panoramics? 360|fisheye|infrared|"
    r"fireworks|drone shows?|satellite|iss|astronaut|historical images?|old postcards?|engravings?|"
    r"drawings?|diagrams?|models?|miniatures?|reliefs?)\b",
    re.I)
GOOD_WORDS = re.compile(
    r"\b(views?|streets?|skylines?|landscapes?|cityscapes?|panoramas?|squares?|coasts?|beach(es)?|villages?|"
    r"mountains?|harbou?rs?|bridges?|castles?|old towns?|waterfalls?|lakes?|valleys?|exteriors?|facades?)\b",
    re.I)


def log(*args):
    print(*args, file=sys.stderr, flush=True)


# ---------- targets / rejections ----------

def load_targets():
    targets = []
    for n, line in enumerate((HERE / "targets.txt").read_text(encoding="utf-8").splitlines(), 1):
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        parts = [p.strip() for p in line.split("|")]
        if len(parts) != 9:
            raise SystemExit("targets.txt line %d: expected 9 fields, got %d" % (n, len(parts)))
        key, place, country, cont, lat, lon, radius, level, query = parts
        must = query.startswith("!")
        targets.append({
            "key": key, "place": place, "country": country, "continent": cont,
            "lat": float(lat), "lon": float(lon), "r": float(radius), "level": int(level),
            "q": query.lstrip("!").strip(), "must": must,
        })
    keys = [t["key"] for t in targets]
    dupes = sorted(set(k for k in keys if keys.count(k) > 1))
    if dupes:
        raise SystemExit("targets.txt: duplicate keys: %s" % ", ".join(dupes))
    return targets


def load_rejected():
    """rejected.txt: one entry per line — a 'File:…' title (skip that photo) or a target key (drop the place)."""
    path = HERE / "rejected.txt"
    files, keys = set(), set()
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            line = line.split("#")[0].strip() if not line.startswith("File:") else line.strip()
            if not line:
                continue
            if line.startswith("File:"):
                files.add(line)
            else:
                keys.add(line)
    return files, keys


def load_chosen():
    """chosen.txt: 'key | File:…' lines that force a particular candidate for a target."""
    path = HERE / "chosen.txt"
    chosen = {}
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            if "|" in line and not line.startswith("#"):
                key, title = line.split("|", 1)
                chosen[key.strip()] = title.strip()
    return chosen


# ---------- network ----------

def http_get(url, binary=False, tries=5):
    delay = 5.0
    for attempt in range(tries):
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Encoding": "identity"})
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                data = resp.read()
            time.sleep(PAUSE)
            return data if binary else data.decode("utf-8")
        except urllib.error.HTTPError as exc:
            if exc.code in (429, 500, 502, 503, 504) and attempt < tries - 1:
                wait = delay
                retry_after = exc.headers.get("Retry-After") if exc.headers else None
                if retry_after and retry_after.isdigit():
                    wait = max(wait, float(retry_after))
                log("   HTTP %d, waiting %.0fs" % (exc.code, wait))
                time.sleep(wait)
                delay *= 2
                continue
            raise
        except (urllib.error.URLError, TimeoutError, ConnectionError) as exc:
            if attempt < tries - 1:
                log("   network error (%s), waiting %.0fs" % (exc, delay))
                time.sleep(delay)
                delay *= 2
                continue
            raise
    raise RuntimeError("unreachable")


def api_query(params):
    """Run one API query, following 'continue' until the batch is complete. Returns merged pages."""
    base = {"action": "query", "format": "json", "formatversion": "2"}
    base.update(params)
    pages = {}
    cont = {}
    for _ in range(8):
        q = dict(base)
        q.update(cont)
        data = json.loads(http_get(API + "?" + urllib.parse.urlencode(q)))
        if "error" in data:
            raise RuntimeError("API error: %s" % data["error"].get("info"))
        for page in data.get("query", {}).get("pages", []):
            old = pages.setdefault(page["title"], {})
            for k, v in page.items():
                if isinstance(v, list) and isinstance(old.get(k), list):
                    old[k].extend(v)
                else:
                    old.setdefault(k, v)
        if data.get("batchcomplete") or "continue" not in data:
            break
        cont = data["continue"]
    return list(pages.values())


PROPS = {
    "prop": "imageinfo|coordinates",
    "iiprop": "url|extmetadata|size|mime",
    "iiurlwidth": str(OUT_WIDTH),
    "iiextmetadatafilter": "LicenseShortName|LicenseUrl|Artist|Attribution|Credit|ObjectName|ImageDescription|"
                           "Categories|Assessments|Restrictions|AttributionRequired",
    "coprop": "type", "coprimary": "primary", "colimit": "max",
}


def search(text, limit=30):
    params = {"generator": "search", "gsrnamespace": "6", "gsrlimit": str(limit), "gsrsearch": text}
    params.update(PROPS)
    pages = api_query(params)
    pages.sort(key=lambda p: p.get("index", 0))
    return pages


# ---------- candidate filtering ----------

def km_between(lat1, lon1, lat2, lon2):
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lon2 - lon1) / 2) ** 2
    return 2 * 6371.0088 * math.asin(min(1.0, math.sqrt(a)))


def plain(markup, limit=90):
    text = re.sub(r"<(style|script)[^>]*>.*?</\1>", " ", markup or "", flags=re.S | re.I)
    text = html.unescape(re.sub(r"<[^>]+>", " ", text))
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) > limit:
        text = text[:limit - 1].rstrip() + "…"
    return text


def clean_author(meta):
    raw = str(meta.get("Artist", ""))
    name = plain(raw, 200)
    if len(name) > 40:
        # Long credit boilerplate: prefer the text of the first link to a user page.
        link = re.search(r'<a [^>]*href="[^"]*User:([^"&?/#]+)[^"]*"[^>]*>(.*?)</a>', raw, re.S | re.I)
        if link:
            name = plain(link.group(2), 200) or urllib.parse.unquote(link.group(1)).replace("_", " ")
    name = re.sub(r"^(Photo(graph)?( taken)? by|Photographer|Author|By)\s*:?\s+", "", name, flags=re.I)
    name = re.sub(r"\s*\(?\btalk\b.*$", "", name, flags=re.I).strip(" ,;·-")
    if len(name) > 70:
        name = name[:69].rstrip() + "…"
    if not name:
        # No author field: fall back to the attribution line the uploader asked for.
        name = plain(meta.get("Attribution", ""), 70)
    return name or "Unknown author"


def tidy_author(name):
    """Final polish of a credit line (also applied to candidates cached by older versions)."""
    name = re.sub(r"\s*\(\s*(website|more photos|flickr|telegram:[^)]*)\s*\)\s*$", "", name, flags=re.I)
    name = re.sub(r"\s*/\s*Thank you for.*$", "", name, flags=re.I)
    name = re.sub(r"\(\s+", "(", name)
    name = re.sub(r"\s+\)", ")", name)
    name = re.sub(r"\s+,", ",", name)
    return name.strip() or "Unknown author"


def licence_url(short, url):
    if url:
        return url.replace("http://", "https://")
    if short == "CC0":
        return "https://creativecommons.org/publicdomain/zero/1.0/"
    return "https://creativecommons.org/publicdomain/mark/1.0/"


SPECIES_RE = re.compile(r"\([A-Z][a-z]+ [a-z]+( [a-z]+)?\)")     # "(Genus species)" — a wildlife photo


def unsuitable(name, text):
    """The word that rules a photo out, judging by its file name and description/categories, or ''."""
    bad = BAD_WORDS.search(text)
    if bad:
        return bad.group(0)
    if SPECIES_RE.search(name) or SPECIES_RE.search(text):
        return "species"
    return ""


def candidate_from_page(page, target, tier):
    """Return (candidate dict, None) or (None, reason)."""
    infos = page.get("imageinfo") or []
    if not infos:
        return None, "no imageinfo"
    info = infos[0]
    meta = dict((k, v.get("value", "")) for k, v in (info.get("extmetadata") or {}).items())
    if info.get("mime") != "image/jpeg":
        return None, "not a JPEG"
    w, h = info.get("width", 0), info.get("height", 0)
    if w < MIN_WIDTH or not h:
        return None, "too small"
    if not (ASPECT[0] <= w / float(h) <= ASPECT[1]):
        return None, "aspect"
    short = str(meta.get("LicenseShortName", "")).strip()
    if not LICENCE_RE.match(short):
        return None, "licence %r" % short
    if str(meta.get("Restrictions", "")).strip():
        return None, "restrictions"
    coords = [c for c in (page.get("coordinates") or []) if "lat" in c and "lon" in c]
    if not coords:
        return None, "no coordinates"
    lat, lon = float(coords[0]["lat"]), float(coords[0]["lon"])
    if not (-90 <= lat <= 90 and -180 <= lon <= 180) or (abs(lat) < 1e-6 and abs(lon) < 1e-6):
        return None, "bad coordinates"
    dist = km_between(lat, lon, target["lat"], target["lon"])
    if dist > target["r"] * 1.05 + 0.2:
        return None, "too far"
    title = page["title"]
    name = re.sub(r"\.[A-Za-z]{3,4}$", "", title[5:])
    desc = plain(meta.get("ImageDescription", ""), 300)
    cats = str(meta.get("Categories", ""))
    haystack = " | ".join([name.replace("_", " "), desc, cats.replace("|", " | ")])
    bad = unsuitable(name, haystack)
    if bad:
        return None, "word %r" % bad
    assessed = str(meta.get("Assessments", ""))
    score = {0: 30, 1: 26, 2: 8, 3: 4}[tier]
    score += 6 if "featured" in assessed else 0
    score += 3 if "quality" in assessed else 0
    score += min(4, len(set(m.group(0).lower() for m in GOOD_WORDS.finditer(haystack)))) * 1.5
    words = [w for w in re.split(r"\W+", target["q"].lower()) if len(w) > 2]
    if words and all(w in name.lower() for w in words):
        score += 5                                             # the landmark is named in the file name
    if "mapillary" in name.lower():
        score -= 3
    score -= page.get("index", 0) * 0.05
    return {
        "title": title,
        "name": plain(meta.get("ObjectName", "") or name, 110) or name,
        "lat": round(lat, 5), "lon": round(lon, 5), "coord_type": coords[0].get("type", ""),
        "dist_km": round(dist, 2),
        "width": w, "height": h,
        "author": clean_author(meta),
        "license": short,
        "license_url": licence_url(short, str(meta.get("LicenseUrl", "")).strip()),
        "source_url": info.get("descriptionurl", ""),
        "thumb_url": info.get("thumburl", ""),
        "assessments": assessed,
        "desc": desc,
        "tier": tier, "score": round(score, 2),
    }, None


def find_candidates(target, want=8):
    # nearcoord only understands whole numbers, so the radius is given in metres.
    near = "nearcoord:%dm,%.5f,%.5f" % (int(round(target["r"] * 1000)), target["lat"], target["lon"])
    q = target["q"]
    queries = []
    if q:
        queries.append((0, "%s %s %s filetype:bitmap" % (q, ASSESSED, near)))
    if not target["must"]:
        queries.append((1, "%s %s filetype:bitmap" % (ASSESSED, near)))
    if q:
        queries.append((2, "%s %s filetype:bitmap filew:>%d" % (q, near, MIN_WIDTH)))
    if not target["must"]:
        queries.append((3, "%s filetype:bitmap filew:>%d" % (near, MIN_WIDTH)))
    found, seen, why = [], set(), {}
    for tier, text in queries:
        try:
            pages = search(text)
        except Exception as exc:               # keep going: other tiers / targets may still work
            log("   query failed (%s): %s" % (exc, text))
            continue
        for page in pages:
            if page["title"] in seen:
                continue
            seen.add(page["title"])
            cand, reason = candidate_from_page(page, target, tier)
            if cand:
                found.append(cand)
            else:
                key = reason.split(" ")[0]
                why[key] = why.get(key, 0) + 1
        if len(found) >= want:
            break
    found.sort(key=lambda c: -c["score"])
    return found, why


# ---------- commands ----------

def cand_path(work, key):
    return work / "candidates" / (key + ".json")


def photo_id(title):
    return "w" + hashlib.sha1(title.encode("utf-8")).hexdigest()[:8]


def cmd_candidates(work, targets, args):
    (work / "candidates").mkdir(parents=True, exist_ok=True)
    rej_files, _ = load_rejected()
    # Targets that already have an accepted photo are left alone (use --refresh to look again).
    settled = set(k for k, r in load_existing().items() if r.get("commons_file") not in rej_files)
    for i, t in enumerate(targets):
        path = cand_path(work, t["key"])
        if not args.refresh and (path.exists() or t["key"] in settled):
            continue
        found, why = find_candidates(t)
        path.write_text(json.dumps({"target": t, "candidates": found, "skipped": why}, ensure_ascii=False, indent=1),
                        encoding="utf-8")
        log("%3d/%d %-14s %2d candidates  %s" % (i + 1, len(targets), t["key"], len(found),
                                                  found[0]["title"] if found else "— " + json.dumps(why)))


def open_candidates(work, target, rej_files):
    """Candidates still in the running for a target, best first (a chosen.txt entry goes to the front)."""
    path = cand_path(work, target["key"])
    if not path.exists():
        return []
    cands = [c for c in json.loads(path.read_text(encoding="utf-8"))["candidates"] if c["title"] not in rej_files]
    # Re-apply the word rules, so that tightening them takes effect without querying again.
    cands = [c for c in cands if not unsuitable(c["title"][5:], c["title"][5:] + " | " + c.get("desc", ""))]
    want = load_chosen().get(target["key"])
    if want:
        cands.sort(key=lambda c: c["title"] != want)
    return cands


def current_pick(work, target, rej_files):
    cands = open_candidates(work, target, rej_files)
    return cands[0] if cands else None


def picks(work, targets):
    rej_files, rej_keys = load_rejected()
    out = []
    for t in targets:
        if t["key"] in rej_keys:
            continue
        cand = current_pick(work, t, rej_files)
        if cand:
            out.append((t, cand))
    return out


def shrink(src, dst):
    """Scale to OUT_WIDTH and re-encode until the file fits MAX_BYTES. Uses macOS `sips`."""
    for quality in (76, 70, 64, 58, 52, 46, 40):
        shutil.copyfile(str(src), str(dst))
        subprocess.run(["sips", "--resampleWidth", str(OUT_WIDTH), "-s", "format", "jpeg",
                        "-s", "formatOptions", str(quality), str(dst)],
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if dst.stat().st_size <= MAX_BYTES:
            return quality
    if dst.stat().st_size <= HARD_MAX_BYTES:   # very busy picture: accept the lowest step as is
        return quality
    raise RuntimeError("could not shrink %s below %d bytes" % (src, MAX_BYTES))


def cmd_download(work, targets, args):
    raw_dir, out_dir = work / "raw", work / "photos"
    raw_dir.mkdir(parents=True, exist_ok=True)
    out_dir.mkdir(parents=True, exist_ok=True)
    todo = picks(work, targets)
    if args.alts > 1:                      # also fetch runners-up, to compare by eye
        rej_files, rej_keys = load_rejected()
        todo = [(t, c) for t in targets if t["key"] not in rej_keys
                for c in open_candidates(work, t, rej_files)[:args.alts]]
    for i, (t, cand) in enumerate(todo):
        pid = photo_id(cand["title"])
        out = out_dir / (pid + ".jpg")
        if out.exists():
            continue
        raw = raw_dir / (pid + ".jpg")
        try:
            if not raw.exists():
                url = cand["thumb_url"].split("?")[0]
                data = http_get(url, binary=True)
                if data[:2] != b"\xff\xd8":
                    raise RuntimeError("not a JPEG")
                raw.write_bytes(data)
            quality = shrink(raw, out)
            log("%3d/%d %-14s %s  q%d %d KB" % (i + 1, len(todo), t["key"], pid, quality, out.stat().st_size // 1000))
        except Exception as exc:
            log("%3d/%d %-14s FAILED %s (%s)" % (i + 1, len(todo), t["key"], cand["title"], exc))
            if out.exists():
                out.unlink()


def cmd_list(work, targets, args):
    rej_files, rej_keys = load_rejected()
    for t in targets:
        if t["key"] in rej_keys:
            continue
        cand = current_pick(work, t, rej_files)
        if not cand:
            print("%-14s —" % t["key"])
            continue
        have = (work / "photos" / (photo_id(cand["title"]) + ".jpg")).exists()
        print("%-14s %s %s %5.1fkm t%d %-13s | %s | %s | %s" % (
            t["key"], photo_id(cand["title"]), "ok" if have else "--", cand["dist_km"], cand["tier"],
            cand["license"], cand["title"][5:], cand["author"], cand["desc"][:100]))


def load_existing():
    path = HERE / "photos.json"
    if not path.exists():
        return {}
    return dict((r.get("target"), r) for r in json.loads(path.read_text(encoding="utf-8")) if r.get("target"))


def cmd_commit(work, targets, args):
    """Merge: photos already in photos.json stay (unless rejected, re-chosen or no longer a target);
    targets without a photo get their current pick."""
    if args.only:
        raise SystemExit("commit works on the whole target list; drop --only")
    PHOTO_DIR.mkdir(parents=True, exist_ok=True)
    rej_files, rej_keys = load_rejected()
    chosen = load_chosen()
    existing = load_existing()
    records, per_country, added, kept = [], {}, 0, 0
    for t in targets:
        if t["key"] in rej_keys:
            continue
        rec = existing.get(t["key"])
        want = chosen.get(t["key"])
        if rec and rec.get("commons_file") not in rej_files and (PHOTO_DIR / rec["file"]).exists() \
                and (not want or want == rec.get("commons_file")):
            kept += 1
        else:
            cand = current_pick(work, t, rej_files)
            if not cand:
                continue
            pid = photo_id(cand["title"])
            src = work / "photos" / (pid + ".jpg")
            if not src.exists():
                log("skip %s: not downloaded" % t["key"])
                continue
            shutil.copyfile(str(src), str(PHOTO_DIR / (pid + ".jpg")))
            rec = {
                "id": pid, "file": pid + ".jpg", "lat": cand["lat"], "lon": cand["lon"],
                "title": cand["name"], "author": tidy_author(cand["author"]),
                "license": cand["license"], "license_url": cand["license_url"],
                "source_url": cand["source_url"], "commons_file": cand["title"],
            }
            added += 1
        if per_country.get(t["country"], 0) >= 4:
            log("skip %s: already 4 photos for %s" % (t["key"], t["country"]))
            continue
        per_country[t["country"]] = per_country.get(t["country"], 0) + 1
        # Labels always follow targets.txt, so places can be renamed without re-fetching.
        records.append({
            "id": rec["id"], "file": rec["file"], "lat": rec["lat"], "lon": rec["lon"],
            "place": t["place"], "country": t["country"], "continent": t["continent"], "level": t["level"],
            "title": rec["title"], "author": rec["author"],
            "license": rec["license"], "license_url": rec["license_url"],
            "source_url": rec["source_url"], "commons_file": rec["commons_file"], "target": t["key"],
        })
    keep = set(r["file"] for r in records)
    for old in PHOTO_DIR.glob("*.jpg"):
        if old.name not in keep:
            old.unlink()
    records.sort(key=lambda r: (r["continent"], r["country"], r["place"]))
    (HERE / "photos.json").write_text(json.dumps(records, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    total = sum((PHOTO_DIR / r["file"]).stat().st_size for r in records)
    by_cont = {}
    for r in records:
        by_cont[r["continent"]] = by_cont.get(r["continent"], 0) + 1
    log("%d photos (%d kept, %d new), %d countries, %.1f MB, by continent %s" % (
        len(records), kept, added, len(per_country), total / 1e6, json.dumps(by_cont, sort_keys=True)))


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--work", required=True, help="scratch directory for caches and raw downloads")
    ap.add_argument("--only", default="", help="comma-separated target keys to restrict to")
    ap.add_argument("--refresh", action="store_true", help="candidates: query again even if cached")
    ap.add_argument("--alts", type=int, default=1, help="download: also fetch this many candidates per target")
    ap.add_argument("command", choices=["candidates", "download", "list", "commit"])
    args = ap.parse_args()
    work = Path(args.work).resolve()
    work.mkdir(parents=True, exist_ok=True)
    targets = load_targets()
    if args.only:
        wanted = set(args.only.split(","))
        targets = [t for t in targets if t["key"] in wanted]
    {"candidates": cmd_candidates, "download": cmd_download, "list": cmd_list, "commit": cmd_commit}[args.command](work, targets, args)


if __name__ == "__main__":
    main()
