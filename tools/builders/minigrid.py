"""Minigrid builder: joins the frozen grids with the clue bank.

Inputs (data/minigrid/):
  puzzles.json  {"puzzles": [["#CAT#", ".....", ...], ...]}   frozen by data/minigrid/generate.py
  clues.json    {"WORD": ["clue", "another clue", ...], ...}  written by hand

Output, one per day:
  {"size": 5, "grid": ["##FIB", "SPACE", ...],          '#' = block; answers are read from the grid
   "across": [{"num": 1, "row": 0, "col": 2, "len": 3, "clue": "..."}], "down": [...]}

The k-th time a word appears (in day order) it gets its k-th clue variant, so repeats read
differently. Nothing is searched or generated here; this module only validates and joins, and it
refuses to build if anything is off.
"""
import json
import re

SIZE = 5
MAX_USES = 4            # a word may appear at most this many times in the whole set
MAX_CLUE_LEN = 64
REQUIRE_SYMMETRY = True

_SUFFIXES = ("s", "es", "d", "ed", "ing", "er", "y", "ly")
# little words that may sit in a clue even when they are also an answer elsewhere in the grid
_GLUE = {"and", "the", "for", "but", "not", "are", "was", "has", "had", "its", "you", "all", "any",
         "one", "out", "off", "our", "her", "who", "how", "why", "now", "yet", "too", "per", "via"}


def _runs(rows):
    """Maximal runs of white cells: (direction, [(r, c), ...]) for 'A' then 'D'."""
    out = []
    for r in range(SIZE):
        run = []
        for c in range(SIZE + 1):
            if c < SIZE and rows[r][c] != "#":
                run.append((r, c))
            else:
                if run:
                    out.append(("A", run))
                run = []
    for c in range(SIZE):
        run = []
        for r in range(SIZE + 1):
            if r < SIZE and rows[r][c] != "#":
                run.append((r, c))
            else:
                if run:
                    out.append(("D", run))
                run = []
    return out


def _grid_problems(rows):
    """Crossword-rule violations for one grid (empty list = fine)."""
    if not isinstance(rows, list) or len(rows) != SIZE or any(not isinstance(r, str) or len(r) != SIZE for r in rows):
        return ["grid must be %d strings of length %d" % (SIZE, SIZE)]
    probs = []
    if any(not re.fullmatch(r"[A-Z#]{%d}" % SIZE, r) for r in rows):
        probs.append("grid may only contain A-Z and '#'")
        return probs
    white = [(r, c) for r in range(SIZE) for c in range(SIZE) if rows[r][c] != "#"]
    if not white:
        return ["grid has no white cells"]
    for direction, cells in _runs(rows):
        if len(cells) < 3:
            probs.append("%s run at row %d col %d is only %d long" % (direction, cells[0][0], cells[0][1], len(cells)))
    # every white cell is covered by an across run and a down run by construction; with all runs
    # >= 3 that means it is checked both ways. Now connectivity:
    seen, todo = {white[0]}, [white[0]]
    while todo:
        r, c = todo.pop()
        for dr, dc in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            n = (r + dr, c + dc)
            if n in seen or not (0 <= n[0] < SIZE and 0 <= n[1] < SIZE) or rows[n[0]][n[1]] == "#":
                continue
            seen.add(n)
            todo.append(n)
    if len(seen) != len(white):
        probs.append("white cells are not all connected")
    if REQUIRE_SYMMETRY:
        for r in range(SIZE):
            for c in range(SIZE):
                if (rows[r][c] == "#") != (rows[SIZE - 1 - r][SIZE - 1 - c] == "#"):
                    probs.append("blocks are not rotationally symmetric")
                    break
            else:
                continue
            break
    return probs


def _number(rows):
    """Standard crossword numbering. Returns (across, down) lists of entry dicts with 'answer'."""
    def white(r, c):
        return 0 <= r < SIZE and 0 <= c < SIZE and rows[r][c] != "#"

    across, down, num = [], [], 0
    for r in range(SIZE):
        for c in range(SIZE):
            if not white(r, c):
                continue
            starts_a = not white(r, c - 1) and white(r, c + 1)
            starts_d = not white(r - 1, c) and white(r + 1, c)
            if not (starts_a or starts_d):
                continue
            num += 1
            if starts_a:
                n = 0
                while white(r, c + n):
                    n += 1
                across.append({"num": num, "row": r, "col": c, "len": n, "answer": rows[r][c:c + n]})
            if starts_d:
                n = 0
                while white(r + n, c):
                    n += 1
                down.append({"num": num, "row": r, "col": c, "len": n,
                             "answer": "".join(rows[r + i][c] for i in range(n))})
    return across, down


def _numbering_problems(rows, across, down):
    """Independent re-check of the numbering against the raw runs."""
    probs = []
    runs = _runs(rows)
    want_a = sorted(cells[0] for d, cells in runs if d == "A")
    want_d = sorted(cells[0] for d, cells in runs if d == "D")
    if sorted((e["row"], e["col"]) for e in across) != want_a:
        probs.append("across entries do not match the grid's horizontal runs")
    if sorted((e["row"], e["col"]) for e in down) != want_d:
        probs.append("down entries do not match the grid's vertical runs")
    by_cell = {}
    for e in across + down:
        cell = (e["row"], e["col"])
        if by_cell.setdefault(cell, e["num"]) != e["num"]:
            probs.append("cell %r has two different numbers" % (cell,))
    ordered = sorted(by_cell.items())                      # reading order: row, then column
    if [n for _, n in ordered] != list(range(1, len(ordered) + 1)):
        probs.append("numbers are not 1..N in reading order")
    for lst, name in ((across, "across"), (down, "down")):
        nums = [e["num"] for e in lst]
        if nums != sorted(nums) or len(set(nums)) != len(nums):
            probs.append("%s list is not in ascending number order" % name)
    for d, cells in runs:
        lst = across if d == "A" else down
        for e in lst:
            if (e["row"], e["col"]) == cells[0] and e["len"] != len(cells):
                probs.append("%s %d has the wrong length" % (d, e["num"]))
    return probs


