"""Turn corpus records into puzzles in the SunUp file format.

Each converter is a pure function from one corpus record (see parse.py for the
record shapes) to one puzzle. A converter raises ConvertError when a record
cannot be turned into a puzzle; the builder skips that record and says so.
The builders in tools/builders/ call these; nothing here touches the network.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterable
from typing import Any


class ConvertError(ValueError):
    """A corpus record cannot be expressed in the SunUp format."""


# --- fiver -------------------------------------------------------------------


def fiver_records(records: Iterable[dict[str, Any]]) -> list[dict[str, str]]:
    """Wordle records, in number order, to {"answer": "lowercase"}.

    The NYT reuses some old answers. SunUp answers are unique, so a repeat is
    dropped and the first use is kept.
    """
    seen: set[str] = set()
    out = []
    for rec in sorted(records, key=lambda r: r["number"]):
        answer = rec["answer"].lower()
        if not re.fullmatch(r"[a-z]{5}", answer):
            raise ConvertError(f"fiver #{rec['number']}: bad answer {answer!r}")
        if answer not in seen:
            seen.add(answer)
            out.append({"answer": answer})
    return out


# --- fourfold ----------------------------------------------------------------


# SunUp's own test of phone layout (tests/fourfold.test.js, 320 px wide)
# showed every tile of 19 or more characters can be cut off, and no shorter
# one was. Puzzles with such a tile are skipped.
MAX_FOURFOLD_TILE = 18


def fourfold_record(rec: dict[str, Any]) -> dict[str, Any]:
    """Connections record to {"groups": [{"title", "level", "words"}]}.

    The group hint has no place in the SunUp format, so it is dropped.
    """
    groups = sorted(rec["groups"], key=lambda g: g["level"])
    if [g["level"] for g in groups] != [0, 1, 2, 3]:
        raise ConvertError(f"fourfold {rec['date']}: levels are not 0-3")
    longest = max((w for g in groups for w in g["words"]), key=len)
    if len(longest) > MAX_FOURFOLD_TILE:
        raise ConvertError(f"fourfold {rec['date']}: tile {longest!r} is too long for a phone")
    return {
        "groups": [
            {"title": g["name"], "level": g["level"], "words": list(g["words"])} for g in groups
        ]
    }


# --- insideout ---------------------------------------------------------------


def _squash(text: str) -> str:
    return " ".join(text.split())


def _parse_brackets(text: str) -> list[Any]:
    """Split 'a [b [c]] d' into ['a ', ['b ', ['c']], ' d']."""
    stack: list[list[Any]] = [[]]
    buf = ""
    for ch in text:
        if ch == "[":
            if buf:
                stack[-1].append(buf)
            buf = ""
            stack.append([])
        elif ch == "]":
            if len(stack) == 1:
                raise ConvertError("unbalanced ']'")
            if buf:
                stack[-1].append(buf)
            buf = ""
            node = stack.pop()
            stack[-1].append(node)
        else:
            buf += ch
    if len(stack) != 1:
        raise ConvertError("unbalanced '['")
    if buf:
        stack[-1].append(buf)
    return stack[0]


_UNITS = [
    "zero",
    "one",
    "two",
    "three",
    "four",
    "five",
    "six",
    "seven",
    "eight",
    "nine",
    "ten",
    "eleven",
    "twelve",
    "thirteen",
    "fourteen",
    "fifteen",
    "sixteen",
    "seventeen",
    "eighteen",
    "nineteen",
]
_TENS = {
    "twenty": 20,
    "thirty": 30,
    "forty": 40,
    "fifty": 50,
    "sixty": 60,
    "seventy": 70,
    "eighty": 80,
    "ninety": 90,
}


def number_value(text: str) -> int | None:
    """'twenty-six' -> 26, 'three hundred and six' -> 306; None if not a number.

    A port of number_value() in SunUp's tools/builders/insideout.py.
    """
    toks = [t for t in re.split(r"[\s-]+", text.lower().strip()) if t and t != "and"]
    if not toks:
        return None
    if toks == ["hundred"]:
        return 100
    if toks == ["thousand"]:
        return 1000
    total, cur, seen = 0, 0, False
    for t in toks:
        if t in _UNITS:
            cur += _UNITS.index(t)
        elif t in _TENS:
            cur += _TENS[t]
        elif t == "hundred" and seen:
            cur *= 100
        elif t == "thousand" and seen:
            total += cur * 1000
            cur = 0
        else:
            return None
        seen = True
    return total + cur


def _digit_alts(answer: str) -> list[str]:
    """SunUp's builder also accepts the digits of a number answer."""
    v = number_value(answer)
    return [] if v is None or str(v) == answer.strip() else [str(v)]


