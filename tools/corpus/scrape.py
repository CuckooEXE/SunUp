"""Fetch puzzles from the source sites and keep them in JSONL files.

Each output file holds one JSON record per line, sorted by its key. Runs
are resumable: a record that is already in the file is not fetched again.
A file whose name ends in ".gz" is read and written gzip-compressed.
"""

from __future__ import annotations

import datetime as dt
import gzip
import io
import json
import os
import sys
import time
import urllib.error
import urllib.request
from collections.abc import Iterable, Iterator
from pathlib import Path
from typing import Any, Protocol

from .parse import (
    ParseError,
    krillion_index_dates,
    minutecryptic_sitemap_dates,
    parse_bracket_city,
    parse_connections,
    parse_country_csv,
    parse_krillion,
    parse_ladypuzzle_archive,
    parse_ladypuzzle_bracket,
    parse_mini,
    parse_minutecryptic_bracket,
    parse_wordle,
)

SITE = "https://word.tips"
CWT_API = "https://cwt-api.word.tips/v1"
CONNECTIONS_URL = f"{SITE}/connections-hints-yesterday/__data.json"
BRACKET_CITY_URL = f"{SITE}/bracket-city-todays-hints-answers/__data.json"
WORDLE_URL = f"{SITE}/todays-wordle-answer/__data.json"
MINI_URL = f"{CWT_API}/crossword-answers/ny-times-mini"
# Krillion is fetched with the site owner's permission; its robots.txt says ai-train=no.
KRILLION_URL = "https://krilliongame.com/krillion-answers/"
MC_SITEMAP_URL = "https://minutecryptic.org/sitemap.xml"
MC_BRACKET_URL = "https://minutecryptic.org/answers/bracket-city/"
WORLDLE_CSV_URL = (
    "https://raw.githubusercontent.com/omerahat/Worldle-Clone/refs/heads/main/"
    "counties_coordinates.csv"
)
WORLDLE_MAP_URL = "https://fvmstatic.s3.amazonaws.com/maps/m/{}-EPS-01-0001.png"
PNG_MAGIC = b"\x89PNG\r\n\x1a\n"
LADYPUZZLE_DAY_URL = "https://ladypuzzle.pro/bracket-city-hints-answers-solution/"
LADYPUZZLE_BRACKET_URL = "https://ladypuzzle.pro/past-bracket-city-answers-hints/__data.json"

# The site's date list for the Mini does not go back past this day.
MINI_FIRST_DATE = dt.date(2023, 10, 27)

USER_AGENT = "sunup-fetch/1.0 (personal puzzle archive)"


class FetchError(RuntimeError):
    """A request failed in a way we do not retry."""


class JsonClient(Protocol):
    def get_json(self, url: str) -> tuple[int, Any]: ...


class TextClient(Protocol):
    def get_text(self, url: str) -> tuple[int, str]: ...


class BytesClient(Protocol):
    def get_bytes(self, url: str) -> tuple[int, bytes]: ...


