"""Tests for tools/fetch.py. No network is used: every scrape function is patched."""

import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))  # tools/

import contextlib  # noqa: E402
import datetime as dt  # noqa: E402
import io  # noqa: E402
import json  # noqa: E402
import tempfile  # noqa: E402
import unittest  # noqa: E402
from unittest import mock  # noqa: E402

import fetch  # noqa: E402
from corpus.scrape import MINI_FIRST_DATE, write_jsonl  # noqa: E402

SCRAPE_FUNCS = (
    "scrape_connections",
    "scrape_wordle",
    "scrape_bracket_city",
    "scrape_bracket_city_archive",
    "scrape_bracket_city_ladypuzzle",
    "scrape_krillion",
    "scrape_mini",
    "scrape_worldle_maps",
)


def _main(argv):
    """Run fetch.main and return (exit code, stdout, stderr)."""
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        try:
            code = fetch.main(argv)
        except SystemExit as exc:
            code = exc.code
    return code, out.getvalue(), err.getvalue()


def _seed_minigrid(data, dates):
    write_jsonl(
        fetch.corpus_path(data, "minigrid"),
        [{"puzzle": "minigrid", "date": d, "clues": []} for d in dates],
        key="date",
    )


class TmpDirTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tmp = Path(tmp.name)

    def patch_all_scrapes(self, side_effect):
        """Patch every scrape function in fetch; return the mocks by name."""
        mocks = {}
        for name in SCRAPE_FUNCS:
            patcher = mock.patch.object(fetch, name, side_effect=side_effect)
            mocks[name] = patcher.start()
            self.addCleanup(patcher.stop)
        return mocks


class ArgumentTest(unittest.TestCase):
    def test_rejects_too_fast_interval(self):
        code, _, err = _main(["minigrid", "--interval", "0.1"])
        self.assertEqual(code, 2)
        self.assertIn("--interval below 0.5s", err)

    def test_rejects_reversed_dates(self):
        code, _, err = _main(["minigrid", "--start", "2025-02-01", "--end", "2025-01-01"])
        self.assertEqual(code, 2)
        self.assertIn("--start is after --end", err)

    def test_accepts_every_job_name(self):
        jobs = [
            "fiver",
            "fourfold",
            "insideout",
            "deepcut",
            "minigrid",
            "insideout-ladypuzzle",
            "outline",
            "all",
        ]
        self.assertEqual(sorted(jobs), sorted(fetch.JOBS))
        for job in jobs:
            with self.subTest(job=job):
                # Stop before any network call: a reversed date range fails after parsing.
                code, _, err = _main([job, "--start", "2025-02-01", "--end", "2025-01-01"])
                self.assertEqual(code, 2)
                # An unknown job also exits 2, so check that parsing got past the job name.
                self.assertIn("--start is after --end", err)

    def test_rejects_removed_sunup_job(self):
        code, _, err = _main(["sunup"])
        self.assertEqual(code, 2)
        self.assertIn("invalid choice", err)


class JobPathTest(TmpDirTest):
    def test_each_job_writes_to_its_corpus_path(self):
        cases = [
            ("fiver", "scrape_wordle", Path("fiver", "corpus.jsonl")),
            ("fourfold", "scrape_connections", Path("fourfold", "corpus.jsonl")),
            ("deepcut", "scrape_krillion", Path("deepcut", "corpus.jsonl.gz")),
            ("outline", "scrape_worldle_maps", Path("outline", "png")),
            (
                "insideout-ladypuzzle",
                "scrape_bracket_city_ladypuzzle",
                Path("insideout", "corpus.jsonl"),
            ),
        ]
        for job, func, rel in cases:
            with self.subTest(job=job):
                seen = []
                fake = lambda http, path, *a: seen.append(path) or {}  # noqa: E731
                with mock.patch.object(fetch, func, side_effect=fake):
                    code, _, _ = _main([job, "--data", str(self.tmp)])
                self.assertEqual(code, 0)
                self.assertEqual(seen, [self.tmp / rel])

    def test_all_runs_five_jobs_with_their_paths(self):
        seen = []
        mocks = self.patch_all_scrapes(
            lambda http, path, *a: seen.append(path.relative_to(self.tmp).as_posix()) or {}
        )
        code, out, _ = _main(["all", "--data", str(self.tmp), "--end", "2025-01-01"])
        self.assertEqual(code, 0)
        self.assertEqual(
            sorted(set(seen)),
            [
                "deepcut/corpus.jsonl.gz",
                "fiver/corpus.jsonl",
                "fourfold/corpus.jsonl",
                "insideout/corpus.jsonl",
                "minigrid/corpus.jsonl",
            ],
        )
        self.assertEqual(
            list(json.loads(out)), ["fiver", "fourfold", "insideout", "deepcut", "minigrid"]
        )
        # Slow or extra jobs are not part of "all".
        mocks["scrape_bracket_city_ladypuzzle"].assert_not_called()
        mocks["scrape_worldle_maps"].assert_not_called()


