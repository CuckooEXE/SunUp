"""Inside Out: nested-clue word puzzles, one per day.

Source: every data/insideout/*.txt file, read in file-name order. Authoring syntax:

    # a comment line
    The [colour of a ripe [fruit a monkey peels => banana] => yellow | gold] taxi stopped.
    note: One line shown once the puzzle is finished.

- Puzzles are blocks separated by blank lines. A block's text may run over several lines.
- A clue is `[clue text => ANSWER]`; clue text may contain further clues (three levels at most).
- `| alt` after the answer adds accepted alternatives. The first answer is the one that is
  shown in the line once the clue is solved, so write it in the case it should appear in.
- Number words get their digit form accepted automatically ("eight" also accepts "8").

Run `python3 tools/builders/insideout.py` to lint: it prints every resolved line and warns
about answers that can be read elsewhere in the same puzzle.
"""
import random
import re
import sys
import unicodedata
from pathlib import Path

SEED = 20260104
MIN_CLUES, MAX_CLUES, MAX_DEPTH = 8, 14, 3
MAX_NOTE = 220

UNITS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
         "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"]
TENS = {"twenty": 20, "thirty": 30, "forty": 40, "fifty": 50, "sixty": 60, "seventy": 70, "eighty": 80, "ninety": 90}


class PuzzleError(Exception):
    pass


def norm(s):
    """Same folding the game uses: no accents, case, spaces or punctuation."""
    s = unicodedata.normalize("NFD", s)
    s = "".join(ch for ch in s if not unicodedata.combining(ch))
    return re.sub(r"[^a-z0-9]+", "", s.lower().replace("&", "and"))


def words(s):
    s = unicodedata.normalize("NFD", s)
    s = "".join(ch for ch in s if not unicodedata.combining(ch))
    return re.findall(r"[a-z0-9]+", s.lower().replace("'", "").replace("’", ""))


def number_value(text):
    """'twenty-six' -> 26, 'three hundred and six' -> 306, 'thousand' -> 1000; None if not a number."""
    toks = [t for t in re.split(r"[\s-]+", text.lower().strip()) if t and t != "and"]
    if not toks:
        return None
    if toks == ["hundred"]:
        return 100
    if toks == ["thousand"]:
        return 1000
    total, cur, seen = 0, 0, False
    for t in toks:
        if t in UNITS:
            cur += UNITS.index(t)
        elif t in TENS:
            cur += TENS[t]
        elif t == "hundred" and seen:
            cur *= 100
        elif t == "thousand" and seen:
            total += cur * 1000
            cur = 0
        else:
            return None
        seen = True
    return total + cur


# ---------- parsing ----------

def parse(src):
    """Returns the list of top-level nodes: str, or dict {clue: [nodes], answer, alts}."""
    pos = [0]

    def seq(inside):
        out, buf = [], []
        while pos[0] < len(src):
            ch = src[pos[0]]
            if ch == "[":
                if buf:
                    out.append("".join(buf))
                    buf = []
                pos[0] += 1
                out.append(clue())
            elif ch == "]":
                if not inside:
                    raise PuzzleError("unexpected ']' near '...%s'" % src[max(0, pos[0] - 30):pos[0] + 1])
                break
            else:
                buf.append(ch)
                pos[0] += 1
        else:
            if inside:
                raise PuzzleError("a '[' is never closed")
        if buf:
            out.append("".join(buf))
        return out

    def clue():
        start = pos[0]
        kids = seq(True)
        pos[0] += 1  # the closing ]
        here = src[start:pos[0] - 1]
        if not kids or not isinstance(kids[-1], str) or "=>" not in kids[-1]:
            raise PuzzleError("clue has no '=> answer' at its end: [%s]" % here)
        tail = kids.pop()
        head, _, ans = tail.rpartition("=>")
        if "=>" in head or any(isinstance(k, str) and "=>" in k for k in kids):
            raise PuzzleError("more than one '=>' in clue: [%s]" % here)
        if head.strip() or not kids:
            kids.append(head)
        # trim the outer edges of the clue text
        if kids and isinstance(kids[0], str):
            kids[0] = kids[0].lstrip()
        if kids and isinstance(kids[-1], str):
            kids[-1] = kids[-1].rstrip()
        kids = [k for k in kids if k != ""]
        if not kids:
            raise PuzzleError("clue has no text: [%s]" % here)
        answers = [a.strip() for a in ans.split("|")]
        if not answers[0]:
            raise PuzzleError("clue has an empty answer: [%s]" % here)
        if any(not a for a in answers):
            raise PuzzleError("empty alternative in: [%s]" % here)
        return {"clue": kids, "answer": answers[0], "alts": answers[1:]}

    return seq(False)


def resolved(nodes):
    return "".join(n if isinstance(n, str) else n["answer"] for n in nodes)


def visible(nodes):
    """The text a player sees before solving anything (answers hidden)."""
    return "".join(n if isinstance(n, str) else " " + visible(n["clue"]) + " " for n in nodes)


def walk(nodes, depth=1, parent=None):
    for n in nodes:
        if not isinstance(n, str):
            yield n, depth, parent
            for item in walk(n["clue"], depth + 1, n):
                yield item


def contains(answer, text):
    """True if `answer` can be read in `text`: as whole words, or (4+ letters) inside one word."""
    aw, tw = words(answer), words(text)
    if not aw:
        return False
    for i in range(len(tw) - len(aw) + 1):
        if tw[i:i + len(aw)] == aw:
            return True
    a = "".join(aw)
    return len(a) >= 4 and any(a in w for w in tw)


