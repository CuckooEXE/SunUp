# Credits and licences

The site code (HTML, CSS, JavaScript, Python tooling) and the puzzle content written for it
(answer pools, crossword grids and clues, grouping puzzles, prompts, object sizes) are original to
this project.

Third-party material used:

| Used in | What | Source | Licence / terms |
| --- | --- | --- | --- |
| Fiver | Accepted-guess word list (part) | `/usr/share/dict/words` (Webster's Second International, 1934) | Public domain |
| Fiver | Accepted-guess word list (part): `data/fiver/hunspell_words.txt` | [Hugo0/wordle](https://github.com/Hugo0/wordle) English data, derived from Hunspell dictionaries ([wooorm/dictionaries](https://github.com/wooorm/dictionaries)) | Per-dictionary licences (English: MIT/BSD-style) |
| Fiver | Accepted-guess word list (part): `data/fiver/dwyl_words.txt` | [dwyl/english-words](https://github.com/dwyl/english-words) `words_alpha.txt` | Public domain (Unlicense) |
| Fiver | Accepted-guess word list (part): `data/fiver/enable_words.txt` | ENABLE word list (`enable1.txt`) | Public domain |
| Outline | Country silhouettes | [djaiss/mapsicon](https://github.com/djaiss/mapsicon) | Free to use with attribution; not for resale |
| Outline | Country names and centre points | [mledoze/countries](https://github.com/mledoze/countries) | ODbL 1.0 |
| Cargo | Trade data (year 2023) | [BACI](https://www.cepii.fr/CEPII/en/bdd_modele/bdd_modele_item.asp?id=37) 202601, HS22 — CEPII, Gaulier & Zignago (2010) | Etalab Open Licence 2.0 |
| Cargo | Country names and centre points | [mledoze/countries](https://github.com/mledoze/countries) | ODbL 1.0 |
| Whereabouts | World map outlines | [Natural Earth](https://www.naturalearthdata.com/) | Public domain |
| Whereabouts | 168 photographs | [Wikimedia Commons](https://commons.wikimedia.org/) contributors — each photo's author, licence and source link is shown in the game after every round and listed in `resources/whereabouts/credits.json` | CC BY-SA, CC BY, CC0 or public domain, per photo |
| Opcode | CPU emulator: `assets/vendor/unicorn/unicorn_x86.js` (x86-only build, unmodified) | [unicorn.js](https://github.com/AlexAltea/unicorn.js) 2.1.4 by Alexandro Sanchez Bach, a WebAssembly build of [Unicorn](https://github.com/unicorn-engine/unicorn) by Nguyen Anh Quynh, Dang Hoang Vu et al. Taken from the npm package `@alexaltea/unicorn-js@2.1.4` (`dist/unicorn_x86.js`) | GPL-2.0 — full text in `assets/vendor/unicorn/LICENSE`; source at the links |
| Opcode | Assembler: `assets/vendor/keystone/keystone_x86.js` and `keystone_x86.wasm` (x86-only build, unmodified) | [keystone.js](https://github.com/AlexAltea/keystone.js) 0.9.2 by Alexandro Sanchez Bach, a WebAssembly build of [Keystone](https://github.com/keystone-engine/keystone) by Nguyen Anh Quynh et al. Taken from the GitHub release `keystone_x86_0.9.2.zip` | GPL-2.0 — full text in `assets/vendor/keystone/LICENSE`; source at the links |
| Opcode | Cycle counts: `data/opcode/cycles.json` (distilled; the download itself is not in the repository) | [uops.info](https://uops.info/) `instructions.xml` dated 2026-03-29 — Andreas Abel and Jan Reineke, "uops.info: Characterizing Latency, Throughput, and Port Usage of Instructions on Intel Microarchitectures", ASPLOS 2019. Measurements for AMD Zen 4 | No licence is stated on the site; used with credit, shown in the game's help |

Each game that uses outside data also keeps a `data/<slug>/SOURCES.md` with the exact files,
URLs and attribution text (Outline, Cargo, Whereabouts, Opcode).
