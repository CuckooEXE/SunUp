"""Tests for the store and the scrape loops. No network is used."""

import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))  # tools/

import contextlib  # noqa: E402
import datetime as dt  # noqa: E402
import gzip  # noqa: E402
import io  # noqa: E402
import json  # noqa: E402
import tempfile  # noqa: E402
import unittest  # noqa: E402
from unittest import mock  # noqa: E402

from corpus.scrape import (  # noqa: E402
    MINI_FIRST_DATE,
    FetchError,
    date_range,
    load_jsonl,
    scrape_mini,
    write_jsonl,
)


class FakeHttp:
    def __init__(self, responses):
        self.responses = responses
        self.calls = []

    def get_json(self, url):
        self.calls.append(url)
        date = url.rsplit("/", 1)[1]
        return self.responses[date]


def _mini_item():
    return {"items": [{"clue": "c", "word": "W", "dir": "ACROSS", "num": 1}]}


class TmpDirTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tmp = Path(tmp.name)


class DateRangeTest(unittest.TestCase):
    def test_is_inclusive(self):
        out = list(date_range(dt.date(2025, 1, 30), dt.date(2025, 2, 1)))
        self.assertEqual(out, ["2025-01-30", "2025-01-31", "2025-02-01"])

    def test_empty_when_reversed(self):
        self.assertEqual(list(date_range(dt.date(2025, 2, 1), dt.date(2025, 1, 1))), [])


class JsonlStoreTest(TmpDirTest):
    def test_write_then_load_roundtrip_sorted_and_keyed(self):
        path = self.tmp / "x.jsonl"
        write_jsonl(path, [{"date": "2025-01-02"}, {"date": "2025-01-01"}], key="date")
        lines = path.read_text(encoding="utf-8").splitlines()
        self.assertEqual([json.loads(line)["date"] for line in lines], ["2025-01-01", "2025-01-02"])
        self.assertEqual(set(load_jsonl(path, key="date")), {"2025-01-01", "2025-01-02"})

    def test_load_jsonl_missing_file_is_empty(self):
        self.assertEqual(load_jsonl(self.tmp / "nope.jsonl", key="date"), {})

    def test_load_jsonl_fails_loud_on_bad_line(self):
        path = self.tmp / "bad.jsonl"
        path.write_text('{"date": "2025-01-01"}\nnot json\n', encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "line 2"):
            load_jsonl(path, key="date")

    def test_gz_roundtrip_and_same_records_give_same_bytes(self):
        records = [
            {"date": "2025-01-02", "word": "zwei"},
            {"date": "2025-01-01", "word": "eins é"},
        ]
        path = self.tmp / "x.jsonl.gz"
        write_jsonl(path, records, key="date")
        first = path.read_bytes()
        self.assertEqual(first[:2], b"\x1f\x8b")  # gzip magic: the file is compressed
        text = gzip.decompress(first).decode("utf-8")
        self.assertEqual(
            [json.loads(line)["date"] for line in text.splitlines()],
            ["2025-01-01", "2025-01-02"],
        )
        loaded = load_jsonl(path, key="date")
        self.assertEqual(loaded, {r["date"]: r for r in records})

        # A later clock must not change the bytes: no time stamp in the header.
        with mock.patch("time.time", return_value=2_000_000_000.0):
            write_jsonl(path, records, key="date")
        self.assertEqual(path.read_bytes(), first)
        # No file name in the header: another name gives the same bytes too.
        other = self.tmp / "sub" / "other.jsonl.gz"
        write_jsonl(other, list(reversed(records)), key="date")
        self.assertEqual(other.read_bytes(), first)


class ScrapeMiniTest(TmpDirTest):
    def test_skips_known_dates_and_204(self):
        out = self.tmp / "minigrid.jsonl"
        write_jsonl(out, [{"puzzle": "minigrid", "date": "2025-01-01", "clues": []}], key="date")
        http = FakeHttp({"2025-01-02": (204, None), "2025-01-03": (200, _mini_item())})
        with contextlib.redirect_stderr(io.StringIO()):  # progress lines
            stats = scrape_mini(
                http, out, dt.date(2025, 1, 1), dt.date(2025, 1, 3), save_every=1
            )
        self.assertEqual(len(http.calls), 2)  # 2025-01-01 is already saved
        self.assertEqual(stats, {"new": 1, "missing": ["2025-01-02"], "errors": []})
        self.assertEqual(set(load_jsonl(out, key="date")), {"2025-01-01", "2025-01-03"})

    def test_records_parse_errors_and_keeps_going(self):
        out = self.tmp / "minigrid.jsonl"
        http = FakeHttp({"2025-01-01": (200, {"items": []}), "2025-01-02": (200, _mini_item())})
        stats = scrape_mini(http, out, dt.date(2025, 1, 1), dt.date(2025, 1, 2))
        self.assertEqual(stats["new"], 1)
        self.assertEqual([d for d, _ in stats["errors"]], ["2025-01-01"])

    def test_rejects_unexpected_status(self):
        http = FakeHttp({"2025-01-01": (302, None)})
        with self.assertRaises(FetchError):
            scrape_mini(http, self.tmp / "m.jsonl", dt.date(2025, 1, 1), dt.date(2025, 1, 1))


class MiniFirstDateTest(unittest.TestCase):
    def test_is_archive_start(self):
        self.assertEqual(dt.date(2023, 10, 27), MINI_FIRST_DATE)


if __name__ == "__main__":
    unittest.main()