class Http:
    """A small polite HTTP client: rate limit and retries."""

    def __init__(self, min_interval: float = 1.0, retries: int = 4, timeout: float = 30.0):
        if min_interval < 0 or retries < 0 or timeout <= 0:
            raise ValueError("bad Http settings")
        self.min_interval = min_interval
        self.retries = retries
        self.timeout = timeout
        self._last = 0.0

    def _wait(self) -> None:
        delay = self._last + self.min_interval - time.monotonic()
        if delay > 0:
            time.sleep(delay)
        self._last = time.monotonic()

    def _get(
        self, url: str, accept: str, passthrough: frozenset[int] = frozenset()
    ) -> tuple[int, bytes]:
        """Return (status, body) with retries on 429, 5xx, and network errors.

        An HTTP error whose code is in ``passthrough`` is returned, not raised.
        """
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": accept})
        for attempt in range(self.retries + 1):
            self._wait()
            try:
                with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                    return resp.status, resp.read()
            except urllib.error.HTTPError as exc:
                if exc.code in passthrough:
                    return exc.code, exc.read()
                if (exc.code == 429 or exc.code >= 500) and attempt < self.retries:
                    time.sleep(2**attempt * 5)
                    continue
                raise FetchError(f"{url}: HTTP {exc.code}") from exc
            except (urllib.error.URLError, TimeoutError) as exc:
                if attempt < self.retries:
                    time.sleep(2**attempt * 5)
                    continue
                raise FetchError(f"{url}: {exc}") from exc
        raise FetchError(f"{url}: out of retries")  # pragma: no cover

    def get_json(self, url: str) -> tuple[int, Any]:
        """Return (status, parsed JSON). Body is None for 204."""
        status, body = self._get(url, "application/json")
        if status == 204 or not body:
            return status, None
        try:
            return status, json.loads(body)
        except json.JSONDecodeError as exc:
            raise FetchError(f"{url}: body is not JSON") from exc

    def get_bytes(self, url: str) -> tuple[int, bytes]:
        """Return (status, raw body). 403 and 404 are returned, not raised.

        S3 answers a missing key with 403 when listing is off, so for a
        static file host both codes mean "no such file".
        """
        return self._get(url, "*/*", passthrough=frozenset({403, 404}))

    def get_text(self, url: str) -> tuple[int, str]:
        """Return (status, decoded HTML)."""
        status, body = self._get(url, "text/html")
        try:
            return status, body.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise FetchError(f"{url}: body is not UTF-8") from exc


def date_range(start: dt.date, end: dt.date) -> Iterator[str]:
    """Yield ISO dates from start to end, both included."""
    day = start
    while day <= end:
        yield day.isoformat()
        day += dt.timedelta(days=1)


def load_jsonl(path: Path, key: str) -> dict[Any, dict[str, Any]]:
    """Load a JSONL file into a dict keyed by record[key]."""
    out: dict[Any, dict[str, Any]] = {}
    if not path.exists():
        return out
    with open_text(path) as fh:
        for lineno, line in enumerate(fh, 1):
            if not line.strip():
                continue
            try:
                rec = json.loads(line)
                out[rec[key]] = rec
            except (json.JSONDecodeError, KeyError, TypeError) as exc:
                raise ValueError(f"{path}: bad record on line {lineno}") from exc
    return out


def write_jsonl(path: Path, records: Iterable[dict[str, Any]], key: str) -> None:
    """Write records sorted by key. The write is atomic.

    A ".gz" file gets no time stamp or file name in its header, so the same
    records always give the same bytes (and no change for git).
    """
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    text = "".join(
        json.dumps(rec, ensure_ascii=False) + "\n" for rec in sorted(records, key=lambda r: r[key])
    ).encode("utf-8")
    if path.suffix == ".gz":
        buf = io.BytesIO()
        with gzip.GzipFile(filename="", mode="wb", fileobj=buf, mtime=0) as gz:
            gz.write(text)
        text = buf.getvalue()
    tmp.write_bytes(text)
    os.replace(tmp, path)


def open_text(path: Path):
    """Open a JSONL file for reading as text, gzip-compressed if it ends in ".gz"."""
    if path.suffix == ".gz":
        return gzip.open(path, "rt", encoding="utf-8")
    return path.open(encoding="utf-8")


def scrape_mini(
    http: JsonClient, out: Path, start: dt.date, end: dt.date, save_every: int = 25
) -> dict[str, Any]:
    """Fetch every Mini from start to end that is not in out yet."""
    have = load_jsonl(out, key="date")
    stats: dict[str, Any] = {"new": 0, "missing": [], "errors": []}
    todo = [d for d in date_range(start, end) if d not in have]
    for i, date in enumerate(todo, 1):
        status, body = http.get_json(f"{MINI_URL}/{date}")
        if status == 204:
            stats["missing"].append(date)
        elif status == 200:
            try:
                have[date] = parse_mini(date, body)
                stats["new"] += 1
            except ParseError as exc:
                stats["errors"].append((date, str(exc)))
        else:
            raise FetchError(f"mini {date}: unexpected HTTP {status}")
        if i % save_every == 0:
            write_jsonl(out, have.values(), key="date")
            print(f"mini: {i}/{len(todo)} checked", file=sys.stderr)
    write_jsonl(out, have.values(), key="date")
    return stats


