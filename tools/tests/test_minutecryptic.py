"""Tests for the minutecryptic.org Bracket City parser. All data here is made up."""

import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))  # tools/

import json  # noqa: E402
import tempfile  # noqa: E402
import unittest  # noqa: E402

from corpus.parse import (  # noqa: E402
    ParseError,
    minutecryptic_sitemap_dates,
    parse_minutecryptic_bracket,
)
from corpus.scrape import load_jsonl, scrape_bracket_city_archive  # noqa: E402


def _page(
    date_text="December 4, 2025",
    puzzle="A [fruit that is [color of the sky]] fell",
    final="A blueberry fell",
    rows=(("color of the sky", "BLUE"), ("fruit that is blue", "BLUEBERRY")),
):
    trs = "".join(f'<tr><td>{c}</td><td class="ga-ans">{a}</td></tr>' for c, a in rows)
    return f"""<html><body><main class="daily-answer-page">
<header class="page-header"><h1>Bracket City Answers – {date_text}</h1></header>
<section class="ga-card"><h2>Puzzle</h2><p class="ga-puzzle-text">{puzzle}</p></section>
<div class="ga-ticket"><details class="ga-reveal"><summary>x</summary>
<div class="ga-answer"><div class="ga-answer-word">{final}</div>
<p>see <a href="#">more</a>.</p></div>
</details></div>
<section class="ga-card"><details class="ga-reveal"><div class="ga-answer">
<table class="ga-table"><thead><tr><th>Clue</th><th>Answer</th></tr></thead>
<tbody>{trs}</tbody></table>
</div></details></section></main></body></html>"""


class FakeText:
    def __init__(self, pages):
        self.pages = pages
        self.calls = []

    def get_text(self, url):
        self.calls.append(url)
        return self.pages[url]


class ParseMinutecrypticBracketTest(unittest.TestCase):
    def test_extracts_record(self):
        out = parse_minutecryptic_bracket(_page(), expected_date="2025-12-04")
        self.assertEqual(
            out,
            {
                "puzzle": "inside-out",
                "date": "2025-12-04",
                "initial_puzzle": "A [fruit that is [color of the sky]] fell",
                "solution": "A blueberry fell",
                "clues": [
                    {"clue": "color of the sky", "answer": "BLUE"},
                    {"clue": "fruit that is blue", "answer": "BLUEBERRY"},
                ],
            },
        )

    def test_unescapes_entities_and_squashes_space(self):
        out = parse_minutecryptic_bracket(
            _page(puzzle="Tom &amp; [a\n   b]", rows=(("it&#39;s", "X"),)),
            expected_date="2025-12-04",
        )
        self.assertEqual(out["initial_puzzle"], "Tom & [a b]")
        self.assertEqual(out["clues"], [{"clue": "it's", "answer": "X"}])

    def test_rejects_missing_parts(self):
        cases = [
            {"puzzle": ""},
            {"final": ""},
            {"rows": ()},
            {"rows": (("clue", ""),)},
        ]
        for kwargs in cases:
            with self.subTest(kwargs=kwargs):
                with self.assertRaises(ParseError):
                    parse_minutecryptic_bracket(_page(**kwargs), expected_date="2025-12-04")

    def test_checks_date_in_heading(self):
        with self.assertRaisesRegex(ParseError, "expected"):
            parse_minutecryptic_bracket(
                _page(date_text="December 5, 2025"), expected_date="2025-12-04"
            )


class MinutecrypticSitemapDatesTest(unittest.TestCase):
    def test_dates(self):
        xml = (
            "<urlset><url><loc>https://minutecryptic.org/answers/bracket-city/2025-12-02</loc></url>"
            "<url><loc>https://minutecryptic.org/answers/bracket-city/2025-12-01</loc></url>"
            "<url><loc>https://minutecryptic.org/answers/wordle/2025-12-01</loc></url></urlset>"
        )
        self.assertEqual(minutecryptic_sitemap_dates(xml), ["2025-12-01", "2025-12-02"])

    def test_fails_when_empty(self):
        with self.assertRaises(ParseError):
            minutecryptic_sitemap_dates("<urlset></urlset>")


class ScrapeBracketCityArchiveTest(unittest.TestCase):
    def test_keeps_existing_records(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = "https://minutecryptic.org/answers/bracket-city/"
            sitemap = (
                f"<urlset><url><loc>{base}2025-12-03</loc></url>"
                f"<url><loc>{base}2025-12-04</loc></url></urlset>"
            )
            out = Path(tmp) / "bc.jsonl"
            kept = {"puzzle": "inside-out", "date": "2025-12-03", "solution": "from word.tips"}
            out.write_text(json.dumps(kept) + "\n", encoding="utf-8")
            http = FakeText(
                {
                    "https://minutecryptic.org/sitemap.xml": (200, sitemap),
                    base + "2025-12-04": (200, _page()),
                }
            )
            stats = scrape_bracket_city_archive(http, out)
            self.assertEqual(
                http.calls, ["https://minutecryptic.org/sitemap.xml", base + "2025-12-04"]
            )
            self.assertEqual(stats, {"new": 1, "total": 2, "errors": []})
            recs = load_jsonl(out, key="date")
            self.assertEqual(recs["2025-12-03"], kept)


if __name__ == "__main__":
    unittest.main()
