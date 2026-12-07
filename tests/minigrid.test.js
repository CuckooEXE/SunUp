/* Minigrid: a small crossword against the clock. Most grids are 5×5; hand-made ones can be any rectangle. */
T.suite('minigrid', function () {
  'use strict';
  var DAY = 7;                       // an archive day: results are recorded but leave the streak alone
  var WIDE = 210;                    // the first hand-made grid (data/minigrid/handmade.json): 8 wide, 6 tall
  var KEY = 'minigrid:state:' + DAY, DONE = 'minigrid:done:' + DAY;
  var MENU = ['Check cell', 'Check word', 'Check puzzle', 'Reveal cell', 'Reveal word', 'Reveal puzzle', 'Clear'];

  /* ---------- the puzzle, read independently of the game ---------- */

  // { R, C (rows, columns), sol[cell], whites[], blocks[], entries[] (across first, then down), across[], down[], at.a/at.d[cell], num[cell], answer }
  function model(P) {
    var R = P.grid.length, C = P.grid[0].length;
    var m = { R: R, C: C, sol: [], whites: [], blocks: [], entries: [], at: { a: {}, d: {} }, num: {} };
    for (var r = 0; r < R; r++) {
      for (var c = 0; c < C; c++) {
        var ch = P.grid[r].charAt(c);
        m.sol.push(ch === '#' ? '' : ch);
        (ch === '#' ? m.blocks : m.whites).push(r * C + c);
      }
    }
    [['a', P.across], ['d', P.down]].forEach(function (pair) {
      pair[1].forEach(function (e) {
        var cells = [];
        for (var k = 0; k < e.len; k++) cells.push(pair[0] === 'a' ? e.row * C + e.col + k : (e.row + k) * C + e.col);
        var entry = { dir: pair[0], num: e.num, clue: e.clue, cells: cells, label: e.num + (pair[0] === 'a' ? 'A' : 'D'),
          word: cells.map(function (i) { return m.sol[i]; }).join('') };
        cells.forEach(function (i) { m.at[pair[0]][i] = entry; });
        m.num[cells[0]] = e.num;
        m.entries.push(entry);
      });
    });
    m.across = m.entries.filter(function (e) { return e.dir === 'a'; });
    m.down = m.entries.filter(function (e) { return e.dir === 'd'; });
    // Typed from the starting square, the Across answers one after another fill the whole grid.
    m.answer = m.across.map(function (e) { return e.word; }).join('');
    return m;
  }
  function wrongFor(ch) { return ch === 'Q' ? 'Z' : 'Q'; }
  function norm(s) { return String(s).replace(/\s+/g, ' ').trim(); }
  // Where an arrow key should take the cursor: the next white square that way, or nowhere.
  function step(m, i, dr, dc) {
    var r = Math.floor(i / m.C) + dr, c = i % m.C + dc;
    while (r >= 0 && r < m.R && c >= 0 && c < m.C) {
      if (m.sol[r * m.C + c]) return r * m.C + c;
      r += dr; c += dc;
    }
    return i;
  }
  // The emoji picture of the grid: black, solved (blue) and revealed (yellow) squares.
  function squares(m, revealed) {
    var rows = [];
    for (var r = 0; r < m.R; r++) {
      var line = '';
      for (var c = 0; c < m.C; c++) {
        var i = r * m.C + c;
        line += !m.sol[i] ? '⬛' : revealed.indexOf(i) >= 0 ? '🟨' : '🟦';
      }
      rows.push(line);
    }
    return rows.join('\n');
  }

  /* ---------- reading and driving the page ---------- */

  function cells(page) { return page.$$('.mg-cell'); }
  function grid(page) {                       // the letter shown in every cell ('' for blank and black squares)
    return cells(page).map(function (c) { var l = c.querySelector('.mg-letter'); return l ? l.textContent : ''; });
  }
  function word(page, e) { var g = grid(page); return e.cells.map(function (i) { return g[i] || '.'; }).join(''); }
  function cur(page) { return Number(page.$('.mg-cell.mg-cur').getAttribute('data-i')); }
  function label(page) { return page.text('.mg-cluenum'); }                 // "1A", "3D", …
  function marked(page, cls) { return page.$$('.mg-cell.' + cls).map(function (c) { return Number(c.getAttribute('data-i')); }); }
  function timer(page) { return page.text('.mg-timer'); }
  function clueBtn(page, m, e) { return page.$('.mg-clue[data-e="' + m.entries.indexOf(e) + '"]'); }
  // Put the cursor on a square, optionally facing 'A' or 'D' (a tap on the current square turns it).
  function select(page, i, dir) {
    if (cur(page) !== i) cells(page)[i].click();
    if (dir && label(page).slice(-1) !== dir) cells(page)[i].click();
  }
  function tool(page, name) { page.click('.mg-tools-btn'); page.clickText(name, '.mg-menu'); }
  // Put the right letter into every square that does not have it yet (except `skip`).
  function solve(page, m, skip) {
    var g = grid(page);
    m.whites.forEach(function (i) {
      if (g[i] !== m.sol[i] && i !== skip) { select(page, i); page.key(m.sol[i]); }
    });
  }

  // The stage may sit in a background tab or a hidden pane, where the game (rightly) keeps its clock
  // stopped and saves nothing. Tell the page whether it is visible.
  function setHidden(page, hidden) {
    Object.defineProperty(page.doc, 'hidden', { configurable: true, get: function () { return hidden; } });
  }
  function hide(page, hidden) {
    setHidden(page, hidden);
    page.doc.dispatchEvent(new page.win.Event('visibilitychange'));
  }
  // Take over the page's clock: time stands still until the test moves it on.
  function freeze(page) {
    var W = page.win, c = { now: W.Date.now(), reads: 0 };
    W.Date.now = function () { c.reads++; return c.now; };
    c.advance = function (ms) { c.now += ms; };
    // Wait until the game's quarter-second tick has run (it reads the clock every time).
    c.tick = function () {
      var n = c.reads;
      return page.waitFor(function () { return c.reads > n; }, 5000, 'the clock to tick');
    };
    return c;
  }
  function shows(page, time) {
    return page.waitFor(function () { return timer(page) === time; }, 4000, 'the clock to show ' + time + ' (it shows ' + timer(page) + ')');
  }

  // day: a number = that archive day, null = today's puzzle (no ?day), undefined = DAY
  async function start(t, day) {
    var d = day === undefined ? DAY : day === null ? t.realDay() : day;
    var P = await t.puzzle('minigrid', d);
    var page = await t.open('games/minigrid/' + (day === null ? '' : '?day=' + d), { wait: '.mg-cell' });
    setHidden(page, false);
    return { page: page, P: P, m: model(P), day: d };
  }
  async function reload(page) {
    await page.reload();
    await page.waitFor('.mg-cell');
    setHidden(page, false);
  }
  function blankState(m, extra) {
    var s = { v: 1, fill: m.sol.map(function () { return ''; }), flag: m.sol.map(function () { return 0; }),
      ms: 0, started: true, done: false, checks: 0, cur: { i: m.entries[0].cells[0], dir: 'a' } };
    Object.keys(extra || {}).forEach(function (k) { s[k] = extra[k]; });
    return s;
  }

  // Minigrid saves its progress when its page goes away. The harness wipes storage and only then loads
  // the next page, so the page left over from the previous test would write its grid into this test's
  // clean slate. Empty the stage first (and after a pass), then wipe again.
  function leave() {
    var frame = document.getElementById('stage');
    return new Promise(function (resolve) {
      var href = '';
      try { href = String(frame.contentWindow.location.href); } catch (e) { /* nothing loaded */ }
      if (href.indexOf('/games/minigrid/') < 0) return resolve(false);
      frame.addEventListener('load', function on() { frame.removeEventListener('load', on); resolve(true); });
      frame.src = 'about:blank';
    });
  }
  function test(name, fn, opts) {
    T.test(name, async function (t) {
      if (await leave()) t.store.fresh();
      await fn(t);
      await leave();                 // only after a pass: a failed test stays on show in the stage
    }, opts);
  }

  /* ---------- first visit, layout ---------- */

  test('first visit shows the help, with the "Inspired by" credit', async function (t) {
    t.store.del('minigrid:seenHelp');
    var page = await t.open('games/minigrid/?day=' + DAY, { wait: '.su-modal' });
    t.match(page.modalTitle(), /How to play Minigrid/);
    t.includes(page.text('.su-modal'), 'Inspired by the NYT Mini Crossword.');
    t.includes(page.text('.su-modal'), 'The clock starts with your first move');
    await page.waitFor('.mg-cell');
    page.type('abc');                                  // the dialog is in the way: nothing is typed
    t.eq(grid(page).join(''), '');
    page.clickText('Got it');
    t.ok(!page.modal(), 'help closes');
    await reload(page);
    t.ok(!page.modal(), 'help is not shown a second time');
    page.clickText('How to play');
    t.match(page.modalTitle(), /How to play Minigrid/, 'the ? button reopens it');
    page.key('Escape');
    t.ok(!page.modal(), 'Esc closes it');
  });

  test('draws the grid, the clue numbers and both clue lists from the puzzle', async function (t) {
    var s = await start(t), page = s.page, m = s.m, first = m.entries[0];
    t.eq(page.text('.su-title h1'), 'Minigrid');
    t.match(page.text('.su-sub'), /^#8 · Jan 8, 2026 · archive$/);
    t.eq(cells(page).length, m.R * m.C);
    t.eq([m.R, m.C, s.P.size], [5, 5, 5], 'an everyday grid is 5×5');
    t.eq(marked(page, 'mg-block'), m.blocks, 'black squares are where the puzzle puts them');
    t.eq(cells(page).map(function (c) { var n = c.querySelector('.mg-num'); return n ? n.textContent : '#'; }),
      m.sol.map(function (ch, i) { return !ch ? '#' : m.num[i] ? String(m.num[i]) : ''; }), 'clue numbers');
    t.eq(page.texts('.mg-listbox h2'), ['Across', 'Down']);
    t.eq(page.$$('.mg-listbox').map(function (box) { return box.querySelectorAll('.mg-clue').length; }), [m.across.length, m.down.length]);
    t.eq(page.texts('.mg-clue'), m.entries.map(function (e) { return norm(e.num + e.clue); }));
    t.eq(grid(page).join(''), '', 'the grid starts empty');
    t.eq(cur(page), first.cells[0], 'the first Across clue is selected');
    t.eq(label(page), first.label);
    t.eq(page.text('.mg-cluetext span'), norm(first.clue));
    t.eq(marked(page, 'mg-in'), first.cells, 'its squares are highlighted');
    t.eq(timer(page), '0:00');
    t.eq(page.text('.mg-tools-btn'), 'Tools ▾');
    t.eq(t.store.get(KEY), null, 'nothing is saved before the first move');
  });

  /* ---------- typing ---------- */

  test('typed letters fill the word and move on to the next clue', async function (t) {
    var s = await start(t), page = s.page, m = s.m, a0 = m.across[0], a1 = m.across[1];
    page.type(a0.word.toLowerCase());
    t.eq(word(page, a0), a0.word);
    t.eq(cur(page), a1.cells[0], 'the cursor jumps to the next clue that has a gap');
    t.eq(label(page), a1.label);
    t.ok(clueBtn(page, m, a0).classList.contains('mg-filled'), 'the finished clue is dimmed in the list');
    t.ok(!clueBtn(page, m, a1).classList.contains('mg-filled'));
    page.key('1'); page.key('é'); page.key('?');                 // not letters
    page.key('z', null, { ctrlKey: true });                      // a shortcut, not typing
    page.key('z', null, { metaKey: true });
    t.eq(grid(page).join(''), a0.word, 'only plain letters are typed');
    var saved = t.store.get(KEY);
    t.eq(saved.fill, m.sol.map(function (ch, i) { return a0.cells.indexOf(i) >= 0 ? ch : ''; }), 'the letters are saved as they go in');
    t.eq([saved.v, saved.started, saved.done, saved.checks], [1, true, false, 0]);
    t.eq(saved.cur, { i: a1.cells[0], dir: 'a' });
    t.eq(t.store.get(DONE), null);
  });

  test('typing skips to the next empty square, and overwriting steps along the word', async function (t) {
    var s = await start(t), page = s.page, m = s.m, e = m.across[0], n = e.cells.length;
    select(page, e.cells[n - 1]);
    page.key(e.word[n - 1]);
    t.eq(cur(page), e.cells[0], 'from the last square it wraps round to the first gap');
    page.type(e.word.slice(0, n - 1));
    t.eq(word(page, e), e.word);
    t.eq(label(page), m.across[1].label, 'a full word sends the cursor to the next clue');
    var bad = wrongFor(e.word[0]);
    select(page, e.cells[0]);
    page.key(bad);
    t.eq(word(page, e), bad + e.word.slice(1), 'a letter can be typed over');
    t.eq(cur(page), e.cells[1], 'overwriting moves one square on');
    select(page, e.cells[n - 1]);
    page.key(bad);
    t.eq(word(page, e), bad + e.word.slice(1, n - 1) + bad);
    t.eq(cur(page), e.cells[n - 1], 'and stops at the end of the word');
  });

  test('Backspace and Delete erase letters', async function (t) {
    var s = await start(t), page = s.page, m = s.m, e = m.across[0], n = e.cells.length;
    var last = m.entries[m.entries.length - 1];
    page.type(e.word);                                   // the cursor is now on the empty first square of the next clue
    page.key('Backspace');
    t.eq(cur(page), e.cells[n - 1], 'from the start of an empty word, Backspace steps back into the previous clue');
    t.eq(label(page), e.label);
    t.eq(word(page, e), e.word, 'without erasing anything yet');
    page.key('Backspace');
    t.eq(word(page, e), e.word.slice(0, n - 1) + '.', 'a filled square is erased in place');
    t.eq(cur(page), e.cells[n - 1]);
    page.key('Backspace');
    t.eq(word(page, e), e.word.slice(0, n - 2) + '..', 'an empty square sends Backspace to the one before');
    t.eq(cur(page), e.cells[n - 2]);
    select(page, e.cells[0]);
    page.key('Delete');
    t.eq(word(page, e), '.' + e.word.slice(1, n - 2) + '..', 'Delete erases without moving');
    t.eq(cur(page), e.cells[0]);
    page.key('Backspace');
    t.eq(label(page), last.label, 'Backspace at the very first square wraps to the last clue');
    t.eq(cur(page), last.cells[last.cells.length - 1]);
    t.eq(t.store.get(KEY).fill.join(''), e.word.slice(1, n - 2), 'the erasing is saved');
  });

  test('the on-screen keyboard types, erases and switches direction', async function (t) {
    var s = await start(t), page = s.page, m = s.m, e = m.across[0], n = e.cells.length;
    t.eq(page.texts('.mg-krow').map(function (r) { return r.replace(/ /g, ''); }), ['QWERTYUIOP', 'ASDFGHJKL', '⇄ZXCVBNM⌫']);
    if (page.win.innerWidth < 780) t.ok(page.visible('.mg-kbd'), 'the keyboard is shown on a phone');
    e.word.split('').forEach(function (ch) { page.click('.mg-key[data-k="' + ch + '"]'); });
    t.eq(word(page, e), e.word);
    t.eq(label(page), m.across[1].label);
    page.click('.mg-key[aria-label="Backspace"]');       // back into the first word…
    page.click('.mg-key[aria-label="Backspace"]');       // …and erase its last letter
    t.eq(word(page, e), e.word.slice(0, n - 1) + '.');
    t.eq(cur(page), e.cells[n - 1]);
    page.click('.mg-key[aria-label="Switch direction"]');
    t.eq(label(page), m.at.d[e.cells[n - 1]].label);
    page.click('.mg-key[aria-label="Switch direction"]');
    t.eq(label(page), e.label);
    t.eq(t.store.get(KEY).fill.join(''), e.word.slice(0, n - 1));
  });

  /* ---------- moving around ---------- */

  test('tapping a square selects it; a second tap, Space, ⇄ or the clue bar turn the direction', async function (t) {
    var s = await start(t), page = s.page, m = s.m;
    var i = m.across[1].cells[1], across = m.at.a[i], down = m.at.d[i];
    cells(page)[i].click();
    t.eq(cur(page), i);
    t.eq(label(page), across.label, 'the direction is kept');
    t.eq(page.text('.mg-cluetext span'), norm(across.clue));
    t.eq(marked(page, 'mg-in'), across.cells);
    t.eq(page.$$('.mg-clue.mg-active').length, 1);
    t.ok(clueBtn(page, m, across).classList.contains('mg-active'), 'the clue is highlighted in the list');
    t.eq(clueBtn(page, m, across).getAttribute('aria-current'), 'true');
    t.ok(clueBtn(page, m, down).classList.contains('mg-cross'), 'and so is the crossing clue');
    t.eq(cells(page)[i].getAttribute('aria-label'), 'Row ' + (Math.floor(i / m.C) + 1) + ', column ' + (i % m.C + 1) + ': blank');
    cells(page)[i].click();
    t.eq(cur(page), i);
    t.eq(label(page), down.label, 'a second tap turns to Down');
    t.eq(page.text('.mg-cluetext span'), norm(down.clue));
    t.eq(marked(page, 'mg-in'), down.cells);
    t.ok(clueBtn(page, m, down).classList.contains('mg-active'));
    t.ok(clueBtn(page, m, across).classList.contains('mg-cross'));
    t.eq(t.store.get(KEY).cur, { i: i, dir: 'd' }, 'the cursor is saved');
    page.key(' ');
    t.eq(label(page), across.label, 'Space');
    page.click('.mg-cluetext');
    t.eq(label(page), down.label, 'the clue bar');
    page.click('.mg-key[data-k="^"]');
    t.eq(label(page), across.label, 'the ⇄ key');
    t.eq(cur(page), i);
    if (m.blocks.length) {
      cells(page)[m.blocks[0]].click();
      t.eq(cur(page), i, 'a black square cannot be selected');
      t.eq(label(page), across.label);
    }
    t.eq(grid(page).join(''), '', 'moving around types nothing');
  });

  [[DAY, ''], [WIDE, ' (8×6 grid)']].forEach(function (shape) {
  test('arrow keys move around the grid and skip black squares; Home and End jump within the word' + shape[1], async function (t) {
    var s = await start(t, shape[0]), page = s.page, m = s.m, at = cur(page), moves = [], i;
    var KEYS = { R: ['ArrowRight', 0, 1, 'a'], L: ['ArrowLeft', 0, -1, 'a'], D: ['ArrowDown', 1, 0, 'd'], U: ['ArrowUp', -1, 0, 'd'] };
    // Round the edges (running into each wall), then a zigzag through the middle.
    ['R', 'D', 'L', 'U'].forEach(function (k) { for (i = 0; i < Math.max(m.R, m.C); i++) moves.push(k); });
    moves = moves.concat(['D', 'R', 'D', 'R', 'U', 'R', 'D', 'D', 'L', 'D', 'L', 'U', 'L', 'U', 'R']);
    moves.forEach(function (k, n) {
      var mv = KEYS[k];
      t.eq(page.key(mv[0]), false, 'the grid uses the arrow keys');
      at = step(m, at, mv[1], mv[2]);
      t.eq(cur(page), at, 'move ' + (n + 1) + ' (' + mv[0] + ') of ' + moves.join(''));
      t.eq(label(page), m.at[mv[3]][at].label, 'direction after move ' + (n + 1) + ' (' + mv[0] + ')');
    });
    var across = m.at.a[at];
    page.key('End');
    t.eq(cur(page), across.cells[across.cells.length - 1], 'End');
    page.key('Home');
    t.eq(cur(page), across.cells[0], 'Home');
    page.key(' ');
    var down = m.at.d[across.cells[0]];
    page.key('End');
    t.eq(cur(page), down.cells[down.cells.length - 1], 'End, going down');
    page.key('Home');
    t.eq(cur(page), down.cells[0], 'Home, going down');
    t.eq(grid(page).join(''), '');
  });
  });

  test('Tab, Shift+Tab, Enter and the ‹ › buttons step through the clues, wrapping round', async function (t) {
    var s = await start(t), page = s.page, m = s.m, E = m.entries, n = E.length;
    for (var i = 1; i <= n; i++) {
      t.eq(page.key('Tab'), false, 'the grid takes the Tab key');
      t.eq(label(page), E[i % n].label, 'Tab press ' + i);
      t.eq(cur(page), E[i % n].cells[0]);
    }
    page.key('Tab', null, { shiftKey: true });
    t.eq(label(page), E[n - 1].label, 'Shift+Tab wraps back to the last clue');
    page.key('Tab', null, { shiftKey: true });
    t.eq(label(page), E[n - 2].label);
    page.key('Enter');
    t.eq(label(page), E[n - 1].label, 'Enter goes forward');
    page.click('.mg-nav[aria-label="Next clue"]');
    t.eq(label(page), E[0].label, '›');
    page.click('.mg-nav[aria-label="Previous clue"]');
    t.eq(label(page), E[n - 1].label, '‹');
    page.click('.mg-nav[aria-label="Previous clue"]');
    t.eq(label(page), E[n - 2].label);
    t.eq(marked(page, 'mg-in'), E[n - 2].cells);
  });

  test('choosing a clue from the list goes to its first empty square', async function (t) {
    var s = await start(t), page = s.page, m = s.m, d = m.down[1], a = m.across[m.across.length - 1];
    clueBtn(page, m, d).click();
    t.eq(label(page), d.label);
    t.eq(cur(page), d.cells[0]);
    page.key(d.word[0]);
    clueBtn(page, m, a).click();
    t.eq(label(page), a.label);
    clueBtn(page, m, d).click();
    t.eq(cur(page), d.cells[1], 'the first square that is still empty');
    page.type(d.word.slice(1));
    t.eq(word(page, d), d.word);
    clueBtn(page, m, d).click();
    t.eq(cur(page), d.cells[0], 'a full word is selected at its first square');
    t.eq(label(page), d.label);
  });

  test('Esc hands Tab back to the page until the next move; keys on a button are left alone', async function (t) {
    var s = await start(t), page = s.page, m = s.m, E = m.entries;
    page.key('Escape');
    t.eq(page.key('Tab'), true, 'Tab is left to the browser');
    t.eq(label(page), E[0].label);
    page.key('ArrowRight');                               // any move in the grid takes Tab back
    t.eq(page.key('Tab'), false);
    t.eq(label(page), E[1].label);
    t.eq(page.key('Enter', '.mg-tools-btn'), true, 'Enter on a button belongs to the button');
    t.eq(page.key(' ', '.mg-nav'), true);
    t.eq(page.key('Tab', '.mg-clue'), true);
    t.eq(label(page), E[1].label);
    t.eq(cur(page), E[1].cells[0]);
  });

  /* ---------- tools: check, reveal, clear ---------- */

  test('the Tools menu opens and closes, and keeps typing out of the grid while it is open', async function (t) {
    var s = await start(t), page = s.page, btn = page.$('.mg-tools-btn'), menu = page.$('.mg-menu'), at = cur(page);
    t.ok(menu.hidden && !page.visible(menu), 'closed to begin with');
    t.eq(btn.getAttribute('aria-expanded'), 'false');
    btn.click();
    t.ok(!menu.hidden && page.visible(menu), 'opens');
    t.eq(btn.getAttribute('aria-expanded'), 'true');
    t.eq(page.texts('.mg-menu button'), MENU);
    var r = menu.getBoundingClientRect();
    t.ok(r.left >= 0 && r.right <= page.doc.documentElement.clientWidth, 'the menu is on screen');
    page.type('abc');
    page.key('ArrowDown');
    t.eq(grid(page).join(''), '', 'letters do not reach the grid');
    t.eq(cur(page), at);
    page.key('Escape');
    t.ok(menu.hidden, 'Esc closes it');
    t.eq(btn.getAttribute('aria-expanded'), 'false');
    btn.click(); btn.click();
    t.ok(menu.hidden, 'the button toggles it');
    btn.click();
    page.click('.mg-timer');
    t.ok(menu.hidden, 'a click elsewhere closes it');
    btn.click();
    page.clickText('Check cell', '.mg-menu');
    t.ok(menu.hidden, 'choosing an item closes it');
    await page.waitToast(/^Nothing to check there yet$/);
  });

  test('Check marks wrong letters, counts the checks and says what it found', async function (t) {
    var s = await start(t), page = s.page, m = s.m, e = m.across[0], n = e.cells.length;
    var other = m.across[m.across.length - 1], bad = wrongFor(e.word[0]);
    tool(page, 'Check word');
    await page.waitToast(/^Nothing to check there yet$/);
    t.eq(t.store.get(KEY).checks, 0, 'an empty check is not counted');
    page.type(bad + e.word.slice(1));                    // first letter wrong, the rest right
    select(page, e.cells[1]);
    tool(page, 'Check cell');
    await page.waitToast(/^No mistakes so far$/);
    t.eq(marked(page, 'mg-wrong'), []);
    select(page, e.cells[0]);
    tool(page, 'Check cell');
    await page.waitToast(/^1 letter is wrong$/);
    t.eq(marked(page, 'mg-wrong'), [e.cells[0]]);
    t.match(cells(page)[e.cells[0]].getAttribute('aria-label'), new RegExp(': ' + bad + ', marked wrong$'));
    t.eq(t.store.get(KEY).checks, 2);
    t.eq(t.store.get(KEY).flag[e.cells[0]], 1, 'the mark is saved');
    select(page, e.cells[n - 1]);
    page.key(wrongFor(e.word[n - 1]));                   // a second wrong letter in the same word
    tool(page, 'Check word');
    await page.waitToast(/^2 letters are wrong$/);
    t.eq(marked(page, 'mg-wrong'), [e.cells[0], e.cells[n - 1]]);
    select(page, other.cells[0]);
    page.key(wrongFor(other.word[0]));                   // and one in another word
    select(page, e.cells[1]);
    tool(page, 'Check word');
    t.eq(marked(page, 'mg-wrong'), [e.cells[0], e.cells[n - 1]], 'Check word looks at the current word only');
    tool(page, 'Check puzzle');
    await page.waitToast(/^3 letters are wrong$/);
    t.eq(marked(page, 'mg-wrong'), [e.cells[0], e.cells[n - 1], other.cells[0]]);
    t.eq(t.store.get(KEY).checks, 5);
    select(page, e.cells[0]);
    page.key(e.word[0]);
    t.eq(marked(page, 'mg-wrong'), [e.cells[n - 1], other.cells[0]], 'typing over a marked square clears the mark');
    select(page, other.cells[0]);
    page.key('Backspace');
    t.eq(marked(page, 'mg-wrong'), [e.cells[n - 1]], 'and so does erasing it');
    t.eq(t.store.get(DONE), null);
  });

  test('Reveal fills in a square or a word and locks it', async function (t) {
    var s = await start(t), page = s.page, m = s.m, e = m.across[0], w = m.across[1], bad = wrongFor(e.word[0]);
    page.key(bad);
    select(page, e.cells[0]);
    tool(page, 'Reveal cell');
    t.eq(word(page, e).charAt(0), e.word[0], 'the wrong letter is replaced');
    t.eq(marked(page, 'mg-revealed'), [e.cells[0]]);
    t.match(cells(page)[e.cells[0]].getAttribute('aria-label'), new RegExp(': ' + e.word[0] + ', revealed$'));
    t.eq(cur(page), e.cells[0]);
    page.key(bad);
    t.eq(word(page, e).charAt(0), e.word[0], 'a revealed square cannot be typed over');
    t.eq(cur(page), e.cells[1], 'the cursor still moves on');
    select(page, e.cells[0]);
    page.key('Delete');
    page.key('Backspace');
    t.eq(word(page, e).charAt(0), e.word[0], 'or erased');
    select(page, w.cells[2], 'A');
    tool(page, 'Reveal word');
    t.eq(word(page, w), w.word);
    t.eq(marked(page, 'mg-revealed'), [e.cells[0]].concat(w.cells));
    t.eq(cur(page), w.cells[2], 'the cursor stays where it was');
    var saved = t.store.get(KEY);
    t.eq(saved.flag.filter(function (f) { return f === 2; }).length, 1 + w.cells.length, 'reveals are saved');
    t.eq(saved.checks, 0);
    t.eq(t.store.get(DONE), null);
  });

  test('Clear asks first, then erases everything except revealed squares', async function (t) {
    var s = await start(t), page = s.page, m = s.m, e = m.across[0];
    page.type(e.word + m.across[1].word.slice(0, 2));
    select(page, e.cells[1]);
    tool(page, 'Reveal cell');
    var before = grid(page);
    tool(page, 'Clear');
    t.eq(page.modalTitle(), 'Clear the grid?');
    t.includes(page.text('.su-modal'), 'Revealed squares stay');
    page.key('Q');
    page.clickText('Cancel', '.su-modal');
    t.ok(!page.modal());
    t.eq(grid(page), before, 'Cancel keeps the letters');
    tool(page, 'Clear');
    page.key('Escape');
    t.ok(!page.modal());
    t.eq(grid(page), before, 'so does Esc');
    tool(page, 'Clear');
    page.clickText('Clear', '.su-modal');
    t.ok(!page.modal());
    t.eq(grid(page), m.sol.map(function (ch, i) { return i === e.cells[1] ? ch : ''; }), 'only the revealed square is left');
    t.eq(marked(page, 'mg-revealed'), [e.cells[1]]);
    t.eq(cur(page), e.cells[0], 'the cursor goes back to the start');
    t.eq(label(page), e.label);
    t.eq(t.store.get(KEY).fill.join(''), e.word[1], 'the cleared grid is saved');
  });

  /* ---------- finishing ---------- */

  test('a full grid with a mistake is not accepted until the mistake is fixed', async function (t) {
    var s = await start(t), page = s.page, m = s.m, first = m.across[0].cells[0];
    page.type(wrongFor(m.answer[0]) + m.answer.slice(1));
    await page.waitToast(/^The grid is full, but something is off$/);
    t.eq(grid(page).join('').length, m.whites.length, 'every square is filled');
    t.eq(t.store.get(DONE), null, 'no result yet');
    t.eq(t.store.get(KEY).done, false);
    t.ok(!page.has('.mg-grid.mg-done'));
    t.eq(page.$$('.mg-clue.mg-filled').length, m.entries.length);
    t.eq(marked(page, 'mg-wrong'), [], 'the wrong letter is not pointed out');
    select(page, first);
    page.key(m.answer[0]);
    t.ok(page.has('.mg-grid.mg-done'), 'fixing it finishes the puzzle');
    t.eq(t.store.get(DONE).won, true);
    await page.waitFor('.su-modal', 4000, 'the end card');
    t.eq(page.modalTitle(), 'Solved!');
  });

  test('a clean solve stops the clock: result, end card and share text', async function (t) {
    var s = await start(t), page = s.page, m = s.m, c = freeze(page);
    page.type(m.answer.slice(0, -1));
    c.advance(83000);                                    // one minute twenty-three on the clock
    page.key(m.answer.slice(-1));
    t.eq(grid(page), m.sol);
    t.ok(page.has('.mg-grid.mg-done.mg-win'), 'the grid celebrates');
    t.eq(timer(page), '1:23');
    var done = t.store.get(DONE);
    t.eq([done.won, done.score, done.summary], [true, '1:23', '1:23']);
    t.eq(t.store.get(KEY).done, true);
    await page.waitFor('.su-modal', 4000, 'the end card');
    t.eq(page.modalTitle(), 'Solved!');
    t.eq(page.text('.minigrid-end-time'), '1:23');
    t.includes(page.text('.su-modal'), 'No checks, no reveals. A clean solve!');
    t.eq(page.$('.minigrid-end-grid').textContent, squares(m, []));
    var box = page.modal().getBoundingClientRect();
    t.ok(box.left >= 0 && box.right <= page.doc.documentElement.clientWidth, 'the end card fits the screen');
    page.clickText('Share', '.su-modal');
    await page.waitToast(/Copied/);
    t.eq(page.shared, ['Minigrid #' + (DAY + 1) + ' · 1:23\n' + squares(m, []) + '\nClean solve']);
    t.match(page.shared[0].split('\n').slice(1, 1 + m.R).join(''), /^(?:⬛|🟦)+$/, 'the grid is shared as squares, never as letters');
    t.ok(page.modal(), 'sharing keeps the card open');
    // Archive days are recorded but do not count towards the streak.
    t.eq(t.store.get('minigrid:stats'), null);
    t.eq(page.texts('.su-modal .su-stat b'), ['0', '0%', '0', '0']);
    page.closeModal();
    t.eq(page.text('.mg-tools-btn'), 'Results');
    t.ok(!page.visible('.mg-kbd'), 'the on-screen keyboard is put away');
    page.type('zz');
    page.key('Backspace');
    page.key('Delete');
    page.click('.mg-key[data-k="Q"]');
    page.click('.mg-key[data-k="<"]');
    t.eq(grid(page), m.sol, 'a finished grid cannot be edited');
    c.advance(60000);
    await c.tick();
    t.eq(timer(page), '1:23', 'the clock has stopped');
    page.click('.mg-tools-btn');
    t.eq(page.modalTitle(), 'Solved!', 'the Results button brings the end card back');
    t.ok(page.$('.mg-menu').hidden);
    await page.follow(page.byText('More games', '.su-modal'));
    t.eq(page.path(), 'index.html');
  });

  test('a solve with checks and reveals says so on the end card and in the share text', async function (t) {
    var s = await start(t), page = s.page, m = s.m, c = freeze(page);
    var w = m.across[1], e = m.across[0], last = m.whites[m.whites.length - 1];
    select(page, w.cells[0], 'A');
    tool(page, 'Reveal word');
    tool(page, 'Check word');                            // nothing but revealed squares: not counted
    await page.waitToast(/^Nothing to check there yet$/);
    select(page, e.cells[0], 'A');
    page.type(wrongFor(e.word[0]) + e.word.slice(1));
    tool(page, 'Check puzzle');
    await page.waitToast(/^1 letter is wrong$/);
    select(page, e.cells[0]);
    page.key(e.word[0]);
    tool(page, 'Check puzzle');
    await page.waitToast(/^No mistakes so far$/);
    solve(page, m, last);
    t.eq(t.store.get(DONE), null);
    select(page, last);
    c.advance(42000);
    page.key(m.sol[last]);
    var done = t.store.get(DONE), help = w.cells.length + ' squares revealed · 2 checks';
    t.eq([done.won, done.score, done.summary], [true, '0:42', '0:42']);
    await page.waitFor('.su-modal', 4000, 'the end card');
    t.eq(page.modalTitle(), 'Solved!');
    t.eq(page.text('.minigrid-end-time'), '0:42');
    t.includes(page.text('.su-modal'), 'Solved with a little help: ' + help + '.');
    t.eq(page.$('.minigrid-end-grid').textContent, squares(m, w.cells));
    page.clickText('Share', '.su-modal');
    t.eq(page.shared, ['Minigrid #' + (DAY + 1) + ' · 0:42\n' + squares(m, w.cells) + '\n' + help]);
  });

  test('revealing the last square still counts as a solve, with the help noted', async function (t) {
    var s = await start(t), page = s.page, m = s.m, c = freeze(page), last = m.whites[m.whites.length - 1];
    solve(page, m, last);
    tool(page, 'Check puzzle');
    await page.waitToast(/^No mistakes so far$/);
    select(page, last);
    c.advance(5000);
    tool(page, 'Reveal cell');
    var done = t.store.get(DONE);
    t.eq([done.won, done.score, done.summary], [true, '0:05', '0:05']);
    await page.waitFor('.su-modal', 4000, 'the end card');
    t.eq(page.modalTitle(), 'Solved!');
    t.includes(page.text('.su-modal'), 'Solved with a little help: 1 square revealed · 1 check.');
    page.clickText('Share', '.su-modal');
    t.eq(page.shared, ['Minigrid #' + (DAY + 1) + ' · 0:05\n' + squares(m, [last]) + '\n1 square revealed · 1 check']);
  });

  test('Reveal puzzle asks first, then ends the day as revealed, not solved', async function (t) {
    var s = await start(t), page = s.page, m = s.m;
    page.type(m.across[0].word);
    var before = grid(page);
    tool(page, 'Reveal puzzle');
    t.eq(page.modalTitle(), 'Reveal the whole puzzle?');
    t.includes(page.text('.su-modal'), 'today will count as revealed, not solved');
    page.clickText('Cancel', '.su-modal');
    t.eq(grid(page), before, 'Cancel changes nothing');
    t.eq(t.store.get(DONE), null);
    tool(page, 'Reveal puzzle');
    page.clickText('Reveal', '.su-modal');
    t.eq(grid(page), m.sol);
    t.eq(marked(page, 'mg-revealed'), m.whites, 'every square carries the revealed mark');
    t.eq(timer(page), 'Revealed');
    var done = t.store.get(DONE);
    t.eq([done.won, done.score, done.summary], [false, 'Revealed', 'Revealed']);
    await page.waitFor('.su-modal', 4000, 'the end card');
    t.eq(page.modalTitle(), 'Revealed');
    t.eq(page.text('.minigrid-end-time'), 'Revealed');
    t.includes(page.text('.su-modal'), 'Every square was revealed. A fresh grid is on its way.');
    page.clickText('Share', '.su-modal');
    t.eq(page.shared, ['Minigrid #' + (DAY + 1) + ' · revealed\n' + squares(m, m.whites)]);
    t.eq(t.store.get('minigrid:stats'), null);
    await reload(page);
    t.ok(!page.modal(), 'no end card on a revisit');
    t.eq(grid(page), m.sol);
    t.eq(marked(page, 'mg-revealed'), m.whites);
    t.eq(timer(page), 'Revealed');
    page.clickText('Results');
    t.eq(page.modalTitle(), 'Revealed');
  });

  /* ---------- the clock ---------- */

  test('the clock runs in real time once the first move is made', async function (t) {
    var s = await start(t), page = s.page;
    await page.sleep(1300);
    t.eq(timer(page), '0:00', 'it waits for the first move');
    t.eq(t.store.get(KEY), null);
    page.key('ArrowRight');
    t.eq(t.store.get(KEY).started, true);
    await shows(page, '0:01');
    await shows(page, '0:02');
  });

  test('the clock pauses while the tab is hidden and does not count a sleeping machine', async function (t) {
    var s = await start(t), page = s.page, c = freeze(page);
    c.advance(5000);
    await c.tick();
    t.eq(timer(page), '0:00', 'no time passes before the first move');
    page.key('ArrowRight');
    c.advance(3000);
    await shows(page, '0:03');
    hide(page, true);
    t.eq(t.store.get(KEY).ms, 3000, 'hiding the tab saves the time so far');
    c.advance(30000);
    await c.tick();
    t.eq(timer(page), '0:03', 'paused while hidden');
    page.key('ArrowLeft');
    c.advance(2000);
    await c.tick();
    t.eq(timer(page), '0:03', 'a hidden tab does not restart the clock');
    hide(page, false);
    c.advance(2000);
    await shows(page, '0:05');
    c.advance(60000);                                    // a minute between two ticks: the machine was asleep
    await c.tick();
    t.eq(timer(page), '0:05', 'the gap is not counted');
    c.advance(1000);
    await shows(page, '0:06');
    await reload(page);
    t.eq(timer(page), '0:06', 'the time is kept across a reload');
    c = freeze(page);
    c.advance(9000);
    await c.tick();
    t.eq(timer(page), '0:06', 'and the clock waits for the next move');
    page.key('ArrowRight');
    c.advance(2000);
    await shows(page, '0:08');
  });

  /* ---------- persistence ---------- */

  test('progress survives a reload: letters, marks, cursor and the finished state', async function (t) {
    var s = await start(t), page = s.page, m = s.m, e = m.across[0];
    page.type(wrongFor(e.word[0]) + e.word.slice(1));
    select(page, e.cells[0]);
    tool(page, 'Check cell');
    var shown = m.across[2].cells[1], at = m.across[1].cells[2];
    select(page, shown);
    tool(page, 'Reveal cell');
    select(page, at, 'D');
    var before = grid(page);
    await reload(page);
    t.ok(!page.modal());
    t.eq(grid(page), before, 'the letters are back');
    t.eq(marked(page, 'mg-wrong'), [e.cells[0]], 'so is the wrong mark');
    t.eq(marked(page, 'mg-revealed'), [shown], 'and the revealed square');
    t.eq(cur(page), at, 'the cursor is where it was');
    t.eq(label(page), m.at.d[at].label);
    var saved = t.store.get(KEY);
    t.eq([saved.started, saved.done, saved.checks], [true, false, 1]);
    solve(page, m);
    var done = t.store.get(DONE);
    t.eq(done.won, true);
    t.match(done.score, /^\d:\d\d$/);
    t.eq(done.summary, done.score);
    await page.waitFor('.su-modal', 4000, 'the end card');
    t.includes(page.text('.su-modal'), 'Solved with a little help: 1 square revealed · 1 check.');
    await reload(page);
    await page.sleep(300);
    t.ok(!page.modal(), 'the end card does not pop up again on a revisit');
    t.eq(grid(page), m.sol);
    t.ok(page.has('.mg-grid.mg-done') && !page.has('.mg-grid.mg-win'), 'finished, without replaying the celebration');
    t.eq(marked(page, 'mg-revealed'), [shown]);
    t.eq(timer(page), done.summary, 'the clock shows the final time');
    t.ok(!page.visible('.mg-kbd'));
    page.type('zz');
    t.eq(grid(page), m.sol);
    page.clickText('Results');
    t.eq(page.modalTitle(), 'Solved!');
    t.eq(page.text('.minigrid-end-time'), done.summary);
    t.includes(page.text('.su-modal'), 'Solved with a little help: 1 square revealed · 1 check.');
  });

  test('a finished day stays finished even when the saved grid is gone', async function (t) {
    t.store.set(DONE, { won: true, score: '2:05', summary: '2:05', at: 1 });
    var s = await start(t), page = s.page, m = s.m;
    t.ok(!page.modal());
    t.eq(grid(page), m.sol, 'the answers are shown');
    t.eq(marked(page, 'mg-revealed'), []);
    t.eq(timer(page), '2:05', 'with the recorded time');
    page.clickText('Results');
    t.eq(page.modalTitle(), 'Solved!');
    t.eq(page.text('.minigrid-end-time'), '2:05');
    await leave();                                       // (the finished page saves its grid on the way out)
    t.store.del(KEY);
    t.store.set(DONE, { won: false, score: 'Revealed', summary: 'Revealed', at: 1 });
    s = await start(t); page = s.page;
    t.eq(grid(page), m.sol);
    t.eq(marked(page, 'mg-revealed'), m.whites, 'a revealed day shows every square as revealed');
    t.eq(timer(page), 'Revealed');
    page.clickText('Results');
    t.eq(page.modalTitle(), 'Revealed');
  });

  test('a solved grid that was never recorded is recorded on the next visit; long times show hours', async function (t) {
    var m = model(await t.puzzle('minigrid', DAY));
    t.store.set(KEY, blankState(m, { fill: m.sol, ms: 3723000, done: true }));
    var page = (await start(t)).page;
    var done = t.store.get(DONE);
    t.eq([done.won, done.score, done.summary], [true, '1:02:03', '1:02:03']);
    t.eq(timer(page), '1:02:03');
    t.ok(page.has('.mg-grid.mg-done'));
    t.ok(!page.modal());
    // "Done" with a wrong grid is not believed.
    await leave();
    t.store.del(DONE);
    var fill = m.sol.slice();
    fill[m.whites[0]] = wrongFor(m.sol[m.whites[0]]);
    t.store.set(KEY, blankState(m, { fill: fill, ms: 61000, done: true }));
    page = (await start(t)).page;
    t.eq(t.store.get(DONE), null);
    t.ok(!page.has('.mg-grid.mg-done'));
    t.eq(timer(page), '1:01');
    t.eq(page.text('.mg-tools-btn'), 'Tools ▾');
  });

  test('a damaged save is ignored or cleaned up', async function (t) {
    var m = model(await t.puzzle('minigrid', DAY));
    t.store.set(KEY, { v: 1, fill: ['A', 'B'], flag: [0, 0], ms: 5000, started: true });
    var page = (await start(t)).page;
    t.eq(grid(page).join(''), '', 'a save of the wrong shape gives a fresh grid');
    t.eq(timer(page), '0:00');
    await leave();
    t.store.set(KEY, 'nonsense');
    page = (await start(t)).page;
    t.eq(grid(page).join(''), '');
    await leave();
    // The right shape, with rubbish in it: only capital letters on white squares are kept.
    var st = blankState(m, { ms: 12000, cur: { i: 999, dir: 'x' } });
    st.fill[m.whites[0]] = 'Z';
    st.fill[m.whites[1]] = 'ab';
    st.fill[m.whites[2]] = 7;
    st.fill[m.whites[3]] = 'X'; st.flag[m.whites[3]] = 2;        // revealed squares always hold the answer
    if (m.blocks.length) st.fill[m.blocks[0]] = 'Q';
    t.store.set(KEY, st);
    page = (await start(t)).page;
    var want = m.sol.map(function () { return ''; });
    want[m.whites[0]] = 'Z';
    want[m.whites[3]] = m.sol[m.whites[3]];
    t.eq(grid(page), want);
    t.eq(marked(page, 'mg-revealed'), [m.whites[3]]);
    t.eq(cur(page), m.entries[0].cells[0], 'a bad cursor falls back to the first clue');
    t.eq(timer(page), '0:12');
  });

  /* ---------- statistics ---------- */

  test('solving today counts towards the statistics and streak', async function (t) {
    var today = t.realDay();
    var s = await start(t, null), page = s.page, m = s.m;        // no ?day: today's puzzle
    t.ok(!/archive/.test(page.text('.su-sub')), 'today is not marked as archive');
    page.type(m.answer);
    t.eq(grid(page), m.sol);
    await page.waitFor('.su-modal', 4000, 'the end card');
    t.eq(page.modalTitle(), 'Solved!');
    var done = t.store.get('minigrid:done:' + today);
    t.eq(done.won, true);
    t.eq(t.store.get('minigrid:stats'), { played: 1, won: 1, streak: 1, best: 1, lastWonDay: today });
    t.eq(page.texts('.su-modal .su-stat b'), ['1', '100%', '1', '1']);
    page.closeModal();
    page.clickText('Statistics');
    t.match(page.modalTitle(), /Minigrid statistics/);
    t.includes(page.text('.su-modal .su-recent'), done.summary);
  });

  test('revealing today counts as played and breaks the streak', async function (t) {
    var today = t.realDay();
    t.store.set('minigrid:stats', { played: 4, won: 3, streak: 2, best: 2, lastWonDay: today - 1 });
    var s = await start(t, null), page = s.page;
    tool(page, 'Reveal puzzle');
    page.clickText('Reveal', '.su-modal');
    t.eq(t.store.get('minigrid:done:' + today).won, false);
    t.eq(t.store.get('minigrid:stats'), { played: 5, won: 3, streak: 0, best: 2, lastWonDay: today - 1 });
    await page.waitFor('.su-modal', 4000, 'the end card');
    t.eq(page.texts('.su-modal .su-stat b'), ['5', '60%', '0', '2']);
  });

  /* ---------- layout ---------- */

  [[DAY, ''], [WIDE, ' (8×6 grid)']].forEach(function (shape) {
  test('fits a phone screen without sideways scrolling' + shape[1], async function (t) {
    var s = await start(t, shape[0]), page = s.page, m = s.m;
    var frame = page.win.frameElement, was = [frame.style.width, frame.style.height];
    try {
      [[320, 568], [375, 667], [420, 780]].forEach(function (size) {
        // t.viewport sizes the stage, border included: add the border so the page gets exactly this size
        t.viewport(size[0] + frame.offsetWidth - frame.clientWidth, size[1] + frame.offsetHeight - frame.clientHeight);
        var root = page.doc.documentElement, wide = root.clientWidth, at = size[0] + ' px wide: ';
        function inside(sel) {
          var r = page.$(sel).getBoundingClientRect();
          t.ok(r.width > 0 && r.left >= 0 && r.right <= wide + 0.5, at + sel + ' is on screen (' + r.left + ' to ' + r.right + ')');
          return r;
        }
        t.ok(root.scrollWidth <= wide, at + 'the page does not scroll sideways (' + root.scrollWidth + ' > ' + wide + ')');
        var g = inside('.mg-grid');
        var unit = g.width / m.C;
        t.ok(Math.abs(unit - g.height / m.R) < 0.5, at + 'the squares are square (' + g.width + ' by ' + g.height + ' px for ' + m.C + ' by ' + m.R + ')');
        t.ok(unit >= 190 / Math.max(m.R, m.C) - 0.5, at + 'the squares are big enough to tap (' + unit + ' px)');
        var sq = cells(page)[m.whites[0]].getBoundingClientRect();
        t.ok(Math.abs(sq.width - sq.height) < 1.5, at + 'a square measures ' + sq.width + ' by ' + sq.height);
        inside('.mg-top'); inside('.mg-cluebar'); inside('.mg-lists');
        if (page.visible('.mg-kbd')) {
          var k = inside('.mg-kbd');
          page.$$('.mg-key').forEach(function (key) {
            var r = key.getBoundingClientRect();
            t.ok(r.left >= 0 && r.right <= wide + 0.5 && r.width >= 20, at + 'key ' + key.textContent + ' is on screen and wide enough');
          });
          var tall = page.win.innerHeight;
          t.ok(k.bottom + page.win.scrollY <= tall + 0.5, at + 'clock, clue, grid and keyboard fit on one screen (keyboard ends at ' + Math.round(k.bottom + page.win.scrollY) + ' of ' + tall + ' px)');
        }
        // Every clue fits the clue bar (long ones get smaller type).
        m.entries.forEach(function (e) {
          clueBtn(page, m, e).click();
          var bar = page.$('.mg-cluetext');
          t.eq(page.$('.mg-cluetext span').className, e.clue.length > 44 ? 'mg-long' : '', at + 'type size for ' + e.label);
          t.ok(bar.scrollWidth <= bar.clientWidth + 1, at + 'clue ' + e.label + ' fits the clue bar');
        });
        page.click('.mg-tools-btn');
        inside('.mg-menu');
        page.click('.mg-tools-btn');
      });
    } finally {
      frame.style.width = was[0];
      frame.style.height = was[1];
    }
  });
  });

  /* ---------- grids that are not square ---------- */

  test('a grid that is not square is drawn with its own rows and columns', async function (t) {
    var s = await start(t, WIDE), page = s.page, m = s.m, P = s.P;
    t.eq([P.rows, P.cols, P.size], [6, 8, undefined], 'the puzzle file gives rows and cols, not size');
    t.eq([m.R, m.C], [6, 8]);
    t.eq(P.grid, ['IFS#OMAR', 'NAILHOLE', 'ATLANTIC', 'THEVOICE', 'IONS#FIN', 'EMT##SAT']);
    t.eq(m.across.map(function (e) { return e.num + ' ' + e.word; }),
      ['1 IFS', '4 OMAR', '8 NAILHOLE', '10 ATLANTIC', '11 THEVOICE', '12 IONS', '13 FIN', '14 EMT', '15 SAT']);
    t.eq(m.down.map(function (e) { return e.num + ' ' + e.word; }),
      ['1 INATIE', '2 FATHOM', '3 SILENT', '4 OHNO', '5 MOTIFS', '6 ALICIA', '7 RECENT', '9 LAVS']);
    t.eq(cells(page).length, 48);
    t.eq(page.$('.mg-grid').getAttribute('aria-label'), 'Crossword grid, 8 wide by 6 tall');
    t.eq(marked(page, 'mg-block'), [3, 36, 43, 44], 'black squares');
    t.eq(cells(page).map(function (c) { var n = c.querySelector('.mg-num'); return n ? n.textContent : '#'; }),
      m.sol.map(function (ch, i) { return !ch ? '#' : m.num[i] ? String(m.num[i]) : ''; }), 'clue numbers');
    t.eq(page.texts('.mg-clue'), m.entries.map(function (e) { return norm(e.num + e.clue); }));
    // Eight columns of six rows, laid out as squares.
    var g = page.$('.mg-grid').getBoundingClientRect();
    t.ok(Math.abs(g.width / 8 - g.height / 6) < 0.5, 'the grid is 8 squares by 6 (' + g.width + ' by ' + g.height + ' px)');
    var first = cells(page)[0].getBoundingClientRect(), last = cells(page)[47].getBoundingClientRect();
    t.ok(Math.abs(first.top - cells(page)[7].getBoundingClientRect().top) < 0.5, 'square 8 ends the first row');
    t.ok(cells(page)[8].getBoundingClientRect().top > first.top + first.height / 2, 'square 9 starts the second row');
    t.ok(last.right <= g.right + 0.5 && last.bottom <= g.bottom + 0.5, 'the last square is inside the grid');
    t.eq(cells(page)[47].getAttribute('aria-label'), 'Row 6, column 8: blank');
    // A Down word runs down a column of the wide grid, not every fifth square.
    select(page, 3 * 8 + 3, 'D');
    t.eq(label(page), '9D');
    t.eq(marked(page, 'mg-in'), [11, 19, 27, 35], '9 Down is LAVS, four squares in column 4');
    page.key('Home');
    page.type('lavs');
    t.eq(word(page, m.at.d[11]), 'LAVS');
    t.eq(word(page, m.at.a[8]), '...L....', 'and it crosses 8 Across at its fourth letter');
  });

  test('a grid that is not square: progress is saved, solved, shared and shown again', async function (t) {
    var s = await start(t, WIDE), page = s.page, m = s.m, c = freeze(page);
    var key = 'minigrid:state:' + WIDE;
    page.type('ifsomar');
    var saved = t.store.get(key);
    t.eq([saved.fill.length, saved.flag.length], [48, 48], 'one saved square per cell');
    t.eq(saved.fill.slice(0, 8), ['I', 'F', 'S', '', 'O', 'M', 'A', 'R']);
    await reload(page);
    t.eq(word(page, m.across[0]) + word(page, m.across[1]), 'IFSOMAR', 'the letters come back after a reload');
    c = freeze(page);
    select(page, m.across[2].cells[0], 'A');
    page.type(m.answer.slice(7, -1));
    c.advance(125000);
    page.key(m.answer.slice(-1));
    t.eq(grid(page), m.sol);
    t.ok(page.has('.mg-grid.mg-done.mg-win'), 'the grid celebrates');
    var done = t.store.get('minigrid:done:' + WIDE);
    t.eq([done.won, done.summary], [true, timer(page)]);
    await page.waitFor('.su-modal', 4000, 'the end card');
    t.eq(page.modalTitle(), 'Solved!');
    var picture = squares(m, []);
    t.eq(picture.split('\n').map(function (line) { return Array.from(line).length; }), [8, 8, 8, 8, 8, 8], 'six rows of eight squares');
    t.eq(page.$('.minigrid-end-grid').textContent, picture);
    var box = page.modal().getBoundingClientRect();
    t.ok(box.left >= 0 && box.right <= page.doc.documentElement.clientWidth, 'the end card fits the screen');
    page.clickText('Share', '.su-modal');
    await page.waitToast(/Copied/);
    t.eq(page.shared, ['Minigrid #' + (WIDE + 1) + ' · ' + timer(page) + '\n' + picture + '\nClean solve']);
    page.closeModal();
    await reload(page);
    t.eq(grid(page), m.sol, 'a finished day shows its answers');
  });
});
