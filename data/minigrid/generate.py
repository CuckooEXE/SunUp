#!/usr/bin/env python3
"""Minigrid grid generator (Python 3.9+, standard library only).

Fills 5x5 crossword grids from data/minigrid/words.txt and freezes them in
data/minigrid/puzzles.json. tools/builders/minigrid.py then joins the frozen grids
with data/minigrid/clues.json; it never re-runs this search.

    python3 data/minigrid/generate.py --count 210      # start over: write a fresh set
    python3 data/minigrid/generate.py --add 30         # keep the frozen grids, append 30 more
    python3 data/minigrid/generate.py --need           # list words that still need clues
    python3 data/minigrid/generate.py --stats          # usage statistics for the frozen set

Rules enforced for every grid:
  * every white cell belongs to an Across and a Down entry, each at least 3 letters long;
  * white cells are connected; block patterns have 180-degree rotational symmetry;
  * no word twice in a grid, and no two entries that are forms of one another (EAT / EATS);
  * at most one abbreviation / proper name ('*' in words.txt) and at most three -S endings.
Across the whole set:
  * no word is used more than MAX_USES times;
  * two grids never share more than MAX_SHARED entries.

Everything is driven by random.Random(seed) and sorted candidate lists, so a given
word list + seed always produces the same puzzles.
"""
import argparse
import json
import random
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
WORDS_FILE = HERE / "words.txt"
PUZZLES_FILE = HERE / "puzzles.json"
CLUES_FILE = HERE / "clues.json"

SIZE = 5
MAX_USES = 3          # per word, across the whole set
MAX_SHARED = 2        # entries two different grids may have in common
MAX_STARRED = 1       # abbreviations / names per grid
MAX_S_ENDINGS = 3     # entries ending in a single S per grid
NODE_BUDGET = 4000    # search nodes per attempt before restarting

# name -> (rows, weight). '#' = block. All are rotationally symmetric.
PATTERNS = {
    "corners":  (["#...#", ".....", ".....", ".....", "#...#"], 3),
    "slash":    (["#....", ".....", ".....", ".....", "....#"], 3),
    "backslash": (["....#", ".....", ".....", ".....", "#...."], 3),
    "ledge-a":  (["##...", ".....", ".....", ".....", "...##"], 3),
    "ledge-b":  (["...##", ".....", ".....", ".....", "##..."], 3),
    "ledge-c":  (["#....", "#....", ".....", "....#", "....#"], 3),
    "ledge-d":  (["....#", "....#", ".....", "#....", "#...."], 3),
    "stairs-a": (["##...", "#....", ".....", "....#", "...##"], 2),
    "stairs-b": (["...##", "....#", ".....", "#....", "##..."], 2),
    "open":     ([".....", ".....", ".....", ".....", "....."], 1),
}


# ---------------------------------------------------------------- word list

def load_words(path=WORDS_FILE):
    """Returns (words, starred): sets of upper-case words."""
    words, starred = set(), set()
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.split("#", 1)[0]
        for tok in line.split():
            star = tok.endswith("*")
            w = tok.rstrip("*").upper()
            if not w.isalpha() or not 3 <= len(w) <= SIZE:
                raise SystemExit("words.txt: bad entry %r" % tok)
            words.add(w)
            if star:
                starred.add(w)
    return words, starred


def related(a, b):
    """True when two entries are (probably) forms of one word: one minus at most its
    last letter is a prefix of the other. Deliberately strict; false positives only
    cost a little variety."""
    if a == b:
        return True
    n = 0
    for x, y in zip(a, b):
        if x != y:
            break
        n += 1
    return n >= max(3, min(len(a), len(b)) - 1)


# ---------------------------------------------------------------- grid geometry

def slots_of(rows):
    """All maximal horizontal and vertical runs of white cells, as lists of (r, c)."""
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


def check_pattern(rows):
    """Raises ValueError unless the block pattern obeys the crossword rules."""
    if len(rows) != SIZE or any(len(r) != SIZE for r in rows):
        raise ValueError("grid is not %dx%d" % (SIZE, SIZE))
    slots = slots_of(rows)
    if any(len(cells) < 3 for _, cells in slots):
        raise ValueError("entry shorter than 3 letters")
    white = [(r, c) for r in range(SIZE) for c in range(SIZE) if rows[r][c] != "#"]
    if not white:
        raise ValueError("no white cells")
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
        raise ValueError("white cells are not connected")
    return slots


