/* Inside Out — one line of text with clues nested inside clues. Solve from the innermost outwards. */
(function () {
  'use strict';

  var SLUG = 'insideout';
  var START = 100, COST_MISS = 2, COST_PEEK = 5, COST_REVEAL = 15;
  var RANKS = [
    [100, 'Flawless Core'],
    [90, 'Kernel Cracker'],
    [75, 'Shell Shucker'],
    [50, 'Layer Peeler'],
    [25, 'Husk Wrangler'],
    [0, 'Made It to the Middle']
  ];
  var MARK = { clean: '●', peek: '◐', reveal: '○' };

  /* ---------- puzzle logic (no DOM in here) ---------- */

  var L = {
    // Case, accents, spaces and punctuation never matter: "Crème brûlée!" → "cremebrulee".
    fold: function (s) {
      return String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '')
        .toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '');
    },
    // The folded forms a piece of text may be matched by: as typed, and without a leading article.
    keys: function (s) {
      var a = L.fold(s), b = L.fold(String(s == null ? '' : s).replace(/^\s*(the|an|a)\s+/i, ''));
      var out = [];
      if (a) out.push(a);
      if (b && b !== a) out.push(b);
      return out;
    },
    matches: function (node, guess) {
      var g = L.keys(guess);
      if (!g.length) return false;
      return [node.answer].concat(node.alts || []).some(function (ans) {
        return L.keys(ans).some(function (k) { return g.indexOf(k) >= 0; });
      });
    },
    // Flattens the tree: list of clue nodes in reading order, lookup by id, and each node's direct inner clues.
    index: function (nodes) {
      var list = [], byId = {};
      (function walk(items, parent) {
        items.forEach(function (n) {
          if (typeof n === 'string') return;
          n.kids = [];
          n.parent = parent;
          if (parent) parent.kids.push(n);
          list.push(n);
          byId[n.id] = n;
          walk(n.clue, n);
        });
      })(nodes, null);
      return { list: list, byId: byId };
    },
    // A clue can be answered once it is unsolved and has no unsolved clue inside it.
    isOpen: function (node, solved) {
      return !solved[node.id] && node.kids.every(function (k) { return solved[k.id]; });
    },
    // How many unsolved levels sit inside this clue (0 for an open one). Drives the pill's thickness.
    height: function (node, solved) {
      var hgt = 0;
      node.kids.forEach(function (k) { if (!solved[k.id]) hgt = Math.max(hgt, 1 + L.height(k, solved)); });
      return hgt;
    },
    // The clue as it currently reads: solved inner clues are replaced by their answers.
    clueText: function (node, solved) {
      return node.clue.map(function (c) {
        if (typeof c === 'string') return c;
        return solved[c.id] ? c.answer : '[' + L.clueText(c, solved) + ']';
      }).join('');
    },
    // Makes a saved state safe to use: known ids only, no repeats, and nothing solved "over" an unsolved clue.
    clean: function (saved, idx) {
      var s = saved && typeof saved === 'object' ? saved : {};
      function ids(arr) {
        var seen = {}, out = [];
        (Array.isArray(arr) ? arr : []).forEach(function (id) {
          if ((typeof id !== 'number' && typeof id !== 'string') || !Object.prototype.hasOwnProperty.call(idx.byId, id)) return;
          var n = idx.byId[id];
          if (!seen[n.id]) { seen[n.id] = true; out.push(n.id); }
        });
        return out;
      }
      var st = { solved: ids(s.solved), peeks: ids(s.peeks), reveals: ids(s.reveals), misses: Math.max(0, Math.floor(Number(s.misses)) || 0) };
      var has = {};
      st.solved.forEach(function (id) { has[id] = true; });
      st.solved.slice().forEach(function (id) {
        (function under(n) {
          n.kids.forEach(function (k) {
            if (!has[k.id]) { has[k.id] = true; st.solved.push(k.id); }
            under(k);
          });
        })(idx.byId[id]);
      });
      return st;
    },
    score: function (st) {
      return Math.max(0, START - COST_MISS * st.misses - COST_PEEK * st.peeks.length - COST_REVEAL * st.reveals.length);
    },
    rank: function (score) {
      for (var i = 0; i < RANKS.length; i++) if (score >= RANKS[i][0]) return RANKS[i][1];
      return RANKS[RANKS.length - 1][1];
    },
    // "jumping flea" → "j______ ____": the first letter, then one blank per remaining letter.
    pattern: function (answer) {
      var first = true;
      return String(answer).split('').map(function (ch) {
        if (!/[^\s'’-]/.test(ch)) return ch;
        if (first) { first = false; return ch; }
        return '_';
      }).join('');
    },
    // One mark per clue in reading order: solved unaided, after a first letter, or revealed.
    marks: function (idx, st) {
      return idx.list.map(function (n) {
        if (st.reveals.indexOf(n.id) >= 0) return MARK.reveal;
        return st.peeks.indexOf(n.id) >= 0 ? MARK.peek : MARK.clean;
      }).join('');
    },
    count: function (n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  };

  // Lets the logic above be unit-tested outside a browser (see README: no Node, JavaScriptCore only).
  if (typeof document === 'undefined') { globalThis.InsideOutLogic = L; return; }

  /* ---------- page ---------- */

  var h = Sunup.h;

  Sunup.shell({
    slug: SLUG,
    help:
      '<p>Parts of today’s line are hidden behind clues, and clues can hide inside other clues. ' +
      'Only an innermost clue, shown with a solid outline, can be answered.</p>' +
      '<p class="insideout-demo">A <span class="insideout-clue" style="--h:1">number of legs on a ' +
      '<span class="insideout-clue is-open">pet that purrs</span></span>-leaf clover brings luck.</p>' +
      '<p>Type <b>cat</b>. The clue folds into its answer and completes the clue around it:</p>' +
      '<p class="insideout-demo">A <span class="insideout-clue is-open">number of legs on a ' +
      '<span class="insideout-ans">cat</span></span>-leaf clover brings luck.</p>' +
      '<p>Then <b>four</b> finishes it: “A four-leaf clover brings luck.”</p>' +
      '<ul><li>Just type. Each answer is checked against every open clue, so you never have to pick one first.</li>' +
      '<li>Stuck? Tap an open clue for its <b>first letter</b> (−' + COST_PEEK + ') or to <b>reveal</b> it (−' + COST_REVEAL + ').</li>' +
      '<li>You start on ' + START + ' points. A wrong guess costs ' + COST_MISS + '.</li></ul>' +
      '<p class="su-muted">A new line appears every day at midnight Eastern.</p>'
  });

  var root = document.getElementById('game');
  Sunup.loadDaily(SLUG).then(start).catch(function (e) { Sunup.fail(root, e); });

  function start(daily) {
    var puzzle = daily.puzzle;
    var idx = L.index(puzzle.nodes);
    var total = idx.list.length;
    var store = Sunup.state(SLUG, daily.day);
    var done = Sunup.result(SLUG, daily.day);
    var st = L.clean(store.get(null), idx);
    // Recorded as finished but the saved progress is gone or incomplete: show it finished anyway.
    if (done) idx.list.forEach(function (n) { if (st.solved.indexOf(n.id) < 0) st.solved.push(n.id); });

    var solved = {};
    st.solved.forEach(function (id) { solved[id] = true; });
    var selected = null;      // id of the open clue picked for help, or null
    var fresh = {};           // ids solved since the last paint (they get the landing animation)
    var timer = null;         // pending repaint while a clue plays its closing animation
    var finished = false;

    /* ----- elements ----- */
    var elScore = h('b'), elMiss = h('b'), elLeft = h('b');
    var stats = h('div', { class: 'insideout-stats' },
      h('span', { class: 'insideout-stat' }, 'Score ', elScore),
      h('span', { class: 'insideout-stat' }, 'Misses ', elMiss),
      h('span', { class: 'insideout-stat' }, 'Clues left ', elLeft));
    var line = h('p', { class: 'insideout-line' });
    var after = h('div', { class: 'insideout-after' });
    var helpBox = h('div', { class: 'insideout-help' });
    var input = h('input', {
      class: 'insideout-input', type: 'text', name: 'answer', placeholder: 'Type an answer',
      'aria-label': 'Your answer to any open clue', autocomplete: 'off', autocapitalize: 'off',
      autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'go', maxlength: '40'
    });
    var form = h('form', { class: 'insideout-form', onsubmit: submit },
      input, h('button', { class: 'su-btn su-btn-primary', type: 'submit', text: 'Enter' }));
    var status = h('div', { class: 'insideout-status', role: 'status', 'aria-live': 'polite' });
    var dock = h('div', { class: 'insideout-dock' }, helpBox, form, status);
    root.appendChild(stats); root.appendChild(line); root.appendChild(after); root.appendChild(dock);

    /* ----- small helpers ----- */
    function left() { return total - st.solved.length; }
    function score() { return L.score(st); }
    function has(list, id) { return list.indexOf(id) >= 0; }
    function save() { store.set(st); }
    function say(text) { status.textContent = text; }
    function openClues() { return idx.list.filter(function (n) { return L.isOpen(n, solved); }); }
    function overlayUp() { return !!document.querySelector('.su-overlay'); }
    function focusInput() { if (!finished && !overlayUp()) input.focus(); }

    /* ----- painting ----- */
    function build(nodes) {
      return nodes.map(function (n) {
        if (typeof n === 'string') return document.createTextNode(n);
        if (solved[n.id]) {
          return h('span', {
            class: 'insideout-ans' + (has(st.reveals, n.id) ? ' is-revealed' : '') + (fresh[n.id] ? ' is-new' : ''),
            text: n.answer
          });
        }
        var open = L.isOpen(n, solved);
        var el = h('span', {
          class: 'insideout-clue' + (open ? ' is-open' : '') + (selected === n.id ? ' is-selected' : ''),
          'data-id': n.id
        }, build(n.clue));
        el.style.setProperty('--h', String(L.height(n, solved)));
        if (open) {
          el.setAttribute('role', 'button');
          el.setAttribute('tabindex', '0');
          el.setAttribute('aria-pressed', selected === n.id ? 'true' : 'false');
          if (has(st.peeks, n.id)) el.appendChild(h('span', { class: 'insideout-peek', text: L.pattern(n.answer) }));
        }
        return el;
      });
    }
    function paintLine() {
      if (timer) { clearTimeout(timer); timer = null; }
      line.textContent = '';
      build(puzzle.nodes).forEach(function (el) { line.appendChild(el); });
      fresh = {};
    }
    function paintStats() {
      elScore.textContent = String(done && typeof done.score === 'number' ? done.score : score());
      elMiss.textContent = String(st.misses);
      elLeft.textContent = String(left());
    }
    function paintHelp() {
      helpBox.textContent = '';
      var n = selected == null ? null : idx.byId[selected];
      if (!n) {
        helpBox.appendChild(h('p', { class: 'insideout-tip', text: 'Answer any outlined clue. Tap one if you need a hint.' }));
        return;
      }
      var peeked = has(st.peeks, n.id);
      helpBox.appendChild(h('p', { class: 'insideout-picked' },
        h('span', { class: 'insideout-picked-clue', text: L.clueText(n, solved) }),
        peeked ? h('span', { class: 'insideout-peek', text: L.pattern(n.answer) }) : null));
      helpBox.appendChild(h('div', { class: 'insideout-help-btns' },
        h('button', { class: 'su-btn', type: 'button', disabled: peeked, text: 'First letter −' + COST_PEEK, onclick: function () { peek(n); } }),
        h('button', { class: 'su-btn', type: 'button', text: 'Reveal −' + COST_REVEAL, onclick: function () { reveal(n); } }),
        h('button', { class: 'su-btn insideout-close', type: 'button', 'aria-label': 'Close hint', text: '✕', onclick: function () { select(null); } })));
    }
    function paint() { paintLine(); paintStats(); paintHelp(); }

    /* ----- actions ----- */
    function select(id) {
      // A solved clue stays on the line for a moment while it folds away; it can no longer be picked.
      if (finished || (id != null && solved[id])) return;
      selected = (id == null || selected === id) ? null : id;
      paint();
      focusInput();
    }
    function solve(n, how) {
      solved[n.id] = true;
      st.solved.push(n.id);
      if (how === 'reveal' && !has(st.reveals, n.id)) st.reveals.push(n.id);
      if (selected === n.id) selected = null;
      fresh[n.id] = true;
      save();
      // Let the clue shrink for a moment, then repaint with its answer in place.
      var el = line.querySelector('[data-id="' + n.id + '"]');
      if (el) el.classList.add('is-closing');
      if (timer) clearTimeout(timer);
      timer = setTimeout(paintLine, 180);
      paintStats(); paintHelp();
      if (left() === 0) conclude(true);
    }
    function peek(n) {
      if (finished || solved[n.id] || has(st.peeks, n.id)) return;
      st.peeks.push(n.id);
      save();
      say('It starts with ' + n.answer.charAt(0).toUpperCase());
      paint();
      focusInput();
    }
    function reveal(n) {
      if (finished || solved[n.id] || !L.isOpen(n, solved)) return;
      say('Revealed: ' + n.answer);
      solve(n, 'reveal');
      focusInput();
    }
    function shake() {
      form.classList.remove('is-shake'); void form.offsetWidth; form.classList.add('is-shake');
    }
    function submit(e) {
      e.preventDefault();
      if (finished) return;
      var guess = input.value;
      if (!L.fold(guess)) { focusInput(); return; }
      var hit = null;
      openClues().forEach(function (n) {
        if (L.matches(n, guess) && (hit === null || n.id === selected)) hit = n;
      });
      if (hit) {
        input.value = '';
        say('Correct: ' + hit.answer);
        solve(hit, 'typed');
        focusInput();
        return;
      }
      var other = idx.list.filter(function (n) { return L.matches(n, guess); })[0];
      if (other && solved[other.id]) {
        input.value = '';
        Sunup.toast('Already filled in');
      } else if (other) {
        // Right answer to a clue that still has clues inside it: no penalty, but it has to wait.
        Sunup.toast('Good guess, but that clue is still locked. Solve what is inside it first.', 2600);
        input.select();
      } else {
        st.misses += 1;
        save();
        paintStats();
        shake();
        say('Not quite. Misses: ' + st.misses);
        input.select();
      }
      focusInput();
    }

    /* ----- finishing ----- */
    function finalScore() { return done && typeof done.score === 'number' ? done.score : score(); }
    function tally() {
      return L.count(st.misses, 'miss', 'misses') + ' · ' +
        L.count(st.peeks.length, 'first letter', 'first letters') + ' · ' + L.count(st.reveals.length, 'reveal', 'reveals');
    }
    function shareText() {
      var sc = finalScore();
      return 'Inside Out #' + daily.number + ' · ' + sc + ' pts\n' + L.marks(idx, st) + '\n' +
        L.rank(sc) + ' · ' + L.count(st.misses, 'miss', 'misses');
    }
    function showEnd() {
      var sc = finalScore();
      Sunup.endCard({
        heading: L.rank(sc),
        body:
          '<p class="insideout-end-score"><b>' + sc + '</b> points</p>' +
          '<p class="su-muted">' + Sunup.esc(tally()) + '</p>' +
          '<p class="insideout-end-line">' + Sunup.esc(puzzle.text) + '</p>' +
          (puzzle.note ? '<p class="insideout-end-note">' + Sunup.esc(puzzle.note) + '</p>' : ''),
        shareText: shareText()
      });
    }
    function conclude(isFresh) {
      finished = true;
      selected = null;
      var sc = finalScore();
      Sunup.finish(SLUG, daily.day, { won: true, score: sc, summary: sc + ' pts' });
      dock.remove();
      after.textContent = '';
      after.className = 'insideout-after su-card';
      after.appendChild(h('div', { class: 'insideout-rank', text: L.rank(sc) }));
      after.appendChild(h('div', { class: 'insideout-tally' }, h('b', { text: sc + ' pts' }), ' · ' + tally()));
      if (puzzle.note) after.appendChild(h('p', { class: 'insideout-note', text: puzzle.note }));
      after.appendChild(h('div', { class: 'su-row' },
        h('button', { class: 'su-btn su-btn-primary', type: 'button', text: 'Results', onclick: showEnd })));
      if (isFresh) setTimeout(showEnd, 1200);
    }

    /* ----- events ----- */
    function clueFrom(target) {
      var el = target && target.closest ? target.closest('.insideout-clue.is-open') : null;
      return el && line.contains(el) ? Number(el.getAttribute('data-id')) : null;
    }
    line.addEventListener('click', function (e) {
      var id = clueFrom(e.target);
      if (id != null) select(id);
    });
    line.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      var id = clueFrom(e.target);
      if (id == null) return;
      e.preventDefault();
      select(id);
    });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && selected != null) { e.stopPropagation(); select(null); }
    });
    form.addEventListener('animationend', function () { form.classList.remove('is-shake'); });
    // Typing anywhere on the page goes to the answer box.
    document.addEventListener('keydown', function (e) {
      if (finished || overlayUp() || e.metaKey || e.ctrlKey || e.altKey || !e.key || e.key.length !== 1) return;
      var t = e.target, tag = t && t.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === ' ' && (tag === 'BUTTON' || tag === 'A' || (t && t.getAttribute && t.getAttribute('role') === 'button'))) return;
      input.focus();
    });
    // When a dialog (help, stats) closes and nothing else holds focus, hand it back to the answer box.
    new MutationObserver(function () {
      if (!overlayUp() && (document.activeElement === document.body || !document.activeElement)) focusInput();
    }).observe(document.body, { childList: true });

    /* ----- go ----- */
    paint();
    if (done || left() === 0) conclude(false);
    else focusInput();
  }
})();