def scrape_connections(http: JsonClient, out: Path) -> dict[str, Any]:
    """Fetch the full Connections archive in one request and merge it."""
    status, body = http.get_json(CONNECTIONS_URL)
    if status != 200 or body is None:
        raise FetchError(f"connections: unexpected HTTP {status}")
    have = load_jsonl(out, key="number")
    before = len(have)
    for rec in parse_connections(body):
        have[rec["number"]] = rec
    write_jsonl(out, have.values(), key="number")
    return {"new": len(have) - before, "total": len(have)}


def scrape_bracket_city(http: JsonClient, out: Path) -> dict[str, Any]:
    """Fetch today's Bracket City and merge it. The site has no archive."""
    status, body = http.get_json(BRACKET_CITY_URL)
    if status != 200 or body is None:
        raise FetchError(f"bracket-city: unexpected HTTP {status}")
    rec = parse_bracket_city(body)
    have = load_jsonl(out, key="date")
    new = rec["date"] not in have
    have[rec["date"]] = rec
    write_jsonl(out, have.values(), key="date")
    return {"new": int(new), "total": len(have), "date": rec["date"]}


def scrape_krillion(http: TextClient, out: Path, save_every: int = 10) -> dict[str, Any]:
    """Fetch every Krillion day linked from the index that is not in out yet."""
    status, index = http.get_text(KRILLION_URL)
    if status != 200:
        raise FetchError(f"krillion index: unexpected HTTP {status}")
    have = load_jsonl(out, key="date")
    before = len(have)
    stats: dict[str, Any] = {"errors": []}
    todo = [d for d in krillion_index_dates(index) if d not in have]
    for i, date in enumerate(todo, 1):
        status, html = http.get_text(f"{KRILLION_URL}{date}/")
        if status != 200:
            raise FetchError(f"krillion {date}: unexpected HTTP {status}")
        try:
            have[date] = parse_krillion(html, expected_date=date)
        except ParseError as exc:
            stats["errors"].append((date, str(exc)))
        if i % save_every == 0:
            write_jsonl(out, have.values(), key="date")
            print(f"krillion: {i}/{len(todo)} checked", file=sys.stderr)
    write_jsonl(out, have.values(), key="date")
    return {"new": len(have) - before, "total": len(have), **stats}


def scrape_bracket_city_archive(
    http: TextClient, out: Path, save_every: int = 10
) -> dict[str, Any]:
    """Fill past Bracket City days from minutecryptic.org.

    A day that is already in out (for example from word.tips) is kept as is.
    """
    status, xml = http.get_text(MC_SITEMAP_URL)
    if status != 200:
        raise FetchError(f"minutecryptic sitemap: unexpected HTTP {status}")
    have = load_jsonl(out, key="date")
    before = len(have)
    errors: list[tuple[str, str]] = []
    todo = [d for d in minutecryptic_sitemap_dates(xml) if d not in have]
    for i, date in enumerate(todo, 1):
        status, html = http.get_text(f"{MC_BRACKET_URL}{date}")
        if status != 200:
            raise FetchError(f"bracket-city {date}: unexpected HTTP {status}")
        try:
            have[date] = parse_minutecryptic_bracket(html, expected_date=date)
        except ParseError as exc:
            errors.append((date, str(exc)))
        if i % save_every == 0:
            write_jsonl(out, have.values(), key="date")
            print(f"bracket-city archive: {i}/{len(todo)} checked", file=sys.stderr)
    write_jsonl(out, have.values(), key="date")
    return {"new": len(have) - before, "total": len(have), "errors": errors}


