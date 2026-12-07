"""Fiver: one five-letter answer per day, plus the list of accepted guesses.

Answers: data/fiver/corpus.jsonl (tools/fetch.py fiver), in puzzle-number order. A word that
comes back later is used once, at its first date.

Accepted guesses (resources/fiver/allowed.txt): every answer, every five-letter word in the
word lists below, and common inflections of the three- and four-letter words in them.
"""
import re
try:
    from builders.common import read_corpus, write_if_changed
except ImportError:  # run directly as a script
    from common import read_corpus, write_if_changed

from corpus.convert import fiver_records

WORD = re.compile(r"^[a-z]{5}$")
WORD_LISTS = ("dict_words.txt", "hunspell_words.txt", "dwyl_words.txt", "enable_words.txt",
              "allowed_extra.txt")


def read_words(path):
    words = []
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.split("#", 1)[0]
        words.extend(line.lower().split())
    return words


def inflections(base):
    """Common five-letter inflected forms the dictionary source leaves out."""
    out = set()
    for w in base:
        n = len(w)
        if n == 4:
            if not w.endswith(("s", "x", "z", "ch", "sh")):
                out.add(w + "s")
            if w.endswith("e"):
                out.add(w + "d")
                out.add(w + "r")
        elif n == 3:
            if w.endswith(("s", "x", "z")):
                out.add(w + "es")
            if w[-1] == "y" and w[-2] not in "aeiou":
                out.add(w[:-1] + "ies")
                out.add(w[:-1] + "ied")
            elif w[-1] != "e":
                out.add(w + "ed")
                out.add(w + "er")
            else:
                out.add(w[:-1] + "ing")
    return out


def build(data_dir, out_dir):
    puzzles = fiver_records(read_corpus(data_dir / "corpus.jsonl"))

    allowed = set(p["answer"] for p in puzzles)
    short = set()
    for name in WORD_LISTS:
        path = data_dir / name
        if path.exists():
            for w in read_words(path):
                if WORD.match(w):
                    allowed.add(w)
                elif re.match(r"^[a-z]{3,4}$", w):
                    short.add(w)
    short_path = data_dir / "dict_short.txt"
    if short_path.exists():
        short.update(read_words(short_path))
    allowed.update(w for w in inflections(short) if WORD.match(w))
    write_if_changed((out_dir / "allowed.txt"), "\n".join(sorted(allowed)) + "\n", encoding="utf-8")
    return puzzles
