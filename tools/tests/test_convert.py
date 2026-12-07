"""Tests for tools/corpus/convert.py. All puzzle data here is made up."""
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))  # tools/

from corpus.convert import (  # noqa: E402
    MAX_FOURFOLD_TILE,
    ConvertError,
    DomainRules,
    _numbering,
    alias_forms,
    deepcut_record,
    fiver_records,
    fourfold_record,
    insideout_record,
    leaks,
    minigrid_record,
    normalize_answer,
    number_value,
    solve_grid,
    unique_prompt_ids,
)

DATA = Path(__file__).resolve().parent.parent.parent / "data"
DOMAINS_DOC = json.loads((DATA / "deepcut" / "domains.json").read_text(encoding="utf-8"))
RULES = DomainRules(DOMAINS_DOC)


class Fiver(unittest.TestCase):
    def test_lowercases_and_drops_repeats_in_number_order(self):
        recs = [
            {"number": 2, "answer": "CRANE"},
            {"number": 0, "answer": "SLATE"},
            {"number": 1, "answer": "CRANE"},
        ]
        self.assertEqual(fiver_records(recs), [{"answer": "slate"}, {"answer": "crane"}])

    def test_rejects_bad_answer(self):
        with self.assertRaises(ConvertError):
            fiver_records([{"number": 0, "answer": "TOOLONG"}])


def _fourfold(levels=(2, 0, 3, 1)):
    return {
        "date": "2025-01-01",
        "groups": [
            {"level": lv, "name": "G%d" % lv, "hint": "h", "words": ["W%d%d" % (lv, i) for i in range(4)]}
            for lv in levels
        ],
    }


class Fourfold(unittest.TestCase):
    def test_maps_name_to_title_and_sorts_by_level(self):
        out = fourfold_record(_fourfold())
        self.assertEqual([g["level"] for g in out["groups"]], [0, 1, 2, 3])
        self.assertEqual(out["groups"][0], {"title": "G0", "level": 0, "words": ["W00", "W01", "W02", "W03"]})

    def test_rejects_tile_too_long_for_a_phone(self):
        ok = _fourfold()
        ok["groups"][0]["words"][0] = "X" * MAX_FOURFOLD_TILE
        fourfold_record(ok)
        bad = _fourfold()
        bad["groups"][0]["words"][0] = "SHAWSHANK REDEMPTION"
        with self.assertRaisesRegex(ConvertError, "too long"):
            fourfold_record(bad)

    def test_rejects_missing_level(self):
        with self.assertRaises(ConvertError):
            fourfold_record(_fourfold(levels=(0, 1, 2, 2)))


def _inside(**over):
    rec = {
        "date": "2025-01-01",
        "initial_puzzle": "A [fruit that is [color of the sky]] fell [opposite of up].",
        "solution": "A blueberry fell down.",
        "clues": [
            {"clue": "color of the sky", "answer": "blue"},
            {"clue": "fruit that is blue", "answer": "blueberry"},
            {"clue": "opposite of up", "answer": "down"},
        ],
    }
    rec.update(over)
    return rec


