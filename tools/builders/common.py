"""Helpers shared by the builders."""


def write_if_changed(path, text, encoding="utf-8"):
    """Write text only when it differs from what is on disk.

    Rewriting identical files makes sync tools (iCloud, Dropbox) create conflict
    copies and adds noise to git, so builders use this for their static outputs.
    """
    if path.exists() and path.read_text(encoding=encoding) == text:
        return False
    path.write_text(text, encoding=encoding)
    return True


# The corpus package (tools/corpus) sits beside builders/; make it importable when a builder
# runs on its own as well as from tools/build.py.
import sys as _sys
from pathlib import Path as _Path

_TOOLS = str(_Path(__file__).resolve().parent.parent)
if _TOOLS not in _sys.path:
    _sys.path.insert(0, _TOOLS)


def read_corpus(path):
    """Every record of a corpus JSONL file (plain or .gz), in file order."""
    import json
    from corpus.scrape import open_text

    path = _Path(path)
    if not path.exists():
        raise SystemExit("%s is missing: run python3 tools/fetch.py first" % path)
    out = []
    with open_text(path) as fh:
        for lineno, line in enumerate(fh, 1):
            if line.strip():
                try:
                    out.append(json.loads(line))
                except ValueError:
                    raise SystemExit("%s: line %d is not JSON" % (path, lineno)) from None
    return out


def convert_each(slug, records, fn):
    """fn(record) for every record in date order. Records fn rejects are skipped and listed."""
    from corpus.convert import ConvertError

    out, skipped = [], []
    for rec in sorted(records, key=lambda r: r["date"]):
        try:
            out.append(fn(rec))
        except ConvertError as exc:
            skipped.append(str(exc))
    report_skipped(slug, skipped)
    return out


def report_skipped(slug, skipped):
    for reason in skipped:
        print("  %-12s skipped: %s" % (slug, reason))
