#!/usr/bin/env python3
"""Fetch new puzzles into the corpus in data/ (network needed; standard library only).

    python3 tools/fetch.py all            # fiver, fourfold, insideout, deepcut, minigrid
    python3 tools/fetch.py minigrid       # one game
    python3 tools/fetch.py minigrid --start 2024-01-01 --end 2024-01-31   # backfill a range
    python3 tools/fetch.py insideout-ladypuzzle   # more past Inside Out days (slow; not in all)
    python3 tools/fetch.py outline        # outline PNGs + country list into data/outline/png/

Then run python3 tools/build.py to turn the corpus into resources/. After `outline`, run
data/outline/trace.py first (see its docstring).

Every job resumes: a day that is already in the corpus is not fetched again, so a daily run
only asks for new days. Requests are at least --interval seconds apart. The sources and their
terms are in data/<slug>/SOURCES.md.
"""
import argparse
import datetime as dt
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from corpus.scrape import (  # noqa: E402
    MINI_FIRST_DATE,
    FetchError,
    Http,
    load_jsonl,
    scrape_bracket_city,
    scrape_bracket_city_archive,
    scrape_bracket_city_ladypuzzle,
    scrape_connections,
    scrape_krillion,
    scrape_mini,
    scrape_wordle,
    scrape_worldle_maps,
)

ROOT = Path(__file__).resolve().parent.parent
ALL = ["fiver", "fourfold", "insideout", "deepcut", "minigrid"]
JOBS = ALL + ["insideout-ladypuzzle", "outline", "all"]


def corpus_path(data, slug):
    return data / slug / ("corpus.jsonl.gz" if slug == "deepcut" else "corpus.jsonl")


def mini_start(path):
    """The day after the newest Minigrid day we have (the first day the source has, if none)."""
    have = load_jsonl(path, key="date")
    if not have:
        return MINI_FIRST_DATE
    return dt.date.fromisoformat(max(have)) + dt.timedelta(days=1)


def _date(text):
    try:
        return dt.date.fromisoformat(text)
    except ValueError:
        raise argparse.ArgumentTypeError("not a YYYY-MM-DD date: %s" % text) from None


def run(job, http, data, start, end):
    if job == "fiver":
        return scrape_wordle(http, corpus_path(data, "fiver"))
    if job == "fourfold":
        return scrape_connections(http, corpus_path(data, "fourfold"))
    if job == "insideout":
        path = corpus_path(data, "insideout")
        return {"today": scrape_bracket_city(http, path), "archive": scrape_bracket_city_archive(http, path)}
    if job == "insideout-ladypuzzle":
        return scrape_bracket_city_ladypuzzle(http, corpus_path(data, "insideout"))
    if job == "deepcut":
        return scrape_krillion(http, corpus_path(data, "deepcut"))
    if job == "minigrid":
        path = corpus_path(data, "minigrid")
        first = start or mini_start(path)
        if first > end:
            return {"new": 0, "missing": [], "errors": [], "note": "up to date"}
        return scrape_mini(http, path, first, end)
    if job == "outline":
        return scrape_worldle_maps(http, data / "outline" / "png")
    raise ValueError(job)


def main(argv=None):
    ap = argparse.ArgumentParser(prog="fetch.py", description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("job", choices=JOBS)
    ap.add_argument("--data", type=Path, default=ROOT / "data", help="corpus root (default: data/)")
    ap.add_argument("--start", type=_date, help="minigrid: first date (default: the day after the newest one we have)")
    ap.add_argument("--end", type=_date, default=dt.date.today(), help="minigrid: last date (default: today)")
    ap.add_argument("--interval", type=float, default=1.0, help="seconds between requests (at least 0.5)")
    args = ap.parse_args(argv)
    if args.interval < 0.5:
        ap.error("--interval below 0.5s is not allowed; be polite to the sites")
    if args.start and args.start > args.end:
        ap.error("--start is after --end")
    if args.job == "insideout-ladypuzzle":
        args.interval = max(args.interval, 3.0)  # this site blocked fast probing once: go slow

    http = Http(min_interval=args.interval)
    report = {}
    try:
        for job in ALL if args.job == "all" else [args.job]:
            report[job] = run(job, http, args.data, args.start, args.end)
    except FetchError as exc:
        print("error: %s" % exc, file=sys.stderr)
        print(json.dumps(report, indent=2), file=sys.stderr)
        return 1
    print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