class InsideOut(unittest.TestCase):
    def test_builds_preorder_tree(self):
        self.assertEqual(insideout_record(_inside()), {
            "nodes": [
                "A ",
                {
                    "id": 0,
                    "clue": ["fruit that is ", {"id": 1, "clue": ["color of the sky"], "answer": "blue", "alts": []}],
                    "answer": "blueberry",
                    "alts": [],
                },
                " fell ",
                {"id": 2, "clue": ["opposite of up"], "answer": "down", "alts": []},
                ".",
            ],
            "text": "A blueberry fell down.",
            "note": "",
            "count": 3,
            "depth": 2,
        })

    def test_rejects_inconsistent_record(self):
        for over in [
            {"solution": "A strawberry fell down."},
            {"initial_puzzle": "A [fruit that is [color of the sky] fell."},
            {"clues": [{"clue": "color of the sky", "answer": "blue"}]},
            {"clues": _inside()["clues"] + [{"clue": "extra", "answer": "x"}]},
        ]:
            with self.subTest(over=over), self.assertRaises(ConvertError):
                insideout_record(_inside(**over))

    def test_number_answers_also_accept_digits(self):
        rec = _inside(
            initial_puzzle="A [legs on a [web spinner]] fell [opposite of up].",
            solution="A eight fell down.",
            clues=[
                {"clue": "web spinner", "answer": "spider"},
                {"clue": "legs on a spider", "answer": "eight"},
                {"clue": "opposite of up", "answer": "down"},
            ],
        )
        nodes = insideout_record(rec)["nodes"]
        self.assertEqual(nodes[1]["answer"], "eight")
        self.assertEqual(nodes[1]["alts"], ["8"])
        self.assertEqual(nodes[1]["clue"][1]["alts"], [])
        self.assertEqual(nodes[3]["alts"], [])

    def test_number_value_matches_the_old_insideout_builder(self):
        for text, value in [
            ("eight", 8), ("Twenty-six", 26), ("three hundred and six", 306), ("hundred", 100),
            ("thousand", 1000), ("one thousand two hundred", 1200), ("zero", 0), ("eighty", 80),
            ("banana", None), ("one banana", None), ("", None), ("hundred hundred", None),
        ]:
            with self.subTest(text=text):
                self.assertEqual(number_value(text), value)


def _clues(grid):
    """Clue list for a made-up grid, in the corpus format."""
    return [
        {"num": n, "direction": d, "clue": "clue %d%s" % (n, d[0]), "answer": a}
        for n, d, _, _, a in _numbering(grid)
    ]


GRID_5 = ["HOME#", "ALERT", "VIDEO", "EVICT", "#EATS"]


class Minigrid(unittest.TestCase):
    def test_rebuilds_grid_and_positions(self):
        out = minigrid_record({"date": "2025-01-01", "clues": _clues(GRID_5)})
        self.assertEqual(list(out), ["size", "grid", "across", "down"])
        self.assertEqual(out["size"], 5)
        self.assertEqual(out["grid"], GRID_5)
        self.assertEqual(out["across"][0], {"num": 1, "row": 0, "col": 0, "len": 4, "clue": "clue 1a"})
        self.assertEqual(out["down"][-1], {"num": 6, "row": 1, "col": 4, "len": 4, "clue": "clue 6d"})

    def test_non_square_grid_has_rows_and_cols_not_size(self):
        grid = ["IFS#OMAR", "NAILHOLE", "ATLANTIC", "THEVOICE", "IONS#FIN", "EMT##SAT"]
        out = minigrid_record({"date": "2025-01-01", "clues": _clues(grid)})
        self.assertEqual(list(out), ["rows", "cols", "grid", "across", "down"])
        self.assertEqual((out["rows"], out["cols"]), (6, 8))
        self.assertEqual(out["grid"], grid)
        self.assertEqual(out["down"][-1], {"num": 9, "row": 1, "col": 3, "len": 4, "clue": "clue 9d"})

    def test_finds_grid_with_black_in_every_row_and_column(self):
        grid = ["ABCD#", "EFGHI", "JK#LM", "NOPQR", "#STUV"]
        self.assertEqual(minigrid_record({"date": "2025-01-01", "clues": _clues(grid)})["grid"], grid)

    def test_rejects_clues_that_fit_no_grid(self):
        clues = [
            {"num": 1, "direction": "across", "clue": "x", "answer": "AB"},
            {"num": 1, "direction": "down", "clue": "y", "answer": "ZZ"},
        ]
        with self.assertRaises(ConvertError):
            minigrid_record({"date": "2025-01-01", "clues": clues})

    def test_solve_grid_returns_nothing_for_wrong_size(self):
        self.assertEqual(solve_grid(_clues(GRID_5), 4, 4), [])


