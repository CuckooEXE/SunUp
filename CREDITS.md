# Credits and licences

The site code (HTML, CSS, JavaScript, Python tooling) is original to this project, and so is the
puzzle content of Cargo, Whereabouts and To Scale (object sizes).

The puzzles of Fiver, Minigrid, Fourfold, Inside Out, Deep Cut and Outline come from outside
sources: `tools/fetch.py` collects them into `data/<slug>/`, and each of those folders has a
`SOURCES.md` with the exact URLs, what is kept, and the terms to check before publishing.

Third-party material used:

| Used in | What | Source | Licence / terms |
| --- | --- | --- | --- |
| Fiver | Accepted-guess word list (part) | `/usr/share/dict/words` (Webster's Second International, 1934) | Public domain |
| Fiver | Accepted-guess word list (part): `data/fiver/hunspell_words.txt` | [Hugo0/wordle](https://github.com/Hugo0/wordle) English data, derived from Hunspell dictionaries ([wooorm/dictionaries](https://github.com/wooorm/dictionaries)) | Per-dictionary licences (English: MIT/BSD-style) |
| Fiver | Accepted-guess word list (part): `data/fiver/dwyl_words.txt` | [dwyl/english-words](https://github.com/dwyl/english-words) `words_alpha.txt` | Public domain (Unlicense) |
| Fiver | Accepted-guess word list (part): `data/fiver/enable_words.txt` | ENABLE word list (`enable1.txt`) | Public domain |
| Fiver | Daily answers | New York Times Wordle answers, via word.tips — see `data/fiver/SOURCES.md` | The publisher's terms |
| Minigrid | Clues and answers | New York Times Mini crossword, via word.tips — see `data/minigrid/SOURCES.md` | The publisher's terms |
| Fourfold | Puzzles | New York Times Connections, via word.tips — see `data/fourfold/SOURCES.md` | The publisher's terms |
| Inside Out | Puzzles | Bracket City, via word.tips, minutecryptic.org and ladypuzzle.pro — see `data/insideout/SOURCES.md` | The publisher's terms |
| Deep Cut | Prompts and scored answers | [Krillion](https://krilliongame.com/), used with the site owner's permission — see `data/deepcut/SOURCES.md` | Permission for this project only |
| Outline | Country outline images and country list | fvmstatic.s3.amazonaws.com map images; [omerahat/Worldle-Clone](https://github.com/omerahat/Worldle-Clone) country list — see `data/outline/SOURCES.md` | Check before publishing (no licence file upstream) |
| Outline | Country names and alternative names; bonus rounds: capitals, borders, official languages, currencies, areas | [mledoze/countries](https://github.com/mledoze/countries) | ODbL 1.0 |
| Outline | Bonus rounds: population and GDP per person | [World Bank Open Data](https://data.worldbank.org/), indicators `SP.POP.TOTL` and `NY.GDP.PCAP.CD` | CC BY 4.0 |
| Outline | Bonus rounds: city populations and where each capital is | [GeoNames](https://www.geonames.org/) `cities15000` | CC BY 4.0 |
| Outline | Bonus rounds: flags | [Flagpedia](https://flagpedia.net/) (flagcdn.com) | Public domain, as given by Flagpedia — see `data/outline/SOURCES.md` |
| Outline | Bonus rounds: maps | [Natural Earth](https://www.naturalearthdata.com/) | Public domain |
| Cargo | Trade data (year 2023) | [BACI](https://www.cepii.fr/CEPII/en/bdd_modele/bdd_modele_item.asp?id=37) 202601, HS22 — CEPII, Gaulier & Zignago (2010) | Etalab Open Licence 2.0 |
| Cargo | Country names and centre points | [mledoze/countries](https://github.com/mledoze/countries) | ODbL 1.0 |
| Whereabouts | World map outlines | [Natural Earth](https://www.naturalearthdata.com/) | Public domain |
| Whereabouts | 168 photographs | [Wikimedia Commons](https://commons.wikimedia.org/) contributors — each photo's author, licence and source link is shown in the game after every round and listed in `resources/whereabouts/credits.json` | CC BY-SA, CC BY, CC0 or public domain, per photo |
| Opcode | CPU emulator: `assets/vendor/unicorn/unicorn_x86.js` (x86-only build, unmodified) | [unicorn.js](https://github.com/AlexAltea/unicorn.js) 2.1.4 by Alexandro Sanchez Bach, a WebAssembly build of [Unicorn](https://github.com/unicorn-engine/unicorn) by Nguyen Anh Quynh, Dang Hoang Vu et al. Taken from the npm package `@alexaltea/unicorn-js@2.1.4` (`dist/unicorn_x86.js`) | GPL-2.0 — full text in `assets/vendor/unicorn/LICENSE`; source at the links |
| Opcode | Assembler: `assets/vendor/keystone/keystone_x86.js` and `keystone_x86.wasm` (x86-only build, unmodified) | [keystone.js](https://github.com/AlexAltea/keystone.js) 0.9.2 by Alexandro Sanchez Bach, a WebAssembly build of [Keystone](https://github.com/keystone-engine/keystone) by Nguyen Anh Quynh et al. Taken from the GitHub release `keystone_x86_0.9.2.zip` | GPL-2.0 — full text in `assets/vendor/keystone/LICENSE`; source at the links |
| Opcode | Cycle counts: `data/opcode/cycles.json` (distilled; the download itself is not in the repository) | [uops.info](https://uops.info/) `instructions.xml` dated 2026-03-29 — Andreas Abel and Jan Reineke, "uops.info: Characterizing Latency, Throughput, and Port Usage of Instructions on Intel Microarchitectures", ASPLOS 2019. Measurements for AMD Zen 4 | No licence is stated on the site; used with credit, shown in the game's help |

Each game that uses outside data also keeps a `data/<slug>/SOURCES.md` with the exact files,
URLs and attribution text (every game except To Scale).