def insideout_record(rec: dict[str, Any]) -> dict[str, Any]:
    """Bracket City record to SunUp's nested clue tree.

    Our record has the bracketed puzzle text and a list of {clue, answer},
    where each clue is the bracket text with its inner clues already solved.
    We rebuild the tree from the inside out, then check that the top-level
    answers give back the solution sentence.
    """
    date = rec["date"]
    answers: dict[str, list[str]] = {}
    for c in rec["clues"]:
        answers.setdefault(_squash(c["clue"]), []).append(c["answer"])
    pieces = _parse_brackets(rec["initial_puzzle"])
    counter = iter(range(10_000))
    nodes: list[dict[str, Any]] = []

    def build(parts: list[Any], depth: int) -> tuple[list[Any], int]:
        out: list[Any] = []
        deepest = depth
        for part in parts:
            if isinstance(part, str):
                out.append(part)
                continue
            node: dict[str, Any] = {"id": next(counter)}
            nodes.append(node)
            clue, d = build(part, depth + 1)
            deepest = max(deepest, d)
            key = _squash("".join(p if isinstance(p, str) else p["answer"] for p in clue))
            options = answers.get(key)
            if not options:
                raise ConvertError(f"insideout {date}: no answer for clue {key!r}")
            answer = options.pop(0)
            node.update(clue=clue, answer=answer, alts=_digit_alts(answer))
            out.append(node)
        return out, deepest

    tree, depth = build(pieces, 0)
    text = "".join(p if isinstance(p, str) else p["answer"] for p in tree)
    if _squash(text) != _squash(rec["solution"]):
        raise ConvertError(f"insideout {date}: rebuilt text does not match the solution")
    unused = sum(len(v) for v in answers.values())
    if unused:
        raise ConvertError(f"insideout {date}: {unused} clue(s) not used by the puzzle text")
    # Node keys in the same order as SunUp's files.
    for node in nodes:
        node_order = {k: node[k] for k in ("id", "clue", "answer", "alts")}
        node.clear()
        node.update(node_order)
    return {"nodes": tree, "text": text, "note": "", "count": len(nodes), "depth": depth}


# --- minigrid ----------------------------------------------------------------


def _numbering(grid: list[str]) -> list[tuple[int, str, int, int, str]]:
    """Standard crossword numbering: (num, dir, row, col, answer) for runs of 2+."""
    h, w = len(grid), len(grid[0])
    out = []
    num = 0
    for r in range(h):
        for c in range(w):
            if grid[r][c] == "#":
                continue
            starts = []
            if (c == 0 or grid[r][c - 1] == "#") and c + 1 < w and grid[r][c + 1] != "#":
                end = c
                while end < w and grid[r][end] != "#":
                    end += 1
                starts.append(("across", grid[r][c:end]))
            if (r == 0 or grid[r - 1][c] == "#") and r + 1 < h and grid[r + 1][c] != "#":
                end = r
                while end < h and grid[end][c] != "#":
                    end += 1
                starts.append(("down", "".join(grid[i][c] for i in range(r, end))))
            if starts:
                num += 1
                out.extend((num, d, r, c, a) for d, a in starts)
    return out


def _prefix_ok(
    rows: list[str], entries: dict[int, dict[str, str]], nums: list[int], final: bool
) -> bool:
    """Check the clue numbering of a grid that is complete down to ``rows``.

    A cell's down start depends on the row below it, so when the grid is not
    final the last row is not numbered yet. A down word that runs into rows
    not placed yet only has to match as a prefix.
    """
    h, w = len(rows), len(rows[0])
    checked = h if final else h - 1
    j = 0
    for r in range(checked):
        for c in range(w):
            if rows[r][c] == "#":
                continue
            found: dict[str, str] = {}
            if (c == 0 or rows[r][c - 1] == "#") and c + 1 < w and rows[r][c + 1] != "#":
                end = c
                while end < w and rows[r][end] != "#":
                    end += 1
                found["across"] = rows[r][c:end]
            below = r + 1 < h and rows[r + 1][c] != "#"
            if (r == 0 or rows[r - 1][c] == "#") and below:
                end = r
                while end < h and rows[end][c] != "#":
                    end += 1
                found["down"] = "".join(rows[i][c] for i in range(r, end))
                closed = end < h or final
                want = entries.get(nums[j], {}).get("down") if j < len(nums) else None
                if want is None:
                    return False
                if closed and want != found["down"]:
                    return False
                if not closed and not want.startswith(found["down"]):
                    return False
                found["down"] = want
            if not found:
                continue
            if j >= len(nums) or entries[nums[j]] != found:
                return False
            j += 1
    return j == len(nums) if final else True


