# Fourfold — data sources

- What: the New York Times Connections puzzles, one record per puzzle:
  `{"puzzle": "fourfold", "date", "number", "words", "groups": [{"level", "name", "hint", "words"}]}`.
  The builder keeps the group names, levels and words; the hint is not used.
- Source: word.tips, `https://word.tips/connections-hints-yesterday/__data.json` (SvelteKit
  "devalue" data; the whole archive in one request, from #1 on 2023-06-12).
- Fetch: `python3 tools/fetch.py fourfold`.
- Skipped by the builder: puzzles with a tile longer than 18 characters, which does not fit a
  320px phone (see `MAX_FOURFOLD_TILE` in `tools/corpus/convert.py`).
- The puzzles belong to their publisher. Check the terms of the source and the publisher before you
  share or publish anything built from them.