def check(nodes, note):
    """Validates one parsed puzzle and returns (clue_count, max_depth, warnings)."""
    clues = list(walk(nodes))
    if not (MIN_CLUES <= len(clues) <= MAX_CLUES):
        raise PuzzleError("has %d clues (allowed %d-%d)" % (len(clues), MIN_CLUES, MAX_CLUES))
    depth = max(d for _, d, _ in clues)
    if depth > MAX_DEPTH:
        raise PuzzleError("clues are nested %d deep (max %d)" % (depth, MAX_DEPTH))
    if depth < 2:
        raise PuzzleError("nothing is nested")
    seen = {}
    for n, _, _ in clues:
        text = resolved(n["clue"])
        for a in [n["answer"]] + n["alts"]:
            if not re.match(r"^[^\W_]+(?:[ '’-]+[^\W_]+)*$", a, re.UNICODE):
                raise PuzzleError("answer '%s' has characters other than letters, digits, spaces, hyphens, apostrophes" % a)
            if len(a) > 28:
                raise PuzzleError("answer '%s' is too long" % a)
            if contains(a, text):
                raise PuzzleError("answer '%s' appears in its own clue: [%s]" % (a, text))
            key = norm(a)
            if key in seen and seen[key] is not n:
                raise PuzzleError("answer '%s' is used twice" % a)
            seen[key] = n
        if not norm(text):
            raise PuzzleError("clue for '%s' has no text" % n["answer"])
    if not norm("".join(n for n in nodes if isinstance(n, str))):
        raise PuzzleError("no plain text outside the clues")
    if "=>" in resolved(nodes) or re.search(r"[\[\]|]", resolved(nodes)):
        raise PuzzleError("stray '=>', '|' or bracket in the text")
    if len(note) > MAX_NOTE:
        raise PuzzleError("note is %d characters (max %d)" % (len(note), MAX_NOTE))

    warnings = []
    shown = visible(nodes)
    for n, _, parent in clues:
        # An answer that can be read somewhere else in the starting position is a giveaway.
        own = visible(n["clue"])
        rest = shown.replace(own, " ", 1)
        if contains(n["answer"], rest):
            warnings.append("'%s' can be read elsewhere in the puzzle" % n["answer"])
    return len(clues), depth, warnings


def finish(nodes):
    """Numbers clues in reading order and adds automatic digit alternatives."""
    counter = [0]

    def go(items):
        out = []
        for n in items:
            if isinstance(n, str):
                out.append(n)
                continue
            cid = counter[0]
            counter[0] += 1
            alts = list(n["alts"])
            have = set(norm(a) for a in [n["answer"]] + alts)
            for a in [n["answer"]] + n["alts"]:
                v = number_value(a)
                if v is not None and str(v) not in have:
                    alts.append(str(v))
                    have.add(str(v))
            out.append({"id": cid, "clue": go(n["clue"]), "answer": n["answer"], "alts": alts})
        return out

    return go(nodes)


def tidy(text):
    return re.sub(r"\s+", " ", text).strip()


def read_blocks(data_dir):
    """Yields (label, text, note) for every puzzle block in data_dir/*.txt."""
    files = sorted(Path(data_dir).glob("*.txt"))
    if not files:
        raise SystemExit("insideout: no .txt files in %s" % data_dir)
    number = 0
    for path in files:
        block, first = [], 0
        lines = path.read_text(encoding="utf-8").splitlines() + [""]
        for ln, raw in enumerate(lines, 1):
            line = raw.strip()
            if line.startswith("#"):
                continue
            if line:
                if not block:
                    first = ln
                block.append(line)
                continue
            if block:
                number += 1
                label = "puzzle %d (%s line %d)" % (number, path.name, first)
                notes = [b for b in block if b.lower().startswith("note:")]
                body = [b for b in block if not b.lower().startswith("note:")]
                if len(notes) > 1:
                    raise SystemExit("insideout: %s: more than one note: line" % label)
                yield label, tidy(" ".join(body)), tidy(notes[0][5:]) if notes else ""
                block = []


def load(data_dir):
    """Returns [(label, puzzle_dict, warnings)] in source order; exits loudly on the first bad puzzle."""
    out, texts = [], {}
    for label, text, note in read_blocks(data_dir):
        try:
            if not text:
                raise PuzzleError("has a note but no text")
            nodes = parse(text)
            count, depth, warnings = check(nodes, note)
            line = tidy(resolved(nodes))
            if norm(line) in texts:
                raise PuzzleError("same line as %s" % texts[norm(line)])
            texts[norm(line)] = label
        except PuzzleError as exc:
            raise SystemExit("insideout: %s: %s" % (label, exc))
        out.append((label, {"nodes": finish(nodes), "text": line, "note": note, "count": count, "depth": depth}, warnings))
    return out


def build(data_dir, out_dir):
    puzzles = [p for _, p, _ in load(data_dir)]
    random.Random(SEED).shuffle(puzzles)
    return puzzles


if __name__ == "__main__":
    root = Path(__file__).resolve().parent.parent.parent
    loaded = load(root / "data" / "insideout")
    total = 0
    for label, p, warnings in loaded:
        print("%s  [%d clues, depth %d]\n    %s" % (label, p["count"], p["depth"], p["text"]))
        for w in warnings:
            total += 1
            print("    warning: " + w)
    print("%d puzzles, %d warnings" % (len(loaded), total))
