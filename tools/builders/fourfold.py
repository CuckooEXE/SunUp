"""Fourfold: sixteen words in four groups, one puzzle per day.

Source: data/fourfold/corpus.jsonl (tools/fetch.py fourfold), in date order. A puzzle with a
tile longer than corpus.convert.MAX_FOURFOLD_TILE characters is skipped: such a tile does not
fit a 320px phone. Output per day: {"groups": [{"title", "level", "words"}, ...]}.
"""
try:
    from builders.common import convert_each, read_corpus
except ImportError:  # run directly as a script
    from common import convert_each, read_corpus

from corpus.convert import fourfold_record


def build(data_dir, out_dir):
    return convert_each("fourfold", read_corpus(data_dir / "corpus.jsonl"), fourfold_record)
