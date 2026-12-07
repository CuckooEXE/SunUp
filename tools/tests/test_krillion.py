"""Tests for the Krillion parser and scrape loop. All data here is made up."""

import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))  # tools/

import json  # noqa: E402
import tempfile  # noqa: E402
import unittest  # noqa: E402

from corpus.parse import ParseError, krillion_index_dates, parse_krillion  # noqa: E402
from corpus.scrape import load_jsonl, scrape_krillion  # noqa: E402

BASE = "https://krilliongame.com/krillion-answers/"


def _answers(n=3):
    out = [{"answer": "TOP", "tier": "krillion", "score": 100}]
    out += [{"answer": f"A{i}", "tier": "deepcut", "score": 10} for i in range(n - 1)]
    return out


def _data(date="2025-01-02", day=2, prompts=None):
    if prompts is None:
        prompts = [{"id": "p1", "text": "Name a fish", "answers": _answers()}]
    return {"date": date, "dayNumber": day, "dates": [], "prompts": prompts}


def _page(data):
    blob = json.dumps(data).replace("</", "<\\/")
    return (
        "<html><head><title>x</title></head><body>"
        "<script data-answer-entry></script>"
        f'<script type="application/json" id="krilling-practice-data">{blob}</script>'
        "</body></html>"
    )


class FakeText:
    def __init__(self, pages):
        self.pages = pages
        self.calls = []

    def get_text(self, url):
        self.calls.append(url)
        return self.pages[url]


class ParseKrillionTest(unittest.TestCase):
    def test_keeps_prompts_and_answers(self):
        out = parse_krillion(_page(_data()))
        self.assertEqual(
            out,
            {
                "puzzle": "deep-cut",
                "date": "2025-01-02",
                "day_number": 2,
                "prompts": [
                    {
                        "id": "p1",
                        "text": "Name a fish",
                        "answers": [
                            {"answer": "TOP", "tier": "legendary", "score": 100},
                            {"answer": "A0", "tier": "epic", "score": 10},
                            {"answer": "A1", "tier": "epic", "score": 10},
                        ],
                    }
                ],
            },
        )

    def test_renames_every_tier(self):
        cases = [
            ("krillion", "legendary"),
            ("deepcut", "epic"),
            ("rare", "rare"),
            ("schooler", "uncommon"),
            ("tooclever", "stretch"),
            ("plankton", "common"),
        ]
        for source, ours in cases:
            with self.subTest(source=source):
                answers = [{"answer": "A", "tier": source, "score": 1}]
                prompts = [{"id": "p1", "text": "t", "answers": answers}]
                out = parse_krillion(_page(_data(prompts=prompts)))
                self.assertEqual(out["prompts"][0]["answers"][0]["tier"], ours)

    def test_rejects_unknown_tier(self):
        answers = [{"answer": "A", "tier": "mythic", "score": 1}]
        prompts = [{"id": "p1", "text": "t", "answers": answers}]
        with self.assertRaisesRegex(ParseError, "unknown tier"):
            parse_krillion(_page(_data(prompts=prompts)))

    def test_checks_expected_date(self):
        with self.assertRaisesRegex(ParseError, "expected"):
            parse_krillion(_page(_data()), expected_date="2025-01-03")

    def test_rejects_bad_data(self):
        cases = [
            _data(date="bad"),
            _data(day=0),
            _data(prompts=[]),
            _data(prompts=[{"id": "p1", "text": "", "answers": _answers()}]),
            _data(prompts=[{"id": "p1", "text": "t", "answers": []}]),
            _data(
                prompts=[
                    {"id": "p1", "text": "t", "answers": [{"answer": "", "tier": "x", "score": 1}]}
                ]
            ),
            _data(
                prompts=[
                    {
                        "id": "p1",
                        "text": "t",
                        "answers": [{"answer": "a", "tier": "x", "score": "1"}],
                    }
                ]
            ),
        ]
        for i, data in enumerate(cases):
            with self.subTest(case=i):
                with self.assertRaises(ParseError):
                    parse_krillion(_page(data))

    def test_rejects_page_without_data(self):
        with self.assertRaisesRegex(ParseError, "no krilling-practice-data"):
            parse_krillion("<html><body>nothing</body></html>")


class KrillionIndexDatesTest(unittest.TestCase):
    def test_dedupes_and_sorts(self):
        html = (
            '<a href="/krillion-answers/2025-01-02/">b</a>'
            '<a href="https://krilliongame.com/krillion-answers/2025-01-01/">a</a>'
            '<a href="/krillion-answers/2025-01-02/">b again</a>'
            '<a href="/krillion-answers/">index</a>'
        )
        self.assertEqual(krillion_index_dates(html), ["2025-01-01", "2025-01-02"])

    def test_fails_when_empty(self):
        with self.assertRaises(ParseError):
            krillion_index_dates("<html></html>")


class ScrapeKrillionTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tmp = Path(tmp.name)

    def test_fetches_only_new_dates(self):
        index = (
            '<a href="/krillion-answers/2025-01-01/"></a>'
            '<a href="/krillion-answers/2025-01-02/"></a>'
        )
        pages = {
            BASE: (200, index),
            BASE + "2025-01-02/": (200, _page(_data())),
        }
        out = self.tmp / "deep-cut.jsonl"
        out.write_text(
            json.dumps({"puzzle": "deep-cut", "date": "2025-01-01"}) + "\n", encoding="utf-8"
        )
        http = FakeText(pages)
        stats = scrape_krillion(http, out)
        self.assertEqual(http.calls, [BASE, BASE + "2025-01-02/"])
        self.assertEqual(stats, {"new": 1, "total": 2, "errors": []})
        self.assertEqual(set(load_jsonl(out, key="date")), {"2025-01-01", "2025-01-02"})

    def test_records_parse_errors(self):
        pages = {
            BASE: (200, '<a href="/krillion-answers/2025-01-02/"></a>'),
            BASE + "2025-01-02/": (200, "<html>no data</html>"),
        }
        stats = scrape_krillion(FakeText(pages), self.tmp / "k.jsonl")
        self.assertEqual(stats["new"], 0)
        self.assertEqual([d for d, _ in stats["errors"]], ["2025-01-02"])


if __name__ == "__main__":
    unittest.main()