def entries_of(rows):
    """The words in a filled grid, across then down."""
    return ["".join(rows[r][c] for r, c in cells) for _, cells in slots_of(rows)]


# ---------------------------------------------------------------- search

class Filler:
    def __init__(self, words, starred, rng):
        self.words = words
        self.starred = starred
        self.rng = rng
        self.by_len = {}
        self.index = {}
        for w in sorted(words):
            self.by_len.setdefault(len(w), set()).add(w)
            for i, ch in enumerate(w):
                self.index.setdefault((len(w), i, ch), set()).add(w)
        self.usage = {}          # word -> times used in accepted grids
        self.accepted = []       # list of frozenset(entries)

    def note(self, rows):
        ents = entries_of(rows)
        for w in ents:
            self.usage[w] = self.usage.get(w, 0) + 1
        self.accepted.append(frozenset(ents))

    def _candidates(self, cells, grid):
        n = len(cells)
        sets = []
        for i, cell in enumerate(cells):
            ch = grid.get(cell)
            if ch:
                s = self.index.get((n, i, ch))
                if not s:
                    return set()
                sets.append(s)
        if not sets:
            return self.by_len.get(n, set())
        sets.sort(key=len)
        out = sets[0]
        for s in sets[1:]:
            out = out & s
            if not out:
                break
        return out

    def fill(self, pattern_rows):
        """One randomised attempt. Returns filled rows or None."""
        slots = [cells for _, cells in check_pattern(pattern_rows)]
        crossing = {}
        for si, cells in enumerate(slots):
            for cell in cells:
                crossing.setdefault(cell, []).append(si)
        grid = {}
        assigned = {}            # slot index -> word
        budget = [NODE_BUDGET]
        usage, starred, rng = self.usage, self.starred, self.rng

        def allowed(w, placed):
            if usage.get(w, 0) >= MAX_USES:
                return False
            if w in starred and sum(1 for p in placed if p in starred) >= MAX_STARRED:
                return False
            if w.endswith("S") and not w.endswith("SS"):
                if sum(1 for p in placed if p.endswith("S") and not p.endswith("SS")) >= MAX_S_ENDINGS:
                    return False
            for p in placed:
                if related(w, p):
                    return False
            return True

        def solve():
            if len(assigned) == len(slots):
                return True
            budget[0] -= 1
            if budget[0] < 0:
                return False
            placed = list(assigned.values())
            best, best_c = None, None
            for si, cells in enumerate(slots):
                if si in assigned:
                    continue
                cands = [w for w in self._candidates(cells, grid) if allowed(w, placed)]
                if not cands:
                    return False
                if best_c is None or len(cands) < len(best_c):
                    best, best_c = si, cands
                    if len(cands) == 1:
                        break
            cells = slots[best]
            best_c.sort()
            # fresh words first (keeps the set varied), shuffled within a usage level;
            # abbreviations / names and plain -S plurals are tried a little later
            keyed = sorted((usage.get(w, 0) + rng.random() * 1.2
                            + (0.9 if w in starred else 0.0)
                            + (0.4 if w.endswith("S") and not w.endswith("SS") else 0.0), w) for w in best_c)
            for _, w in keyed[:40]:
                newly = []
                for cell, ch in zip(cells, w):
                    if cell not in grid:
                        grid[cell] = ch
                        newly.append(cell)
                assigned[best] = w
                if solve():
                    return True
                del assigned[best]
                for cell in newly:
                    del grid[cell]
                if budget[0] < 0:
                    return False
            return False

        if not solve():
            return None
        return ["".join(grid.get((r, c), "#") for c in range(SIZE)) for r in range(SIZE)]

    def acceptable(self, rows):
        ents = frozenset(entries_of(rows))
        for other in self.accepted:
            if len(ents & other) > MAX_SHARED:
                return False
        return True


