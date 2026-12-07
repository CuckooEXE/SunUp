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

## `facts.json`, `atlas.json`, `flags/` — the bonus rounds

Written by `data/outline/distill_facts.py` from five downloads (its docstring has the `curl`
commands). Every fact is copied from a download; none is typed in. Downloaded 2026-12-07.
`tools/build.py outline` checks the three and packs them into `resources/outline/`; without
`facts.json` the game is built with no bonus rounds.

| What the game asks | Field | Source | Licence |
| --- | --- | --- | --- |
| Neighbours | `borders` | [mledoze/countries](https://github.com/mledoze/countries) `countries.json` (`borders`) | ODbL 1.0 |
| Capital (name) | `capital` | mledoze/countries (`capital`) | ODbL 1.0 |
| Capital (place on the map) | `pin`, `capitalAlt` | [GeoNames](https://download.geonames.org/export/dump/) `cities15000.zip`: the place with feature code `PPLC`, else the place with the capital's name | CC BY 4.0 |
| Official languages | `languages` | mledoze/countries (`languages`) | ODbL 1.0 |
| Currency | `currencies` | mledoze/countries (`currencies`) | ODbL 1.0 |
| Area | `area` | mledoze/countries (`area`, km²) | ODbL 1.0 |
| Region, for picking wrong answers nearby | `region`, `subregion` | mledoze/countries | ODbL 1.0 |
| Population | `population` | World Bank indicator [`SP.POP.TOTL`](https://data.worldbank.org/indicator/SP.POP.TOTL), latest value per country (`mrnev=1`) | CC BY 4.0 |
| GDP per person (current US$) | `gdp` | World Bank indicator [`NY.GDP.PCAP.CD`](https://data.worldbank.org/indicator/NY.GDP.PCAP.CD), latest value per country | CC BY 4.0 |
| Biggest city | `cities` | GeoNames `cities15000.zip` (places of 15,000 people or more, with populations) | CC BY 4.0 |
| Flag | `flags/<cc>.png`, `flag`, `flagTwins` | [Flagpedia](https://flagpedia.net/download) `https://flagcdn.com/w320.zip`: 320-pixel-wide PNGs in each flag's own proportions, named by ISO 3166 alpha-2 code | Flagpedia gives its flag images as public domain; check its terms before publishing |
| Maps (neighbours, capital pin) | `atlas.json` | [Natural Earth](https://www.naturalearthdata.com/) 1:50m countries, as already simplified in `data/whereabouts/world.json` | Public domain |

`facts.json` is a database derived from mledoze/countries and is offered under the ODbL, like
`countries.json`. The World Bank and GeoNames ask for attribution: the game's help names both,
and every finished round names the source of its fact (with the year, for World Bank figures).

A fact a source does not have is simply absent, and the round is not offered for that country.
Names (`name`, `alt`) are overwritten by the builder with the game's own from `countries.json`.

The rules the script applies (all in its constants):

- **World Bank years.** Each figure is the latest the World Bank has for that country. One more
  than 5 years older than the newest year in the download is dropped as stale.
- **Borders have two sides.** A border that only one of the two countries lists is dropped (the
  table gives Sri Lanka a border with India, but not India one with Sri Lanka).
- **Largest cities.** The four most populous places per country, skipping sections of a city
  (GeoNames feature code `PPLX`) and any place within 40 km of a larger one already kept, so a
  suburb is not offered against its own city. A country with fewer than three gets no round.
- **Capital the gazetteer disagrees on.** When GeoNames' capital has another name than the
  table's, both are accepted (`capitalAlt`); when that other name is the country's own
  (Hong Kong), the game skips the capital round.
- **Flags.** A territory whose file is byte-for-byte a sovereign state's flag has no flag of
  its own (`flag: false`). Two flags are "twins", and never shown together, when 95% of the cells
  of their 16×12 thumbnails have the same kind of colour (Chad and Romania, Indonesia and Monaco).
- **Maps.** Natural Earth's own codes are mapped to ISO ones (Kosovo, Palestine, Western Sahara,
  South Sudan, Åland, Somaliland with Somalia, Northern Cyprus with Cyprus, Indian Ocean
  Territories with Christmas Island); Siachen Glacier and Ashmore and Cartier Islands are left
  out. Overseas parts that Natural Earth draws inside their parent are split off by position
  (French Guiana, Guadeloupe, Martinique, Réunion and Mayotte from France; Svalbard from Norway;
  the Caribbean Netherlands from the Netherlands). A country's map frame covers its largest
  ring and every ring at least 3% as big within 45° of it, so far-off islands do not shrink it. Neighbour pins sit inside the part
  of each neighbour that the frame shows, numbered clockwise from north.
