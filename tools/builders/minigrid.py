"""Minigrid: a small crossword, one per day.

Source: data/minigrid/corpus.jsonl (tools/fetch.py minigrid), in date order. The source has
the clues and answers but not the grid, so the builder rebuilds the grid: it tries sizes from
small to large (up to corpus.convert.MAX_GRID) and keeps the first size where exactly one
grid gives exactly these clues. A puzzle that fits no grid, or more than one, is skipped.

Output per day: {"size": n} for a square grid or {"rows": r, "cols": c} for any other shape,
plus "grid" (rows of letters, "#" for a block) and "across"/"down" lists of
{"num", "row", "col", "len", "clue"}.
"""
try:
    from builders.common import convert_each, read_corpus
except ImportError:  # run directly as a script
    from common import convert_each, read_corpus

from corpus.convert import minigrid_record


def build(data_dir, out_dir):
    return convert_each("minigrid", read_corpus(data_dir / "corpus.jsonl"), minigrid_record)