class Domains(unittest.TestCase):
    def test_file_uses_every_domain_and_only_known_ones(self):
        self.assertEqual(len(RULES.domains), 14)
        ruled = {d for d, _ in RULES.patterns}
        self.assertEqual(ruled | {RULES.fallback}, set(RULES.domains))

    def test_domain_for(self):
        for text, domain in [
            ("Name a pasta shape", "food"),
            ("Name a country in Africa", "geography"),
            ("Name a Taylor Swift song", "music"),
            ("Name a bone in the human body", "anatomy"),
            ("Name a dog breed", "nature"),
            ("Name a chemical element whose name ends in -ium", "science"),
            ("Name a Pixar feature film", "arts"),
            ("Name a type of knot", "everyday"),
            ("Name a one-word animal that starts with T", "nature"),
            ("Name a language whose English name ends in -ish", "language"),
            ("Name a musical instrument", "music"),
            ("Name a team sport", "sport"),
            ("Name a language spoken in Europe", "language"),
            ("Name a country in Europe", "geography"),
        ]:
            with self.subTest(text=text):
                self.assertEqual(RULES.domain_for(text), domain)

    def test_assign_never_repeats_a_domain(self):
        got = RULES.assign(["Name a dog breed", "Name a cat breed", "Name a type of knot", "Name a type of door"])
        self.assertEqual(got[0], "nature")
        self.assertEqual(len(set(got)), 4)
        self.assertIn("everyday", got)

    def test_assign_refuses_more_prompts_than_domains(self):
        with self.assertRaises(ConvertError):
            RULES.assign(["Name a thing"] * 15)

    def test_bad_rules_file_fails_loud(self):
        good = {"domains": ["a", "b"], "fallback": "b", "rules": [{"domain": "a", "keywords": ["x"]}]}
        DomainRules(good)
        for bad in [
            dict(good, domains=[]),
            dict(good, fallback="c"),
            dict(good, rules=[{"domain": "c", "keywords": ["x"]}]),
            dict(good, rules=[{"domain": "a", "keywords": []}]),
            dict(good, rules=[{"domain": "a", "keywords": [" "]}]),
        ]:
            with self.subTest(bad=bad), self.assertRaises(ConvertError):
                DomainRules(bad)

    def test_keyword_rules(self):
        rules = DomainRules({"domains": ["m", "e"], "fallback": "e", "rules": [
            {"domain": "m", "keywords": ["sum", "music*"]}]})
        self.assertEqual(rules.domain_for("Name a sum"), "m")
        self.assertEqual(rules.domain_for("Name two sums"), "m")
        self.assertEqual(rules.domain_for("Name a summit"), "e", "whole words only")
        self.assertEqual(rules.domain_for("Name a musician"), "m", "a * keyword is a stem")


def _moon(answers):
    rows = [{"answer": a, "tier": "x", "score": sc} for a, sc in answers]
    return {"date": "2025-01-01", "prompts": [{"id": "p1", "text": "Name a moon phase", "answers": rows}]}


MOON = [("Last quarter", 85), ("Full moon", 10), ("New moon", 30), ("Waxing crescent", 60), ("Waning gibbous", 60)]
IDS = {"Name a moon phase": "moon-phase"}


def _row(out, text):
    return next(r for r in out["prompts"][0]["a"] if r[0] == text)


