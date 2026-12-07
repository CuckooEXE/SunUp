# SunUp

Small daily puzzles served as a plain static site (GitHub Pages friendly).
A new puzzle for every game appears each day at **midnight EST** (00:00 UTC-5, fixed all year).

| Game | What you do |
| --- | --- |
| Fiver | Find the five-letter word in six tries |
| Minigrid | Solve a small crossword (usually 5×5 or 7×7; a grid can be any rectangle up to 10×10) |
| Fourfold | Sort sixteen words into four groups |
| Inside Out | Solve clues nested inside other clues |
| Outline | Name the country from its silhouette |
| Cargo | Name the country from its exports |
| Whereabouts | Pin a photo on the world map |
| Deep Cut | Answer seven prompts; rarer answers score higher |

One more game, **To Scale** (resize one object until it matches another), is built but switched
off: it has `hidden: true` in the `ALL_GAMES` list at the top of `assets/site.js`, which keeps it
off the landing page and the history page. Its code, puzzles and tests are all still here, and the
page still opens at `games/toscale/`. Delete the flag to list it again.

**Opcode** (reach a target machine state in the fewest bytes of x86) is being built and is hidden
the same way; it opens at `games/opcode/`. It is the one game with third-party code at run time:
the [Keystone](https://github.com/keystone-engine/keystone) assembler and the
[Unicorn](https://github.com/unicorn-engine/unicorn) emulator, as prebuilt WebAssembly files in
`assets/vendor/` (2.7 MB, GPL-2.0, loaded only by that page; see `CREDITS.md`). Its 400
puzzles come from `python3 data/opcode/generate.py`: each is a goal, a solution and a small Python
function that says what the result must be, and the script writes `data/opcode/puzzles.json` from
them (the first 19, written by hand, are in `handmade.json`; pars are in `pars.json`). The Python
build can only check their shape, so `python3 tools/test.py opcode` is what proves every solution
and its par in the real engine. A par is the setter's best program, not a proven minimum.
Cycles are charged per instruction from `data/opcode/cycles.json`, a table of latencies measured
on an AMD Zen 4 by [uops.info](https://uops.info/); `data/opcode/SOURCES.md` says how it is made.

## Running and deploying

There is **no build step** for the site. It is hand-written HTML, CSS and JavaScript with no
dependencies and no network calls other than to its own files.

- Local: `python3 tools/serve.py`, then open <http://localhost:8765/>.
  (Opening `index.html` from disk will not work because the games `fetch()` their puzzles.)
- GitHub Pages: push this folder and enable Pages for the branch root. `.nojekyll` is included.
  Every URL in the site is relative, so it works under `https://<user>.github.io/<repo>/`.

## Layout

```
index.html                  landing page (tiles)
history.html                results over time, reset/replay a day, backup export/import
assets/site.css, site.js    shared look + runtime (global `Sunup`)
assets/vendor/              third-party run-time files, unmodified, each with its LICENSE (Opcode's assembler and emulator)
games/<slug>/               one folder per game: index.html, game.js, game.css
resources/<slug>/<n>.json   one puzzle per day, generated, committed
resources/<slug>/meta.json  {"count": N}
resources/<slug>/...        other static files a game needs (word lists, SVGs, photos)
data/<slug>/                human-edited source content the puzzles are generated from (not for imported games)
tools/build.py              regenerates resources/ from data/ (Python 3.9+, stdlib only)
tools/builders/<slug>.py    one builder per game
tools/serve.py              local static server for testing
tools/jscheck.sh            JavaScript syntax check without Node (uses macOS's built-in engine)
tools/make_icons.py         redraws assets/favicon.svg, favicon.png and apple-touch-icon.png (the sunrise mark)
tools/test.py               runs the browser tests and reports in the terminal
tests/index.html            the test page: harness.js plus site.test.js and one <slug>.test.js per game
```

## How the daily puzzle is chosen

`assets/site.js` computes a day number from the visitor's clock:

```
day = floor((now - 2026-01-01T05:00:00Z) / 24h)        # 05:00 UTC = 00:00 EST
```

and fetches `resources/<slug>/<day mod count>.json`. When a game runs out of puzzles it wraps
around. Add `?day=N` to any game URL to play a specific day.

Progress, results and streaks live in the browser's `localStorage` under `sunup:*` keys
(`sunup:<slug>:done:<day>` is the result for one day). The site asks the browser to keep that storage
(`navigator.storage.persist()`), `history.html` shows every result over time with links back to each
puzzle, and it can export/import everything as a JSON backup.

## Regenerating puzzles

Edit the content in `data/<slug>/`, then:

```
python3 tools/build.py          # every game that is built from data/
python3 tools/build.py cargo    # one game
```

Commit the changed files under `resources/`.

**Imported games.** The puzzles for Fiver, Minigrid, Fourfold, Inside Out, Outline and Deep Cut are
not built from `data/`. They come from an outside puzzle corpus that is converted to these file shapes
and copied into `resources/<slug>/` as finished files. These games are in `IMPORTED` in
`tools/build.py`, and the build skips them. `python3 tools/build.py --imported fiver` still rebuilds
one from `data/`, but that replaces the imported puzzles with the older ones in `data/`.

The build only writes files whose content changed, so a rebuild with no content edits touches nothing.
(That matters if the folder lives somewhere synced, such as an iCloud Desktop: rewriting identical files
makes the sync client create "name 2.json" conflict copies.)

Content that came from outside (country shapes, trade data, photos) was distilled once into `data/` by the
one-off scripts kept beside it (`data/cargo/distill.py`, `data/whereabouts/fetch_photos.py`, ...). Those
need a network connection and are not part of the build; the build itself runs fully offline.

## Testing

The tests are plain JavaScript that runs in a browser: no Node, no packages, nothing to install.
`tests/index.html` loads `tests/harness.js` and the suites (`tests/site.test.js` for the landing
page, day logic, history, reset/replay and backup; `tests/<slug>.test.js` for each game). Every
test plays a real page of the site inside an iframe: right answers, wrong answers, losing, sharing,
reloading mid-game, statistics.

```
python3 tools/test.py                  # every suite, in your default browser; results in the terminal
python3 tools/test.py fiver site       # only these suites
python3 tools/test.py --grep share     # only tests whose name contains "share"
python3 tools/test.py --browser Safari # a particular browser
python3 tools/test.py --browser none   # only serve: open the printed address yourself
```

`tools/test.py` serves the site on port 8799, opens `tests/?report=1`, prints each test as it
finishes and exits 0 when all pass (1 on failures, 2 if the browser never reported). Keep the
browser window visible while it runs: browsers slow timers down in background tabs. You can also
open <http://localhost:8765/tests/> next to a running `tools/serve.py` and watch; add
`?only=fiver` or `?grep=share` to narrow it down. Saved results in that browser are backed up
before a run and put back afterwards.

Writing a test (the comment at the top of `tests/harness.js` and the code below it are the API):

```js
T.suite('fiver', function () {
  T.test('the same word cannot be guessed twice', async function (t) {
    var answer = (await t.puzzle('fiver', 5)).answer;          // the data the game will load
    var page = await t.open('games/fiver/?day=5', { wait: '.fiver-key' });
    page.type('water'); page.key('Enter');                     // keys, clicks, drags, form input, uploads
    await page.waitFor(function () { return page.$$('.fiver-tile.miss, .fiver-tile.near, .fiver-tile.good').length === 5; });
    page.type('water'); page.key('Enter');
    await page.waitToast(/Already guessed/);
    t.eq(t.store.get('fiver:state:5').guesses, ['water']);     // the site's localStorage, without the prefix
  });
});
```

Each test starts from empty storage with the first-visit help already dismissed. Tests read the
day's puzzle file to know the answers, so they keep passing whatever the date is; they use archive
days (`?day=N`) except where they check statistics, which only today's puzzle changes. `page.shared`
collects what the page copied or shared and `page.downloads` what it tried to save, so those can be
checked too. A new suite needs one more `<script>` line in `tests/index.html`.

## Conventions for a game

Page skeleton (`games/<slug>/index.html`):

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Game · SunUp</title>
<link rel="icon" type="image/png" sizes="64x64" href="../../assets/favicon.png">
<link rel="icon" type="image/svg+xml" href="../../assets/favicon.svg">
<link rel="apple-touch-icon" href="../../assets/apple-touch-icon.png">
<link rel="stylesheet" href="../../assets/site.css">
<link rel="stylesheet" href="game.css">
</head>
<body>
<main id="game"></main>
<script src="../../assets/site.js"></script>
<script src="game.js"></script>
</body>
</html>
```

`game.js` is a classic script wrapped in an IIFE. The usual flow:

```js
Sunup.shell({ slug: 'fiver', help: '<p>…</p>' });        // header bar, accent colour, help + stats dialogs
Sunup.loadDaily('fiver').then(function (d) {            // d = { day, number, index, date, puzzle, meta }
  var saved = Sunup.state('fiver', d.day);              // .get(fallback) / .set(obj) — in-progress state
  var done = Sunup.result('fiver', d.day);              // null until finished; restore the finished view if set
  // … play …
  Sunup.finish('fiver', d.day, { won: true, score: '4/6', summary: '4/6' });   // once; updates streaks + landing tile
  Sunup.endCard({ heading: 'Solved!', body: '<p>…</p>', shareText: 'Fiver #12 4/6\n…' });
}).catch(function (e) { Sunup.fail(document.getElementById('game'), e); });
```

Other helpers: `Sunup.h(tag, attrs, ...children)`, `Sunup.esc`, `Sunup.toast`, `Sunup.modal`, `Sunup.share`,
`Sunup.url(path)` / `Sunup.fetchJSON(path)` / `Sunup.fetchText(path)` (paths relative to the site root),
`Sunup.rng(seed)`, `Sunup.shuffle(arr, rand)`, `Sunup.reset(slug, day)` (forget a day so it can be
replayed; the history page uses it). Read `assets/site.js`; it is short.

Rules:

- Plain ES2017-ish JavaScript, no modules, no frameworks, no CDN links, no web fonts, no build.
- Only relative URLs. Fetch resources through `Sunup.url()` / `Sunup.fetchJSON()`.
- Colours come from the tokens in `assets/site.css` (`--accent`, `--good`, `--near`, `--miss`, `--surface`, …)
  so light and dark themes both work. Class names in `game.css` are prefixed with the game's slug or
  scoped under `#game`; the `su-` prefix belongs to the shared shell.
- Works at 360px wide, with touch, and with a keyboard.
- A finished day stays finished: reloading shows the result, not a fresh puzzle.
- Builders are deterministic (`random.Random(<fixed seed>)`), stdlib only, and return a list of puzzles.

See `CREDITS.md` for third-party code and data.
