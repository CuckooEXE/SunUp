/* Minigrid — a small daily crossword with a clock. Most grids are 5×5, but any rectangle works.
 * Puzzle JSON (resources/minigrid/<n>.json):
 *   { size, grid: ["##FIB", "SPACE", ...], across: [{num,row,col,len,clue}], down: [...] }   '#' = block
 * (a grid that is not square has rows and cols in place of size). Answers, and the shape, are read
 * straight from the grid. Cells are numbered row by row: cell = row * COLS + col.
 */
(function () {
  'use strict';

  var SLUG = 'minigrid';
  var h = Sunup.h;
  var root = document.getElementById('game');

  var HELP =
    '<p>Fill the grid so every Across and Down answer matches its clue. The clock starts with your first move ' +
    'and pauses while the tab is hidden.</p>' +
    '<ul>' +
    '<li>Tap a square to select it. Tap it again, or press <b>Space</b>, to switch between Across and Down.</li>' +
    '<li>Type letters to fill in; <b>Backspace</b> erases. Arrow keys move around, and <b>Tab</b> / <b>Shift+Tab</b> ' +
    'jump to the next or previous clue. <b>Esc</b> hands Tab back to the page.</li>' +
    '<li><b>Tools</b> can check or reveal a square, a word or the whole grid. Wrong letters get struck through; ' +
    'revealed squares get a corner mark.</li>' +
    '</ul>' +
    '<p>Fill it all in correctly to stop the clock. There is a new grid every day.</p>';

  Sunup.shell({ slug: SLUG, help: HELP });
  Sunup.loadDaily(SLUG).then(play).catch(function (e) { Sunup.fail(root, e); });

  // 83000 -> "1:23", 3723000 -> "1:02:03"
  function fmt(ms) {
    var s = Math.max(0, Math.floor(ms / 1000));
    var m = Math.floor(s / 60), hr = Math.floor(m / 60);
    var two = function (n) { return (n < 10 ? '0' : '') + n; };
    return hr ? hr + ':' + two(m % 60) + ':' + two(s % 60) : m + ':' + two(s % 60);
  }

  function play(d) {
    var P = d.puzzle, ROWS = P.grid.length, COLS = P.grid[0].length, COUNT = ROWS * COLS;

    /* ---------- model ---------- */

    var sol = [];                      // solution letter per cell, '' for a block
    var numAt = [];                    // clue number printed in a cell (0 = none)
    var entryOf = { a: [], d: [] };    // cell -> index into `entries`, per direction
    var entries = [];                  // across first, then down: { dir, num, clue, cells, label }
    var whites = [];
    var r, c, i;
    for (r = 0; r < ROWS; r++) {
      for (c = 0; c < COLS; c++) {
        var ch = P.grid[r].charAt(c);
        sol.push(ch === '#' ? '' : ch);
        numAt.push(0);
        entryOf.a.push(-1);
        entryOf.d.push(-1);
        if (ch !== '#') whites.push(r * COLS + c);
      }
    }
    [['a', P.across], ['d', P.down]].forEach(function (pair) {
      var dir = pair[0];
      pair[1].forEach(function (e) {
        var cells = [];
        for (var k = 0; k < e.len; k++) cells.push(dir === 'a' ? e.row * COLS + e.col + k : (e.row + k) * COLS + e.col);
        var idx = entries.length;
        cells.forEach(function (ci) { entryOf[dir][ci] = idx; });
        numAt[cells[0]] = e.num;
        entries.push({ dir: dir, num: e.num, clue: e.clue, cells: cells, label: e.num + (dir === 'a' ? 'A' : 'D') });
      });
    });

    /* ---------- saved state ---------- */

    // flag: 0 = plain, 1 = checked and wrong, 2 = revealed (locked)
    var store = Sunup.state(SLUG, d.day);
    var st = restore(store.get());
    var result = Sunup.result(SLUG, d.day);

    function restore(s) {
      var ok = !!s && s.v === 1 && Array.isArray(s.fill) && s.fill.length === COUNT &&
        Array.isArray(s.flag) && s.flag.length === COUNT;
      var o = { v: 1, fill: [], flag: [], ms: 0, started: false, done: false, checks: 0, cur: { i: entries[0].cells[0], dir: 'a' } };
      for (var j = 0; j < COUNT; j++) {
        var f = ok && sol[j] && typeof s.fill[j] === 'string' && /^[A-Z]$/.test(s.fill[j]) ? s.fill[j] : '';
        var g = ok && f ? s.flag[j] : 0;
        if (g === 2) f = sol[j];
        o.fill.push(f);
        o.flag.push(g === 1 || g === 2 ? g : 0);
      }
      if (ok) {
        o.ms = typeof s.ms === 'number' && s.ms > 0 ? s.ms : 0;
        o.started = !!s.started;
        o.done = !!s.done;
        o.checks = typeof s.checks === 'number' && s.checks > 0 ? Math.floor(s.checks) : 0;
        if (s.cur && typeof s.cur.i === 'number' && sol[s.cur.i] && (s.cur.dir === 'a' || s.cur.dir === 'd')) {
          o.cur = { i: s.cur.i, dir: s.cur.dir };
        }
      }
      return o;
    }

    function isFull() { return whites.every(function (ci) { return !!st.fill[ci]; }); }
    function isSolved() { return whites.every(function (ci) { return st.fill[ci] === sol[ci]; }); }
    function allRevealed() { return whites.every(function (ci) { return st.flag[ci] === 2; }); }

    // A finished day stays finished, whatever happened to the in-progress record.
    if (result) {
      whites.forEach(function (ci) {
        st.fill[ci] = sol[ci];
        st.flag[ci] = !result.won || st.flag[ci] === 2 ? 2 : 0;      // a revealed day shows every square as revealed
      });
      st.done = true;
    } else if (st.done) {
      if (isSolved()) record(); else st.done = false;
    }

    /* ---------- clock ---------- */

    var runSince = null;               // Date.now() when the clock last started, or null while paused
    var live = false;                  // has the clock run during this visit?
    var lastTick = Date.now();
    var ticks = 0;

    function elapsed() { return st.ms + (runSince == null ? 0 : Date.now() - runSince); }
    function startClock() {
      if (st.done || runSince != null || document.hidden) return;
      st.started = true;
      live = true;
      runSince = Date.now();
      lastTick = runSince;
    }
    function stopClock() {
      if (runSince == null) return;
      st.ms += Date.now() - runSince;
      runSince = null;
    }
    function timeLabel() {
      if (st.done && result && !result.won) return 'Revealed';
      if (st.done && !st.ms && result && result.summary) return result.summary;
      return fmt(elapsed());
    }
    function save() {
      if (!st.started && !st.done) return;        // nothing worth keeping yet
      store.set({ v: 1, fill: st.fill, flag: st.flag, ms: elapsed(), started: st.started, done: st.done, checks: st.checks, cur: st.cur });
    }
    function tick() {
      var now = Date.now();
      // The machine slept or the tab was frozen without a visibility event: don't count the gap.
      if (runSince != null && now - lastTick > 4000) runSince += now - lastTick - 250;
      lastTick = now;
      if (runSince == null) return;
      timerEl.textContent = timeLabel();
      if (++ticks % 20 === 0) save();
    }
    // Any deliberate action on an unfinished puzzle starts (or resumes) the clock.
    function touch() {
      tabNative = false;
      if (!st.done) startClock();
    }

    /* ---------- DOM ---------- */

    var menuOpen = false, tabNative = false, winning = false;

    var timerEl = h('div', { class: 'mg-timer', role: 'timer', 'aria-label': 'Elapsed time', text: '0:00' });
    var toolsBtn = h('button', { class: 'su-btn mg-tools-btn', type: 'button', 'aria-haspopup': 'true', 'aria-expanded': 'false', text: 'Tools ▾' });
    var menuEl = h('div', { class: 'mg-menu', role: 'menu', hidden: true });
    var toolsWrap = h('div', { class: 'mg-tools' }, toolsBtn, menuEl);

    [
      ['Check cell', function () { check([st.cur.i]); }],
      ['Check word', function () { check(curEntry().cells); }],
      ['Check puzzle', function () { check(whites); }],
      null,
      ['Reveal cell', function () { reveal([st.cur.i]); }],
      ['Reveal word', function () { reveal(curEntry().cells); }],
      ['Reveal puzzle', function () {
        confirmThen('Reveal the whole puzzle?', 'Every answer will be filled in and today will count as revealed, not solved.', 'Reveal', function () { reveal(whites); });
      }],
      null,
      ['Clear', function () {
        confirmThen('Clear the grid?', 'Your letters will be erased. Revealed squares stay, and the clock keeps running.', 'Clear', clearGrid);
      }]
    ].forEach(function (item) {
      if (!item) { menuEl.appendChild(h('hr')); return; }
      menuEl.appendChild(h('button', {
        type: 'button', role: 'menuitem', text: item[0],
        onclick: function () { setMenu(false); focusGrid(); item[1](); }
      }));
    });
    toolsBtn.addEventListener('click', function () {
      if (st.done) showEnd(); else setMenu(!menuOpen);
    });

    var clueLabel = h('b', { class: 'mg-cluenum' });
    var clueText = h('span');
    var clueBar = h('div', { class: 'mg-cluebar' },
      h('button', { class: 'mg-nav', type: 'button', 'aria-label': 'Previous clue', text: '‹', onclick: function () { touch(); stepClue(-1); after(); focusGrid(); } }),
      h('div', { class: 'mg-cluetext', 'aria-live': 'polite', title: 'Switch direction', onclick: function () { touch(); flip(); after(); focusGrid(); } }, clueLabel, clueText),
      h('button', { class: 'mg-nav', type: 'button', 'aria-label': 'Next clue', text: '›', onclick: function () { touch(); stepClue(1); after(); focusGrid(); } }));

    var cellEls = [], letterEls = [];
    var gridEl = h('div', { class: 'mg-grid', role: 'group', tabindex: '0', 'aria-label': 'Crossword grid, ' + COLS + ' wide by ' + ROWS + ' tall' });
    gridEl.style.setProperty('--mg-cols', String(COLS));
    gridEl.style.setProperty('--mg-rows', String(ROWS));
    gridEl.style.setProperty('--mg-span', String(Math.max(ROWS, COLS)));    // the longer side sets the square size
    for (i = 0; i < COUNT; i++) {
      var cell = h('div', { class: sol[i] ? 'mg-cell' : 'mg-cell mg-block', 'data-i': String(i) });
      cell.style.setProperty('--d', String(Math.floor(i / COLS) + (i % COLS)));
      var letter = null;
      if (sol[i]) {
        letter = h('span', { class: 'mg-letter' });
        cell.appendChild(h('span', { class: 'mg-num', 'aria-hidden': 'true', text: numAt[i] ? String(numAt[i]) : '' }));
        cell.appendChild(letter);
      } else {
        cell.setAttribute('aria-hidden', 'true');
      }
      cellEls.push(cell);
      letterEls.push(letter);
      gridEl.appendChild(cell);
    }
    gridEl.addEventListener('click', function (e) {
      var el = closest(e.target, 'mg-cell');
      if (!el) return;
      var ci = parseInt(el.getAttribute('data-i'), 10);
      if (!sol[ci]) return;
      touch();
      if (ci === st.cur.i) flip(); else st.cur.i = ci;
      after();
    });

    var kbd = h('div', { class: 'mg-kbd', 'aria-label': 'Letter keyboard' });
    ['QWERTYUIOP', 'ASDFGHJKL', '^ZXCVBNM<'].forEach(function (row) {
      var rowEl = h('div', { class: 'mg-krow' });
      row.split('').forEach(function (k) {
        var special = k === '<' || k === '^';
        rowEl.appendChild(h('button', {
          class: 'mg-key' + (special ? ' mg-key-wide' : ''), type: 'button', tabindex: '-1', 'data-k': k,
          'aria-label': k === '<' ? 'Backspace' : k === '^' ? 'Switch direction' : k,
          text: k === '<' ? '⌫' : k === '^' ? '⇄' : k
        }));
      });
      kbd.appendChild(rowEl);
    });
    kbd.addEventListener('mousedown', function (e) { e.preventDefault(); });   // keep focus where it is
    kbd.addEventListener('click', function (e) {
      var el = closest(e.target, 'mg-key');
      if (!el) return;
      var k = el.getAttribute('data-k');
      if (k === '<') backspace();
      else if (k === '^') { touch(); flip(); after(); }
      else typeLetter(k);
    });

    var clueBtns = [];
    function listFor(dir, title) {
      var ol = h('ol', { class: 'mg-list' });
      entries.forEach(function (e, k) {
        if (e.dir !== dir) return;
        var b = h('button', { class: 'mg-clue', type: 'button', 'data-e': String(k) },
          h('b', { text: String(e.num) }), h('span', { text: e.clue }));
        clueBtns[k] = b;
        ol.appendChild(h('li', null, b));
      });
      return h('section', { class: 'mg-listbox' }, h('h2', { text: title }), ol);
    }
    var lists = h('div', { class: 'mg-lists' }, listFor('a', 'Across'), listFor('d', 'Down'));
    lists.addEventListener('click', function (e) {
      var el = closest(e.target, 'mg-clue');
      if (!el) return;
      touch();
      goEntry(entries[parseInt(el.getAttribute('data-e'), 10)]);
      after();
      focusGrid();
    });

    root.appendChild(h('div', { class: 'mg-layout' },
      h('div', { class: 'mg-play' }, h('div', { class: 'mg-top' }, timerEl, toolsWrap), clueBar, gridEl, kbd),
      lists));

    function closest(node, cls) {
      while (node && node !== root) {
        if (node.classList && node.classList.contains(cls)) return node;
        node = node.parentNode;
      }
      return null;
    }
    function focusGrid() {
      try { gridEl.focus({ preventScroll: true }); } catch (err) { /* older browsers */ }
    }
    function setMenu(open) {
      menuOpen = open;
      if (open) menuEl.removeAttribute('hidden'); else menuEl.setAttribute('hidden', '');
      toolsBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
    function confirmThen(title, text, verb, fn) {
      Sunup.modal({ title: title, body: '<p>' + Sunup.esc(text) + '</p>', actions: [{ label: 'Cancel' }, { label: verb, primary: true, onClick: fn }] });
    }

    function paint() {
      var cur = st.cur, e = curEntry(), inEntry = {};
      e.cells.forEach(function (ci) { inEntry[ci] = true; });
      whites.forEach(function (ci) {
        var cls = 'mg-cell';
        if (inEntry[ci]) cls += ' mg-in';
        if (ci === cur.i) cls += ' mg-cur';
        if (st.flag[ci] === 1) cls += ' mg-wrong';
        if (st.flag[ci] === 2) cls += ' mg-revealed';
        cellEls[ci].className = cls;
        letterEls[ci].textContent = st.fill[ci];
        cellEls[ci].setAttribute('aria-label',
          'Row ' + (Math.floor(ci / COLS) + 1) + ', column ' + (ci % COLS + 1) + ': ' + (st.fill[ci] || 'blank') +
          (st.flag[ci] === 1 ? ', marked wrong' : st.flag[ci] === 2 ? ', revealed' : ''));
      });
      gridEl.className = 'mg-grid' + (st.done ? ' mg-done' : '') + (winning ? ' mg-win' : '');
      clueLabel.textContent = e.label;
      clueText.textContent = e.clue;
      clueText.className = e.clue.length > 44 ? 'mg-long' : '';       // long clues get smaller type
      var cross = entryOf[cur.dir === 'a' ? 'd' : 'a'][cur.i];
      entries.forEach(function (en, k) {
        var filled = !st.done && en.cells.every(function (ci) { return !!st.fill[ci]; });
        clueBtns[k].className = 'mg-clue' + (en === e ? ' mg-active' : k === cross ? ' mg-cross' : '') + (filled ? ' mg-filled' : '');
        if (en === e) clueBtns[k].setAttribute('aria-current', 'true'); else clueBtns[k].removeAttribute('aria-current');
      });
      timerEl.textContent = timeLabel();
      toolsBtn.textContent = st.done ? 'Results' : 'Tools ▾';
      kbd.className = 'mg-kbd' + (st.done ? ' mg-kbd-off' : '');
    }

    /* ---------- moving around ---------- */

    function entryAt(ci, dir) { return entries[entryOf[dir][ci]]; }
    function curEntry() { return entryAt(st.cur.i, st.cur.dir); }
    function flip() { st.cur.dir = st.cur.dir === 'a' ? 'd' : 'a'; }
    function firstGap(e) {
      for (var k = 0; k < e.cells.length; k++) if (!st.fill[e.cells[k]]) return e.cells[k];
      return -1;
    }
    // Select an entry: its first empty square, or its first square when it is full.
    function goEntry(e) {
      var g = firstGap(e);
      st.cur = { i: g < 0 ? e.cells[0] : g, dir: e.dir };
    }
    function stepClue(delta) {
      var k = entries.indexOf(curEntry());
      goEntry(entries[(k + delta + entries.length) % entries.length]);
    }
    function moveBy(dr, dc) {
      st.cur.dir = dc ? 'a' : 'd';
      var rr = Math.floor(st.cur.i / COLS) + dr, cc = st.cur.i % COLS + dc;
      while (rr >= 0 && rr < ROWS && cc >= 0 && cc < COLS) {
        if (sol[rr * COLS + cc]) { st.cur.i = rr * COLS + cc; return; }
        rr += dr;
        cc += dc;
      }
    }
    // After a move that changed nothing in the grid.
    function after() { save(); paint(); }

    /* ---------- editing ---------- */

    function typeLetter(ch) {
      if (st.done) return;
      touch();
      var ci = st.cur.i, wasEmpty = !st.fill[ci];
      if (st.flag[ci] !== 2) { st.fill[ci] = ch; st.flag[ci] = 0; }
      var e = curEntry(), n = e.cells.length, pos = e.cells.indexOf(ci), k;
      if (wasEmpty) {
        // on to the next empty square of this word (wrapping), else the next clue that still has one
        var next = -1;
        for (k = 1; k < n && next < 0; k++) {
          if (!st.fill[e.cells[(pos + k) % n]]) next = e.cells[(pos + k) % n];
        }
        if (next >= 0) {
          st.cur.i = next;
        } else {
          var at = entries.indexOf(e), moved = false;
          for (k = 1; k < entries.length && !moved; k++) {
            var f = entries[(at + k) % entries.length];
            if (firstGap(f) >= 0) { goEntry(f); moved = true; }
          }
          if (!moved && pos < n - 1) st.cur.i = e.cells[pos + 1];
        }
      } else if (pos < n - 1) {
        st.cur.i = e.cells[pos + 1];          // overwriting: just step along the word
      }
      commit();
    }

    function erase(ci) {
      if (st.flag[ci] === 2) return;           // revealed squares are locked
      st.fill[ci] = '';
      st.flag[ci] = 0;
    }
    function backspace() {
      if (st.done) return;
      touch();
      var ci = st.cur.i;
      if (st.fill[ci] && st.flag[ci] !== 2) {
        erase(ci);
      } else {
        var e = curEntry(), pos = e.cells.indexOf(ci);
        if (pos > 0) {
          st.cur.i = e.cells[pos - 1];
          erase(st.cur.i);
        } else {
          var k = entries.indexOf(e);
          var p = entries[(k - 1 + entries.length) % entries.length];
          st.cur = { i: p.cells[p.cells.length - 1], dir: p.dir };
        }
      }
      after();
    }
    function del() {
      if (st.done) return;
      touch();
      erase(st.cur.i);
      after();
    }

    function check(cells) {
      if (st.done) return;
      touch();
      var looked = 0, wrong = 0;
      cells.forEach(function (ci) {
        if (!st.fill[ci] || st.flag[ci] === 2) return;
        looked++;
        if (st.fill[ci] !== sol[ci]) { st.flag[ci] = 1; wrong++; }
      });
      if (looked) st.checks++;
      Sunup.toast(!looked ? 'Nothing to check there yet' : !wrong ? 'No mistakes so far' : wrong === 1 ? '1 letter is wrong' : wrong + ' letters are wrong');
      after();
    }
    function reveal(cells) {
      if (st.done) return;
      touch();
      cells.forEach(function (ci) { st.fill[ci] = sol[ci]; st.flag[ci] = 2; });
      commit();
    }
    function clearGrid() {
      if (st.done) return;
      touch();
      whites.forEach(erase);
      goEntry(entries[0]);
      after();
    }

    // After a change to the letters: finish if the grid is right, complain if it is full and wrong.
    function commit() {
      if (isFull()) {
        if (isSolved()) { finish(); return; }
        Sunup.toast('The grid is full, but something is off');
      }
      after();
    }

    /* ---------- finishing ---------- */

    function record() {
      var t = fmt(st.ms);
      Sunup.finish(SLUG, d.day, allRevealed()
        ? { won: false, score: 'Revealed', summary: 'Revealed' }
        : { won: true, score: t, summary: t });
      result = Sunup.result(SLUG, d.day);
    }
    function finish() {
      stopClock();
      st.done = true;
      record();
      setMenu(false);
      save();
      winning = true;
      paint();
      setTimeout(showEnd, 1200);
    }

    function hintLine() {
      var shown = whites.filter(function (ci) { return st.flag[ci] === 2; }).length;
      var bits = [];
      if (shown) bits.push(shown + (shown === 1 ? ' square revealed' : ' squares revealed'));
      if (st.checks) bits.push(st.checks + (st.checks === 1 ? ' check' : ' checks'));
      return bits.join(' · ');
    }
    function emojiGrid() {
      var rows = [];
      for (var rr = 0; rr < ROWS; rr++) {
        var line = '';
        for (var cc = 0; cc < COLS; cc++) {
          var ci = rr * COLS + cc;
          line += !sol[ci] ? '⬛' : st.flag[ci] === 2 ? '🟨' : '🟦';
        }
        rows.push(line);
      }
      return rows.join('\n');
    }
    function showEnd() {
      var won = result ? result.won : !allRevealed();
      var t = timeLabel(), hints = hintLine();
      var note = !won ? 'Every square was revealed. A fresh grid is on its way.'
        : hints ? 'Solved with a little help: ' + hints + '.'
        : 'No checks, no reveals. A clean solve!';
      var body = h('div', null,
        h('div', { class: 'minigrid-end-time', text: won ? t : 'Revealed' }),
        h('p', { text: note }),
        h('pre', { class: 'minigrid-end-grid', 'aria-hidden': 'true', text: emojiGrid() }));
      var share = 'Minigrid #' + d.number + ' · ' + (won ? t : 'revealed') + '\n' + emojiGrid() +
        (won ? '\n' + (hints || 'Clean solve') : '');
      Sunup.endCard({ heading: won ? 'Solved!' : 'Revealed', body: body, shareText: share });
    }

    /* ---------- input ---------- */

    document.addEventListener('keydown', function (e) {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      if (document.querySelector('.su-overlay')) return;            // a dialog is open
      var k = e.key;
      if (menuOpen) {
        if (k === 'Escape') { setMenu(false); toolsBtn.focus(); e.preventDefault(); }
        return;                                                     // let the menu be used normally
      }
      var tag = e.target && e.target.tagName;
      var onControl = tag === 'BUTTON' || tag === 'A' || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if (onControl && (k === 'Enter' || k === ' ' || k === 'Spacebar' || k === 'Tab')) return;
      if (/^[a-zA-Z]$/.test(k)) { typeLetter(k.toUpperCase()); e.preventDefault(); return; }
      switch (k) {
        case 'Backspace': backspace(); break;
        case 'Delete': del(); break;
        case 'ArrowLeft': touch(); moveBy(0, -1); after(); break;
        case 'ArrowRight': touch(); moveBy(0, 1); after(); break;
        case 'ArrowUp': touch(); moveBy(-1, 0); after(); break;
        case 'ArrowDown': touch(); moveBy(1, 0); after(); break;
        case ' ': case 'Spacebar': touch(); flip(); after(); break;
        case 'Enter': touch(); stepClue(1); after(); break;
        case 'Tab':
          if (tabNative) return;                                    // Esc was pressed: normal focus order
          touch(); stepClue(e.shiftKey ? -1 : 1); after();
          break;
        case 'Home': touch(); st.cur.i = curEntry().cells[0]; after(); break;
        case 'End': touch(); st.cur.i = curEntry().cells[curEntry().cells.length - 1]; after(); break;
        case 'Escape': tabNative = true; return;
        default: return;
      }
      e.preventDefault();
    });

    document.addEventListener('click', function (e) {
      if (menuOpen && !toolsWrap.contains(e.target)) setMenu(false);
    });
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) { stopClock(); save(); }
      else if (live && !st.done) startClock();
    });
    window.addEventListener('pagehide', function () { stopClock(); save(); });
    setInterval(tick, 250);

    paint();
  }
})();