def _tokens(clue):
    return re.findall(r"[a-z]+", clue.lower())


def clue_gives_away(clue, answer):
    """True if the clue contains the answer or an obvious form of it."""
    a = answer.lower()
    for t in _tokens(clue):
        if t == a:
            return True
        if len(t) >= 3 and len(a) >= 3:
            if t in tuple(a + s for s in _SUFFIXES) or a in tuple(t + s for s in _SUFFIXES):
                return True
        short, long_ = (t, a) if len(t) <= len(a) else (a, t)
        if len(short) >= 4 and long_.startswith(short):
            return True
    return False


def build(data_dir, out_dir):
    grids = json.loads((data_dir / "puzzles.json").read_text(encoding="utf-8"))["puzzles"]
    clues = json.loads((data_dir / "clues.json").read_text(encoding="utf-8"))
    errors = []

    # ---- clue bank sanity
    for word, variants in clues.items():
        if not re.fullmatch(r"[A-Z]{3,%d}" % SIZE, word):
            errors.append("clues.json: bad key %r" % word)
            continue
        if not isinstance(variants, list) or not variants:
            errors.append("clues.json: %s needs a non-empty list of clues" % word)
            continue
        if len(variants) > 3:
            errors.append("clues.json: %s has more than 3 variants" % word)
        if len(set(v.strip().lower() for v in variants if isinstance(v, str))) != len(variants):
            errors.append("clues.json: %s has duplicate or non-text variants" % word)
        for v in variants:
            if not isinstance(v, str) or not v.strip() or v != v.strip():
                errors.append("clues.json: %s has an empty or untrimmed clue" % word)
            elif len(v) > MAX_CLUE_LEN:
                errors.append("clues.json: %s clue is over %d characters: %r" % (word, MAX_CLUE_LEN, v))
            elif clue_gives_away(v, word):
                errors.append("clues.json: clue for %s contains the answer: %r" % (word, v))

    # ---- grids
    uses, seen_grids, parsed = {}, {}, []
    for i, rows in enumerate(grids):
        probs = _grid_problems(rows)
        if probs:
            errors.extend("puzzle %d: %s" % (i, p) for p in probs)
            continue
        key = "/".join(rows)
        if key in seen_grids:
            errors.append("puzzle %d: same grid as puzzle %d" % (i, seen_grids[key]))
        seen_grids[key] = i
        across, down = _number(rows)
        errors.extend("puzzle %d: %s" % (i, p) for p in _numbering_problems(rows, across, down))
        answers = [e["answer"] for e in across + down]
        if len(set(answers)) != len(answers):
            errors.append("puzzle %d: a word appears twice (%s)" % (i, " ".join(answers)))
        if not 8 <= len(answers) <= 12:
            errors.append("puzzle %d: %d clues (expected 8-12)" % (i, len(answers)))
        parsed.append((i, rows, across, down))
        for a in answers:
            uses[a] = uses.get(a, 0) + 1

    for word in sorted(uses):
        if uses[word] > MAX_USES:
            errors.append("%s is used %d times (max %d)" % (word, uses[word], MAX_USES))
        have = clues.get(word)
        if not have:
            errors.append("no clue for %s (used %d time%s)" % (word, uses[word], "" if uses[word] == 1 else "s"))
        elif len(have) < min(uses[word], 3):
            errors.append("%s is used %d times but has only %d clue variant%s"
                          % (word, uses[word], len(have), "" if len(have) == 1 else "s"))

    if errors:
        raise SystemExit("minigrid: %d problem(s)\n  " % len(errors) + "\n  ".join(errors[:200]))

    # ---- join
    seen_count, out = {}, []
    for i, rows, across, down in parsed:
        used_clues = {}
        for e in across + down:
            word = e.pop("answer")
            k = seen_count.get(word, 0)
            seen_count[word] = k + 1
            variants = clues[word]
            e["clue"] = variants[k % len(variants)]
            used_clues[word] = e["clue"]
        # a clue must not hand over a different answer in the same grid, and no clue may repeat
        texts = [c.lower() for c in used_clues.values()]
        if len(set(texts)) != len(texts):
            errors.append("puzzle %d: two entries share the same clue" % i)
        for word, clue in used_clues.items():
            toks = set(_tokens(clue))
            for other in used_clues:
                if other != word and other.lower() in toks and other.lower() not in _GLUE:
                    errors.append("puzzle %d: clue for %s (%r) contains another answer, %s" % (i, word, clue, other))
        out.append({"size": SIZE, "grid": rows, "across": across, "down": down})

    if errors:
        raise SystemExit("minigrid: %d problem(s)\n  " % len(errors) + "\n  ".join(errors[:200]))
    unused = sorted(w for w in clues if w not in uses)
    if unused:
        print("  minigrid: note - %d clue-bank words are not used by any grid" % len(unused))
    return out