def solve_grid(
    clues: list[dict[str, Any]], width: int, height: int, limit: int = 1
) -> list[list[str]]:
    """Find grids of this size whose numbering gives exactly these clues.

    Returns at most ``limit`` grids; ask for 2 to check that the fit is unique.

    The across answers fill the rows in clue-number order, and every white
    cell is part of an across answer (true for the NYT Mini). So we build the
    grid one row at a time and check the numbering after each row.
    """
    entries: dict[int, dict[str, str]] = {}
    for c in clues:
        entries.setdefault(c["num"], {})[c["direction"]] = c["answer"].upper()
    nums = sorted(entries)
    across = [entries[n]["across"] for n in nums if "across" in entries[n]]
    found: list[list[str]] = []

    def row_options(k: int, col: int, prefix: str):
        if col == width:
            yield prefix, k
            return
        yield from row_options(k, col + 1, prefix + "#")
        if k < len(across) and (col == 0 or prefix[-1] == "#"):
            word = across[k]
            end = col + len(word)
            if end <= width:
                text = prefix + word + ("#" if end < width else "")
                yield from row_options(k + 1, min(end + 1, width), text)

    def search(rows: list[str], k: int) -> None:
        if len(found) >= limit:
            return
        if len(rows) == height:
            if k == len(across) and _prefix_ok(rows, entries, nums, final=True):
                found.append(list(rows))
            return
        for row, nk in row_options(k, 0, ""):
            rows.append(row)
            if _prefix_ok(rows, entries, nums, final=False):
                search(rows, nk)
            rows.pop()
            if len(found) >= limit:
                return

    search([], 0)
    return found


MAX_GRID = 10


def minigrid_record(rec: dict[str, Any]) -> dict[str, Any]:
    """Mini record (clue list only) to SunUp's grid record.

    Our source has no grid, so we rebuild it. A square grid has "size"; any
    other grid has "rows" and "cols" in its place, like SunUp's own files.
    """
    clues = rec["clues"]
    across_max = max((len(c["answer"]) for c in clues if c["direction"] == "across"), default=0)
    down_max = max((len(c["answer"]) for c in clues if c["direction"] == "down"), default=0)
    if not across_max or not down_max:
        raise ConvertError(f"minigrid {rec['date']}: needs across and down clues")
    sizes = sorted(
        ((w, h) for w in range(across_max, MAX_GRID + 1) for h in range(down_max, MAX_GRID + 1)),
        key=lambda wh: (max(wh), wh[0] * wh[1], wh),
    )
    grid = None
    for w, h in sizes:
        fits = solve_grid(clues, w, h, limit=2)
        if len(fits) > 1:
            raise ConvertError(f"minigrid {rec['date']}: more than one {w}x{h} grid fits")
        if fits:
            grid = fits[0]
            break
    if grid is None:
        raise ConvertError(f"minigrid {rec['date']}: no grid up to {MAX_GRID}x{MAX_GRID} fits")
    rows, cols = len(grid), len(grid[0])
    clue_text = {(c["num"], c["direction"]): c["clue"] for c in clues}
    shape: dict[str, Any] = {"size": rows} if rows == cols else {"rows": rows, "cols": cols}
    out: dict[str, Any] = {**shape, "grid": grid, "across": [], "down": []}
    for num, d, r, c, answer in _numbering(grid):
        out[d].append(
            {"num": num, "row": r, "col": c, "len": len(answer), "clue": clue_text[(num, d)]}
        )
    return out


# --- deepcut -----------------------------------------------------------------


def _keyword_re(word: str) -> re.Pattern[str]:
    # A keyword matches whole words, with an optional plural "s"/"es". A
    # keyword ending in "*" is a stem and matches any word that starts with it.
    if word.endswith("*"):
        return re.compile(r"(?<![a-z0-9])" + re.escape(word[:-1]))
    return re.compile(r"(?<![a-z0-9])" + re.escape(word) + r"(?:s|es)?(?![a-z0-9])")