class DeepCut(unittest.TestCase):
    def test_sorts_by_score_and_drops_duplicate_empty_and_leaked_answers(self):
        extra = [("The Full Moon", 60), ("!!!", 60), ("Moons", 85)]
        out, dropped = deepcut_record(_moon(MOON + extra), IDS, RULES)
        self.assertEqual(dropped, 3)
        self.assertEqual(out, {"prompts": [{
            "id": "moon-phase",
            "domain": "science",
            "q": "Name a moon phase",
            "a": [
                ["Full moon", 10, ["fullmoon"]],
                ["New moon", 30, ["newmoon"]],
                ["Waxing crescent", 60, ["waxingcrescent"]],
                ["Waning gibbous", 60, ["waninggibbous"]],
                ["Last quarter", 85, ["lastquarter"]],
            ],
        }]})

    def test_rejects_prompt_that_breaks_the_game_rules(self):
        for answers in [
            MOON[:4],  # only 4 answers
            [(a, 40) for a, _ in MOON],  # scores never reach 20 or 80
            [(a, 10) for a, _ in MOON],  # scores never reach 80
        ]:
            with self.subTest(answers=answers), self.assertRaises(ConvertError):
                deepcut_record(_moon(answers), IDS, RULES)

    def test_keeps_answer_whose_key_is_a_js_object_property(self):
        out, dropped = deepcut_record(_moon(MOON + [("Constructor", 85)]), IDS, RULES)
        self.assertEqual(dropped, 0)
        self.assertIn(["Constructor", 85, ["constructor"]], out["prompts"][0]["a"])

    def test_adds_alias_keys_after_the_main_key(self):
        out, _ = deepcut_record(_moon(MOON + [("Saint Moon (Rare)", 90)]), IDS, RULES)
        self.assertEqual(_row(out, "Saint Moon (Rare)")[2], ["saintmoonrare", "saintmoon", "stmoonrare"])

    def test_alias_never_takes_another_answers_key(self):
        # "Cannonball (Remix)" would alias to "Cannonball", which is its own answer.
        out, dropped = deepcut_record(_moon(MOON + [("Cannonball (Remix)", 15), ("Cannonball", 90)]), IDS, RULES)
        self.assertEqual(dropped, 0)
        self.assertEqual(_row(out, "Cannonball (Remix)")[2], ["cannonballremix"])
        self.assertEqual(_row(out, "Cannonball")[2], ["cannonball"])

    def test_alias_shared_by_two_answers_goes_to_neither(self):
        out, _ = deepcut_record(_moon(MOON + [("Halo (Live)", 15), ("Halo (Remix)", 90)]), IDS, RULES)
        self.assertEqual(_row(out, "Halo (Live)")[2], ["halolive"])
        self.assertEqual(_row(out, "Halo (Remix)")[2], ["haloremix"])

    def test_drops_alias_that_the_prompt_contains(self):
        out, _ = deepcut_record(_moon(MOON + [("Moon (Blue)", 90)]), IDS, RULES)
        self.assertEqual(_row(out, "Moon (Blue)")[2], ["moonblue"])

    def test_alias_forms(self):
        for text, forms in [
            ("Saint Lucia", ["St Lucia"]),
            ("St. Louis Hawks", ["Saint Louis Hawks"]),
            ("St Moritz", ["Saint Moritz"]),
            ("Mount Rainier", ["Mt Rainier"]),
            ("Mt. McKinley", ["Mount McKinley"]),
            ("I Want You (She's So Heavy)", ["I Want You"]),
            ("Seven", ["7"]),
            ("Twenty-one", ["21"]),
            ("Mount", []), ("Saint", []), ("(G)I-DLE", []), ("f(x)", []), ("(Remix)", []),
            ("Kestrel", []), ("Toy Story 4", []),
        ]:
            with self.subTest(text=text):
                self.assertEqual(alias_forms(text), forms)

    def test_normalize_answer_matches_the_game(self):
        for text, key in [
            ("The Incredibles", "incredibles"), ("A Bug's Life", "bugslife"), ("Vicuña", "vicuna"),
            ("Rock & Roll", "rockandroll"), ("Straße", "strasse"), ("The", "the"), ("U.S.-based #1", "usbased1"),
        ]:
            with self.subTest(text=text):
                self.assertEqual(normalize_answer(text), key)

    def test_leaks_matches_the_game_check(self):
        for question, answer, hit in [
            ("Name a colour of the rainbow other than red", "Red", True),
            ("Name one of the Great Lakes", "Great Lakes", True),
            ("Name an animal named after another animal (like seahorse)", "Sea horse", True),
            ("Name a planet in the Solar System", "Earth", False),
            ("Name a card suit", "A", False),
        ]:
            with self.subTest(answer=answer):
                self.assertIs(leaks(question, answer, [normalize_answer(answer)]), hit)

    def test_unique_prompt_ids_are_slugs_and_unique(self):
        ids = unique_prompt_ids(["Name a pasta shape", "Name a pasta shape!", "Name a pasta shape"])
        self.assertEqual(ids, {"Name a pasta shape": "pasta-shape", "Name a pasta shape!": "pasta-shape-2"})


if __name__ == "__main__":
    unittest.main()
