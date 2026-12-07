"""The puzzle corpus behind six SunUp games: fetching it, and turning it into puzzles.

- parse.py, devalue.py, scrape.py: fetch puzzles from the source sites and keep them in
  data/<game>/corpus.jsonl (tools/fetch.py runs these; network needed).
- convert.py: turn one corpus record into one puzzle in the game's file format
  (tools/builders/<game>.py use these; offline).
"""