class DomainRules:
    """Best-guess domains for prompts, from data/deepcut/domains.json.

    The source has no domain, so it is guessed from keywords in the prompt.
    The rules are tried in file order and earlier rules win.
    """

    def __init__(self, doc: dict[str, Any]):
        domains = doc.get("domains")
        if not isinstance(domains, list) or not domains or not all(isinstance(d, str) for d in domains):
            raise ConvertError("domains.json: \"domains\" must be a list of names")
        fallback = doc.get("fallback")
        if fallback not in domains:
            raise ConvertError("domains.json: \"fallback\" must be one of the domains")
        patterns = []
        for rule in doc.get("rules", []):
            domain, words = rule.get("domain"), rule.get("keywords")
            if domain not in domains:
                raise ConvertError(f"domains.json: unknown domain {domain!r}")
            if not isinstance(words, list) or not words or not all(
                isinstance(w, str) and w.strip() for w in words
            ):
                raise ConvertError(f"domains.json: {domain}: keywords must be a list of words")
            patterns.append((domain, tuple(_keyword_re(w.strip()) for w in words)))
        self.domains = tuple(domains)
        self.fallback = fallback
        self.patterns = tuple(patterns)

    def candidates(self, text: str) -> list[str]:
        """Every domain whose keywords match the prompt, best first."""
        low = text.lower()
        return [d for d, pats in self.patterns if any(p.search(low) for p in pats)]

    def domain_for(self, text: str) -> str:
        """Best-guess domain for one prompt; the fallback when nothing matches."""
        found = self.candidates(text)
        return found[0] if found else self.fallback

    def assign(self, texts: list[str]) -> list[str]:
        """One domain per prompt, no domain twice on one day (a SunUp rule).

        Prompts with fewer matching domains choose first. A prompt whose
        matches are all taken gets the fallback, or else the first free domain.
        """
        if len(texts) > len(self.domains):
            raise ConvertError(f"{len(texts)} prompts but only {len(self.domains)} domains")
        cands = [self.candidates(t) + [self.fallback] + list(self.domains) for t in texts]
        out = [""] * len(texts)
        used: set[str] = set()
        for i in sorted(range(len(texts)), key=lambda i: (len(cands[i]), i)):
            out[i] = next(d for d in cands[i] if d not in used)
            used.add(out[i])
        return out


# SunUp's answer keys, ported from words() in SunUp's tests/deepcut.test.js.
_SPECIAL = {
    "ß": "ss",
    "æ": "ae",
    "œ": "oe",
    "ø": "o",
    "đ": "d",
    "ł": "l",
    "þ": "th",
    "ð": "d",
    "ı": "i",
}


def answer_words(text: str) -> list[str]:
    """Lower case, no accents or punctuation, no leading article: like SunUp."""
    s = unicodedata.normalize("NFD", text.lower())
    s = re.sub("[\u0300-\u036f]", "", s)
    s = re.sub("[ßæœøđłþðı]", lambda m: _SPECIAL[m.group()], s)
    s = s.replace("&", " and ")
    s = re.sub("['\u2019\u2018`\u00b4]", "", s)
    words = [w for w in re.split(r"[^a-z0-9]+", s) if w]
    if len(words) > 1 and words[0] in ("the", "a", "an"):
        words.pop(0)
    return words


def normalize_answer(text: str) -> str:
    """SunUp's answer key: the answer's words with the spaces squeezed out."""
    return "".join(answer_words(text))


def _singular(word: str) -> str:
    return word[:-1] if len(word) > 3 and word.endswith("s") else word


def leaks(question: str, answer: str, keys: list[str]) -> bool:
    """True if the prompt contains the answer (SunUp's leaked() check)."""
    q = [_singular(w) for w in answer_words(question)]
    f = [_singular(w) for w in answer_words(answer)]
    if f and not (len(f) == 1 and len(f[0]) < 2 and not re.fullmatch(r"\d", f[0])):
        for i in range(len(q) - len(f) + 1):
            if q[i : i + len(f)] == f:
                return True
    for key in keys:
        if len(key) < 2 and not re.fullmatch(r"\d", key):
            continue
        for a in range(len(q)):
            run = ""
            for b in range(a, len(q)):
                if len(run) >= len(key):
                    break
                run += q[b]
                if run in (key, _singular(key)):
                    return True
    return False


