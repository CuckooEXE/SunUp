"""Tests for the corpus-based builders and data/outline/trace.py. All data here is made up."""
import contextlib
import importlib.util
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path

TOOLS = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(TOOLS))

from builders import deepcut, fiver, fourfold, minigrid, outline  # noqa: E402
from corpus.scrape import write_jsonl  # noqa: E402

ROOT = TOOLS.parent


def quiet(fn, *args):
    """Run fn, return (result, what it printed)."""
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        result = fn(*args)
    return result, out.getvalue()


class Folder(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.data, self.out = Path(tmp.name) / "data", Path(tmp.name) / "out"
        self.data.mkdir()
        self.out.mkdir()


class FiverBuilder(Folder):
    def test_answers_in_number_order_and_every_answer_is_a_guess(self):
        write_jsonl(self.data / "corpus.jsonl", [
            {"number": 1, "date": "2021-06-20", "answer": "QZXYW"},
            {"number": 0, "date": "2021-06-19", "answer": "CIGAR"},
            {"number": 2, "date": "2021-06-21", "answer": "CIGAR"},
        ], key="number")
        (self.data / "dict_words.txt").write_text("apple\nbake\n# a comment\n", encoding="utf-8")
        puzzles = fiver.build(self.data, self.out)
        self.assertEqual(puzzles, [{"answer": "cigar"}, {"answer": "qzxyw"}])
        allowed = (self.out / "allowed.txt").read_text(encoding="utf-8").split()
        for word in ["apple", "cigar", "qzxyw", "bakes", "baked", "baker"]:
            self.assertIn(word, allowed)

    def test_missing_corpus_says_to_fetch(self):
        with self.assertRaisesRegex(SystemExit, "fetch.py"):
            fiver.build(self.data, self.out)


class SkippingBuilders(Folder):
    def test_fourfold_lists_what_it_skips_and_keeps_date_order(self):
        def rec(date, word):
            return {"date": date, "number": int(date[-1]), "groups": [
                {"level": lv, "name": "G%d" % lv, "hint": None, "words": [word + str(lv) + str(i) for i in range(4)]}
                for lv in range(4)]}
        write_jsonl(self.data / "corpus.jsonl",
                    [rec("2025-01-03", "C"), rec("2025-01-01", "A"), rec("2025-01-02", "B" * 30)], key="number")
        puzzles, printed = quiet(fourfold.build, self.data, self.out)
        self.assertEqual([p["groups"][0]["words"][0] for p in puzzles], ["A00", "C00"])
        self.assertIn("2025-01-02", printed)
        self.assertIn("too long", printed)

    def test_minigrid_skips_clues_that_fit_no_grid(self):
        good = {"date": "2025-01-02", "clues": [
            {"num": 1, "direction": "across", "clue": "a", "answer": "AB"},
            {"num": 3, "direction": "across", "clue": "b", "answer": "CD"},
            {"num": 1, "direction": "down", "clue": "c", "answer": "AC"},
            {"num": 2, "direction": "down", "clue": "d", "answer": "BD"},
        ]}
        bad = {"date": "2025-01-01", "clues": [
            {"num": 1, "direction": "across", "clue": "x", "answer": "AB"},
            {"num": 1, "direction": "down", "clue": "y", "answer": "ZZ"},
        ]}
        write_jsonl(self.data / "corpus.jsonl", [good, bad], key="date")
        puzzles, printed = quiet(minigrid.build, self.data, self.out)
        self.assertEqual([p["grid"] for p in puzzles], [["AB", "CD"]])
        self.assertIn("minigrid 2025-01-01", printed)


class DeepCutBuilder(Folder):
    def test_reads_gzip_corpus_and_domain_file(self):
        (self.data / "domains.json").write_text((ROOT / "data" / "deepcut" / "domains.json").read_text(encoding="utf-8"),
                                                encoding="utf-8")
        answers = [{"answer": a, "tier": "x", "score": s}
                   for a, s in [("Full moon", 10), ("New moon", 30), ("Half moon", 50), ("Blue moon", 60), ("Last quarter", 85)]]
        day = {"date": "2025-01-02", "day_number": 2, "prompts": [{"id": "p1", "text": "Name a moon phase", "answers": answers}]}
        low = {"date": "2025-01-01", "day_number": 1, "prompts": [
            {"id": "p1", "text": "Name a dog breed", "answers": [dict(a, score=50) for a in answers]}]}
        write_jsonl(self.data / "corpus.jsonl.gz", [day, low], key="date")
        puzzles, printed = quiet(deepcut.build, self.data, self.out)
        self.assertEqual(len(puzzles), 1)
        self.assertEqual(puzzles[0]["prompts"][0]["id"], "moon-phase")
        self.assertEqual(puzzles[0]["prompts"][0]["domain"], "science")
        self.assertIn("deepcut 2025-01-01", printed)


SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><path d="M1 2L3 4C5 6 7 8 9 10Z"/></svg>'


class OutlineBuilder(Folder):
    def write(self, rows, shapes):
        lines = [json.dumps(r, ensure_ascii=False) for r in rows]
        (self.data / "countries.json").write_text("[\n" + ",\n".join(lines) + "\n]\n", encoding="utf-8")
        (self.data / "shapes").mkdir(exist_ok=True)
        for code, svg in shapes.items():
            (self.data / "shapes" / (code + ".svg")).write_text(svg, encoding="utf-8")

    def test_table_in_file_order_rounds_from_daily_shapes_copied(self):
        self.write([
            {"code": "zz", "name": "Zed", "lat": 1, "lon": 2, "daily": True},
            {"code": "aa", "name": "Aye", "lat": 3, "lon": 4, "daily": False, "alt": ["A"]},
            {"code": "mm", "name": "Em", "lat": 5, "lon": 6, "daily": True},
        ], {"zz": SVG, "aa": SVG, "mm": SVG})
        puzzles = outline.build(self.data, self.out)
        self.assertEqual(sorted(p["code"] for p in puzzles), ["mm", "zz"])
        table = json.loads((self.out / "countries.json").read_text(encoding="utf-8"))
        self.assertEqual([r["code"] for r in table], ["zz", "aa", "mm"])
        self.assertEqual(table[1], {"code": "aa", "name": "Aye", "lat": 3, "lon": 4, "alt": ["A"]})
        self.assertEqual((self.out / "shapes" / "zz.svg").read_text(encoding="utf-8"), SVG)

    def test_rejects_shape_that_is_not_one_plain_path(self):
        for bad in [SVG.replace("<path", '<path fill="red"'),
                    SVG.replace("</svg>", "<script>x()</script></svg>"),
                    SVG.replace("M1", "M1<")]:
            with self.subTest(bad=bad):
                self.write([{"code": "zz", "name": "Zed", "lat": 1, "lon": 2, "daily": True}], {"zz": bad})
                with self.assertRaises(SystemExit):
                    outline.build(self.data, self.out)

    def test_every_row_needs_a_shape_and_every_shape_a_row(self):
        self.write([{"code": "zz", "name": "Zed", "lat": 1, "lon": 2, "daily": True}], {"yy": SVG})
        with self.assertRaisesRegex(SystemExit, "no shape for zz"):
            outline.build(self.data, self.out)

    def test_daily_must_be_set(self):
        self.write([{"code": "zz", "name": "Zed", "lat": 1, "lon": 2}], {"zz": SVG})
        with self.assertRaisesRegex(SystemExit, "daily"):
            outline.build(self.data, self.out)


def _have(*names):
    return all(importlib.util.find_spec(n) is not None for n in names)


@unittest.skipUnless(_have("numpy", "PIL", "potrace"), "trace.py needs numpy, Pillow and potracer")
class Trace(Folder):
    def setUp(self):
        super().setUp()
        spec = importlib.util.spec_from_file_location("trace_outline", ROOT / "data" / "outline" / "trace.py")
        self.trace = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.trace)

    def png(self, code, box):
        import numpy as np
        from PIL import Image

        img = np.full((345, 460), 250, dtype="uint8")
        if box:
            img[box[0]:box[1], box[2]:box[3]] = 128   # the "country"
        img[335:338, 380:450] = 128                     # the "watermark"
        (self.data / "png").mkdir(exist_ok=True)
        Image.fromarray(img).save(self.data / "png" / (code + ".png"))

    def test_mask_skips_the_watermark_and_svg_is_one_path(self):
        self.png("XX", (100, 200, 150, 300))
        mask = self.trace.shape_mask(self.data / "png" / "XX.png")
        self.assertEqual(int(mask.sum()), 100 * 150)
        svg = self.trace.trace_svg(mask)
        self.assertTrue(svg.startswith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">'))
        self.assertIn('<path d="M', svg)   # the game reads <path d="...">, so d comes first
        self.assertTrue(svg.endswith('Z"/></svg>'))
        self.assertEqual(outline.check_svg(svg, "x"), svg)

    def test_updates_the_table_and_keeps_hand_edits(self):
        self.png("AA", (100, 200, 150, 300))
        self.png("BB", (100, 105, 150, 155))   # 25 pixels: guessable, too small for a round
        self.png("CC", None)                   # nothing but the watermark: no shape
        (self.data / "png" / "counties_coordinates.csv").write_text(
            "Code,Name,Lat,Lon\nAA,Aland,1.5,2\nBB,Bland,3,4\nCC,Cland,5,6\n", encoding="utf-8")
        (self.data / "countries.json").write_text(json.dumps([
            {"code": "aa", "name": "Ålanda", "lat": 9, "lon": 9, "daily": False, "alt": ["Aland"]},
            {"code": "dd", "name": "Gone", "lat": 0, "lon": 0, "daily": True},
        ]), encoding="utf-8")
        quiet(self.trace.main, self.data)
        rows = json.loads((self.data / "countries.json").read_text(encoding="utf-8"))
        self.assertEqual(rows, [
            {"code": "aa", "name": "Ålanda", "lat": 9, "lon": 9, "daily": False, "alt": ["Aland"]},
            {"code": "bb", "name": "Bland", "lat": 3, "lon": 4, "daily": False},
        ])
        self.assertEqual(sorted(p.name for p in (self.data / "shapes").iterdir()), ["aa.svg", "bb.svg"])


if __name__ == "__main__":
    unittest.main()
