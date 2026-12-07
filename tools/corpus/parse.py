"""Turn word.tips payloads into corpus records.

Record shapes (one JSON object per line):

minigrid:
    {"puzzle": "minigrid", "date": "YYYY-MM-DD",
     "clues": [{"num": int, "direction": "across"|"down",
                "clue": str, "answer": str}, ...]}

fourfold:
    {"puzzle": "fourfold", "date": "YYYY-MM-DD", "number": int,
     "words": [16 words, sorted],
     "groups": [{"level": 0-3, "name": str, "hint": str,
                 "words": [4 words]}, ...]}
"""

from __future__ import annotations

import csv
import datetime as dt
import io
import json
import re
from html.parser import HTMLParser
from typing import Any

from .devalue import DevalueError, unflatten

_DIRECTIONS = {"ACROSS": "across", "DOWN": "down"}
_DIR_ORDER = {"across": 0, "down": 1}


class ParseError(ValueError):
    """A payload does not have the shape we expect."""


def _check_date(date: Any) -> str:
    """Return the date as YYYY-MM-DD. Accept ISO, "August 1, 2025", or "Aug 1, 2025"."""
    if not isinstance(date, str):
        raise ParseError(f"date is not a string: {date!r}")
    text = date.strip()
    try:
        return dt.date.fromisoformat(text).isoformat()
    except ValueError:
        pass
    for fmt in ("%B %d, %Y", "%b %d, %Y"):
        try:
            return dt.datetime.strptime(text, fmt).date().isoformat()
        except ValueError:
            pass
    raise ParseError(f"bad date: {date!r}")


def parse_mini(date: str, api: dict[str, Any]) -> dict[str, Any]:
    """Parse one crossword-answers API response for the NYT Mini."""
    date = _check_date(date)
    items = api.get("items") if isinstance(api, dict) else None
    if not isinstance(items, list) or not items:
        raise ParseError(f"{date}: no clue items")
    clues = []
    for item in items:
        if not isinstance(item, dict):
            raise ParseError(f"{date}: clue item is not an object")
        direction = _DIRECTIONS.get(str(item.get("dir", "")).upper())
        num = item.get("num")
        clue = item.get("clue")
        word = item.get("word")
        if direction is None:
            raise ParseError(f"{date}: bad direction {item.get('dir')!r}")
        if not isinstance(num, int) or isinstance(num, bool) or num < 1:
            raise ParseError(f"{date}: bad clue number {num!r}")
        if not isinstance(clue, str) or not clue.strip():
            raise ParseError(f"{date}: empty clue")
        if not isinstance(word, str) or not word.strip():
            raise ParseError(f"{date}: empty answer")
        clues.append(
            {
                "num": num,
                "direction": direction,
                "clue": clue.strip(),
                "answer": word.strip().upper(),
            }
        )
    clues.sort(key=lambda c: (_DIR_ORDER[c["direction"]], c["num"]))
    return {"puzzle": "minigrid", "date": date, "clues": clues}


