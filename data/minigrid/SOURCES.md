# Minigrid — data sources

- What: the New York Times Mini crossword clues and answers, one record per day:
  `{"puzzle": "minigrid", "date", "clues": [{"num", "direction", "clue", "answer"}]}`.
  The source has no grid; the builder rebuilds it from the clue numbers and answers.
- Source: word.tips API, `https://cwt-api.word.tips/v1/crossword-answers/ny-times-mini/<date>`.
  Days before 2023-12-19 have no clue numbers or directions, so they cannot be used.
- Fetch: `python3 tools/fetch.py minigrid` asks for the days after the newest one in the corpus.
  `--start`/`--end` fetch a range again (for example to fill a gap).
- Skipped by the builder: puzzles whose clues fit no grid up to 10×10, or more than one grid.
- The puzzles belong to their publisher. Check the terms of the source and the publisher before you
  share or publish anything built from them.
