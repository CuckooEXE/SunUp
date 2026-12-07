# Outline — data sources

## `png/` — outline images and the country list

- `png/counties_coordinates.csv`: the country list (`Code,Name,Lat,Lon`) of the Worldle-Clone
  project, `https://raw.githubusercontent.com/omerahat/Worldle-Clone/refs/heads/main/counties_coordinates.csv`.
  The repository has no licence file.
- `png/<CODE>.png`: one 460×345 outline image per country code, from the free vector map host
  `https://fvmstatic.s3.amazonaws.com/maps/m/<CODE>-EPS-01-0001.png`. Some codes have no image.
- Fetch: `python3 tools/fetch.py outline` (only images that are not here yet).
- Check the terms of both before you share or publish anything built from them.

## `shapes/<cc>.svg` — silhouettes

Traced from `png/` by `data/outline/trace.py` (needs numpy, Pillow and potracer; see its
docstring): the watermark is removed, the country is cropped, scaled up 4× and traced with potrace
into one black path in a 1024×1024 box. The Marshall Islands image has nothing to trace.

## `countries.json` — names, centre points, daily pool

- Codes and centre points come from the CSV above.
- Names and `alt` names: where the earlier version of this game knew the country, its name and
  alternative names are used (from [mledoze/countries](https://github.com/mledoze/countries),
  ODbL 1.0, with alternative names written for this project); the CSV name is then kept as an
  `alt` name when it differs. This table is a derived database offered under the ODbL.
- `daily` is `true` when the silhouette is big enough to guess (200 pixels or more in the source
  image). Only `daily` countries are ever the answer; every row can be guessed.
- `trace.py` keeps hand edits to this file when it runs again.
