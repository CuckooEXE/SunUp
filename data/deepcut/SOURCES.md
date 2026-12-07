# Deep Cut — data sources

## `corpus.jsonl.gz` — prompts and scored answers

- What: Krillion puzzles, one record per day:
  `{"puzzle": "deep-cut", "date", "day_number", "prompts": [{"id", "text", "answers": [{"answer", "tier", "score"}]}]}`.
  The source tiers are renamed: krillion → legendary (100), deepcut → epic (85), rare → rare (60),
  schooler → uncommon (30), tooclever → stretch (15), plankton → common (10).
- Source: krilliongame.com, `https://krilliongame.com/krillion-answers/<date>/` (JSON in the page's
  `krilling-practice-data` script tag); the dates come from the index page `/krillion-answers/`.
- Fetch: `python3 tools/fetch.py deepcut`. The file is gzip-compressed (about 15 MB; 120 MB as text).
- **Permission:** the site's `robots.txt` sets `Content-Signal: ai-train=no`. The site owner gave
  permission to use this data for this project. Do not use it outside that permission.

## `domains.json` — domain guesses

The source has no domains, so the builder guesses one per prompt from keywords in the prompt text.
This file was written for this project; edit it to move prompts between domains (its `about` field
explains the rules).