def generate(count, seed, existing=None, verbose=True):
    words, starred = load_words()
    rng = random.Random(seed)
    filler = Filler(words, starred, rng)
    grids = [list(g) for g in (existing or [])]
    for g in grids:
        filler.note(g)
    names = sorted(PATTERNS)
    made = {n: 0 for n in names}
    fails = {n: 0 for n in names}
    last = None
    target = len(grids) + count
    attempts = 0
    while len(grids) < target:
        attempts += 1
        if attempts > count * 400:
            raise SystemExit("gave up after %d attempts with %d grids" % (attempts, len(grids)))
        # weighted pick, never the same pattern twice in a row, and back off patterns that keep failing
        pool = []
        for n in names:
            if n == last:
                continue
            weight = PATTERNS[n][1] * 12
            weight = max(1, weight // (1 + fails[n] // 6))
            pool.extend([n] * weight)
        name = rng.choice(pool)
        rows = filler.fill(PATTERNS[name][0])
        if rows is None or not filler.acceptable(rows):
            fails[name] += 1
            continue
        filler.note(rows)
        grids.append(rows)
        made[name] += 1
        last = name
        if verbose and len(grids) % 20 == 0:
            print("  %d grids" % len(grids), file=sys.stderr)
    if verbose:
        print("patterns made:", made, file=sys.stderr)
        print("failed attempts:", fails, file=sys.stderr)
    return grids


# ---------------------------------------------------------------- files

def read_puzzles():
    if not PUZZLES_FILE.exists():
        return {"seed": None, "puzzles": []}
    return json.loads(PUZZLES_FILE.read_text(encoding="utf-8"))


def write_puzzles(seed, grids):
    lines = ['{', ' "note": "Frozen Minigrid grids. Written by generate.py; \'#\' is a block. Order = day order.",',
             ' "seed": %d,' % seed, ' "puzzles": [']
    for i, g in enumerate(grids):
        lines.append("  " + json.dumps(g) + ("," if i < len(grids) - 1 else ""))
    lines += [" ]", "}"]
    PUZZLES_FILE.write_text("\n".join(lines) + "\n", encoding="utf-8")


def usage_of(grids):
    use = {}
    for g in grids:
        for w in entries_of(g):
            use[w] = use.get(w, 0) + 1
    return use


def need_report(grids):
    """Words whose clue list is missing or shorter than the number of times they are used."""
    clues = json.loads(CLUES_FILE.read_text(encoding="utf-8")) if CLUES_FILE.exists() else {}
    use = usage_of(grids)
    rows = []
    for w in sorted(use):
        want = min(use[w], 3)
        have = len(clues.get(w, []))
        if have < want:
            rows.append((w, want, have))
    return rows, sorted(w for w in clues if w not in use)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--count", type=int, help="discard the frozen set and generate this many grids")
    ap.add_argument("--add", type=int, help="append this many grids to the frozen set")
    ap.add_argument("--seed", type=int, default=20260101)
    ap.add_argument("--need", action="store_true", help="list words that need (more) clues")
    ap.add_argument("--stats", action="store_true")
    args = ap.parse_args()

    if args.count:
        grids = generate(args.count, args.seed)
        write_puzzles(args.seed, grids)
        print("wrote %d grids to %s" % (len(grids), PUZZLES_FILE))
    elif args.add:
        data = read_puzzles()
        seed = data.get("seed") or args.seed
        # a different stream for each append, still deterministic
        grids = generate(args.add, seed + len(data["puzzles"]), existing=data["puzzles"])
        write_puzzles(seed, grids)
        print("now %d grids in %s" % (len(grids), PUZZLES_FILE))

    grids = read_puzzles()["puzzles"]
    if args.stats or args.count or args.add:
        use = usage_of(grids)
        hist = {}
        for n in use.values():
            hist[n] = hist.get(n, 0) + 1
        print("%d grids, %d entries, %d distinct words, uses histogram %s"
              % (len(grids), sum(use.values()), len(use), dict(sorted(hist.items()))))
    if args.need:
        rows, unused = need_report(grids)
        for w, want, have in rows:
            print("%s %d%s" % (w, want, " (have %d)" % have if have else ""))
        print("# %d words need clues; %d clue-bank words are not used by any grid" % (len(rows), len(unused)), file=sys.stderr)


if __name__ == "__main__":
    main()
