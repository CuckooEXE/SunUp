"""Tests for the Worldle country outline download. No network is used."""

import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))  # tools/

import tempfile  # noqa: E402
import unittest  # noqa: E402

from corpus.parse import ParseError, parse_country_csv  # noqa: E402
from corpus.scrape import PNG_MAGIC, scrape_worldle_maps  # noqa: E402

CSV = "Code,Name,Lat,Lon\nAD,Andorra,42.5,1.5\nFR,France,46,2\nZZ,Nowhere,0,0\n"
PNG = PNG_MAGIC + b"fake image body"
URL = "https://fvmstatic.s3.amazonaws.com/maps/m/{}-EPS-01-0001.png"


class FakeBytes:
    def __init__(self, responses):
        self.responses = responses
        self.calls = []

    def get_bytes(self, url):
        self.calls.append(url)
        return self.responses[url]


class ParseCountryCsvTest(unittest.TestCase):
    def test_returns_rows(self):
        rows = parse_country_csv(CSV)
        self.assertEqual([r["Code"] for r in rows], ["AD", "FR", "ZZ"])
        self.assertEqual(rows[0]["Name"], "Andorra")

    def test_rejects_bad_input(self):
        cases = [
            "Name,Lat\nAndorra,1\n",  # no Code column
            "Code,Name\n../../etc,x\n",  # path trick
            "Code,Name\nad,x\n",  # not upper case
            "Code,Name\nAD,a\nAD,b\n",  # duplicate
            "Code,Name\n",  # no rows
        ]
        for text in cases:
            with self.subTest(text=text):
                with self.assertRaises(ParseError):
                    parse_country_csv(text)


class ScrapeWorldleMapsTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tmp = Path(tmp.name)

    def test_saves_pngs_csv_and_skips_existing(self):
        out = self.tmp / "outline"
        out.mkdir()
        (out / "AD.png").write_bytes(PNG)  # already have this one
        http = FakeBytes(
            {
                "csv": (200, CSV.encode()),
                URL.format("FR"): (200, PNG),
                URL.format("ZZ"): (403, b"<Error><Code>AccessDenied</Code></Error>"),
            }
        )
        stats = scrape_worldle_maps(http, out, csv_url="csv")
        self.assertEqual(http.calls, ["csv", URL.format("FR"), URL.format("ZZ")])
        self.assertEqual(
            stats, {"countries": 3, "new": 1, "have": 2, "missing": ["ZZ"], "errors": []}
        )
        self.assertEqual((out / "FR.png").read_bytes(), PNG)
        self.assertEqual(
            (out / "counties_coordinates.csv").read_text(encoding="utf-8"), CSV
        )
        self.assertEqual(list(out.glob("*.tmp")), [])

    def test_rejects_non_png_body(self):
        http = FakeBytes(
            {
                "csv": (200, b"Code,Name\nFR,France\n"),
                URL.format("FR"): (200, b"<html>not an image</html>"),
            }
        )
        stats = scrape_worldle_maps(http, self.tmp, csv_url="csv")
        self.assertEqual(stats["new"], 0)
        self.assertEqual([c for c, _ in stats["errors"]], ["FR"])
        self.assertFalse((self.tmp / "FR.png").exists())


if __name__ == "__main__":
    unittest.main()
