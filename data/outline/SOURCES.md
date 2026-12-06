# Outline — data sources

Everything in this folder is third-party data, lightly reshaped. `tools/builders/outline.py`
turns it into `resources/outline/`.

## `shapes/<cc>.svg` — country silhouettes

- Source: **Mapsicon** by djaiss — <https://github.com/djaiss/mapsicon>
  (`all/<cc>/vector.svg`, one file per ISO 3166-1 alpha-2 code, copied here unchanged and
  renamed to `<cc>.svg`; 242 files).
- Licence, from the project README: "Do what you want with them as long as you mention me in
  your project. Please don't resell them". Free to use **with attribution**; **no resale**.
- The builder writes cleaned copies to `resources/outline/shapes/` (XML prolog, doctype,
  metadata and the hard-coded black fill removed; geometry untouched apart from rounding
  coordinates to one decimal place).
- Mapsicon has no silhouette for Micronesia, Jersey, Kosovo, the Marshall Islands, the Northern
  Mariana Islands, Palestine, Tuvalu or the US Minor Outlying Islands, so those cannot be
  guessed or be the answer.

## `countries.json` — names and centre points

- Source: **mledoze/countries** — <https://github.com/mledoze/countries>
  (`countries.json`: `cca2`, `name.common`, `latlng`, `independent`).
  Downloaded from <https://raw.githubusercontent.com/mledoze/countries/master/countries.json>.
- Licence: **Open Database License (ODbL) v1.0** — <https://opendatacommons.org/licenses/odbl/1-0/>.
  This file is a derived database and is offered under the same licence.
- Fields kept per country: `code` (lower-case `cca2`), `name` (`name.common`), `lat` / `lon`
  (`latlng`, rounded to two decimals), `daily` and optionally `alt`.
- Changes made here:
  - `daily` is `true` for every sovereign state (`independent: true` upstream) that has a
    silhouette, plus eight well-known places that are not sovereign states in the source:
    Greenland, Puerto Rico, Taiwan, Hong Kong, Western Sahara, New Caledonia, French Guiana and
    the Falkland Islands. Only `daily` countries are ever the answer; every row can be guessed.
  - `alt` holds other names the type-ahead accepts (USA, Burma, Czech Republic, St Lucia, …).
    These were written for this project.
  - Two centre points were moved because the upstream value sits far from the middle of the
    country: Chile (-30, -71 → -35.5, -71.5) and Somalia (10, 49 → 5.5, 46).

The centre points are rough (often whole degrees), which is all the game needs: they drive the
distance, direction and closeness clues. Fix a row by hand if a clue looks wrong, then run
`python3 tools/build.py outline`.

## Re-importing

```
python3 tools/builders/outline.py import <mapsicon checkout>/all <mledoze checkout>/countries.json
```

rewrites `shapes/` and `countries.json` from fresh downloads (and overwrites hand edits to
`countries.json`; the alias list, the extra `daily` places and the two coordinate fixes live in
the builder so they survive).