def _connections_record(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise ParseError("puzzle is not an object")
    date = _check_date(raw.get("date"))
    number = raw.get("number")
    if not isinstance(number, int) or isinstance(number, bool) or number < 1:
        raise ParseError(f"{date}: bad puzzle number {number!r}")
    groups = raw.get("groups")
    if not isinstance(groups, list) or len(groups) != 4:
        raise ParseError(f"#{number}: expected 4 groups")
    out_groups = []
    for level, group in enumerate(groups):
        if not isinstance(group, dict):
            raise ParseError(f"#{number}: group is not an object")
        words = group.get("words")
        if not isinstance(words, list) or len(words) != 4:
            raise ParseError(f"#{number}: group {level} does not have 4 words")
        if not all(isinstance(w, str) and w.strip() for w in words):
            raise ParseError(f"#{number}: group {level} has an empty word")
        name = group.get("name")
        if not isinstance(name, str) or not name.strip():
            raise ParseError(f"#{number}: group {level} has no name")
        hint = group.get("hint")
        out_groups.append(
            {
                "level": level,
                "name": name.strip(),
                "hint": hint.strip() if isinstance(hint, str) else None,
                "words": [w.strip() for w in words],
            }
        )
    all_words = [w for g in out_groups for w in g["words"]]
    if len(set(all_words)) != 16:
        raise ParseError(f"#{number}: words are not 16 unique values")
    return {
        "puzzle": "fourfold",
        "date": date,
        "number": number,
        "words": sorted(all_words),
        "groups": out_groups,
    }


def parse_connections(payload: dict[str, Any]) -> list[dict[str, Any]]:
    """Parse the __data.json of /connections-hints-yesterday/.

    Returns every puzzle in the archive, sorted by puzzle number.
    """
    root = _find_data_root(payload, "pastSolutions")

    past = root["pastSolutions"]
    if not isinstance(past, dict):
        raise ParseError("pastSolutions is not an object")
    raw_puzzles = [p for month in past.values() for p in (month or [])]
    if isinstance(root.get("solutions"), dict):
        raw_puzzles.append(root["solutions"])

    by_number: dict[int, dict[str, Any]] = {}
    for raw in raw_puzzles:
        rec = _connections_record(raw)
        prev = by_number.get(rec["number"])
        if prev is not None and prev != rec:
            raise ParseError(f"#{rec['number']}: two different puzzles share this number")
        by_number[rec["number"]] = rec
    return [by_number[n] for n in sorted(by_number)]


def _find_data_root(payload: dict[str, Any], key: str) -> dict[str, Any]:
    nodes = payload.get("nodes") if isinstance(payload, dict) else None
    if not isinstance(nodes, list):
        raise ParseError("payload has no nodes")
    for node in nodes:
        if not isinstance(node, dict) or node.get("type") != "data":
            continue
        try:
            data = unflatten(node.get("data"))
        except DevalueError as exc:
            raise ParseError(f"bad devalue node: {exc}") from exc
        if isinstance(data, dict) and key in data:
            return data
    raise ParseError(f"no node holds {key}")


def _nonempty(value: Any, what: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise ParseError(f"{what} is empty")
    return value.strip()


def parse_bracket_city(payload: dict[str, Any]) -> dict[str, Any]:
    """Parse the __data.json of /bracket-city-todays-hints-answers/.

    The site has only the current day. We drop the editor review log and
    author fields, and keep the puzzle, the final text, and the clue map.
    """
    sol = _find_data_root(payload, "solutions")["solutions"]
    if not isinstance(sol, dict):
        raise ParseError("solutions is not an object")
    return _bracket_record(
        sol.get("date"), sol.get("initialPuzzle"), sol.get("puzzleSolution"), sol.get("solutions")
    )


def _bracket_record(date: Any, initial: Any, final: Any, clue_map: Any) -> dict[str, Any]:
    """Build and check one bracket-city record from its raw fields."""
    date = _check_date(date)
    if not isinstance(clue_map, dict) or not clue_map:
        raise ParseError(f"{date}: no clues")
    clues = [
        {"clue": _nonempty(c, f"{date} clue"), "answer": _nonempty(a, f"{date} answer")}
        for c, a in clue_map.items()
    ]
    return {
        "puzzle": "inside-out",
        "date": date,
        "initial_puzzle": _nonempty(initial, f"{date} initialPuzzle"),
        "solution": _nonempty(final, f"{date} puzzleSolution"),
        "clues": clues,
    }


def parse_ladypuzzle_bracket(payload: dict[str, Any], expected_date: str) -> dict[str, Any]:
    """Parse ladypuzzle.pro/bracket-city-hints-answers-solution/<date>/__data.json.

    The site sends an unknown date to today's puzzle, so a date check is a must.
    """
    sol = _find_data_root(payload, "solution")["solution"]
    if not isinstance(sol, dict):
        raise ParseError("solution is not an object")
    rec = _bracket_record(
        sol.get("puzzleDate"),
        sol.get("initialPuzzle"),
        sol.get("puzzleSolution"),
        sol.get("solutions"),
    )
    if rec["date"] != _check_date(expected_date):
        raise ParseError(f"page date {rec['date']} is not the expected {expected_date}")
    return rec


_KRILLION_DATA_RE = re.compile(
    r'<script[^>]*\bid="krilling-practice-data"[^>]*>(.*?)</script>', re.S
)
_KRILLION_LINK_RE = re.compile(r"/krillion-answers/(\d{4}-\d{2}-\d{2})/")


def krillion_index_dates(html: str) -> list[str]:
    """Return the sorted archive dates linked from /krillion-answers/."""
    dates = sorted({_check_date(d) for d in _KRILLION_LINK_RE.findall(html)})
    if not dates:
        raise ParseError("krillion index links no dates")
    return dates


def _int_field(value: Any, what: str, low: int) -> int:
    if not isinstance(value, int) or isinstance(value, bool) or value < low:
        raise ParseError(f"bad {what}: {value!r}")
    return value


# Source tier name -> our tier name. Each source tier has one fixed score:
# krillion 100, deepcut 85, rare 60, schooler 30, tooclever 15, plankton 10.
KRILLION_TIERS = {
    "krillion": "legendary",
    "deepcut": "epic",
    "rare": "rare",
    "schooler": "uncommon",
    "tooclever": "stretch",
    "plankton": "common",
}


def _krillion_tier(value: object, what: str) -> str:
    tier = _nonempty(value, what)
    try:
        return KRILLION_TIERS[tier]
    except KeyError:
        raise ParseError(f"{what}: unknown tier {tier!r}") from None


def parse_krillion(html: str, expected_date: str | None = None) -> dict[str, Any]:
    """Parse one /krillion-answers/<date>/ page.

    The page embeds the day's prompts and every scored answer as JSON. We keep
    the date, the day number, and the prompts. We drop the archive date list.
    """
    m = _KRILLION_DATA_RE.search(html)
    if m is None:
        raise ParseError("page has no krilling-practice-data script")
    try:
        data = json.loads(m.group(1))
    except json.JSONDecodeError as exc:
        raise ParseError(f"krillion data is not JSON: {exc}") from exc
    if not isinstance(data, dict):
        raise ParseError("krillion data is not an object")
    date = _check_date(data.get("date"))
    if expected_date is not None and date != expected_date:
        raise ParseError(f"page date {date} is not the expected {expected_date}")
    day = _int_field(data.get("dayNumber"), f"{date} dayNumber", 1)
    raw_prompts = data.get("prompts")
    if not isinstance(raw_prompts, list) or not raw_prompts:
        raise ParseError(f"{date}: no prompts")
    prompts = []
    for p in raw_prompts:
        if not isinstance(p, dict):
            raise ParseError(f"{date}: prompt is not an object")
        pid = _nonempty(p.get("id"), f"{date} prompt id")
        answers_in = p.get("answers")
        if not isinstance(answers_in, list) or not answers_in:
            raise ParseError(f"{date} {pid}: no answers")
        answers = []
        for a in answers_in:
            if not isinstance(a, dict):
                raise ParseError(f"{date} {pid}: answer is not an object")
            answers.append(
                {
                    "answer": _nonempty(a.get("answer"), f"{date} {pid} answer"),
                    "tier": _krillion_tier(a.get("tier"), f"{date} {pid} tier"),
                    "score": _int_field(a.get("score"), f"{date} {pid} score", 0),
                }
            )
        prompts.append(
            {"id": pid, "text": _nonempty(p.get("text"), f"{date} {pid} text"), "answers": answers}
        )
    return {"puzzle": "deep-cut", "date": date, "day_number": day, "prompts": prompts}


_MC_SITEMAP_RE = re.compile(r"/answers/bracket-city/(\d{4}-\d{2}-\d{2})\b")
_MC_H1_DATE_RE = re.compile(r"([A-Z][a-z]+\.? \d{1,2}, \d{4})")


class _MinuteCrypticPage(HTMLParser):
    """Collect the puzzle, the final answer, the clue table, and the h1."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.h1: list[str] = []
        self.puzzle: list[str] = []
        self.final: list[str] = []
        self.rows: list[list[str]] = []
        self._mode: str | None = None
        self._depth = 0
        self._in_table = False
        self._cell: list[str] | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        classes = (dict(attrs).get("class") or "").split()
        if self._mode is not None:
            self._depth += 1
        elif tag == "h1":
            self._mode, self._depth = "h1", 1
        elif "ga-puzzle-text" in classes:
            self._mode, self._depth = "puzzle", 1
        elif "ga-answer-word" in classes:
            self._mode, self._depth = "final", 1
        if tag == "table" and "ga-table" in classes:
            self._in_table = True
        elif self._in_table and tag == "tr":
            self.rows.append([])
        elif self._in_table and tag == "td" and self.rows:
            self._cell = []

    def handle_endtag(self, tag: str) -> None:
        if self._mode is not None:
            self._depth -= 1
            if self._depth == 0:
                self._mode = None
        if tag == "table":
            self._in_table = False
        elif tag == "td" and self._cell is not None:
            self.rows[-1].append("".join(self._cell))
            self._cell = None

    def handle_data(self, data: str) -> None:
        if self._mode == "h1":
            self.h1.append(data)
        elif self._mode == "puzzle":
            self.puzzle.append(data)
        elif self._mode == "final":
            self.final.append(data)
        if self._cell is not None:
            self._cell.append(data)


def _squash(parts: list[str] | str) -> str:
    text = "".join(parts) if isinstance(parts, list) else parts
    return " ".join(text.split())


def minutecryptic_sitemap_dates(xml: str) -> list[str]:
    """Return the sorted Bracket City dates listed in the minutecryptic.org sitemap."""
    dates = sorted({_check_date(d) for d in _MC_SITEMAP_RE.findall(xml)})
    if not dates:
        raise ParseError("sitemap lists no bracket-city dates")
    return dates


def parse_minutecryptic_bracket(html: str, expected_date: str) -> dict[str, Any]:
    """Parse one minutecryptic.org /answers/bracket-city/<date> page.

    The record has the same shape as parse_bracket_city() output.
    """
    date = _check_date(expected_date)
    page = _MinuteCrypticPage()
    page.feed(html)
    page.close()
    m = _MC_H1_DATE_RE.search(_squash(page.h1))
    if m is None:
        raise ParseError(f"{date}: no date in page heading")
    if _check_date(m.group(1)) != date:
        raise ParseError(f"page date {m.group(1)} is not the expected {date}")
    clues = []
    for row in page.rows:
        if not row:
            continue  # header row has th cells only
        if len(row) != 2:
            raise ParseError(f"{date}: clue row has {len(row)} cells")
        clues.append(
            {
                "clue": _nonempty(_squash(row[0]), f"{date} clue"),
                "answer": _nonempty(_squash(row[1]), f"{date} answer"),
            }
        )
    if not clues:
        raise ParseError(f"{date}: no clues")
    return {
        "puzzle": "inside-out",
        "date": date,
        "initial_puzzle": _nonempty(_squash(page.puzzle), f"{date} puzzle text"),
        "solution": _nonempty(_squash(page.final), f"{date} final answer"),
        "clues": clues,
    }


_WORDLE_RE = re.compile(r"[A-Z]{5}")


def _wordle_record(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise ParseError("wordle day is not an object")
    date = _check_date(raw.get("date"))
    number = _int_field(raw.get("number"), f"{date} wordle number", 0)  # Wordle starts at #0
    answer = raw.get("answer")
    answer = answer.strip().upper() if isinstance(answer, str) else ""
    if not _WORDLE_RE.fullmatch(answer):
        raise ParseError(f"#{number}: answer is not 5 letters A-Z")
    difficulty = raw.get("difficulty")
    if difficulty is not None and (not isinstance(difficulty, int) or isinstance(difficulty, bool)):
        raise ParseError(f"#{number}: bad difficulty {difficulty!r}")
    return {
        "puzzle": "fiver",
        "date": date,
        "number": number,
        "answer": answer,
        "difficulty": difficulty,
    }


def parse_wordle(payload: dict[str, Any]) -> list[dict[str, Any]]:
    """Parse the __data.json of /todays-wordle-answer/.

    Returns every day in the archive, sorted by puzzle number. The source
    gives difficulty as an int with no stated scale; we keep it as is.
    """
    root = _find_data_root(payload, "pastSolutions")
    past = root["pastSolutions"]
    if not isinstance(past, dict):
        raise ParseError("pastSolutions is not an object")
    raw_days = [d for year in past.values() for d in (year or [])]
    current = root.get("solutions")
    if isinstance(current, list):
        raw_days.extend(current)
    elif isinstance(current, dict):
        raw_days.append(current)
    by_number: dict[int, dict[str, Any]] = {}
    for raw in raw_days:
        rec = _wordle_record(raw)
        prev = by_number.get(rec["number"])
        if prev is not None and prev != rec:
            raise ParseError(f"#{rec['number']}: two different answers share this number")
        by_number[rec["number"]] = rec
    return [by_number[n] for n in sorted(by_number)]


def parse_ladypuzzle_archive(payload: dict[str, Any]) -> list[dict[str, Any]]:
    """Parse the __data.json of ladypuzzle.pro/past-bracket-city-answers-hints.

    The archive has only the date and the final solved sentence for each day.
    It has no bracketed puzzle text and no clues.
    """
    archive = _find_data_root(payload, "archive")["archive"]
    if not isinstance(archive, list) or not archive:
        raise ParseError("ladypuzzle archive is empty")
    by_date: dict[str, dict[str, Any]] = {}
    for item in archive:
        if not isinstance(item, dict):
            raise ParseError("archive item is not an object")
        date = _check_date(item.get("puzzleDate"))
        solution = _squash(_nonempty(item.get("puzzleSolution"), f"{date} solution"))
        rec = {"puzzle": "inside-out-solution", "date": date, "solution": solution}
        prev = by_date.get(date)
        if prev is not None and prev != rec:
            raise ParseError(f"{date}: two different solutions")
        by_date[date] = rec
    return [by_date[d] for d in sorted(by_date)]


_COUNTRY_CODE_RE = re.compile(r"[A-Z]{2}")


def parse_country_csv(text: str) -> list[dict[str, str]]:
    """Parse the Worldle country CSV (Code,Name,Lat,Lon).

    The codes become file names, so each one must be exactly two capital
    letters. This blocks path tricks such as "../x" from an untrusted file.
    """
    rows = list(csv.DictReader(io.StringIO(text)))
    if not rows:
        raise ParseError("country CSV has no rows")
    if "Code" not in rows[0]:
        raise ParseError("country CSV has no Code column")
    seen: set[str] = set()
    for lineno, row in enumerate(rows, 2):
        code = (row.get("Code") or "").strip()
        if not _COUNTRY_CODE_RE.fullmatch(code):
            raise ParseError(f"line {lineno}: bad country code {code!r}")
        if code in seen:
            raise ParseError(f"line {lineno}: duplicate country code {code}")
        seen.add(code)
        row["Code"] = code
    return rows
