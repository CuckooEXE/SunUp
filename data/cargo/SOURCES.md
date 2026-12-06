# Cargo — data sources

Everything the game shows is distilled from two downloads by `distill.py` in this folder.
The raw downloads are **not** in the repository and the site build does not need them.

| File here | What it is | Made by |
| --- | --- | --- |
| `exports.json` | per country: ISO code, name, lat/lon, year, total goods exports (USD) and its products (4-digit HS heading, name, sector, share of the total) | `distill.py` |
| `countries.json` | the guess table: ISO code, name, lat/lon, sovereign or not, accepted alternative spellings | `distill.py` |
| `hs4_names.json` | short product names for HS headings | written by hand for this game |
| `distill.py` | the refresh script | — |

## 1. Trade data — BACI (CEPII)

- **Dataset:** BACI, *Base pour l'Analyse du Commerce International* — bilateral trade flows by
  exporter, importer and 6-digit Harmonized System product. Values are FOB, in thousand US dollars.
- **Publisher:** CEPII (Centre d'Études Prospectives et d'Informations Internationales), Paris.
- **Page:** <https://www.cepii.fr/CEPII/en/bdd_modele/bdd_modele_item.asp?id=37>
- **File used:** `BACI_HS22_V202601.zip` (HS 2022 revision; version 202601, release dated
  22 January 2026 in its Readme) from `https://www.cepii.fr/DATA_DOWNLOAD/baci/data/`.
  Downloaded 6 December 2026. No registration is needed.
- **Year used:** **2023.** The release also contains 2024, but its release notes show noticeably
  fewer reported country pairs for 2024 (late reporters), so 2023 is the latest complete year.
- **Licence:** *Etalab Open Licence 2.0* (Licence Ouverte 2.0), as stated on the dataset page —
  <https://www.etalab.gouv.fr/wp-content/uploads/2018/11/open-licence.pdf>. It allows copying,
  adapting, creating derived information, redistributing and commercial use, on condition of
  acknowledging the source and the date of its last update. It is designed to be compatible with CC BY.
- **Citation requested by CEPII:** Gaulier, G. and Zignago, S. (2010) *BACI: International Trade
  Database at the Product-Level. The 1994-2007 Version.* CEPII Working Paper, N°2010-23.
- **Attribution used in the game** (help dialog, results card, footer of the page):

  > Trade data: BACI 202601 (HS22, year 2023), CEPII — Gaulier & Zignago (2010) — Etalab Open Licence 2.0.

BACI is built by CEPII from UN Comtrade declarations, reconciling what exporters and importers each
report. Nothing here was taken from UN Comtrade directly, from the Observatory of Economic
Complexity, or from any other game or visualisation site.

### What `distill.py` does to it

- Sums export value by exporter and **4-digit HS heading** (the first four digits of the 6-digit code)
  over all destinations. About 1,200 headings exist; about 630 of them make it into some country's list.
- Per country keeps the **30 largest headings worth at least 0.25 %** of its exports, and folds
  everything else into one "Other …" block per sector. Shares are rounded to 5 decimals and sum to 1.
- **Sectors** are runs of HS chapters chosen for this game (see `SECTORS` in `distill.py`); they are
  not an official classification.
- **Product names** come from `hs4_names.json`, written by hand in plain English for this game.
  They are not the official HS texts. A heading with no entry falls back to a name cut from
  BACI's own 6-digit descriptions and is listed by the script so it can be named.
- BACI reporter code 490 ("Other Asia, not elsewhere specified") is shown as **Taiwan**, which is
  what that code stands for in UN-based trade statistics.
- BACI merges a few small economies into a neighbour (for example Liechtenstein with Switzerland,
  Monaco with France), so those have no export data; they are still accepted as guesses.
- Countries exporting less than $5 million are dropped. Some small-economy figures in BACI are
  mirror data (reported by the importing side only) and can look odd, for example ship registrations
  counted as ship exports for flag states. They are shown as published.

## 2. Country names and coordinates — mledoze/countries

- **Dataset:** *World countries* by Mohammed Le Doze — <https://github.com/mledoze/countries>
- **File used:** `countries.json` from the `master` branch
  (`https://raw.githubusercontent.com/mledoze/countries/master/countries.json`), downloaded 6 December 2026.
- **Licence:** *Open Database License (ODbL) v1.0* — <https://opendatacommons.org/licenses/odbl/1-0/>.
  Attribution is required, and a database derived from it stays under the ODbL (share-alike).
- **What is taken:** ISO 3166 codes, the common English name, the `latlng` centre point (rounded to
  two decimals) and the `independent` flag. A dozen display names are changed and alternative
  spellings are added in `distill.py` (`NAME_OVERRIDES`, `ALIASES`).
- **Consequence:** the country table in `data/cargo/countries.json` and
  `resources/cargo/countries.json` (and the name/lat/lon fields repeated in `exports.json`) is a
  database derived from mledoze/countries and is made available under the ODbL 1.0.
- **Attribution used in the game:**

  > Country names and coordinates: mledoze/countries, ODbL 1.0.

The guess table holds every sovereign state in that file plus territories with at least $100 million
of exports in BACI. The daily answers are drawn from sovereign states (and Hong Kong, Macau, Taiwan)
with at least $1 billion of goods exports — see `tools/builders/cargo.py`.

## Refreshing

1. Download the newest `BACI_HS22_V<version>.zip` from the CEPII page and
   `countries.json` from mledoze/countries into a scratch folder outside the repository.
2. Run (standard library only; `-I` keeps Python from importing anything next to the data):

   ```
   python3 -I data/cargo/distill.py --baci /path/BACI_HS22_V202601.zip --countries /path/countries.json --year 2023
   ```

3. Name any headings the script lists as missing in `hs4_names.json`, run it again, then
   `python3 tools/build.py cargo`.
4. Update the version, year and download dates above, and the version in the help text of
   `games/cargo/game.js` (`CREDIT_HTML`). The results card and page footer read the version and
   year from the data.