def scrape_wordle(http: JsonClient, out: Path) -> dict[str, Any]:
    """Fetch the full Wordle archive in one request and merge it."""
    status, body = http.get_json(WORDLE_URL)
    if status != 200 or body is None:
        raise FetchError(f"wordle: unexpected HTTP {status}")
    have = load_jsonl(out, key="number")
    before = len(have)
    for rec in parse_wordle(body):
        have[rec["number"]] = rec
    write_jsonl(out, have.values(), key="number")
    return {"new": len(have) - before, "total": len(have)}


def scrape_bracket_city_ladypuzzle(
    http: JsonClient, out: Path, save_every: int = 10
) -> dict[str, Any]:
    """Fill full Bracket City puzzles from ladypuzzle.pro, one page per day.

    One request gets the site's archive, which lists the dates it has. Only
    those dates that are not in ``out`` yet are fetched. The archive itself is
    not saved: it has the final sentence only. A SvelteKit redirect means the
    site has no page for that day. Any FetchError (for example a 403 block)
    stops the run, but the days fetched so far are saved first.
    """
    status, body = http.get_json(LADYPUZZLE_BRACKET_URL)
    if status != 200 or body is None:
        raise FetchError(f"ladypuzzle archive: unexpected HTTP {status}")
    dates = [rec["date"] for rec in parse_ladypuzzle_archive(body)]
    have = load_jsonl(out, key="date")
    before = len(have)
    missing: list[str] = []
    errors: list[tuple[str, str]] = []
    todo = [d for d in dates if d not in have]
    try:
        for i, date in enumerate(todo, 1):
            status, body = http.get_json(f"{LADYPUZZLE_DAY_URL}{date}/__data.json")
            if status != 200 or body is None:
                raise FetchError(f"ladypuzzle {date}: unexpected HTTP {status}")
            if isinstance(body, dict) and body.get("type") == "redirect":
                missing.append(date)
            else:
                try:
                    have[date] = parse_ladypuzzle_bracket(body, expected_date=date)
                except ParseError as exc:
                    errors.append((date, str(exc)))
            if i % save_every == 0:
                write_jsonl(out, have.values(), key="date")
                print(f"ladypuzzle: {i}/{len(todo)} checked", file=sys.stderr)
    finally:
        if todo:
            write_jsonl(out, have.values(), key="date")
    return {"new": len(have) - before, "total": len(have), "missing": missing, "errors": errors}


def _write_bytes_atomic(path: Path, data: bytes) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_bytes(data)
    os.replace(tmp, path)


def scrape_worldle_maps(
    http: BytesClient, out_dir: Path, csv_url: str = WORLDLE_CSV_URL
) -> dict[str, Any]:
    """Save the country CSV and one outline PNG per country code.

    Files go to out_dir/counties_coordinates.csv and out_dir/<CODE>.png. A
    PNG that is already on disk is not fetched again.
    """
    status, raw = http.get_bytes(csv_url)
    if status != 200:
        raise FetchError(f"country CSV: unexpected HTTP {status}")
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise FetchError("country CSV is not UTF-8") from exc
    rows = parse_country_csv(text)
    out_dir.mkdir(parents=True, exist_ok=True)
    _write_bytes_atomic(out_dir / "counties_coordinates.csv", raw)

    stats: dict[str, Any] = {
        "countries": len(rows),
        "new": 0,
        "have": 0,
        "missing": [],
        "errors": [],
    }
    for row in rows:
        code = row["Code"]
        dest = out_dir / f"{code}.png"
        if dest.exists():
            stats["have"] += 1
            continue
        status, body = http.get_bytes(WORLDLE_MAP_URL.format(code))
        if status in (403, 404):
            stats["missing"].append(code)
        elif status != 200:
            raise FetchError(f"map {code}: unexpected HTTP {status}")
        elif not body.startswith(PNG_MAGIC):
            stats["errors"].append((code, "body is not a PNG"))
        else:
            _write_bytes_atomic(dest, body)
            stats["new"] += 1
            stats["have"] += 1
    return stats
