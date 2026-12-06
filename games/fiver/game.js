/* Fiver — find the five-letter word in six tries. */
(function () {
  'use strict';
  var h = Sunup.h, SLUG = 'fiver', ROWS = 6, COLS = 5, FLIP_MS = 260;
  var MARK = { good: '🟢', near: '🟡', miss: '⚪' };

  Sunup.shell({
    slug: SLUG,
    help:
      '<p>Find the hidden five-letter word in six tries. Every guess must be a real word.</p>' +
      '<div class="fiver-legend"><span class="fiver-tile good">A</span> right letter, right spot</div>' +
      '<div class="fiver-legend"><span class="fiver-tile near">B</span> in the word, wrong spot</div>' +
      '<div class="fiver-legend"><span class="fiver-tile miss">C</span> not in the word</div>' +
      '<p class="su-muted">A new word appears every day at midnight Eastern.</p>'
  });

  var root = document.getElementById('game');
  Promise.all([
    Sunup.loadDaily(SLUG),
    Sunup.fetchText('resources/fiver/allowed.txt').catch(function () { return ''; })
  ]).then(function (r) { start(r[0], r[1]); }).catch(function (e) { Sunup.fail(root, e); });

  // Marks each letter good / near / miss, counting repeated letters correctly.
  function judge(guess, answer) {
    var out = [], left = {}, i;
    for (i = 0; i < COLS; i++) {
      if (guess[i] === answer[i]) out[i] = 'good';
      else { out[i] = 'miss'; left[answer[i]] = (left[answer[i]] || 0) + 1; }
    }
    for (i = 0; i < COLS; i++) {
      if (out[i] !== 'good' && left[guess[i]] > 0) { out[i] = 'near'; left[guess[i]]--; }
    }
    return out;
  }

  function start(daily, allowedText) {
    var answer = String(daily.puzzle.answer).toLowerCase();
    var allowed = allowedText ? new Set(allowedText.split(/\s+/)) : null;
    var store = Sunup.state(SLUG, daily.day);
    var saved = store.get({ guesses: [] });
    var guesses = (saved.guesses || []).filter(function (g) { return typeof g === 'string' && g.length === COLS; }).slice(0, ROWS);
    var current = '', busy = false;

    var rows = [], keys = {};
    var board = h('div', { class: 'fiver-board', role: 'grid', 'aria-label': 'Guesses' });
    for (var r = 0; r < ROWS; r++) {
      var tiles = [], row = h('div', { class: 'fiver-row', role: 'row' });
      for (var c = 0; c < COLS; c++) { var t = h('div', { class: 'fiver-tile', role: 'gridcell' }); tiles.push(t); row.appendChild(t); }
      rows.push({ el: row, tiles: tiles });
      board.appendChild(row);
    }
    var note = h('div', { class: 'fiver-note', 'aria-live': 'polite' });
    var keyboard = h('div', { class: 'fiver-keys' });
    ['qwertyuiop', 'asdfghjkl', '+zxcvbnm-'].forEach(function (line) {
      var kr = h('div', { class: 'fiver-keyrow' });
      line.split('').forEach(function (ch) {
        var key = ch === '+' ? 'Enter' : ch === '-' ? 'Backspace' : ch;
        var b = h('button', {
          class: 'fiver-key' + (key.length > 1 ? ' wide' : ''), type: 'button',
          'aria-label': key === 'Backspace' ? 'Delete' : key, text: key === 'Backspace' ? '⌫' : key,
          onclick: function () { press(key); b.blur(); }
        });
        if (key.length === 1) keys[key] = b;
        kr.appendChild(b);
      });
      keyboard.appendChild(kr);
    });
    root.appendChild(board); root.appendChild(note); root.appendChild(keyboard);

    function won() { return guesses.length > 0 && guesses[guesses.length - 1] === answer; }
    function over() { return won() || guesses.length >= ROWS; }

    function paintRow(r, word, marks) {
      for (var c = 0; c < COLS; c++) {
        var t = rows[r].tiles[c], ch = word[c] || '';
        t.textContent = ch;
        t.className = 'fiver-tile' + (marks ? ' ' + marks[c] : ch ? ' filled' : '');
      }
    }
    function paintKeys() {
      var rank = { miss: 1, near: 2, good: 3 }, best = {};
      guesses.forEach(function (g) {
        judge(g, answer).forEach(function (m, i) { if (!best[g[i]] || rank[m] > rank[best[g[i]]]) best[g[i]] = m; });
      });
      Object.keys(keys).forEach(function (k) { keys[k].className = 'fiver-key' + (best[k] ? ' ' + best[k] : ''); });
    }
    function paintCurrent() { if (!over()) paintRow(guesses.length, current, null); }

    function shake(msg) {
      var el = rows[guesses.length].el;
      el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake');
      Sunup.toast(msg);
    }

    function press(key) {
      if (busy || over()) return;
      if (key === 'Enter') return submit();
      if (key === 'Backspace') { current = current.slice(0, -1); return paintCurrent(); }
      if (/^[a-z]$/.test(key) && current.length < COLS) { current += key; paintCurrent(); }
    }

    function submit() {
      if (current.length < COLS) return shake('Not enough letters');
      if (allowed && !allowed.has(current)) return shake('Not in the word list');
      if (guesses.indexOf(current) !== -1) return shake('Already guessed');
      var guess = current, r = guesses.length, marks = judge(guess, answer);
      guesses.push(guess); current = '';
      store.set({ guesses: guesses });
      busy = true;
      marks.forEach(function (m, c) {
        var t = rows[r].tiles[c];
        setTimeout(function () {
          t.classList.add('flip');
          setTimeout(function () { t.className = 'fiver-tile flip ' + m; }, FLIP_MS * .85);
        }, c * FLIP_MS);
      });
      setTimeout(function () {
        busy = false; paintKeys();
        if (over()) conclude(true);
      }, COLS * FLIP_MS + 250);
    }

    function shareText() {
      var lines = guesses.map(function (g) { return judge(g, answer).map(function (m) { return MARK[m]; }).join(''); });
      return 'Fiver #' + daily.number + ' ' + (won() ? guesses.length : 'X') + '/' + ROWS + '\n' + lines.join('\n');
    }
    function showEnd() {
      Sunup.endCard({
        heading: won() ? ['Flawless!', 'Brilliant', 'Sharp', 'Nicely done', 'Got there', 'Phew!'][guesses.length - 1] : 'So close',
        body: '<p>The word was <b style="text-transform:uppercase;letter-spacing:.08em">' + Sunup.esc(answer) + '</b>' +
          (won() ? ' — solved in ' + guesses.length + (guesses.length === 1 ? ' try.' : ' tries.') : '.') + '</p>',
        shareText: shareText()
      });
    }
    function conclude(fresh) {
      var score = (won() ? guesses.length : 'X') + '/' + ROWS;
      Sunup.finish(SLUG, daily.day, { won: won(), score: score, summary: score });
      note.innerHTML = '';
      note.appendChild(h('span', null, won() ? 'Solved in ' + guesses.length + '. ' : 'The word was ', won() ? null : h('b', { text: answer }), won() ? null : '. '));
      note.appendChild(h('button', { class: 'su-btn', type: 'button', text: 'Results', style: { marginLeft: '8px' }, onclick: showEnd }));
      if (fresh && won()) rows[guesses.length - 1].el.classList.add('win');
      if (fresh) setTimeout(showEnd, won() ? 900 : 400);
    }

    // restore
    guesses.forEach(function (g, r) { paintRow(r, g, judge(g, answer)); });
    paintKeys();
    if (over()) conclude(false);

    document.addEventListener('keydown', function (e) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (document.querySelector('.su-overlay')) return;
      var k = e.key;
      if (k === 'Enter' || k === 'Backspace') { if (k === 'Enter' && e.target && e.target.tagName === 'BUTTON') return; e.preventDefault(); press(k); }
      else if (/^[a-zA-Z]$/.test(k)) press(k.toLowerCase());
    });
  }
})();
