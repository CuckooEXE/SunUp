/* Fourfold: sort sixteen words into four hidden groups of four. */
T.suite('fourfold', function () {
  'use strict';
  var DAY = 7;                       // an archive day: results are recorded but leave the streak alone
  var KEY = 'fourfold:state:' + DAY, DONE = 'fourfold:done:' + DAY;
  var SQUARES = ['🟩', '🟨', '🟥', '🟪'];          // one per difficulty level, easiest first
  var LOCK = 6000;                   // generous wait for a group to hop, slide up and turn into its bar

  /* ---------- the puzzle, read independently of the game ---------- */

  function group(P, level) { return P.groups.filter(function (g) { return g.level === level; })[0]; }
  function allWords(P) { return P.groups.reduce(function (out, g) { return out.concat(g.words); }, []); }
  function levelOf(P, word) { return P.groups.filter(function (g) { return g.words.indexOf(word) >= 0; })[0].level; }
  function row(P, words) { return words.map(function (w) { return SQUARES[levelOf(P, w)]; }).join(''); }
  function sorted(list) { return list.slice().sort(); }
  // Four different wrong picks from three unsolved groups: two-and-two, one away, two-and-two, one away.
  function mixes(a, b, c) {
    return [
      [a.words[0], a.words[1], b.words[0], b.words[1]],
      [a.words[0], a.words[1], a.words[2], b.words[0]],
      [b.words[0], b.words[1], c.words[0], c.words[1]],
      [c.words[0], c.words[1], c.words[2], a.words[3]]
    ];
  }

  /* ---------- reading and driving the page ---------- */

  function tiles(page) { return page.$$('.ff-tile'); }
  function wordOf(el) { return el.getAttribute('data-word'); }
  function board(page) { return tiles(page).map(wordOf); }                       // words on the board, in order
  function tile(page, word) {
    var hit = tiles(page).filter(function (el) { return wordOf(el) === word; })[0];
    if (!hit) throw new Error('no tile for ' + word);
    return hit;
  }
  function picked(page) { return page.$$('.ff-tile[aria-pressed="true"]').map(wordOf); }
  function button(page, label) { return page.byText(label, '.ff-controls'); }
  function pick(page, words) { words.forEach(function (w) { tile(page, w).click(); }); }
  function left(page) { return page.$$('.ff-pip:not(.ff-used)').length; }        // mistakes left
  function bars(page) {
    return page.$$('.ff-bar').map(function (li) {
      return { level: Number(li.getAttribute('data-level')), title: li.querySelector('.ff-bar-title').textContent,
        words: li.querySelector('.ff-bar-words').textContent };
    });
  }
  function bar(g) { return { level: g.level, title: g.title, words: g.words.join(', ') }; }
  function toastCount(page, text) { return page.toasts().filter(function (s) { return s === text; }).length; }
  // Pick four words (dropping any earlier selection) and submit them.
  function guess(page, words) {
    if (picked(page).length) button(page, 'Deselect all').click();
    pick(page, words);
    button(page, 'Submit').click();
  }
  // Submit a whole group and wait until its bar is in place and the board is free again (or the game is over).
  async function find(page, g) {
    var n = page.$$('.ff-bar').length;
    guess(page, g.words);
    await page.waitFor(function () {
      return page.$$('.ff-bar').length === n + 1 && (page.$('.ff-controls').hidden || !button(page, 'Shuffle').disabled);
    }, LOCK, 'the group "' + g.title + '" to lock in');
  }
  function trail(page) {            // the end card's picture of the guesses, e.g. ["0011", "2222"]
    return page.$$('.su-modal .ff-trail-row').map(function (r) {
      return Array.prototype.map.call(r.querySelectorAll('.ff-swatch'), function (sw) { return sw.getAttribute('data-level'); }).join('');
    });
  }

  // day: a number = that archive day, null = today's puzzle (no ?day), undefined = DAY
  async function start(t, day) {
    var d = day === undefined ? DAY : day === null ? t.realDay() : day;
    var P = await t.puzzle('fourfold', d);
    var page = await t.open('games/fourfold/' + (day === null ? '' : '?day=' + d), { wait: '.ff-status' });
    return { page: page, P: P, day: d };
  }
  async function reload(page) {
    await page.reload();
    await page.waitFor('.ff-status');
  }

  /* ---------- first visit, the board ---------- */

  T.test('first visit shows the help, with the "Inspired by" credit', async function (t) {
    t.store.del('fourfold:seenHelp');
    var page = await t.open('games/fourfold/?day=' + DAY, { wait: '.su-modal' });
    t.match(page.modalTitle(), /How to play Fourfold/);
    t.includes(page.text('.su-modal'), 'Inspired by NYT Connections.');
    t.includes(page.text('.su-modal'), 'four mistakes');
    t.includes(page.text('.su-modal'), 'One away');
    t.eq(page.texts('.su-modal .ff-key li'), ['Straightforward', 'Takes a second look', 'Tricky', 'Devious']);
    var shades = page.$$('.su-modal .ff-key .ff-swatch').map(function (sw) { return page.win.getComputedStyle(sw).backgroundColor; });
    t.eq(shades.filter(function (c, i) { return shades.indexOf(c) === i && c !== 'rgba(0, 0, 0, 0)'; }).length, 4, 'four different shades in the key');
    page.clickText('Got it');
    t.ok(!page.modal(), 'help closes');
    await reload(page);
    t.ok(!page.modal(), 'help is not shown a second time');
    page.clickText('How to play');
    t.match(page.modalTitle(), /How to play Fourfold/, 'the ? button reopens it');
  });

  T.test('deals the sixteen words, the same way for everyone, with four mistakes to spare', async function (t) {
    var s = await start(t), page = s.page, P = s.P;
    t.eq(page.text('.su-title h1'), 'Fourfold');
    t.match(page.text('.su-sub'), /^#8 · Jan 8, 2026 · archive$/);
    t.eq(page.text('.ff-lead'), 'Find four groups of four.');
    t.eq(tiles(page).length, 16);
    t.eq(sorted(board(page)), sorted(allWords(P)), 'exactly the words of the puzzle');
    t.eq(page.texts('.ff-tile'), board(page), 'each tile shows its word');
    t.eq(board(page), page.win.Sunup.shuffle(allWords(P), page.win.Sunup.rng(DAY)), 'in the order seeded by the day');
    t.notEq(board(page), allWords(P), 'which is not the order of the answer');
    t.eq(page.$$('.ff-bar').length, 0);
    t.eq(left(page), 4);
    t.eq(page.$('.ff-pips').getAttribute('aria-label'), '4 of 4 mistakes left');
    t.includes(page.text('.ff-status'), 'Mistakes left');
    t.eq(page.texts('.ff-controls button'), ['Shuffle', 'Deselect all', 'Submit']);
    t.eq(page.$$('.ff-controls button').map(function (b) { return b.disabled; }), [false, true, true], 'only Shuffle can be pressed yet');
    t.eq(picked(page), []);
    t.eq(t.store.get(KEY), null, 'nothing is saved before the first guess');
    var first = board(page);
    await reload(page);
    t.eq(board(page), first, 'a reload deals the same board');
  });

  /* ---------- picking, shuffling ---------- */

  T.test('tiles toggle, four at most; Submit needs exactly four; Deselect all clears', async function (t) {
    var s = await start(t), page = s.page, b = board(page);
    var submit = button(page, 'Submit'), clear = button(page, 'Deselect all');
    tile(page, b[0]).click();
    t.eq(picked(page), [b[0]]);
    t.eq([clear.disabled, submit.disabled], [false, true]);
    pick(page, [b[5], b[10]]);
    t.eq(picked(page), [b[0], b[5], b[10]]);
    t.ok(submit.disabled, 'three is not enough');
    tile(page, b[15]).click();
    t.ok(!submit.disabled, 'four can be submitted');
    tile(page, b[7]).click();
    t.eq(picked(page), [b[0], b[5], b[10], b[15]], 'a fifth word is not picked');
    t.eq(tile(page, b[7]).getAttribute('aria-pressed'), 'false');
    tile(page, b[5]).click();
    t.eq(picked(page), [b[0], b[10], b[15]], 'a second tap puts a word back');
    t.ok(submit.disabled);
    tile(page, b[7]).click();
    t.eq(picked(page), [b[0], b[7], b[10], b[15]]);
    clear.click();
    t.eq(picked(page), []);
    t.eq([clear.disabled, submit.disabled], [true, true]);
    t.eq(left(page), 4);
    t.eq(t.store.get(KEY), null, 'picking alone saves nothing');
  });

  T.test('Shuffle rearranges the board, keeps the selection and is remembered', async function (t) {
    var s = await start(t), page = s.page, before = board(page);
    pick(page, [before[2], before[9]]);
    button(page, 'Shuffle').click();
    if (board(page).join('|') === before.join('|')) button(page, 'Shuffle').click();     // one chance in 16! of no change
    var after = board(page);
    t.notEq(after, before, 'the order changed');
    t.eq(sorted(after), sorted(before), 'the words did not');
    t.eq(sorted(picked(page)), sorted([before[2], before[9]]), 'picked words stay picked');
    var saved = t.store.get(KEY);
    t.eq(saved.order, after, 'the new order is saved');
    t.eq([saved.guesses, saved.solved, saved.mistakes], [[], [], 0]);
    await page.waitFor(function () { return !page.has('.ff-moving'); }, 2000, 'the tiles to settle');
    t.ok(tiles(page).every(function (el) { return !el.style.transform; }), 'no tile is left out of place');
    settle(page);
    var cols = {}, rows = {};
    tiles(page).forEach(function (el) { var r = el.getBoundingClientRect(); cols[Math.round(r.left)] = 1; rows[Math.round(r.top)] = 1; });
    t.eq([Object.keys(cols).length, Object.keys(rows).length], [4, 4], 'still a four by four grid');
    await reload(page);
    t.eq(board(page), after, 'a reload keeps the shuffled order');
    t.eq(picked(page), [], 'but not the selection');
  });

  /* ---------- guessing ---------- */

  T.test('a correct group locks in as a coloured bar with its link', async function (t) {
    var s = await start(t), page = s.page, P = s.P, g = group(P, 2), other = group(P, 0).words[0];
    pick(page, g.words);
    button(page, 'Submit').click();
    t.eq(page.$$('.ff-controls button').map(function (b) { return b.disabled; }), [true, true, true], 'the buttons wait for the animation');
    tile(page, other).click();
    t.eq(sorted(picked(page)), sorted(g.words), 'so do the tiles');
    var saved = t.store.get(KEY);
    t.eq([saved.guesses, saved.solved, saved.mistakes], [[g.words], [2], 0], 'the guess is saved at once');
    t.eq(sorted(saved.order), sorted(allWords(P).filter(function (w) { return g.words.indexOf(w) < 0; })));
    await page.waitFor(function () { return page.$$('.ff-bar').length === 1 && !button(page, 'Shuffle').disabled; }, LOCK, 'the group to lock in');
    t.eq(bars(page), [bar(g)], 'the bar names the link and lists the words');
    t.eq(board(page).length, 12);
    t.eq(board(page), saved.order);
    t.eq(picked(page), [], 'the selection is cleared');
    t.eq(left(page), 4, 'no mistake is used');
    t.eq(page.toasts(), []);
    t.eq(page.$$('.ff-controls button').map(function (b) { return b.disabled; }), [false, true, true]);
    t.eq(t.store.get(DONE), null);
    // Each level has its own colour.
    await find(page, group(P, 0));
    var tints = page.$$('.ff-bar').map(function (li) { return page.win.getComputedStyle(li).backgroundColor; });
    t.notEq(tints[0], tints[1], 'bars of different levels are tinted differently');
    t.eq(board(page).length, 8);
  });

  T.test('wrong guesses cost a mistake, say "One away" when three belong together, and cannot be repeated', async function (t) {
    var s = await start(t), page = s.page, P = s.P, m = mixes(group(P, 0), group(P, 1), group(P, 2));
    guess(page, m[0]);
    t.eq(left(page), 3);
    t.eq(page.$('.ff-pips').getAttribute('aria-label'), '3 of 4 mistakes left');
    t.eq(page.$$('.ff-pip.ff-used').length, 1);
    t.eq(page.toasts(), [], 'two and two is not "one away"');
    t.eq(sorted(page.$$('.ff-tile.ff-shake').map(wordOf)), sorted(m[0]), 'the four tiles shake');
    t.eq(sorted(picked(page)), sorted(m[0]), 'the words stay picked, ready to be adjusted');
    t.eq(board(page).length, 16);
    t.eq(page.$$('.ff-bar').length, 0);
    var saved = t.store.get(KEY);
    t.eq([saved.guesses, saved.solved, saved.mistakes], [[m[0]], [], 1], 'the mistake is saved');
    button(page, 'Submit').click();                       // the very same four again
    await page.waitToast(/^Already guessed$/);
    t.eq(left(page), 3, 'a repeat costs nothing');
    guess(page, m[0].slice().reverse());                  // and again, picked in another order
    t.eq(toastCount(page, 'Already guessed'), 2);
    t.eq(left(page), 3);
    t.eq(t.store.get(KEY).guesses.length, 1, 'repeats are not recorded');
    guess(page, m[1]);
    await page.waitToast(/^One away$/);
    t.eq(left(page), 2);
    t.eq(t.store.get(KEY).mistakes, 2);
    t.eq(t.store.get(KEY).guesses, [m[0], m[1]]);
    t.eq(t.store.get(DONE), null);
    t.eq(page.$$('.ff-controls button').map(function (b) { return b.disabled; }), [false, false, false], 'play goes on');
  });

  /* ---------- winning ---------- */

  T.test('four groups without a mistake: result, end card, share text', async function (t) {
    var s = await start(t), page = s.page, P = s.P, order = [3, 2, 1, 0];
    for (var i = 0; i < 4; i++) await find(page, group(P, order[i]));
    var done = t.store.get(DONE);
    t.eq([done.won, done.score, done.summary], [true, '0 mistakes', 'Perfect']);
    t.eq(bars(page), order.map(function (l) { return bar(group(P, l)); }), 'bars are stacked in the order they were found');
    t.eq(tiles(page).length, 0);
    t.ok(!page.visible('.ff-controls'), 'the buttons are gone');
    t.eq(page.text('.ff-result b'), 'Perfect!');
    t.eq(page.text('.ff-result p'), 'All four groups, no mistakes.');
    t.eq(left(page), 4);
    await page.waitFor('.su-modal', 4000, 'the end card');
    t.eq(page.modalTitle(), 'Perfect!');
    t.includes(page.text('.su-modal'), 'All four groups, no mistakes.');
    t.eq(trail(page), ['3333', '2222', '1111', '0000']);
    var box = page.modal().getBoundingClientRect();
    t.ok(box.left >= 0 && box.right <= page.doc.documentElement.clientWidth, 'the end card fits the screen');
    page.clickText('Share', '.su-modal');
    await page.waitToast(/Copied/);
    t.eq(page.shared, ['Fourfold #' + (DAY + 1) + ' · Perfect\n🟪🟪🟪🟪\n🟥🟥🟥🟥\n🟨🟨🟨🟨\n🟩🟩🟩🟩']);
    page.shared[0].split('\n').slice(1).forEach(function (line) {
      t.match(line, /^(?:🟩|🟨|🟥|🟪){4}$/, 'guesses are shared as squares, never as words');
    });
    t.ok(page.modal(), 'sharing keeps the card open');
    // Archive days are recorded but do not count towards the streak.
    t.eq(t.store.get('fourfold:stats'), null);
    t.eq(page.texts('.su-modal .su-stat b'), ['0', '0%', '0', '0']);
    page.closeModal();
    page.clickText('Results', '.ff-result');
    t.eq(page.modalTitle(), 'Perfect!', 'the Results button brings the end card back');
    await page.follow(page.byText('More games', '.su-modal'));
    t.eq(page.path(), 'index.html');
  });

  T.test('a win after two mistakes is "Solved!", and the share text shows every guess in order', async function (t) {
    var s = await start(t), page = s.page, P = s.P, m = mixes(group(P, 3), group(P, 1), group(P, 0));
    guess(page, m[0]);
    guess(page, m[1]);
    await page.waitToast(/^One away$/);
    for (var l = 0; l < 4; l++) await find(page, group(P, l));
    var done = t.store.get(DONE);
    t.eq([done.won, done.score, done.summary], [true, '2 mistakes', '2 mistakes']);
    t.eq(left(page), 2);
    t.eq(page.text('.ff-result b'), 'Solved!');
    t.eq(page.text('.ff-result p'), 'All four groups with 2 mistakes.');
    await page.waitFor('.su-modal', 4000, 'the end card');
    t.eq(page.modalTitle(), 'Solved!');
    t.eq(trail(page), ['3311', '3331', '0000', '1111', '2222', '3333']);
    page.clickText('Share', '.su-modal');
    t.eq(page.shared, [['Fourfold #' + (DAY + 1) + ' · 2 mistakes', '🟪🟪🟨🟨', '🟪🟪🟪🟨', '🟩🟩🟩🟩', '🟨🟨🟨🟨', '🟥🟥🟥🟥', '🟪🟪🟪🟪'].join('\n')]);
    t.eq(page.shared[0].split('\n').slice(1), [m[0], m[1]].concat([0, 1, 2, 3].map(function (n) { return group(P, n).words; })).map(function (w) { return row(P, w); }));
    t.eq(t.store.get('fourfold:stats'), null);
  });

  /* ---------- losing ---------- */

  T.test('a fourth mistake ends the game and reveals the missing groups', async function (t) {
    var s = await start(t), page = s.page, P = s.P, found = group(P, 2);
    var m = mixes(group(P, 0), group(P, 1), group(P, 3));
    await find(page, found);
    guess(page, m[0]);
    guess(page, m[1]);
    guess(page, m[2]);
    t.eq(left(page), 1);
    t.eq(t.store.get(DONE), null, 'three mistakes are survivable');
    var away = toastCount(page, 'One away');
    guess(page, m[3]);                                    // one away again, but it is the last straw
    t.eq(toastCount(page, 'One away'), away, 'no "One away" on the final mistake');
    t.eq(left(page), 0);
    t.eq(page.$('.ff-pips').getAttribute('aria-label'), '0 of 4 mistakes left');
    var done = t.store.get(DONE);
    t.eq([done.won, done.score, done.summary], [false, '4 mistakes', 'Missed'], 'the loss is recorded at once');
    t.eq(page.$$('.ff-controls button').map(function (b) { return b.disabled; }), [true, true, true]);
    var shown = picked(page);
    tile(page, group(P, 1).words[3]).click();
    t.eq(picked(page), shown, 'the board no longer takes picks');
    await page.waitFor('.su-modal', 10000, 'the end card');
    t.eq(bars(page), [found, group(P, 0), group(P, 1), group(P, 3)].map(bar), 'the missing groups are shown, easiest first');
    t.eq(tiles(page).length, 0);
    t.ok(!page.visible('.ff-controls'));
    t.eq(page.text('.ff-result b'), 'Next time');
    t.eq(page.text('.ff-result p'), 'Out of mistakes. You found 1 of 4 groups.');
    t.eq(page.modalTitle(), 'Next time');
    t.includes(page.text('.su-modal'), 'Out of mistakes. You found 1 of 4 groups.');
    t.eq(trail(page).length, 5);
    page.clickText('Share', '.su-modal');
    t.eq(page.shared, [['Fourfold #' + (DAY + 1) + ' · Missed', row(P, found.words)].concat(m.map(function (w) { return row(P, w); })).join('\n')]);
    t.eq(page.shared[0].split('\n')[1], '🟥🟥🟥🟥');
    var saved = t.store.get(KEY);
    t.eq([saved.guesses.length, saved.solved, saved.mistakes], [5, [2], 4]);
    t.eq(t.store.get('fourfold:stats'), null);
  });

  /* ---------- persistence ---------- */

  T.test('progress survives a reload, and so does a finished game', async function (t) {
    var s = await start(t), page = s.page, P = s.P, m = mixes(group(P, 0), group(P, 2), group(P, 3));
    await find(page, group(P, 1));
    guess(page, m[1]);
    await page.waitToast(/^One away$/);
    button(page, 'Deselect all').click();
    button(page, 'Shuffle').click();
    var order = board(page);
    pick(page, order.slice(0, 2));
    await reload(page);
    t.ok(!page.modal());
    t.eq(bars(page), [bar(group(P, 1))], 'the found group is back');
    t.eq(board(page), order, 'the board is in the same order');
    t.eq(left(page), 3, 'the mistake is remembered');
    t.eq(picked(page), [], 'a half-made pick is not');
    t.eq(page.$$('.ff-controls button').map(function (b) { return b.disabled; }), [false, true, true]);
    guess(page, m[1]);
    await page.waitToast(/^Already guessed$/);
    t.eq(left(page), 3, 'earlier guesses still count as made');
    await find(page, group(P, 3));
    await find(page, group(P, 0));
    await find(page, group(P, 2));
    await page.waitFor('.su-modal', 4000, 'the end card');
    page.clickText('Share', '.su-modal');
    var shared = page.shared[0];
    t.eq(shared.split('\n')[0], 'Fourfold #' + (DAY + 1) + ' · 1 mistake');
    var done = t.store.get(DONE);
    t.eq([done.won, done.score, done.summary], [true, '1 mistake', '1 mistake']);
    await reload(page);
    await page.sleep(700);
    t.ok(!page.modal(), 'the end card does not pop up again on a revisit');
    t.eq(bars(page), [1, 3, 0, 2].map(function (l) { return bar(group(P, l)); }), 'the bars are in the order they were found');
    t.eq(tiles(page).length, 0);
    t.ok(!page.visible('.ff-controls'));
    t.eq(left(page), 3);
    t.eq(page.text('.ff-result b'), 'Solved!');
    t.eq(page.text('.ff-result p'), 'All four groups with 1 mistake.');
    page.clickText('Results', '.ff-result');
    t.eq(page.modalTitle(), 'Solved!');
    t.eq(trail(page).length, 5);
    page.clickText('Share', '.su-modal');
    t.eq(page.shared[0], shared, 'the same share text as before');
  });

  T.test('a lost game comes back with every group shown; a finished game without a result gets one', async function (t) {
    var P = await t.puzzle('fourfold', DAY), m = mixes(group(P, 0), group(P, 1), group(P, 2));
    t.store.set(KEY, { order: allWords(P), guesses: m, solved: [], mistakes: 4 });
    var page = (await start(t)).page;
    var done = t.store.get(DONE);
    t.eq([done.won, done.score, done.summary], [false, '4 mistakes', 'Missed'], 'the missing result is written on the visit');
    t.ok(!page.modal());
    t.eq(bars(page), [0, 1, 2, 3].map(function (l) { return bar(group(P, l)); }));
    t.eq(tiles(page).length, 0);
    t.eq(left(page), 0);
    t.ok(!page.visible('.ff-controls'));
    t.eq(page.text('.ff-result b'), 'Next time');
    t.eq(page.text('.ff-result p'), 'Out of mistakes. You found 0 of 4 groups.');
    page.clickText('Results', '.ff-result');
    t.eq(page.modalTitle(), 'Next time');
    page.clickText('Share', '.su-modal');
    t.eq(page.shared[0], ['Fourfold #' + (DAY + 1) + ' · Missed'].concat(m.map(function (w) { return row(P, w); })).join('\n'));
  });

  T.test('a recorded result whose guesses are gone still shows the day as finished', async function (t) {
    t.store.set(DONE, { won: true, score: '1 mistake', summary: '1 mistake', at: 1 });
    var s = await start(t), page = s.page, P = s.P;
    t.ok(!page.modal());
    t.eq(bars(page), [0, 1, 2, 3].map(function (l) { return bar(group(P, l)); }), 'all four groups, easiest first');
    t.eq(tiles(page).length, 0);
    t.ok(!page.visible('.ff-controls'));
    t.eq(page.text('.ff-result b'), 'Solved!');
    t.eq(page.text('.ff-result p'), 'You solved this one.');
    page.clickText('Results', '.ff-result');
    t.eq(page.modalTitle(), 'Solved!');
    t.eq(trail(page), []);
    page.clickText('Share', '.su-modal');
    t.eq(page.shared, ['Fourfold #' + (DAY + 1) + ' · 1 mistake']);
    // The same for a loss, here with an unfinished guess list left behind.
    t.store.set(DONE, { won: false, score: '4 mistakes', summary: 'Missed', at: 1 });
    t.store.set(KEY, { order: allWords(P), guesses: [group(P, 0).words], solved: [0], mistakes: 0 });
    page = (await start(t)).page;
    t.eq(bars(page).length, 4);
    t.eq(tiles(page).length, 0);
    t.eq(page.text('.ff-result b'), 'Next time');
    t.eq(page.text('.ff-result p'), 'This one got away.');
    page.clickText('Results', '.ff-result');
    page.clickText('Share', '.su-modal');
    t.eq(page.shared, ['Fourfold #' + (DAY + 1) + ' · Missed']);
  });

  T.test('a damaged save is ignored, and the score is rebuilt from the guesses alone', async function (t) {
    var P = await t.puzzle('fourfold', DAY), g = group(P, 1), page;
    var dealt = null;
    async function fresh(saved, why) {
      t.store.set(KEY, saved);
      page = (await start(t)).page;
      if (!dealt) dealt = page.win.Sunup.shuffle(allWords(P), page.win.Sunup.rng(DAY));
      t.eq(board(page), dealt, why + ': a fresh board');
      t.eq([page.$$('.ff-bar').length, left(page)], [0, 4], why);
    }
    await fresh('nonsense', 'not an object');
    await fresh({ order: allWords(P) }, 'no guess list');
    await fresh({ guesses: [['A', 'B', 'C', 'D']] }, 'words from another puzzle');
    await fresh({ guesses: [g.words.slice(0, 3)] }, 'a guess of three');
    await fresh({ guesses: [g.words, g.words.slice().reverse()] }, 'the same guess twice');
    await fresh({ guesses: [[g.words[0], g.words[0], g.words[1], g.words[2]]] }, 'a word twice in a guess');
    // Claims of solved groups and spare mistakes are not believed: only the guesses count.
    var m = mixes(group(P, 0), group(P, 2), group(P, 3));
    t.store.set(KEY, { order: ['NOT A WORD'], guesses: [g.words, m[0]], solved: [0, 1, 2, 3], mistakes: 0 });
    page = (await start(t)).page;
    t.eq(bars(page), [bar(g)]);
    t.eq(left(page), 3);
    t.eq(sorted(board(page)), sorted(allWords(P).filter(function (w) { return g.words.indexOf(w) < 0; })), 'a bad order falls back to the words still in play');
    t.eq(t.store.get(DONE), null);
    guess(page, m[0]);
    await page.waitToast(/^Already guessed$/);
  });

  /* ---------- statistics ---------- */

  T.test('winning today counts towards the statistics and streak', async function (t) {
    var today = t.realDay();
    var s = await start(t, null), page = s.page, P = s.P;         // no ?day: today's puzzle
    t.ok(!/archive/.test(page.text('.su-sub')), 'today is not marked as archive');
    guess(page, mixes(group(P, 0), group(P, 1), group(P, 2))[0]);
    t.eq(left(page), 3);
    for (var l = 0; l < 4; l++) await find(page, group(P, l));
    await page.waitFor('.su-modal', 4000, 'the end card');
    t.eq(page.modalTitle(), 'Solved!');
    t.includes(page.text('.su-modal'), 'All four groups with 1 mistake.');
    var done = t.store.get('fourfold:done:' + today);
    t.eq([done.won, done.score, done.summary], [true, '1 mistake', '1 mistake']);
    t.eq(t.store.get('fourfold:stats'), { played: 1, won: 1, streak: 1, best: 1, lastWonDay: today });
    t.eq(page.texts('.su-modal .su-stat b'), ['1', '100%', '1', '1']);
    page.clickText('Share', '.su-modal');
    t.eq(page.shared[0].split('\n')[0], 'Fourfold #' + (today + 1) + ' · 1 mistake');
    page.closeModal();
    page.clickText('Statistics');
    t.match(page.modalTitle(), /Fourfold statistics/);
    t.includes(page.text('.su-modal .su-recent'), '1 mistake');
  });

  T.test('losing today counts as played and breaks the streak', async function (t) {
    var today = t.realDay();
    t.store.set('fourfold:stats', { played: 4, won: 3, streak: 2, best: 2, lastWonDay: today - 1 });
    var s = await start(t, null), page = s.page, P = s.P;
    mixes(group(P, 1), group(P, 2), group(P, 3)).forEach(function (w) { guess(page, w); });
    t.eq(t.store.get('fourfold:done:' + today).won, false);
    t.eq(t.store.get('fourfold:stats'), { played: 5, won: 3, streak: 0, best: 2, lastWonDay: today - 1 });
    await page.waitFor('.su-modal', 12000, 'the end card');
    t.eq(page.modalTitle(), 'Next time');
    t.includes(page.text('.su-modal'), 'Out of mistakes. You found 0 of 4 groups.');
    t.eq(bars(page), [0, 1, 2, 3].map(function (l) { return bar(group(P, l)); }));
    t.eq(page.texts('.su-modal .su-stat b'), ['5', '60%', '0', '2']);
  });

  /* ---------- keyboard ---------- */

  T.test('arrow keys move the focus across the board, and focus returns to the board after a find', async function (t) {
    var s = await start(t), page = s.page, P = s.P, el = tiles(page);
    function focused() { return el.indexOf(page.doc.activeElement); }
    el[5].focus();
    t.eq(focused(), 5, 'a tile can take the focus');
    t.eq(page.key('ArrowRight'), false);
    t.eq(focused(), 6, 'right');
    page.key('ArrowDown');
    t.eq(focused(), 10, 'down a row');
    page.key('ArrowLeft');
    t.eq(focused(), 9, 'left');
    page.key('ArrowUp');
    t.eq(focused(), 5, 'up a row');
    el[0].focus();
    t.eq(page.key('ArrowLeft'), true, 'nowhere to go: the key is left alone');
    page.key('ArrowUp');
    t.eq(focused(), 0, 'the first tile is the end of the line');
    el[15].focus();
    page.key('ArrowRight');
    page.key('ArrowDown');
    t.eq(focused(), 15, 'and so is the last');
    page.key('a');
    page.key('Home');
    t.eq(focused(), 15, 'other keys do nothing');
    t.eq(picked(page), [], 'moving the focus picks nothing');
    // Submit goes grey while a group locks in; the focus must not be lost with it.
    var g = group(P, 0);
    pick(page, g.words);
    button(page, 'Submit').focus();
    button(page, 'Submit').click();
    await page.waitFor(function () { return page.$$('.ff-bar').length === 1 && !button(page, 'Shuffle').disabled; }, LOCK, 'the group to lock in');
    t.ok(page.doc.activeElement === tiles(page)[0], 'the first remaining tile has the focus');
  });

  /* ---------- layout ---------- */

  function stage() { return document.getElementById('stage'); }
  // How far (px) a tile's word reaches past the inside of the tile's border, where it is cut off. 0 = it fits.
  function overhang(page, el) {
    var range = page.doc.createRange();
    range.selectNodeContents(el.querySelector('.ff-label'));
    var ink = range.getBoundingClientRect(), box = el.getBoundingClientRect(), cs = page.win.getComputedStyle(el);
    var bx = parseFloat(cs.borderLeftWidth) || 0, by = parseFloat(cs.borderTopWidth) || 0;
    return Math.max(0, box.left + bx - ink.left, ink.right - (box.right - bx), box.top + by - ink.top, ink.bottom - (box.bottom - by));
  }
  // Resize the stage. The game re-fits its labels on the window's resize event, which a browser only
  // delivers to a page it is drawing, so send one by hand in case the stage is off screen.
  async function resize(t, page, size) {
    viewport(t, size[0], size[1]);
    page.win.dispatchEvent(new page.win.Event('resize'));
    await page.sleep(250);
  }
  // For a failure message: the elements that reach past the right edge of the screen.
  function sticking(page) {
    var wide = page.doc.documentElement.clientWidth;
    return page.$$('body *').filter(function (el) { return el.getBoundingClientRect().right > wide + 0.5; }).map(function (el) {
      var cs = page.win.getComputedStyle(el);
      return el.tagName.toLowerCase() + '.' + String(el.className).replace(/ /g, '.') + ' to ' + Math.round(el.getBoundingClientRect().right) +
        (cs.transform !== 'none' ? ' transform ' + cs.transform : '') + (cs.animationName !== 'none' ? ' animation ' + cs.animationName : '');
    }).slice(0, 6).join(', ') || 'nothing';
  }
  // Layout is judged at rest. A stage that is not being drawn (a hidden pane or a background tab) does not
  // move its animations and transitions on, so bring any that are still going to their end.
  function settle(page) {
    if (!page.doc.getAnimations) return;
    page.doc.getAnimations().forEach(function (a) { try { a.finish(); } catch (e) { /* endless ones stay */ } });
  }
  // Give the page under test a viewport of exactly w × h (t.viewport sizes the stage, border included).
  function viewport(t, w, h) {
    var frame = stage();
    t.viewport(w + frame.offsetWidth - frame.clientWidth, h + frame.offsetHeight - frame.clientHeight);
  }

  T.test('fits a phone screen without sideways scrolling, and re-fits its words when the screen changes', async function (t) {
    var s = await start(t), page = s.page, P = s.P;
    var frame = stage(), was = [frame.style.width, frame.style.height];
    function check(size, what) {
      settle(page);
      var root = page.doc.documentElement, wide = root.clientWidth, at = size[0] + ' px wide, ' + what + ': ';
      t.ok(root.scrollWidth <= wide, at + 'the page does not scroll sideways (' + root.scrollWidth + ' > ' + wide + '; sticking out: ' + sticking(page) + ')');
      ['.ff-board', '.ff-status', '.ff-pips'].concat(page.visible('.ff-controls') ? ['.ff-controls'] : ['.ff-result']).forEach(function (sel) {
        var r = page.$(sel).getBoundingClientRect();
        t.ok(r.width > 0 && r.left >= 0 && r.right <= wide + 0.5, at + sel + ' is on screen (' + r.left + ' to ' + r.right + ')');
      });
      page.$$('.ff-controls button, .ff-result button').forEach(function (b) {
        var r = b.getBoundingClientRect();
        t.ok(r.left >= 0 && r.right <= wide + 0.5, at + 'the ' + b.textContent + ' button is on screen');
      });
      var cols = {};
      tiles(page).forEach(function (el) {
        var r = el.getBoundingClientRect(), w = wordOf(el), over = overhang(page, el);
        cols[Math.round(r.left)] = 1;
        t.ok(r.left >= 0 && r.right <= wide + 0.5 && r.width >= 50 && r.height >= 44, at + 'tile ' + w + ' is on screen and big enough to tap');
        t.ok(over <= 0.5, at + w + ' is not cut off by its tile (' + over.toFixed(1) + ' px lost)');
      });
      if (tiles(page).length) t.eq(Object.keys(cols).length, 4, at + 'four columns');
      page.$$('.ff-bar').forEach(function (li) {
        var r = li.getBoundingClientRect();
        t.ok(r.left >= 0 && r.right <= wide + 0.5 && li.scrollWidth <= li.clientWidth + 1, at + 'the bar "' + li.textContent + '" fits');
      });
    }
    var sizes = [[320, 568], [375, 667], [420, 780]];
    try {
      for (var i = 0; i < sizes.length; i++) {
        await resize(t, page, sizes[i]);
        check(sizes[i], 'at the start');
      }
      await find(page, group(P, 3));
      await find(page, group(P, 1));
      for (i = 0; i < sizes.length; i++) {
        await resize(t, page, sizes[i]);
        check(sizes[i], 'with two groups found');
      }
      await find(page, group(P, 0));
      await find(page, group(P, 2));
      await page.waitFor('.su-modal', 4000, 'the end card');
      await resize(t, page, [320, 568]);
      var box = page.modal().getBoundingClientRect();
      t.ok(box.left >= 0 && box.right <= page.doc.documentElement.clientWidth, 'the end card fits a 320 px screen');
      page.closeModal();
      check([320, 568], 'when finished');
    } finally {
      frame.style.width = was[0];
      frame.style.height = was[1];
    }
  });

  /* ---------- every puzzle ---------- */

  var library = null;                // every puzzle file, fetched once: [puzzle, …] by number
  function puzzles(t) {
    if (!library) {
      library = t.json('resources/fourfold/meta.json').then(function (meta) {
        var jobs = [];
        for (var n = 0; n < meta.count; n++) jobs.push(t.json('resources/fourfold/' + n + '.json'));
        return Promise.all(jobs);
      });
    }
    return library;
  }
  function longestPart(P) {          // the longest unbroken run of letters on the board
    var best = '';
    allWords(P).forEach(function (w) { w.split(' ').forEach(function (part) { if (part.length > best.length) best = part; }); });
    return best;
  }

  T.test('every puzzle has four groups of four different words, one group of each level', async function (t) {
    var all = await puzzles(t);
    t.ok(all.length >= 100, 'at least 100 puzzles (has ' + all.length + ')');
    all.forEach(function (P, n) {
      t.eq(sorted(P.groups.map(function (g) { return g.level; })), [0, 1, 2, 3], 'levels in puzzle ' + n);
      t.eq(P.groups.map(function (g) { return g.words.length; }), [4, 4, 4, 4], 'group sizes in puzzle ' + n);
      t.eq(sorted(allWords(P)).filter(function (w, i, a) { return i && a[i - 1] === w; }), [], 'repeated words in puzzle ' + n);
      t.ok(P.groups.every(function (g) { return typeof g.title === 'string' && g.title.trim(); }), 'every group of puzzle ' + n + ' names its link');
    });
  });

  // Words are shrunk to fit their tiles. Try every puzzle that has a word of ten letters or more
  // (or, failing that, the puzzles with the longest word there is) on a narrow screen.
  [375, 320].forEach(function (wide) {
    T.test('long words are not cut off by their tiles on a ' + wide + ' px wide phone', async function (t) {
      var all = await puzzles(t), most = 0, days = [], cut = [];
      all.forEach(function (P) { most = Math.max(most, longestPart(P).length); });
      all.forEach(function (P, n) { if (longestPart(P).length >= Math.min(10, most)) days.push(n); });
      days.sort(function (a, b) { return longestPart(all[b]).length - longestPart(all[a]).length || a - b; });
      days = days.slice(0, 30);
      t.log(days.length + ' puzzles tried, longest word first: ' + days.slice(0, 5).map(function (n) { return longestPart(all[n]) + ' (#' + n + ')'; }).join(', ') + ' …');
      var frame = stage(), was = [frame.style.width, frame.style.height];
      try {
        viewport(t, wide, 640);
        for (var i = 0; i < days.length; i++) {
          var page = await t.open('games/fourfold/?day=' + days[i], { wait: '.ff-tile' });
          var root = page.doc.documentElement, where = 'puzzle ' + days[i];
          t.eq(page.win.innerWidth, wide, 'the stage is ' + wide + ' px wide');
          t.eq(tiles(page).length, 16, where);
          t.ok(root.scrollWidth <= root.clientWidth, where + ': no sideways scrolling');
          tiles(page).forEach(function (el) {
            var over = overhang(page, el), type = parseFloat(page.win.getComputedStyle(el.querySelector('.ff-label')).fontSize);
            t.ok(type >= 8, where + ': ' + wordOf(el) + ' is still legible (' + type + ' px type)');
            if (over > 0.5) cut.push(wordOf(el) + ' (' + where + ': ' + over.toFixed(1) + ' px cut off at ' + type + ' px type)');
          });
        }
        t.eq(cut, [], 'words cut off at ' + wide + ' px');
      } finally {
        frame.style.width = was[0];
        frame.style.height = was[1];
      }
    });
  });
});
