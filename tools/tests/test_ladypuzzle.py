"""Tests for the ladypuzzle.pro Bracket City solution archive. Data here is made up."""

import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))  # tools/

import tempfile  # noqa: E402
import unittest  # noqa: E402

from corpus.parse import (  # noqa: E402
    ParseError,
    parse_ladypuzzle_archive,
    parse_ladypuzzle_bracket,
)
from corpus.scrape import (  # noqa: E402
    FetchError,
    load_jsonl,
    scrape_bracket_city_ladypuzzle,
    write_jsonl,
)

BASE = "https://ladypuzzle.pro/bracket-city-hints-answers-solution/"
ARCHIVE = "https://ladypuzzle.pro/past-bracket-city-answers-hints/__data.json"


def _flatten(root):
    flat = []

    def put(value):
        idx = len(flat)
        flat.append(None)
        if isinstance(value, dict):
            flat[idx] = {k: put(v) for k, v in value.items()}
        elif isinstance(value, list):
            flat[idx] = [put(v) for v in value]
        else:
            flat[idx] = value
        return idx

    put(root)
    return flat


def _payload(archive):
    root = {"gameKey": "bracket-city", "archive": archive}
    return {
        "type": "data",
        "nodes": [
            {"type": "data", "data": [{"a": 1}, 0]},
            {"type": "data", "data": _flatten(root)},
        ],
    }


def _day_payload(date="2025-03-01", **over):
    sol = {
        "puzzleDate": date,
        "initialPuzzle": "A [fruit that is [color of the sky]] fell",
        "puzzleSolution": "A blueberry fell",
        "solutions": {"color of the sky": "blue", "fruit that is blue": "blueberry"},
        "completionText": "x",
        "author": "someone",
    }
    sol.update(over)
    root = {"isCustomDate": True, "solution": sol, "gameDate": date}
    return {"type": "data", "nodes": [None, {"type": "data", "data": _flatten(root)}]}


class FakeJson:
    def __init__(self, responses):
        self.responses = responses
        self.calls = []

    def get_json(self, url):
        self.calls.append(url)
        resp = self.responses[url]
        if isinstance(resp, Exception):
            raise resp
        return resp


def _seed(tmp_path, archive_dates, have_dates=()):
    out = tmp_path / "inside-out.jsonl"
    write_jsonl(out, [{"puzzle": "inside-out", "date": d} for d in have_dates], key="date")
    archive = [{"puzzleDate": d, "puzzleSolution": "s"} for d in archive_dates]
    return {ARCHIVE: (200, _payload(archive))}, out


class ParseLadypuzzleArchiveTest(unittest.TestCase):
    def test_sorted_and_trimmed(self):
        out = parse_ladypuzzle_archive(
            _payload(
                [
                    {"puzzleDate": "2025-01-02", "puzzleSolution": "  Second  day "},
                    {"puzzleDate": "2025-01-01", "puzzleSolution": "First day"},
                ]
            )
        )
        self.assertEqual(
            out,
            [
                {"puzzle": "inside-out-solution", "date": "2025-01-01", "solution": "First day"},
                {"puzzle": "inside-out-solution", "date": "2025-01-02", "solution": "Second day"},
            ],
        )

    def test_rejects_bad_data(self):
        cases = [
            [],
            [{"puzzleDate": "bad", "puzzleSolution": "x"}],
            [{"puzzleDate": "2025-01-01", "puzzleSolution": ""}],
            [
                {"puzzleDate": "2025-01-01", "puzzleSolution": "a"},
                {"puzzleDate": "2025-01-01", "puzzleSolution": "b"},
            ],
        ]
        for archive in cases:
            with self.subTest(archive=archive):
                with self.assertRaises(ParseError):
                    parse_ladypuzzle_archive(_payload(archive))


class ParseLadypuzzleBracketTest(unittest.TestCase):
    def test_builds_standard_record(self):
        self.assertEqual(
            parse_ladypuzzle_bracket(_day_payload(), expected_date="2025-03-01"),
            {
                "puzzle": "inside-out",
                "date": "2025-03-01",
                "initial_puzzle": "A [fruit that is [color of the sky]] fell",
                "solution": "A blueberry fell",
                "clues": [
                    {"clue": "color of the sky", "answer": "blue"},
                    {"clue": "fruit that is blue", "answer": "blueberry"},
                ],
            },
        )

    def test_rejects_other_date(self):
        with self.assertRaisesRegex(ParseError, "expected"):
            parse_ladypuzzle_bracket(_day_payload("2026-12-06"), expected_date="2025-03-01")

    def test_rejects_bad_data(self):
        cases = [{"initialPuzzle": ""}, {"puzzleSolution": None}, {"solutions": {}}]
        for over in cases:
            with self.subTest(over=over):
                with self.assertRaises(ParseError):
                    parse_ladypuzzle_bracket(_day_payload(**over), expected_date="2025-03-01")


class ScrapeLadypuzzleTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tmp = Path(tmp.name)

    def test_fetches_only_missing_and_handles_redirect(self):
        responses, out = _seed(
            self.tmp, ["2025-03-01", "2025-03-02", "2025-03-03"], ["2025-03-03"]
        )
        responses[BASE + "2025-03-01/__data.json"] = (200, _day_payload("2025-03-01"))
        responses[BASE + "2025-03-02/__data.json"] = (200, {"type": "redirect", "location": "/x"})
        http = FakeJson(responses)
        stats = scrape_bracket_city_ladypuzzle(http, out)
        self.assertEqual(http.calls[0], ARCHIVE)
        self.assertEqual(len(http.calls), 3)
        self.assertEqual(
            stats, {"new": 1, "total": 2, "missing": ["2025-03-02"], "errors": []}
        )
        self.assertEqual(set(load_jsonl(out, key="date")), {"2025-03-01", "2025-03-03"})

    def test_saves_progress_then_stops_on_block(self):
        responses, out = _seed(self.tmp, ["2025-03-01", "2025-03-02", "2025-03-03"])
        responses[BASE + "2025-03-01/__data.json"] = (200, _day_payload("2025-03-01"))
        responses[BASE + "2025-03-02/__data.json"] = FetchError("HTTP 403")
        http = FakeJson(responses)
        with self.assertRaises(FetchError):
            scrape_bracket_city_ladypuzzle(http, out)
        self.assertEqual(len(http.calls), 3)  # archive, 03-01, 03-02; never asked for 03-03
        self.assertEqual(set(load_jsonl(out, key="date")), {"2025-03-01"})

    def test_fails_when_archive_fails(self):
        out = self.tmp / "inside-out.jsonl"
        with self.assertRaisesRegex(FetchError, "HTTP 500"):
            scrape_bracket_city_ladypuzzle(FakeJson({ARCHIVE: (500, None)}), out)
        self.assertFalse(out.exists())


if __name__ == "__main__":
    unittest.main()