class MiniStartTest(TmpDirTest):
    def test_missing_file_gives_first_date(self):
        path = fetch.corpus_path(self.tmp, "minigrid")
        self.assertFalse(path.exists())
        self.assertEqual(fetch.mini_start(path), MINI_FIRST_DATE)

    def test_empty_file_gives_first_date(self):
        path = fetch.corpus_path(self.tmp, "minigrid")
        path.parent.mkdir(parents=True)
        path.write_text("", encoding="utf-8")
        self.assertEqual(fetch.mini_start(path), MINI_FIRST_DATE)

    def test_day_after_newest_date(self):
        _seed_minigrid(self.tmp, ["2025-01-03", "2024-12-31", "2025-02-28"])
        path = fetch.corpus_path(self.tmp, "minigrid")
        self.assertEqual(fetch.mini_start(path), dt.date(2025, 3, 1))


class MinigridJobTest(TmpDirTest):
    def setUp(self):
        super().setUp()
        self.mocks = self.patch_all_scrapes(
            lambda *a, **k: {"new": 0, "missing": [], "errors": []}
        )
        self.mini = self.mocks["scrape_mini"]
        self.path = fetch.corpus_path(self.tmp, "minigrid")

    def assert_mini_range(self, start, end):
        self.mini.assert_called_once()
        _, path, first, last = self.mini.call_args[0]
        self.assertEqual(path, self.path)
        self.assertEqual((first, last), (start, end))

    def test_uses_mini_start_by_default(self):
        _seed_minigrid(self.tmp, ["2025-01-02", "2025-01-03"])
        code, _, _ = _main(["minigrid", "--data", str(self.tmp), "--end", "2025-01-10"])
        self.assertEqual(code, 0)
        self.assert_mini_range(dt.date(2025, 1, 4), dt.date(2025, 1, 10))

    def test_uses_first_date_when_corpus_is_missing(self):
        code, _, _ = _main(["minigrid", "--data", str(self.tmp), "--end", "2025-01-10"])
        self.assertEqual(code, 0)
        self.assert_mini_range(MINI_FIRST_DATE, dt.date(2025, 1, 10))

    def test_start_overrides_mini_start(self):
        _seed_minigrid(self.tmp, ["2025-01-02", "2025-01-03"])
        code, _, _ = _main(
            ["minigrid", "--data", str(self.tmp), "--start", "2024-12-01", "--end", "2025-01-10"]
        )
        self.assertEqual(code, 0)
        self.assert_mini_range(dt.date(2024, 12, 1), dt.date(2025, 1, 10))

    def test_up_to_date_fetches_nothing(self):
        _seed_minigrid(self.tmp, ["2025-01-02", "2025-01-03"])
        code, out, _ = _main(["minigrid", "--data", str(self.tmp), "--end", "2025-01-03"])
        self.assertEqual(code, 0)
        self.mini.assert_not_called()
        self.assertEqual(
            json.loads(out),
            {"minigrid": {"new": 0, "missing": [], "errors": [], "note": "up to date"}},
        )

    def test_run_up_to_date_returns_note(self):
        _seed_minigrid(self.tmp, ["2025-01-03"])
        http = mock.Mock()
        report = fetch.run("minigrid", http, self.tmp, None, dt.date(2025, 1, 3))
        self.assertEqual(report, {"new": 0, "missing": [], "errors": [], "note": "up to date"})
        self.mini.assert_not_called()
        self.assertEqual(http.mock_calls, [])


if __name__ == "__main__":
    unittest.main()
