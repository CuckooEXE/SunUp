"""Tests for the Wordle parser. All data here is made up."""

import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))  # tools/

import unittest  # noqa: E402

from corpus.parse import ParseError, parse_wordle  # noqa: E402


def _payload(past, current=None):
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

    root = {"isToday": True, "pastSolutions": past}
    if current is not None:
        root["solutions"] = current
    put(root)
    return {"type": "data", "nodes": [None, {"type": "data", "data": flat}]}


def _day(n, date, answer="CRANE", difficulty=3):
    return {"date": date, "number": n, "answer": answer, "difficulty": difficulty, "hints": []}


class ParseWordleTest(unittest.TestCase):
    def test_merges_years_and_current_sorted(self):
        out = parse_wordle(
            _payload(
                {"2025": [_day(2, "2025-01-02", "slate")], "2024": [_day(1, "2024-12-31")]},
                current=[_day(3, "January 3, 2025", "TRACE"), _day(2, "2025-01-02", "SLATE")],
            )
        )
        self.assertEqual(
            out,
            [
                {"puzzle": "fiver", "date": "2024-12-31", "number": 1, "answer": "CRANE",
                 "difficulty": 3},
                {"puzzle": "fiver", "date": "2025-01-02", "number": 2, "answer": "SLATE",
                 "difficulty": 3},
                {"puzzle": "fiver", "date": "2025-01-03", "number": 3, "answer": "TRACE",
                 "difficulty": 3},
            ],
        )

    def test_allows_missing_difficulty(self):
        day = _day(1, "2025-01-01")
        day["difficulty"] = None
        self.assertIsNone(parse_wordle(_payload({"2025": [day]}))[0]["difficulty"])

    def test_rejects_bad_days(self):
        cases = [
            _day(1, "2025-01-01", answer="TOOLONG"),
            _day(1, "2025-01-01", answer="AB1DE"),
            _day(-1, "2025-01-01"),
            _day(1, "nope"),
        ]
        for day in cases:
            with self.subTest(day=day):
                with self.assertRaises(ParseError):
                    parse_wordle(_payload({"2025": [day]}))

    def test_rejects_conflicting_duplicates(self):
        with self.assertRaises(ParseError):
            parse_wordle(
                _payload(
                    {"2025": [_day(1, "2025-01-01", "CRANE"), _day(1, "2025-01-01", "SLATE")]}
                )
            )

    def test_accepts_puzzle_zero(self):
        out = parse_wordle(_payload({"2021": [_day(0, "2021-06-19")]}))
        self.assertEqual(out[0]["number"], 0)


if __name__ == "__main__":
    unittest.main()
