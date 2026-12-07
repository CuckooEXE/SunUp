"""Tests for the parsers. All fixture data here is made up."""

import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))  # tools/

import unittest  # noqa: E402

from corpus.devalue import DevalueError, unflatten  # noqa: E402
from corpus.parse import (  # noqa: E402
    ParseError,
    parse_bracket_city,
    parse_connections,
    parse_mini,
)


def _flatten(root):
    """Store root in devalue form: containers hold indexes to their children."""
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


def _group(name, words):
    return {"name": name, "hint": f"hint for {name}", "words": words}


def _conn_payload(puzzles_by_month, current=None):
    """Build a fake SvelteKit __data.json payload in devalue format."""
    root = {"puzzleDate": "2025-01-03", "pastSolutions": puzzles_by_month}
    if current is not None:
        root["solutions"] = current
    return {
        "type": "data",
        "nodes": [
            {"type": "data", "data": [{"x": 1}, 0]},
            {"type": "data", "data": _flatten(root)},
        ],
    }


def _puzzle(n, date):
    return {
        "date": date,
        "number": n,
        "groups": [_group(f"G{i}", [f"W{n}{i}{j}" for j in range(4)]) for i in range(4)],
    }


def _bc_payload(solutions):
    root = {"solutions": solutions, "longDateStr": "January 2, 2025"}
    return {"type": "data", "nodes": [None, {"type": "data", "data": _flatten(root)}]}


def _bc_solutions(**over):
    base = {
        "date": "2025-01-02",
        "initialPuzzle": "A [fruit that is [color of the sky] ] fell",
        "puzzleSolution": "A blueberry fell",
        "solutions": {"color of the sky": "blue", "fruit that is blue": "blueberry"},
        "review": {"notes": "internal", "log": []},
        "author": "someone",
    }
    base.update(over)
    return base


class UnflattenTest(unittest.TestCase):
    def test_resolves_index_references(self):
        flat = [{"a": 1, "b": 2}, "x", [3, 3], 7]
        self.assertEqual(unflatten(flat), {"a": "x", "b": [7, 7]})

    def test_handles_special_negative_indexes(self):
        flat = [{"u": -1, "z": -6}]
        self.assertEqual(unflatten(flat), {"u": None, "z": -0.0})

    def test_decodes_date_tag(self):
        flat = [["Date", "2025-01-02T00:00:00.000Z"]]
        self.assertEqual(unflatten(flat), "2025-01-02T00:00:00.000Z")

    def test_rejects_unknown_tag(self):
        with self.assertRaises(DevalueError):
            unflatten([["Weird", 1]])

    def test_rejects_bad_index(self):
        with self.assertRaises(DevalueError):
            unflatten([{"a": 9}])


class ParseConnectionsTest(unittest.TestCase):
    def test_flattens_months_and_sorts_by_number(self):
        payload = _conn_payload(
            {
                "January 2025": [_puzzle(2, "2025-01-02")],
                "December 2024": [_puzzle(1, "2025-01-01")],
            },
            current=_puzzle(3, "2025-01-03"),
        )
        out = parse_connections(payload)
        self.assertEqual([p["number"] for p in out], [1, 2, 3])
        first = out[0]
        self.assertEqual(first["puzzle"], "fourfold")
        self.assertEqual(first["date"], "2025-01-01")
        self.assertEqual(len(first["groups"]), 4)
        self.assertEqual(
            first["groups"][0],
            {
                "level": 0,
                "name": "G0",
                "hint": "hint for G0",
                "words": ["W100", "W101", "W102", "W103"],
            },
        )
        self.assertEqual(
            first["words"], sorted(w for g in first["groups"] for w in g["words"])
        )

    def test_dedupes_current_and_past(self):
        p = _puzzle(1, "2025-01-01")
        out = parse_connections(_conn_payload({"January 2025": [p]}, current=p))
        self.assertEqual(len(out), 1)

    def test_rejects_bad_group_size(self):
        bad = _puzzle(1, "2025-01-01")
        bad["groups"][0]["words"] = ["A", "B", "C"]
        with self.assertRaises(ParseError):
            parse_connections(_conn_payload({"January 2025": [bad]}))

    def test_rejects_missing_archive(self):
        with self.assertRaises(ParseError):
            parse_connections(
                {"type": "data", "nodes": [{"type": "data", "data": [{"a": 1}, 2]}]}
            )

    def test_normalizes_long_date(self):
        cur = _puzzle(2, "January 2, 2025")
        out = parse_connections(
            _conn_payload({"January 2025": [_puzzle(1, "2025-01-01")]}, current=cur)
        )
        self.assertEqual([p["date"] for p in out], ["2025-01-01", "2025-01-02"])


