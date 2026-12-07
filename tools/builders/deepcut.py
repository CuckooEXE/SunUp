"""Deep Cut: seven prompts a day; rarer right answers score more.

Source: data/deepcut/corpus.jsonl.gz (tools/fetch.py deepcut), one day per record, in date
order, and data/deepcut/domains.json, the keyword rules that guess each prompt's domain (the
source has none; a day never repeats a domain).

Output per day:

    {"prompts": [{"id": ..., "domain": ..., "q": ..., "a": [[display, points, [keys...]], ...]}]}

where keys are the normalised strings the page compares typed answers against
(corpus.convert.normalize_answer must stay in step with dcNorm() in games/deepcut/game.js).
The first key is the answer itself; the others are aliases made by fixed rules (see
corpus.convert.alias_forms). Answers the prompt gives away, or that repeat an earlier answer,
are dropped. A day with a prompt that breaks the game's rules (5+ answers; points reaching 20
or lower and 80 or higher) is skipped.
"""
import json
try:
    from builders.common import read_corpus, report_skipped
except ImportError:  # run directly as a script
    from common import read_corpus, report_skipped

from corpus.convert import ConvertError, DomainRules, deepcut_record, unique_prompt_ids


def build(data_dir, out_dir):
    rules = DomainRules(json.loads((data_dir / "domains.json").read_text(encoding="utf-8")))
    days = sorted(read_corpus(data_dir / "corpus.jsonl.gz"), key=lambda r: r["date"])
    ids = unique_prompt_ids(p["text"] for day in days for p in day["prompts"])
    out, skipped = [], []
    for day in days:
        try:
            out.append(deepcut_record(day, ids, rules)[0])
        except ConvertError as exc:
            skipped.append(str(exc))
    report_skipped("deepcut", skipped)
    return out
