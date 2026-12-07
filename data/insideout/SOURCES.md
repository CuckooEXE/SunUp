# Inside Out — data sources

- What: Bracket City puzzles, one record per day:
  `{"puzzle": "inside-out", "date", "initial_puzzle", "solution", "clues": [{"clue", "answer"}]}`.
  `initial_puzzle` is the bracketed text; each clue is written with its inner clues already solved.
- Sources, all merged into `corpus.jsonl` (a day already in the file is kept as it is):
  - today's puzzle: word.tips, `https://word.tips/bracket-city-todays-hints-answers/__data.json`;
  - past days: minutecryptic.org, `https://minutecryptic.org/answers/bracket-city/<date>` (static
    HTML; the dates come from its `/sitemap.xml`; from 2026-08-01);
  - more past days: ladypuzzle.pro, one `__data.json` page per day, dates from
    `https://ladypuzzle.pro/past-bracket-city-answers-hints/__data.json` (from 2025-01-01, with gaps).
- Fetch: `python3 tools/fetch.py insideout` (today + minutecryptic), and now and then
  `python3 tools/fetch.py insideout-ladypuzzle`. The ladypuzzle job is slow on purpose (3 seconds
  between requests): that site once blocked fast requests. It stops at the first block and keeps
  what it fetched; run it again later to go on.
- The builder rebuilds the clue tree from the bracketed text and checks that the answers give the
  solution sentence back; a record where they do not is skipped. A number answer also accepts its
  digits.
- The puzzles belong to their publisher. Check the terms of the sources and the publisher before you
  share or publish anything built from them.
