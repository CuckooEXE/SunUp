/* Fourfold — sort sixteen words into four hidden groups of four.
 * Puzzle file: { groups: [{ title, level: 0..3, words: [4] } × 4] }
 * Saved state: { order: [words still on the board], guesses: [[4 words] …], solved: [levels], mistakes: n }
 */
(function () {
  'use strict';

  var SLUG = 'fourfold';
  var MAX_MISTAKES = 4;
  var SQUARES = ['🟩', '🟨', '🟥', '🟪'];
  var LEVEL_NAMES = ['Straightforward', 'Takes a second look', 'Tricky', 'Devious'];

  /* ---------- pure logic (no DOM; unit-tested with jsc) ---------- */

  function has(obj, key) { return Object.prototype.hasOwnProperty.call(obj, key); }

  // { WORD: level } for every word in the puzzle.
  function wordLevels(puzzle) {
    var map = {};
    puzzle.groups.forEach(function (g) { g.words.forEach(function (w) { map[w] = g.level; }); });
    return map;
  }
  function groupOf(puzzle, level) {
    for (var i = 0; i < puzzle.groups.length; i++) if (puzzle.groups[i].level === level) return puzzle.groups[i];
    return null;
  }
  function allWords(puzzle) {
    var out = [];
    puzzle.groups.forEach(function (g) { g.words.forEach(function (w) { out.push(w); }); });
    return out;
  }
  function guessKey(words) { return words.slice().sort().join('|'); }

  // What a pick of four words amounts to, given the guesses so far.
  // → { type: 'repeat' } | { type: 'correct', level } | { type: 'wrong', oneAway: bool }
  function judge(puzzle, guesses, pick) {
    var key = guessKey(pick), i;
    for (i = 0; i < guesses.length; i++) if (guessKey(guesses[i]) === key) return { type: 'repeat' };
    var levels = wordLevels(puzzle), counts = [0, 0, 0, 0], best = 0;
    pick.forEach(function (w) { counts[levels[w]] += 1; });
    for (i = 0; i < 4; i++) best = Math.max(best, counts[i]);
    if (best === 4) return { type: 'correct', level: levels[pick[0]] };
    return { type: 'wrong', oneAway: best === 3 };
  }

  function remainingWords(puzzle, solved) {
    var out = [];
    puzzle.groups.forEach(function (g) {
      if (solved.indexOf(g.level) < 0) g.words.forEach(function (w) { out.push(w); });
    });
    return out;
  }
  function remainingLevels(solved) {
    return [0, 1, 2, 3].filter(function (l) { return solved.indexOf(l) < 0; });
  }
  function outcome(st) {
    if (st.solved.length === 4) return 'won';
    if (st.mistakes >= MAX_MISTAKES) return 'lost';
    return '';
  }

  // Rebuild a trustworthy state from whatever was saved. Solved groups and mistakes are re-derived
  // from the guess list; returns null when the save does not belong to this puzzle.
  function restore(puzzle, saved) {
    if (!saved || typeof saved !== 'object' || !Array.isArray(saved.guesses)) return null;
    var levels = wordLevels(puzzle), solved = [], mistakes = 0, seen = {}, guesses = [];
    for (var i = 0; i < saved.guesses.length; i++) {
      var g = saved.guesses[i];
      if (!Array.isArray(g) || g.length !== 4) return null;
      if (solved.length === 4 || mistakes >= MAX_MISTAKES) return null;
      var own = {};
      for (var j = 0; j < 4; j++) {
        if (typeof g[j] !== 'string' || !has(levels, g[j]) || has(own, g[j])) return null;
        if (solved.indexOf(levels[g[j]]) >= 0) return null;
        own[g[j]] = true;
      }
      var key = guessKey(g);
      if (has(seen, key)) return null;
      seen[key] = true;
      var verdict = judge(puzzle, [], g);
      if (verdict.type === 'correct') solved.push(verdict.level); else mistakes += 1;
      guesses.push(g.slice());
    }
    var left = remainingWords(puzzle, solved), order = [];
    if (Array.isArray(saved.order)) {
      var used = {};
      saved.order.forEach(function (w) {
        if (typeof w === 'string' && left.indexOf(w) >= 0 && !has(used, w)) { used[w] = true; order.push(w); }
      });
    }
    if (order.length !== left.length) order = left;
    return { order: order, guesses: guesses, solved: solved, mistakes: mistakes };
  }

  function summaryText(won, mistakes) {
    if (!won) return 'Missed';
    return mistakes ? mistakes + (mistakes === 1 ? ' mistake' : ' mistakes') : 'Perfect';
  }
  // Heading line, then one row of four squares per guess, in the order the guesses were made.
  function shareText(number, puzzle, st) {
    var levels = wordLevels(puzzle), won = st.solved.length === 4;
    var rows = st.guesses.map(function (g) {
      return g.map(function (w) { return SQUARES[levels[w]]; }).join('');
    });
    return ['Fourfold #' + number + ' · ' + summaryText(won, st.mistakes)].concat(rows).join('\n');
  }

  var Logic = {
    MAX_MISTAKES: MAX_MISTAKES, wordLevels: wordLevels, groupOf: groupOf, allWords: allWords, guessKey: guessKey,
    judge: judge, remainingWords: remainingWords, remainingLevels: remainingLevels, outcome: outcome,
    restore: restore, summaryText: summaryText, shareText: shareText
  };
  if (typeof document === 'undefined') {            // running under a bare JS engine for tests
    if (typeof globalThis !== 'undefined') globalThis.FourfoldLogic = Logic;
    return;
  }

  /* ---------- page ---------- */

  var h = Sunup.h;
  var root = document.getElementById('game');
  var reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  function ms(n) { return reduced ? 0 : n; }

  var HELP = '<div class="ff-scope">' +
    '<p>Sixteen words hide <b>four groups of four</b>. Work out what links them.</p>' +
    '<ul>' +
    '<li>Tap four words, then press <b>Submit</b>.</li>' +
    '<li>A correct group locks in and shows its link.</li>' +
    '<li>You can make <b>four mistakes</b>. “One away” means three of your four belong together.</li>' +
    '<li>Some words are bait: they look at home in more than one group, but only one full solution exists.</li>' +
    '</ul>' +
    '<p>Each puzzle has one group of each shade:</p>' +
    '<ul class="ff-key">' +
    LEVEL_NAMES.map(function (name, i) {
      return '<li><span class="ff-swatch" data-level="' + i + '"></span>' + Sunup.esc(name) + '</li>';
    }).join('') +
    '</ul>' +
    '<p class="su-muted">Links can be meanings, but also hidden words, sound-alikes, shared beginnings or endings, and words that go before or after another word.</p>' +
    '</div>';

  Sunup.shell({ slug: SLUG, help: HELP });

  Sunup.loadDaily(SLUG).then(function (d) {
    var puzzle = d.puzzle, day = d.day;
    var store = Sunup.state(SLUG, day);
    var done = Sunup.result(SLUG, day);
    var st = restore(puzzle, store.get());
    var orphanResult = false;                 // a recorded result whose guess list is gone or unfinished
    if (!st) st = { order: Sunup.shuffle(allWords(puzzle), Sunup.rng(day)), guesses: [], solved: [], mistakes: 0 };
    if (done && !outcome(st)) { orphanResult = true; st = { order: [], guesses: [], solved: [], mistakes: 0 }; }
    if (!done && outcome(st)) record();       // state says finished but the result was never written

    var selected = [];                        // words currently picked, in pick order
    var busy = false;                         // true while an animation owns the board
    var tiles = {};                           // word → button
    var refocus = false;                      // keyboard focus was on the board when a guess went in

    /* ----- skeleton ----- */
    var solvedEl = h('ul', { class: 'ff-solved', 'aria-label': 'Groups found', 'aria-live': 'polite' });
    var gridEl = h('div', { class: 'ff-grid', role: 'group', 'aria-label': 'Words' });
    var pipsEl = h('span', { class: 'ff-pips', role: 'img' });
    var statusEl = h('div', { class: 'ff-status' }, h('span', { text: 'Mistakes left' }), pipsEl);
    var btnShuffle = h('button', { class: 'su-btn', type: 'button', text: 'Shuffle', onclick: onShuffle });
    var btnClear = h('button', { class: 'su-btn', type: 'button', text: 'Deselect all', onclick: onClear });
    var btnSubmit = h('button', { class: 'su-btn su-btn-primary', type: 'button', text: 'Submit', onclick: onSubmit });
    var controlsEl = h('div', { class: 'ff-controls' }, btnShuffle, btnClear, btnSubmit);
    var resultEl = h('div', { class: 'ff-result' });
    var measurer = h('span', { class: 'ff-measure', 'aria-hidden': 'true' });
    root.appendChild(h('p', { class: 'ff-lead', text: 'Find four groups of four.' }));
    root.appendChild(h('div', { class: 'ff-board' }, solvedEl, gridEl));
    root.appendChild(statusEl);
    root.appendChild(controlsEl);
    root.appendChild(resultEl);
    document.body.appendChild(measurer);

    gridEl.addEventListener('keydown', onGridKey);
    var resizeTimer = null;
    window.addEventListener('resize', function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(fitAll, 120);
    });

    /* ----- first paint ----- */
    st.solved.forEach(function (level) { solvedEl.appendChild(bar(level, false)); });
    if (outcome(st) || orphanResult) {
      remainingLevels(st.solved).forEach(function (level) { solvedEl.appendChild(bar(level, false)); });
      showFinished();
    } else {
      st.order.forEach(function (w) { tiles[w] = tile(w); });
      layout(st.order);
      fitAll();
      if (document.fonts && document.fonts.ready && document.fonts.ready.then) document.fonts.ready.then(fitAll);
    }
    updatePips();
    updateControls();

    /* ----- builders ----- */
    function tile(word) {
      return h('button', {
        class: 'ff-tile', type: 'button', 'aria-pressed': 'false', 'data-word': word,
        onclick: function () { toggle(word); }
      }, h('span', { class: 'ff-label', text: word }));
    }
    function bar(level, animate) {
      var g = groupOf(puzzle, level);
      return h('li', { class: 'ff-bar' + (animate ? ' ff-pop' : ''), 'data-level': String(level) },
        h('span', { class: 'ff-bar-title', text: g.title }),
        h('span', { class: 'ff-bar-words', text: g.words.join(', ') }));
    }
    // Put the tile buttons into the grid in the given order (existing nodes are moved, not rebuilt).
    function layout(order) {
      order.forEach(function (w) { gridEl.appendChild(tiles[w]); });
    }

    /* ----- sizing: shrink the label of any tile whose longest word would overflow ----- */
    var MIN_TYPE = 8;      // px; smaller than this is not readable
    // The largest type size, at or below the tile's own, at which `text` is no wider than `avail`.
    function sizeFor(text, base, avail) {
      measurer.style.fontSize = '';
      measurer.textContent = text;
      var width = measurer.offsetWidth || text.length * base * 0.72, size = base;
      if (width > avail) {
        size = Math.floor(base * avail / width * 10) / 10;
        // Small text is set a little wider than a straight scale-down predicts: measure again at the
        // new size and keep going until it really fits.
        for (var i = 0; i < 6 && size > 4; i++) {
          measurer.style.fontSize = size + 'px';
          var now = measurer.offsetWidth;
          if (!now || now <= avail) break;
          size = Math.floor(size * avail / now * 10) / 10 - 0.1;
        }
        measurer.style.fontSize = '';
      }
      return size;
    }
    function fitTile(btn) {
      var label = btn.firstChild, word = btn.getAttribute('data-word');
      label.style.fontSize = '';
      label.textContent = word;
      var avail = btn.clientWidth - 10;
      if (avail <= 0) return;
      var base = parseFloat(window.getComputedStyle(measurer).fontSize) || 15;
      var longest = '';
      word.split(' ').forEach(function (p) { if (p.length > longest.length) longest = p; });
      var size = sizeFor(longest, base, avail);
      if (size < MIN_TYPE && longest.length >= 8) {
        // Too long to stay readable on one line (BREASTSTROKE on a 320 px phone): break the word in
        // two at a soft hyphen and size the halves instead.
        var cut = Math.ceil(longest.length / 2);
        label.textContent = word.replace(longest, longest.slice(0, cut) + '\u00AD' + longest.slice(cut));
        size = sizeFor(longest.slice(0, cut) + '-', base, avail);
      }
      if (size < base) label.style.fontSize = Math.max(MIN_TYPE, size) + 'px';
    }
    function fitAll() {
      Object.keys(tiles).forEach(function (w) { if (tiles[w].isConnected) fitTile(tiles[w]); });
    }

    /* ----- small view updates ----- */
    function save() { store.set({ order: st.order, guesses: st.guesses, solved: st.solved, mistakes: st.mistakes }); }
    function record() {
      var won = outcome(st) === 'won';
      Sunup.finish(SLUG, day, {
        won: won,
        score: st.mistakes + (st.mistakes === 1 ? ' mistake' : ' mistakes'),
        summary: summaryText(won, st.mistakes)
      });
    }
    function updatePips() {
      var left = Math.max(0, MAX_MISTAKES - st.mistakes);
      pipsEl.textContent = '';
      for (var i = 0; i < MAX_MISTAKES; i++) pipsEl.appendChild(h('span', { class: 'ff-pip' + (i < left ? '' : ' ff-used') }));
      pipsEl.setAttribute('aria-label', left + ' of ' + MAX_MISTAKES + ' mistakes left');
    }
    function updateControls() {
      var over = !!outcome(st) || orphanResult;
      btnShuffle.disabled = busy || over;
      btnClear.disabled = busy || over || selected.length === 0;
      btnSubmit.disabled = busy || over || selected.length !== 4;
    }
    function paintSelection() {
      Object.keys(tiles).forEach(function (w) {
        tiles[w].setAttribute('aria-pressed', selected.indexOf(w) >= 0 ? 'true' : 'false');
      });
    }

    /* ----- input ----- */
    function toggle(word) {
      if (busy || outcome(st)) return;
      var at = selected.indexOf(word);
      if (at >= 0) selected.splice(at, 1);
      else if (selected.length < 4) selected.push(word);
      else return;
      paintSelection();
      updateControls();
    }
    function onClear() {
      if (busy) return;
      selected = [];
      paintSelection();
      updateControls();
    }
    function onShuffle() {
      if (busy || outcome(st)) return;
      st.order = Sunup.shuffle(st.order);
      save();
      flip(function () { layout(st.order); });
    }
    function onGridKey(e) {
      var step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -4, ArrowDown: 4 }[e.key];
      if (!step || !e.target.classList || !e.target.classList.contains('ff-tile')) return;
      var kids = Array.prototype.slice.call(gridEl.children);
      var to = kids.indexOf(e.target) + step;
      if (to < 0 || to >= kids.length) return;
      e.preventDefault();
      kids[to].focus();
    }

    function onSubmit() {
      if (busy || outcome(st) || selected.length !== 4) return;
      var pick = selected.slice();
      var verdict = judge(puzzle, st.guesses, pick);
      if (verdict.type === 'repeat') { Sunup.toast('Already guessed'); return; }
      // Submit is about to be disabled (and would drop focus), so remember where focus was.
      refocus = document.activeElement === btnSubmit || gridEl.contains(document.activeElement);
      st.guesses.push(pick);
      if (verdict.type === 'correct') {
        st.solved.push(verdict.level);
        st.order = st.order.filter(function (w) { return pick.indexOf(w) < 0; });
        save();
        if (outcome(st)) record();
        busy = true;
        updateControls();
        celebrate(pick, verdict.level);
      } else {
        st.mistakes += 1;
        save();
        updatePips();
        shake(pick);
        if (outcome(st)) {
          record();
          busy = true;
          selected = [];
          updateControls();
          setTimeout(function () { paintSelection(); revealRest(); }, ms(750));
        } else if (verdict.oneAway) {
          Sunup.toast('One away');
        }
      }
    }

    /* ----- animation ----- */
    // FLIP: run `mutate` (which reorders the grid), then slide every tile from where it was.
    function flip(mutate, then) {
      var els = Array.prototype.slice.call(gridEl.children);
      var before = els.map(function (el) { return el.getBoundingClientRect(); });
      mutate();
      var moved = [];
      if (!reduced) {
        els.forEach(function (el, i) {
          if (!el.isConnected) return;
          var now = el.getBoundingClientRect();
          var dx = before[i].left - now.left, dy = before[i].top - now.top;
          if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
          el.classList.remove('ff-moving');
          el.style.transition = 'none';
          el.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
          moved.push(el);
        });
      }
      if (!moved.length) { if (then) then(); return; }
      void gridEl.offsetWidth;                          // commit the starting positions
      moved.forEach(function (el) {
        el.style.transition = '';
        el.classList.add('ff-moving');
        el.style.transform = '';
      });
      setTimeout(function () {
        moved.forEach(function (el) { el.classList.remove('ff-moving'); });
        if (then) then();
      }, 400);
    }
    function shake(words) {
      words.forEach(function (w) {
        var el = tiles[w];
        el.classList.remove('ff-shake');
        void el.offsetWidth;
        el.classList.add('ff-shake');
        setTimeout(function () { el.classList.remove('ff-shake'); }, 460);
      });
    }
    // Slide a group's tiles to the top row, then swap them for the coloured bar.
    function lockIn(words, level, then) {
      var rest = Array.prototype.slice.call(gridEl.children)
        .map(function (el) { return el.getAttribute('data-word'); })
        .filter(function (w) { return words.indexOf(w) < 0; });
      flip(function () { layout(words.concat(rest)); }, function () {
        var hadFocus = refocus || gridEl.contains(document.activeElement);
        words.forEach(function (w) { tiles[w].remove(); delete tiles[w]; });
        solvedEl.appendChild(bar(level, true));
        if (hadFocus && gridEl.firstChild) gridEl.firstChild.focus();
        setTimeout(then, ms(380));
      });
    }
    function celebrate(pick, level) {
      pick.forEach(function (w, i) {
        var el = tiles[w];
        el.style.animationDelay = (i * 70) + 'ms';
        el.classList.add('ff-hop');
      });
      setTimeout(function () {
        pick.forEach(function (w) { tiles[w].classList.remove('ff-hop'); tiles[w].style.animationDelay = ''; });
        lockIn(pick, level, function () {
          selected = [];
          busy = false;
          paintSelection();
          updateControls();
          if (outcome(st)) { showFinished(); setTimeout(showEnd, ms(350)); }
        });
      }, ms(560));
    }
    // Out of mistakes: show the groups that were not found, easiest first.
    function revealRest() {
      var queue = remainingLevels(st.solved);
      (function next() {
        if (!queue.length) {
          busy = false;
          showFinished();
          setTimeout(showEnd, ms(450));
          return;
        }
        var level = queue.shift();
        lockIn(groupOf(puzzle, level).words.slice(), level, next);
      })();
    }

    /* ----- finished view + end card ----- */
    function finishedInfo() {
      var won = orphanResult ? !!done.won : outcome(st) === 'won';
      var line;
      if (orphanResult) line = won ? 'You solved this one.' : 'This one got away.';
      else if (!won) line = 'Out of mistakes. You found ' + st.solved.length + ' of 4 groups.';
      else if (st.mistakes === 0) line = 'All four groups, no mistakes.';
      else line = 'All four groups with ' + st.mistakes + (st.mistakes === 1 ? ' mistake.' : ' mistakes.');
      var heading = !won ? 'Next time' : (!orphanResult && st.mistakes === 0 ? 'Perfect!' : 'Solved!');
      return { won: won, line: line, heading: heading };
    }
    function showFinished() {
      var info = finishedInfo();
      gridEl.textContent = '';
      controlsEl.hidden = true;
      controlsEl.style.display = 'none';
      resultEl.textContent = '';
      resultEl.appendChild(h('b', { text: info.heading }));
      resultEl.appendChild(h('p', { text: info.line }));
      resultEl.appendChild(h('div', { class: 'su-row' },
        h('button', { class: 'su-btn su-btn-primary', type: 'button', text: 'Results', onclick: showEnd })));
      updateControls();
    }
    function showEnd() {
      var info = finishedInfo();
      var levels = wordLevels(puzzle);
      var body = h('div', { class: 'ff-scope' }, h('p', { text: info.line }));
      if (st.guesses.length) {
        body.appendChild(h('div', { class: 'ff-trail', role: 'img', 'aria-label': st.guesses.length + ' guesses' },
          st.guesses.map(function (g) {
            return h('div', { class: 'ff-trail-row' }, g.map(function (w) {
              return h('span', { class: 'ff-swatch', 'data-level': String(levels[w]) });
            }));
          })));
      }
      Sunup.endCard({
        heading: info.heading,
        body: body,
        shareText: st.guesses.length ? shareText(d.number, puzzle, st) : 'Fourfold #' + d.number + ' · ' + (done && done.summary || 'Played')
      });
    }
  }).catch(function (e) { Sunup.fail(root, e); });
})();
