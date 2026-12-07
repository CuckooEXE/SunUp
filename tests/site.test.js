/* Site-wide behaviour: landing page, day logic, saved results, history, reset/replay, backup. */
T.suite('site', function () {
  'use strict';

  var SLUGS = ['fiver', 'minigrid', 'fourfold', 'insideout', 'outline', 'cargo', 'whereabouts', 'deepcut', 'toscale', 'opcode'];
  // Games marked `hidden: true` in assets/site.js keep their page but are not listed anywhere.
  var HIDDEN = Sunup.ALL_GAMES.filter(function (g) { return g.hidden; }).map(function (g) { return g.slug; });
  var LISTED = SLUGS.filter(function (s) { return HIDDEN.indexOf(s) < 0; });
  function done(t, slug, day, won, summary) {
    t.store.set(slug + ':done:' + day, { won: won, score: summary, summary: summary, at: Date.now() });
  }
  function chip(page, day, slug) { return page.$('.day[data-day="' + day + '"] .chip[data-game="' + slug + '"]'); }
  function dayRows(page) { return page.$$('.day').map(function (d) { return Number(d.getAttribute('data-day')); }); }

  /* ----- landing page ----- */

  T.test('landing page lists every listed game with name, credit, link and puzzle number', async function (t) {
    var page = await t.open('index.html', { wait: function () { return /Play #/.test(page_status(0)); } });
    function page_status(i) { var el = t.page.$$('.tile .status')[i]; return el ? el.textContent : ''; }
    var tiles = page.$$('.tile');
    t.eq(t.allGames().map(function (g) { return g.slug; }), SLUGS, 'the registry still knows every game');
    t.eq(tiles.length, LISTED.length);
    t.eq(tiles.map(function (a) { return a.getAttribute('href'); }), LISTED.map(function (s) { return 'games/' + s + '/'; }));
    t.eq(page.texts('.tile h2'), t.games().map(function (g) { return g.name; }));
    // Opcode is our own design, so its tile carries no credit line.
    t.eq(page.texts('.tile .credit'), t.games().filter(function (g) { return g.inspiredBy; }).map(function (g) { return 'Inspired by ' + g.inspiredBy; }));
    await page.waitFor(function () { return page.texts('.tile .status').every(function (s) { return /^Play #\d+ →$/.test(s); }); }, 5000, 'every tile to be playable');
    t.eq(page.texts('.tile .status')[0], 'Play #' + (t.realDay() + 1) + ' →');
    t.eq(page.$$('.tile.soon').length, 0, 'no game is marked "coming soon"');
    t.eq(page.text('.hero h1'), 'SunUp');
    t.ok(page.visible('.hero .su-sun'), 'the sunrise mark is shown');
  });

  T.test('landing page shows what is finished and what is in progress today', async function (t) {
    var today = t.realDay();
    done(t, 'fiver', today, true, '3/6');
    t.store.set('outline:state:' + today, { guesses: ['FR'] });
    done(t, 'cargo', today - 1, true, '2/6');            // yesterday's result must not show as today's
    var page = await t.open('index.html');
    await page.waitFor(function () { return page.texts('.tile .status').every(function (s) { return s.trim(); }); });
    var status = {};
    page.$$('.tile').forEach(function (a) { status[a.getAttribute('href').split('/')[1]] = a.querySelector('.status').textContent; });
    t.eq(status.fiver, '✓ 3/6');
    t.eq(status.outline, 'In progress →');
    t.match(status.cargo, /^Play #/);
  });

  T.test('a tile opens its game, and the SunUp mark leads back', async function (t) {
    var page = await t.open('index.html', { wait: '.tile' });
    await page.follow(page.$$('.tile')[0]);
    await page.waitFor('.su-bar');
    t.eq(page.path(), 'games/fiver/');
    await page.follow('.su-home');
    t.eq(page.path(), 'index.html');
    await page.follow(page.byText('Your results history'));
    t.eq(page.path(), 'history.html');
    await page.follow('a.back');
    t.eq(page.path(), 'index.html');
  });

  T.test('countdown to the next puzzle is a ticking clock', async function (t) {
    var page = await t.open('index.html', { wait: '.su-countdown b' });
    var first = page.text('.su-countdown b');
    t.match(first, /^\d\d:\d\d:\d\d$/);
    await page.waitFor(function () { return page.text('.su-countdown b') !== first; }, 3000, 'the clock to tick');
  });

  /* ----- day logic and saved results ----- */

  T.test('puzzle day rolls over at midnight Eastern (UTC-5)', async function (t) {
    var page = await t.open('index.html'), S = page.win.Sunup;
    t.eq(S.realDay(Date.UTC(2026, 0, 1, 5, 0, 0)), 0, 'Jan 1 2026, 00:00 EST');
    t.eq(S.realDay(Date.UTC(2026, 0, 1, 4, 59, 59)), -1, 'one second earlier');
    t.eq(S.realDay(Date.UTC(2026, 0, 2, 4, 59, 59)), 0, '23:59:59 EST the same day');
    t.eq(S.realDay(Date.UTC(2026, 0, 2, 5, 0, 0)), 1);
    t.eq(S.realDay(Date.UTC(2026, 11, 7, 4, 59, 0)), 339, 'late evening Dec 6 2026, Eastern');
    t.eq(S.dateLabel(339), 'Dec 6, 2026');
    t.eq(S.today(), S.realDay());
    t.eq(S.isArchive(), false);
    var ms = S.msUntilNext();
    t.ok(ms > 0 && ms <= 86400000, 'time to the next puzzle is within a day');
    t.eq(S.clock(3723000), '01:02:03');
  });

  T.test('?day=N opens an archive day', async function (t) {
    var page = await t.open('games/fiver/?day=7', { wait: '.su-bar' }), S = page.win.Sunup;
    t.eq(S.today(), 7);
    t.eq(S.isArchive(), true);
    t.match(page.text('.su-sub'), /#8 · Jan 8, 2026 · archive/);
    page = await t.open('games/fiver/?day=abc', { wait: '.su-bar' });
    t.eq(page.win.Sunup.today(), t.realDay(), 'a bad day number falls back to today');
  });

  T.test('on a phone the header stays one line high and shows the whole day label', async function (t) {
    // A two-line header pushes games that size themselves to the screen (the Minigrid keyboard) off the bottom.
    var heights = {};
    for (var day of [0, 1349]) {               // "#1 · Jan 1, 2026 · archive" and "#1350 · Sep 11, 2029 · archive"
      var page = await t.open('games/minigrid/?day=' + day, { wait: '.mg-cell' });
      var frame = page.win.frameElement;
      for (var w of [320, 375]) {
        t.viewport(w + frame.offsetWidth - frame.clientWidth, 640 + frame.offsetHeight - frame.clientHeight);
        var at = w + ' px, day ' + day + ': ', sub = page.$('.su-sub'), bar = page.$('.su-bar').getBoundingClientRect();
        var lineH = parseFloat(page.win.getComputedStyle(sub).lineHeight) || 16;
        t.ok(sub.getBoundingClientRect().height < lineH * 1.5, at + 'the day label is one line (' + sub.getBoundingClientRect().height + ' px high)');
        t.ok(sub.scrollWidth <= sub.clientWidth + 0.5, at + 'the day label is not cut off (' + sub.scrollWidth + ' > ' + sub.clientWidth + ')');
        t.ok(bar.right <= page.doc.documentElement.clientWidth + 0.5, at + 'the header is on screen');
        if (heights[w] === undefined) heights[w] = bar.height;
        t.ok(Math.abs(bar.height - heights[w]) < 0.5, at + 'the header is ' + bar.height + ' px high, the same as for day 0 (' + heights[w] + ')');
      }
    }
  });

  T.test('finish() records once; only today counts towards statistics', async function (t) {
    var page = await t.open('index.html'), S = page.win.Sunup, today = S.realDay();
    S.finish('fiver', 12, { won: true, score: 2, summary: '2/6' });
    t.eq(S.result('fiver', 12).summary, '2/6');
    t.eq(S.stats('fiver').played, 0, 'an archive day leaves the totals alone');
    S.finish('fiver', today, { won: true, score: 4, summary: '4/6' });
    S.finish('fiver', today, { won: false, score: 'X', summary: 'X/6' });     // ignored: already recorded
    t.eq(S.result('fiver', today).summary, '4/6');
    t.eq(S.stats('fiver'), { played: 1, won: 1, streak: 1, best: 1, lastWonDay: today });
    t.eq(S.history('fiver').map(function (r) { return r.day; }), [today, 12], 'history is newest first');
    S.state('fiver', 20).set({ guesses: ['water'] });
    t.eq(S.inProgress('fiver'), [20]);
  });

  T.test('reset() forgets a day and takes today back out of the totals', async function (t) {
    var page = await t.open('index.html'), S = page.win.Sunup, today = S.realDay();
    t.store.set('fiver:stats', { played: 3, won: 3, streak: 3, best: 3, lastWonDay: today - 1 });
    S.state('fiver', today).set({ guesses: ['water'] });
    S.finish('fiver', today, { won: true, score: 1, summary: '1/6' });
    t.eq(S.stats('fiver').streak, 4);
    t.eq(S.reset('fiver', today), true);
    t.eq(S.result('fiver', today), null);
    t.eq(S.state('fiver', today).get(), null);
    var st = S.stats('fiver');
    t.eq([st.played, st.won, st.streak, st.lastWonDay], [3, 3, 3, today - 1]);
    S.finish('fiver', 9, { won: true, score: 1, summary: '1/6' });
    S.reset('fiver', 9);
    t.eq(S.stats('fiver').played, 3, 'resetting an archive day does not touch the totals');
    t.eq(S.reset('fiver', 9), false, 'nothing left to reset');
  });

  T.test('share copies to the clipboard, with a fallback when there is none', async function (t) {
    var page = await t.open('index.html'), W = page.win;
    W.Sunup.share('Fiver #1 3/6');
    await page.waitToast(/Copied to clipboard/);
    t.eq(page.shared, ['Fiver #1 3/6']);
    // No clipboard API: the text goes through a temporary textarea and document.execCommand('copy').
    Object.defineProperty(W.navigator, 'clipboard', { configurable: true, value: undefined });
    var copied = [];
    W.document.execCommand = function (cmd) { copied.push(cmd + ':' + W.document.activeElement.value); return true; };
    W.Sunup.share('second');
    t.eq(copied, ['copy:second']);
    t.eq(page.$$('textarea').length, 0, 'the temporary textarea is removed');
  });

  /* ----- every game: data present, page loads ----- */

  SLUGS.forEach(function (slug) {
    T.test(slug + ': puzzle data is in place and the page loads', async function (t) {
      var meta = await t.json('resources/' + slug + '/meta.json');
      var least = 100;
      t.ok(meta.count >= least, 'at least ' + least + ' days of puzzles (has ' + meta.count + ')');
      await t.json('resources/' + slug + '/0.json');
      await t.json('resources/' + slug + '/' + (meta.count - 1) + '.json');
      await t.puzzle(slug, t.realDay());
      var name = t.allGames().filter(function (g) { return g.slug === slug; })[0].name;
      var page = await t.open('games/' + slug + '/?day=0', { wait: '.su-bar' });
      await page.waitFor(function () { return page.$('#game').children.length > 0; }, 8000, 'the game to draw itself');
      t.eq(page.text('.su-title h1'), name);
      t.eq(page.win.document.title, name + ' · SunUp');
      t.ok(!page.has('.su-error'), 'no load error');
      t.match(page.text('.su-sub'), /^#1 · Jan 1, 2026 · archive$/);
      // The day wraps round once the puzzles run out.
      page = await t.open('games/' + slug + '/?day=' + (meta.count * 3), { wait: '.su-bar' });
      await page.waitFor(function () { return page.$('#game').children.length > 0; }, 8000);
      t.ok(!page.has('.su-error'), 'a day past the end of the list still loads');
    });
  });

  /* ----- hidden games ----- */

  HIDDEN.forEach(function (slug) {
    T.test(slug + ': hidden, so not listed on the landing page or in history, but results are kept', async function (t) {
      done(t, slug, 40, true, 'kept');
      done(t, 'fiver', 40, true, '3/6');
      var page = await t.open('index.html', { wait: '.tile' });
      t.ok(!page.has('.tile[href="games/' + slug + '/"]'), 'no tile on the landing page');
      page = await t.open('history.html', { wait: '.day' });
      t.ok(chip(page, 40, 'fiver'), 'listed games still show');
      t.ok(!page.has('.day[data-day="40"] .chip[data-game="' + slug + '"]'), 'no chip in history');
      t.eq(page.$$('.total').length, LISTED.length);
      t.eq(t.store.get(slug + ':done:40').summary, 'kept', 'the saved result is untouched');
    });
  });

  /* ----- history ----- */

  T.test('history: empty until something is played', async function (t) {
    t.store.clear();
    var page = await t.open('history.html', { wait: '.total' });
    t.includes(page.text('#days'), 'Nothing here yet');
    t.eq(page.$$('.total').length, LISTED.length);
    t.ok(page.texts('.total span').every(function (s) { return s === 'Not played yet'; }));
    t.ok(page.$('#more').hidden);
  });

  T.test('history: days newest first, with results, totals and links', async function (t) {
    var today = t.realDay();
    done(t, 'fiver', today, true, '3/6');
    done(t, 'fiver', today - 1, false, 'X/6');
    done(t, 'whereabouts', today - 1, false, '4,561 pts');
    done(t, 'minigrid', 40, true, '0:28');
    t.store.set('fiver:stats', { played: 2, won: 1, streak: 1, best: 1, lastWonDay: today });
    t.store.set('fourfold:state:40', { picked: [] });
    var page = await t.open('history.html', { wait: '.day' });
    t.eq(dayRows(page), [today, today - 1, 40]);
    t.match(page.text('.day[data-day="' + today + '"] h2'), /^Today · /);
    t.includes(page.text('.day[data-day="40"] h2'), 'Feb 10, 2026');
    t.includes(page.text('.day[data-day="40"] h2'), '#41 · 1 of ' + LISTED.length + ' played');
    t.eq(chip(page, today, 'fiver').className, 'chip won');
    t.eq(chip(page, today - 1, 'fiver').className, 'chip lost');
    t.eq(chip(page, today - 1, 'whereabouts').querySelector('b').textContent, '4,561 pts');
    t.eq(chip(page, 40, 'fourfold').className, 'chip going');
    t.eq(chip(page, 40, 'fourfold').querySelector('b').textContent, 'In progress');
    t.eq(chip(page, 40, 'outline').className, 'chip open');
    t.eq(chip(page, today, 'fiver').querySelector('a').getAttribute('href'), 'games/fiver/');
    t.eq(chip(page, 40, 'minigrid').querySelector('a').getAttribute('href'), 'games/minigrid/?day=40');
    t.ok(chip(page, 40, 'minigrid').querySelector('.replay'), 'played games get a replay button');
    t.ok(!chip(page, 40, 'outline').querySelector('.replay'), 'unplayed games do not');
    t.eq(page.texts('.total span')[0], '1 of 2 won · streak 1 (best 1)');
    // Results must fit their chips at phone width.
    page.$$('.chip b').forEach(function (b) {
      var c = b.closest('.chip').getBoundingClientRect(), r = b.getBoundingClientRect();
      t.ok(r.right <= c.right + 0.5 && r.left >= c.left, 'result "' + b.textContent + '" stays inside its chip');
    });
    await page.follow(chip(page, 40, 'minigrid').querySelector('a'));
    t.eq(page.path(), 'games/minigrid/?day=40');
  });

  T.test('history: older days are behind "Show older days"', async function (t) {
    for (var d = 0; d < 34; d++) done(t, 'fiver', 100 + d, d % 2 === 0, '4/6');
    var page = await t.open('history.html', { wait: '.day' });
    t.eq(page.$$('.day').length, 30);
    t.ok(!page.$('#more').hidden);
    page.click('#more');
    t.eq(page.$$('.day').length, 35, '34 played days plus today');
    t.ok(page.$('#more').hidden);
  });

  T.test('history: ↺ asks first, then wipes that game and starts it again', async function (t) {
    done(t, 'fiver', 40, true, '2/6');
    t.store.set('fiver:state:40', { guesses: ['water', 'cyber'] });
    done(t, 'outline', 40, true, '1/6');
    var page = await t.open('history.html', { wait: '.day' });
    chip(page, 40, 'fiver').querySelector('.replay').click();
    t.eq(page.modalTitle(), 'Replay Fiver?');
    t.includes(page.text('.su-modal'), 'Feb 10, 2026');
    page.clickText('Cancel', '.su-modal');
    t.ok(!page.modal());
    t.ok(t.store.get('fiver:done:40'), 'Cancel keeps the result');
    chip(page, 40, 'fiver').querySelector('.replay').click();
    var next = page.navigated();
    page.clickText('Reset and replay', '.su-modal');
    await next;
    t.eq(page.path(), 'games/fiver/?day=40');
    await page.waitFor('.fiver-key');
    t.eq(t.store.get('fiver:done:40'), null);
    t.eq(t.store.get('fiver:state:40'), null);
    t.eq(page.$$('.fiver-tile.good, .fiver-tile.near, .fiver-tile.miss').length, 0, 'the board is empty again');
    t.ok(t.store.get('outline:done:40'), 'other games that day are untouched');
  });

  T.test('history: "Reset day" wipes every game of that day and keeps it listed', async function (t) {
    var today = t.realDay();
    done(t, 'fiver', today, true, '3/6');
    t.store.set('fiver:stats', { played: 1, won: 1, streak: 1, best: 1, lastWonDay: today });
    t.store.set('cargo:state:' + today, { guesses: [] });
    done(t, 'outline', 40, true, '1/6');
    var page = await t.open('history.html', { wait: '.day' });
    page.click('.day[data-day="' + today + '"] .reset-day');
    t.match(page.modalTitle(), /^Reset /);
    page.clickText('Reset day', '.su-modal');
    await page.waitToast(/Reset 2 games/);
    t.eq(t.store.keys().filter(function (k) { return new RegExp(':' + today + '$').test(k); }), []);
    t.eq(t.store.get('fiver:stats').played, 0, "today's result came back out of the totals");
    t.eq(t.store.get('fiver:stats').streak, 0);
    t.ok(t.store.get('outline:done:40'), 'other days are untouched');
    t.ok(!page.has('.day[data-day="' + today + '"] .reset-day'), 'nothing left to reset on that day');
    t.eq(chip(page, today, 'fiver').className, 'chip open');
    t.eq(page.texts('.total span')[0], 'Not played yet');
  });

  T.test('history: any day can be put on the list and played', async function (t) {
    var page = await t.open('history.html', { wait: '.total' });
    t.eq(page.$('#pick-date').min, '2026-01-01');
    page.fill('#pick-date', '2026-02-14');
    page.submit('#pick');
    await page.waitFor('.day[data-day="44"]');
    t.includes(page.text('.day[data-day="44"] h2'), 'Feb 14, 2026');
    t.eq(chip(page, 44, 'cargo').querySelector('a').getAttribute('href'), 'games/cargo/?day=44');
    page.fill('#pick-date', '2025-12-25');
    page.$('#pick').dispatchEvent(new page.win.Event('submit', { bubbles: true, cancelable: true }));   // skip the browser's own min/max check
    await page.waitToast(/Pick a day between/);
    t.ok(!page.has('.day[data-day="-7"]'));
  });

  /* ----- backup ----- */

  T.test('backup: export downloads everything, import restores it in a clean browser', async function (t) {
    var today = t.realDay();
    done(t, 'fiver', today, true, '3/6');
    done(t, 'deepcut', 40, false, '194/700');
    t.store.set('fiver:stats', { played: 9, won: 7, streak: 2, best: 5, lastWonDay: today });
    t.store.set('toscale:state:41', { done: [], live: null });
    var before = {};
    t.store.keys().forEach(function (k) { before[k] = t.store.raw(k); });

    var page = await t.open('history.html', { wait: '.day' });
    page.click('#export');
    await page.waitFor(function () { return page.downloads.length && page.downloads[0].text; }, 3000, 'the backup file');
    t.match(page.downloads[0].name, /^sunup-backup-\d{4}-\d\d-\d\d\.json$/);
    var file = JSON.parse(page.downloads[0].text);
    t.eq([file.app, file.version], ['sunup', 1]);
    t.match(file.exported, /^\d{4}-\d\d-\d\dT/);
    t.eq(file.data, before, 'the file holds every saved entry');

    t.store.clear();                                             // "another browser"
    await page.reload();
    await page.waitFor('.total');
    t.includes(page.text('#days'), 'Nothing here yet');
    page.upload('#file', 'backup.json', page.downloads.length ? JSON.stringify(file) : '');
    await page.waitToast(new RegExp('Imported ' + Object.keys(before).length + ' entries'));
    var after = {};
    t.store.keys().forEach(function (k) { after[k] = t.store.raw(k); });
    t.eq(after, before);
    t.eq(chip(page, 40, 'deepcut').querySelector('b').textContent, '194/700', 'the page shows the imported results straight away');
    t.eq(page.texts('.total span')[0], '1 of 1 won · streak 2 (best 5)');
  });

  T.test('backup: import never overwrites what is already here, and rejects other files', async function (t) {
    done(t, 'fiver', 40, true, '2/6');
    var page = await t.open('history.html', { wait: '.day' });
    var backup = { app: 'sunup', version: 1, exported: new Date().toISOString(), data: {
      'fiver:done:40': JSON.stringify({ won: false, score: 'X/6', summary: 'X/6', at: 1 }),
      'fiver:done:41': JSON.stringify({ won: true, score: '5/6', summary: '5/6', at: 2 }),
      'bogus': 42
    } };
    page.upload('#file', 'backup.json', JSON.stringify(backup));
    await page.waitToast(/Imported 1 entries/);
    t.eq(t.store.get('fiver:done:40').summary, '2/6', 'the existing result wins');
    t.eq(t.store.get('fiver:done:41').summary, '5/6');
    t.eq(t.store.get('bogus'), null, 'entries that are not text are skipped');
    page.upload('#file', 'backup.json', JSON.stringify(backup));
    await page.waitToast(/Nothing new in that backup/);
    page.upload('#file', 'notes.json', JSON.stringify({ hello: 'world' }));
    await page.waitToast(/not a SunUp backup/);
    page.upload('#file', 'broken.json', '{ not json');
    await page.waitFor(function () { return page.toasts().filter(function (s) { return /not a SunUp backup/.test(s); }).length >= 1; });
    t.eq(t.store.keys('fiver:done:'), ['fiver:done:40', 'fiver:done:41']);
  });
});