def prompt_id(text: str) -> str:
    """A slug from the prompt text, like SunUp's 'moon-phases'."""
    low = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().lower()
    low = re.sub(r"^name (an?|one|the|any|someone|something|another)\s+", "", low)
    words = re.findall(r"[a-z0-9]+", low)
    slug = "-".join(words)[:48].rstrip("-")
    return slug or "prompt"


MIN_ANSWERS = 5


# Answers that end in a bracketed note: "I Want You (She's So Heavy)".
_TRAILING_NOTE = re.compile(r"^(.*?[^\W_].*?)\s+\([^()]*\)$")
# Pairs of spellings that people type either way, as (long, short).
_SWAPS = (("Saint", "St"), ("Mount", "Mt"))


def alias_forms(text: str) -> list[str]:
    """Other ways a player may type an answer, made by fixed rules only.

    - A bracketed note at the end can be left out.
    - "Saint"/"St" and "Mount"/"Mt" can swap, when a name follows.
    - A number written as words can be typed as digits.
    """
    forms: list[str] = []
    m = _TRAILING_NOTE.match(text)
    if m:
        forms.append(m.group(1))
    for long, short in _SWAPS:
        if re.search(rf"\b{long}\s+\w", text):
            forms.append(re.sub(rf"\b{long}(?=\s+\w)", short, text))
        elif re.search(rf"\b{short}\.?\s+\w", text):
            forms.append(re.sub(rf"\b{short}\.?(?=\s+\w)", long, text))
    forms += _digit_alts(text)
    return forms


def deepcut_record(
    rec: dict[str, Any], ids: dict[str, str], rules: DomainRules
) -> tuple[dict[str, Any], int]:
    """Krillion record to SunUp's {"prompts": [...]}.

    Each answer becomes [text, score, [key]], sorted by score from low to
    high, like SunUp. Dropped answers: those with no key, a key that an
    earlier answer has (the same guess), or that the prompt itself contains.
    ``ids`` maps prompt text to a unique id across all days, and ``rules``
    guesses each prompt's domain. Returns the
    record and the number of answers dropped.

    SunUp rules that make a whole day fail: the scores of a prompt must reach
    20 or lower and 80 or higher, and a prompt needs 5 answers.
    """
    prompts = []
    dropped = 0
    domains = rules.assign([p["text"] for p in rec["prompts"]])
    for p, domain in zip(rec["prompts"], domains):
        seen: set[str] = set()
        answers = []
        for a in sorted(p["answers"], key=lambda a: a["score"]):
            key = normalize_answer(a["answer"])
            if not key or key in seen or leaks(p["text"], a["answer"], [key]):
                dropped += 1
                continue
            seen.add(key)
            answers.append([a["answer"], a["score"], [key]])
        _add_aliases(p["text"], answers, seen)
        where = f"deepcut {rec['date']} {p['id']}"
        if len(answers) < MIN_ANSWERS:
            raise ConvertError(f"{where}: only {len(answers)} usable answers")
        scores = [row[1] for row in answers]
        if min(scores) > 20 or max(scores) < 80:
            raise ConvertError(f"{where}: scores {min(scores)}-{max(scores)} do not span 20-80")
        prompts.append({"id": ids[p["text"]], "domain": domain, "q": p["text"], "a": answers})
    return {"prompts": prompts}, dropped


def _add_aliases(question: str, answers: list[list[Any]], taken: set[str]) -> None:
    """Add alias keys to each [text, score, [key]] row, in place.

    An alias key is left out when it is another answer's main key, when two
    answers would share it, or when the prompt contains it.
    """
    wanted: dict[str, list[int]] = {}
    for i, row in enumerate(answers):
        for form in alias_forms(row[0]):
            key = normalize_answer(form)
            if not key or key in taken or leaks(question, form, [key]):
                continue
            owners = wanted.setdefault(key, [])
            if i not in owners:
                owners.append(i)
    for key, owners in wanted.items():
        if len(owners) == 1:
            answers[owners[0]][2].append(key)


def unique_prompt_ids(texts: Iterable[str]) -> dict[str, str]:
    out: dict[str, str] = {}
    used: set[str] = set()
    for text in texts:
        if text in out:
            continue
        base = prompt_id(text)
        slug, n = base, 2
        while slug in used:
            slug, n = f"{base}-{n}", n + 1
        used.add(slug)
        out[text] = slug
    return out
