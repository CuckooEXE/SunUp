"""Inside Out: nested-clue puzzles, one per day.

Source: data/insideout/corpus.jsonl (tools/fetch.py insideout), in date order. Each record has
the bracketed puzzle text, the solved sentence and the clue list; the builder rebuilds the
clue tree and checks it gives the solved sentence back. A number answer also accepts its
digits ("eight" and "8").

Output per day: {"nodes": [text | {id, clue: [...], answer, alts}], "text", "note", "count",
"depth"}, with clue ids in reading order.
"""
try:
    from builders.common import convert_each, read_corpus
except ImportError:  # run directly as a script
    from common import convert_each, read_corpus

from corpus.convert import insideout_record


def build(data_dir, out_dir):
    return convert_each("insideout", read_corpus(data_dir / "corpus.jsonl"), insideout_record)