class ParseMiniTest(unittest.TestCase):
    def test_normalizes_fields(self):
        api = {
            "source": "New York Times Mini",
            "items": [
                {"clue": "Down clue", "slug": "d", "word": "dog", "dir": "DOWN", "num": 1},
                {"clue": "Across clue", "slug": "a", "word": "CAT", "dir": "ACROSS", "num": 1},
                {"clue": "Across two", "slug": "b", "word": "EMU", "dir": "ACROSS", "num": 4},
            ],
        }
        out = parse_mini("2025-01-15", api)
        self.assertEqual(
            out,
            {
                "puzzle": "minigrid",
                "date": "2025-01-15",
                "clues": [
                    {"num": 1, "direction": "across", "clue": "Across clue", "answer": "CAT"},
                    {"num": 4, "direction": "across", "clue": "Across two", "answer": "EMU"},
                    {"num": 1, "direction": "down", "clue": "Down clue", "answer": "DOG"},
                ],
            },
        )

    def test_rejects_bad_items(self):
        cases = [
            [],
            [{"clue": "c", "word": "W", "dir": "SIDEWAYS", "num": 1}],
            [{"clue": "c", "word": "", "dir": "ACROSS", "num": 1}],
            [{"clue": "c", "word": "W", "dir": "ACROSS"}],
        ]
        for items in cases:
            with self.subTest(items=items):
                with self.assertRaises(ParseError):
                    parse_mini("2025-01-15", {"items": items})

    def test_rejects_bad_date(self):
        with self.assertRaises(ParseError):
            parse_mini(
                "2025-13-01", {"items": [{"clue": "c", "word": "W", "dir": "ACROSS", "num": 1}]}
            )

    def test_accepts_iso_long_and_short_month_dates(self):
        item = {"clue": "c", "word": "W", "dir": "ACROSS", "num": 1}
        for text in ["2025-08-01", "August 1, 2025", "Aug 1, 2025", "Sep 1, 2025"]:
            with self.subTest(text=text):
                date = parse_mini(text, {"items": [item]})["date"]
                self.assertIn(date[:7], ("2025-08", "2025-09"))


class ParseBracketCityTest(unittest.TestCase):
    def test_keeps_puzzle_and_clues_only(self):
        out = parse_bracket_city(_bc_payload(_bc_solutions()))
        self.assertEqual(
            out,
            {
                "puzzle": "inside-out",
                "date": "2025-01-02",
                "initial_puzzle": "A [fruit that is [color of the sky] ] fell",
                "solution": "A blueberry fell",
                "clues": [
                    {"clue": "color of the sky", "answer": "blue"},
                    {"clue": "fruit that is blue", "answer": "blueberry"},
                ],
            },
        )

    def test_rejects_bad_payloads(self):
        cases = [
            {"date": "nope"},
            {"initialPuzzle": ""},
            {"puzzleSolution": None},
            {"solutions": {}},
            {"solutions": {"clue": ""}},
        ]
        for over in cases:
            with self.subTest(over=over):
                with self.assertRaises(ParseError):
                    parse_bracket_city(_bc_payload(_bc_solutions(**over)))


if __name__ == "__main__":
    unittest.main()
