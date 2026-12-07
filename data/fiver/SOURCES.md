# Fiver — data sources

## `corpus.jsonl` — the daily answers

- What: the answers to the New York Times Wordle, one record per puzzle:
  `{"puzzle": "fiver", "date", "number", "answer", "difficulty"}`.
- Source: word.tips, `https://word.tips/todays-wordle-answer/__data.json` (SvelteKit
  "devalue" data; the whole archive in one request, from #0 on 2021-06-19).
- Fetch: `python3 tools/fetch.py fiver`. The builder uses the answers in puzzle-number order and
  keeps only the first use of a word that comes back later.
- The puzzles belong to their publisher. Check the terms of the source and the publisher before you
  share or publish anything built from them.

## The accepted-guess word lists

`dict_words.txt`, `dict_short.txt`, `hunspell_words.txt`, `dwyl_words.txt`, `enable_words.txt` and
`allowed_extra.txt`: see `CREDITS.md` at the top of the repository.
