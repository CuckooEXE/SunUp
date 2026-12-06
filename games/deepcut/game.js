/* Deep Cut — seven prompts a day; the less obvious your (correct) answer, the more it scores.
 * The first block is pure logic with no DOM access so it can be exercised on its own.
 */
(function () {
  'use strict';

  /* ================= pure logic ================= */

  var DC_SPECIAL = { 'ß': 'ss', 'æ': 'ae', 'œ': 'oe', 'ø': 'o', 'đ': 'd', 'ł': 'l', 'þ': 'th', 'ð': 'd', 'ı': 'i' };

  // Same rules as normalise() in tools/builders/deepcut.py: lower-case, no accents, no punctuation,
  // no leading article, no spaces.
  function dcNorm(text) {
    var s = String(text).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    s = s.replace(/[ßæœøđłþðı]/g, function (c) { return DC_SPECIAL[c]; });
    s = s.replace(/&/g, ' and ').replace(/['’‘`´]/g, '');
    var words = s.split(/[^a-z0-9]+/).filter(function (w) { return w; });
    if (words.length > 1 && (words[0] === 'the' || words[0] === 'a' || words[0] === 'an')) words.shift();
    return words.join('');
  }

  // True when a and b are equal or one typo apart (one letter added, dropped, changed, or two neighbours swapped).
  function dcNear(a, b) {
    var la = a.length, lb = b.length;
    if (Math.abs(la - lb) > 1) return false;
    var i = 0;
    while (i < la && i < lb && a.charAt(i) === b.charAt(i)) i++;
    if (la === lb) {
      if (i === la) return true;
      if (a.slice(i + 1) === b.slice(i + 1)) return true;
      return a.charAt(i) === b.charAt(i + 1) && a.charAt(i + 1) === b.charAt(i) && a.slice(i + 2) === b.slice(i + 2);
    }
    return la < lb ? a.slice(i) === b.slice(i + 1) : a.slice(i + 1) === b.slice(i);
  }

  // answers: [[display, points, [keys...]], ...]; rejects: optional list of keys that must never match.
  // Returns { index, how } where index is -1 for no match and how is
  // 'exact' | 'plural' | 'typo' | 'empty' | 'ambiguous' | 'unknown'.
  function dcMatch(input, answers, rejects) {
    var key = dcNorm(input), i, j, keys, hits;
    if (!key) return { index: -1, how: 'empty' };
    if (rejects && rejects.indexOf(key) !== -1) return { index: -1, how: 'unknown' };
    for (i = 0; i < answers.length; i++) {
      if (answers[i][2].indexOf(key) !== -1) return { index: i, how: 'exact' };
    }
    var wordy = !/\d/.test(key);
    function collect(test) {
      var found = [];
      for (i = 0; i < answers.length; i++) {
        keys = answers[i][2];
        for (j = 0; j < keys.length; j++) {
          if (test(keys[j])) { found.push(i); break; }
        }
      }
      return found;
    }
    if (wordy && key.length >= 3) {
      var forms = [key + 's', key + 'es'];
      if (/s$/.test(key)) forms.push(key.slice(0, -1));
      if (/es$/.test(key) && key.length >= 5) forms.push(key.slice(0, -2));
      hits = collect(function (k) { return forms.indexOf(k) !== -1; });
      if (hits.length === 1) return { index: hits[0], how: 'plural' };
      if (hits.length > 1) return { index: -1, how: 'ambiguous' };
    }
    if (wordy && key.length >= 5) {
      hits = collect(function (k) { return k.length >= 6 && !/\d/.test(k) && dcNear(key, k); });
      if (hits.length === 1) return { index: hits[0], how: 'typo' };
      if (hits.length > 1) return { index: -1, how: 'ambiguous' };
    }
    return { index: -1, how: 'unknown' };
  }

  function dcTier(points) {
    if (points <= 0) return 'Dead air';
    if (points <= 20) return 'Radio hit';
    if (points <= 45) return 'Album track';
    if (points <= 70) return 'B-side';
    if (points <= 89) return 'Rarity';
    return 'Deep cut';
  }
  function dcGlyph(points) {
    if (points <= 0) return '·';
    return '▁▂▃▄▅▆▇█'.charAt(Math.min(7, Math.floor((points - 1) / 12.5)));
  }
  function dcVerdict(total) {
    if (total >= 600) return 'Crate-digger supreme';
    if (total >= 450) return 'Serious collector';
    if (total >= 350) return 'Well off the beaten track';
    if (total >= 200) return 'Mostly the singles';
    return 'Greatest hits only';
  }
  function dcTotal(res) {
    var t = 0;
    for (var i = 0; i < res.length; i++) t += res[i].p;
    return t;
  }
  // Index of the answer with the fewest / most points (tables arrive sorted, but do not rely on it).
  function dcExtreme(answers, sign) {
    var best = 0;
    for (var i = 1; i < answers.length; i++) if ((answers[i][1] - answers[best][1]) * sign > 0) best = i;
    return best;
  }

  if (typeof document === 'undefined') {            // running outside a page (tests)
    this.DeepCutLogic = { norm: dcNorm, near: dcNear, match: dcMatch, tier: dcTier, glyph: dcGlyph, verdict: dcVerdict, total: dcTotal, extreme: dcExtreme };
    return;
  }

  /* ================= page ================= */

  var SLUG = 'deepcut', LIMIT = 25000, TRACKS = 7, WIN = 350;
  var h = Sunup.h;
  var root = document.getElementById('game');
  var day, prompts, store, st, ticker = null;

  var HELP =
    '<p>Seven prompts, one answer each, <b>25 seconds</b> per prompt.</p>' +
    '<ul>' +
    '<li>Every correct answer scores <b>1–100</b>. The answer everybody thinks of first is a radio hit and scores low; a correct answer few people would reach for is a <b>deep cut</b> and scores high.</li>' +
    '<li>If your answer is not on the list you can try again until the clock runs out. Running out of time, or passing, scores 0.</li>' +
    '<li>Spelling is forgiving: capitals, accents and small typos do not matter.</li>' +
    '<li><b>One attempt per day.</b> The clock keeps running if you leave the page.</li>' +
    '</ul>' +
    '<p>Rarity is set by the puzzle’s authors, not by live votes. ' + WIN + ' of 700 counts as a win for your streak.</p>';

  function save() { store.set(st); }
  function stopTicker() { if (ticker) { clearInterval(ticker); ticker = null; } }
  function clear() { stopTicker(); root.textContent = ''; }

  // Row of seven small bars: finished tracks filled by score, the current one outlined.
  function progress(current) {
    var row = h('div', { class: 'deepcut-pips', role: 'img', 'aria-label': st.res.length + ' of ' + TRACKS + ' tracks played' });
    for (var i = 0; i < TRACKS; i++) {
      var r = st.res[i];
      var pip = h('span', { class: 'deepcut-pip' + (i === current ? ' is-now' : '') + (r ? ' is-done' : '') });
      if (r) pip.appendChild(h('i', { style: { height: Math.max(8, r.p) + '%' } }));
      row.appendChild(pip);
    }
    return row;
  }

  function disc(extraClass) {
    var NS = 'http://www.w3.org/2000/svg';
    function el(tag, attrs) {
      var e = document.createElementNS(NS, tag);
      Object.keys(attrs).forEach(function (k) { e.setAttribute(k, attrs[k]); });
      return e;
    }
    var svg = el('svg', { viewBox: '0 0 200 200', class: 'deepcut-disc ' + (extraClass || ''), 'aria-hidden': 'true' });
    var spin = el('g', { class: 'deepcut-spin' });
    spin.appendChild(el('circle', { cx: 100, cy: 100, r: 84, class: 'deepcut-vinyl' }));
    [74, 66, 58, 50].forEach(function (r) { spin.appendChild(el('circle', { cx: 100, cy: 100, r: r, class: 'deepcut-groove' })); });
    spin.appendChild(el('path', { d: 'M100 22 A78 78 0 0 1 172 72', class: 'deepcut-shine' }));
    spin.appendChild(el('circle', { cx: 100, cy: 100, r: 38, class: 'deepcut-label' }));
    svg.appendChild(spin);
    var ring = el('circle', { cx: 100, cy: 100, r: 94, class: 'deepcut-ring', transform: 'rotate(-90 100 100)' });
    svg.appendChild(el('circle', { cx: 100, cy: 100, r: 94, class: 'deepcut-ring-bg' }));
    svg.appendChild(ring);
    return { svg: svg, ring: ring, circumference: 2 * Math.PI * 94 };
  }

  /* ----- intro ----- */

  function renderIntro() {
    clear();
    var d = disc('is-idle');
    d.ring.style.display = 'none';
    var begin = h('button', { class: 'su-btn su-btn-primary deepcut-big', type: 'button', text: 'Drop the needle', onclick: function () {
      st.i = 0; st.phase = 'play'; st.t0 = Date.now(); st.last = ''; save();
      renderPlay();
    } });
    root.appendChild(h('section', { class: 'deepcut-intro' },
      h('div', { class: 'deepcut-turntable' }, d.svg, h('div', { class: 'deepcut-center' }, h('b', { text: '7' }), h('span', { text: 'tracks' }))),
      h('h2', { text: 'Skip the hits. Find the deep cuts.' }),
      h('p', { class: 'su-muted', text: 'Seven prompts. One answer each, 25 seconds apiece. A correct answer that few people would think of scores up to 100; the obvious one scores next to nothing.' }),
      h('p', { class: 'deepcut-warn' }, h('b', { text: 'One attempt per day. ' }), 'Once you start, the clock does not stop — not even if you close the page.'),
      h('div', { class: 'su-row' }, begin)));
    begin.focus();
  }

  /* ----- one prompt ----- */

  function settle(index, points, typed, why) {
    stopTicker();
    st.res[st.i] = { a: index, p: points, t: String(typed || '').slice(0, 60), why: why };
    st.phase = 'reveal'; st.last = '';
    save();
    renderReveal();
  }

  function renderPlay() {
    clear();
    var prompt = prompts[st.i];
    var elapsed = Date.now() - st.t0;
    if (!(elapsed >= 0)) { st.t0 = Date.now(); elapsed = 0; save(); }     // clock went backwards
    if (elapsed >= LIMIT) { settle(-1, 0, st.last, 'time'); return; }

    var d = disc('is-playing');
    d.ring.style.strokeDasharray = d.circumference;
    var secs = h('b', { text: '' });
    var input = h('input', {
      class: 'deepcut-input', type: 'text', id: 'deepcut-answer', maxlength: '60', placeholder: 'Type one answer',
      autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'send',
      'aria-label': prompt.q
    });
    var form = h('form', { class: 'deepcut-form', novalidate: true, onsubmit: function (e) {
      e.preventDefault();
      var m = dcMatch(input.value, prompt.a, prompt.x);
      if (m.index >= 0) { settle(m.index, prompt.a[m.index][1], prompt.a[m.index][0], 'ok'); return; }
      if (m.how === 'empty') { input.focus(); return; }
      st.last = input.value.trim().slice(0, 60); save();
      form.classList.remove('is-shaking'); void form.offsetWidth; form.classList.add('is-shaking');
      Sunup.toast(m.how === 'ambiguous' ? 'Close to two answers — check the spelling' : 'Not on the list — try another', 1400);
      input.focus(); input.select();
    } }, input, h('button', { class: 'su-btn su-btn-primary', type: 'submit', text: 'Lock in' }));
    var pass = h('button', { class: 'deepcut-pass', type: 'button', text: 'Pass on this one (0 points)', onclick: function () { settle(-1, 0, st.last, 'pass'); } });

    root.appendChild(h('section', { class: 'deepcut-play' },
      h('div', { class: 'deepcut-head' }, h('span', { class: 'deepcut-kicker', text: 'Track ' + (st.i + 1) + ' of ' + TRACKS }), progress(st.i)),
      h('h2', { class: 'deepcut-prompt', text: prompt.q }),
      h('div', { class: 'deepcut-turntable is-small', role: 'timer', 'aria-label': 'Seconds left' }, d.svg, h('div', { class: 'deepcut-center' }, secs, h('span', { text: 'sec' }))),
      form, pass));
    input.focus();

    function tick() {
      var left = LIMIT - (Date.now() - st.t0);
      if (left <= 0) {
        // Whatever is in the box when the needle lifts still counts if it is right.
        var m = dcMatch(input.value, prompt.a, prompt.x);
        if (m.index >= 0) settle(m.index, prompt.a[m.index][1], prompt.a[m.index][0], 'ok');
        else settle(-1, 0, input.value.trim() || st.last, 'time');
        return;
      }
      if (left > LIMIT) left = LIMIT;
      secs.textContent = String(Math.ceil(left / 1000));
      d.ring.style.strokeDashoffset = d.circumference * (1 - left / LIMIT);
      d.svg.classList.toggle('is-late', left <= 5000);
    }
    tick();
    if (st.phase === 'play') ticker = setInterval(tick, 100);
  }

  /* ----- reveal ----- */

  // The obvious→rare scale with a tick for every accepted answer and a marker for the player's.
  function meter(prompt, res) {
    var track = h('div', { class: 'deepcut-meter-track' });
    prompt.a.forEach(function (a) { track.appendChild(h('i', { class: 'deepcut-tick', style: { left: a[1] + '%' } })); });
    if (res && res.a >= 0) track.appendChild(h('span', { class: 'deepcut-marker', style: { left: res.p + '%' } }, h('b', { text: String(res.p) })));
    return h('div', { class: 'deepcut-meter' + (res && res.a >= 0 ? ' has-marker' : '') }, track,
      h('div', { class: 'deepcut-meter-ends' }, h('span', { text: 'Radio hit' }), h('span', { text: 'Deep cut' })));
  }

  function renderReveal() {
    clear();
    var prompt = prompts[st.i], res = st.res[st.i], last = st.i === TRACKS - 1;
    var lo = prompt.a[dcExtreme(prompt.a, -1)], hi = prompt.a[dcExtreme(prompt.a, 1)];
    var said;
    if (res.a >= 0) {
      var rarer = prompt.a.filter(function (a) { return a[1] < res.p; }).length;
      said = h('p', { class: 'deepcut-said' }, 'You said ', h('b', { text: prompt.a[res.a][0] }), ' — rarer than ' + rarer + ' of the ' + (prompt.a.length - 1) + ' other answers.');
    } else {
      said = h('p', { class: 'deepcut-said' }, res.why === 'pass' ? 'You passed.' : 'The needle lifted before you landed an answer.',
        res.t ? h('span', { class: 'su-muted', text: ' Last try: “' + res.t + '” — not on the list.' }) : null);
    }
    var next = h('button', { class: 'su-btn su-btn-primary deepcut-big', type: 'button', disabled: true, text: last ? 'See the full sleeve' : 'Next track', onclick: function () {
      if (last) { finishGame(); return; }
      st.i += 1; st.phase = 'play'; st.t0 = Date.now(); st.last = ''; save();
      renderPlay();
    } });
    root.appendChild(h('section', { class: 'deepcut-reveal su-card' },
      h('div', { class: 'deepcut-head' }, h('span', { class: 'deepcut-kicker', text: 'Track ' + (st.i + 1) + ' of ' + TRACKS }), progress(-1)),
      h('p', { class: 'deepcut-prompt-small', text: prompt.q }),
      h('div', { class: 'deepcut-score' + (res.p ? '' : ' is-zero') }, h('b', { text: (res.p ? '+' : '') + res.p }), h('span', { text: dcTier(res.p) })),
      said,
      meter(prompt, res),
      h('dl', { class: 'deepcut-ends' },
        h('div', null, h('dt', { text: 'Most obvious' }), h('dd', null, lo[0], h('small', { text: ' ' + lo[1] }))),
        h('div', null, h('dt', { text: 'Deepest cut' }), h('dd', null, hi[0], h('small', { text: ' ' + hi[1] })))),
      h('div', { class: 'deepcut-running', text: 'Running total ' + dcTotal(st.res) + ' / ' + (st.res.length * 100) }),
      h('div', { class: 'su-row' }, next)));
    // A held-down Enter from the answer box must not skip straight past this card.
    setTimeout(function () { if (next.isConnected) { next.disabled = false; next.focus(); } }, 450);
  }

  /* ----- summary ----- */

  function shareText(total) {
    return 'Deep Cut #' + (day + 1) + ' — ' + total + '/700\n' + st.res.map(function (r) { return dcGlyph(r.p); }).join('') + '\n' + dcVerdict(total);
  }
  function equaliser() {
    var box = h('div', { class: 'deepcut-eq', role: 'img', 'aria-label': 'Points per track: ' + st.res.map(function (r) { return r.p; }).join(', ') });
    st.res.forEach(function (r, i) {
      box.appendChild(h('div', { class: 'deepcut-eq-col' }, h('span', { text: String(r.p) }), h('i', { style: { height: 'calc((100% - 36px) * ' + (Math.max(3, r.p) / 100) + ')' } }), h('em', { text: String(i + 1) })));
    });
    return box;
  }
  function showEndCard(total) {
    Sunup.endCard({
      heading: dcVerdict(total),
      body: h('div', null, h('div', { class: 'deepcut-end-total' }, h('b', { text: String(total) }), ' / 700'),
        h('div', { class: 'deepcut-end-glyphs', text: st.res.map(function (r) { return dcGlyph(r.p); }).join(' ') })),
      shareText: shareText(total)
    });
  }
  function finishGame() {
    var total = dcTotal(st.res);
    Sunup.finish(SLUG, day, { won: total >= WIN, score: total, summary: total + '/700' });
    st.phase = 'done'; save();
    renderSummary();
    showEndCard(total);
  }

  function answerTable(prompt, res) {
    var list = h('ol', { class: 'deepcut-table' });
    prompt.a.slice().sort(function (x, y) { return x[1] - y[1]; }).forEach(function (a) {
      var mine = res.a >= 0 && prompt.a[res.a] === a;
      list.appendChild(h('li', { class: mine ? 'is-mine' : null },
        h('span', { class: 'deepcut-table-name', text: a[0] + (mine ? '  ← you' : '') }),
        h('span', { class: 'deepcut-table-bar' }, h('i', { style: { width: a[1] + '%' } })),
        h('span', { class: 'deepcut-table-pts', text: String(a[1]) })));
    });
    return list;
  }

  function renderSummary() {
    clear();
    var total = dcTotal(st.res);
    var tracks = h('div', { class: 'deepcut-tracks' });
    prompts.forEach(function (prompt, i) {
      var res = st.res[i];
      var mine = res.a >= 0 ? prompt.a[res.a][0] : (res.why === 'pass' ? 'Passed' : 'Out of time');
      tracks.appendChild(h('details', { class: 'deepcut-track' },
        h('summary', null,
          h('span', { class: 'deepcut-track-no', text: String(i + 1) }),
          h('span', { class: 'deepcut-track-main' }, h('span', { class: 'deepcut-track-q', text: prompt.q }),
            h('span', { class: 'deepcut-track-a' + (res.a >= 0 ? '' : ' is-zero'), text: mine + (res.a >= 0 ? ' · ' + dcTier(res.p) : '') })),
          h('span', { class: 'deepcut-track-pts' + (res.p ? '' : ' is-zero'), text: String(res.p) })),
        meter(prompt, res),
        answerTable(prompt, res)));
    });
    root.appendChild(h('section', { class: 'deepcut-summary' },
      h('div', { class: 'deepcut-sleeve su-card' },
        h('div', { class: 'deepcut-sleeve-text' },
          h('span', { class: 'deepcut-kicker', text: 'Deep Cut #' + (day + 1) + ' · final pressing' }),
          h('div', { class: 'deepcut-total' }, h('b', { text: String(total) }), h('span', { text: ' / 700' })),
          h('p', { class: 'deepcut-verdict', text: dcVerdict(total) })),
        equaliser()),
      h('div', { class: 'su-row deepcut-actions' },
        h('button', { class: 'su-btn su-btn-primary', type: 'button', text: 'Share', onclick: function () { Sunup.share(shareText(total)); } }),
        h('button', { class: 'su-btn', type: 'button', text: 'Stats & next puzzle', onclick: function () { showEndCard(total); } })),
      h('h3', { class: 'deepcut-list-title', text: 'Track listing' }),
      h('p', { class: 'su-muted deepcut-list-hint', text: 'Open a track to see every accepted answer and what it was worth.' }),
      tracks));
  }

  /* ----- boot ----- */

  function validState(s) {
    return s && s.v === 1 && Array.isArray(s.res) && typeof s.i === 'number' && s.i >= 0 && s.i < TRACKS &&
      s.res.every(function (r) { return r && typeof r.p === 'number' && typeof r.a === 'number'; });
  }

  Sunup.shell({ slug: SLUG, help: HELP });
  Sunup.loadDaily(SLUG).then(function (d) {
    day = d.day;
    prompts = d.puzzle.prompts;
    store = Sunup.state(SLUG, day);
    st = store.get(null);
    if (!validState(st)) st = { v: 1, phase: 'intro', i: 0, t0: 0, last: '', res: [] };
    // Guard against a saved answer index that no longer fits the table (content rebuilt mid-day).
    st.res.forEach(function (r, i) { if (!prompts[i] || r.a >= prompts[i].a.length) { r.a = -1; } });
    var done = Sunup.result(SLUG, day);

    if (st.res.length >= TRACKS && (done || st.phase === 'done')) {
      if (!done) Sunup.finish(SLUG, day, { won: dcTotal(st.res) >= WIN, score: dcTotal(st.res), summary: dcTotal(st.res) + '/700' });
      renderSummary();
    } else if (done) {
      // Result recorded but the per-track detail is gone (storage cleared in part): show what we know.
      root.appendChild(h('section', { class: 'deepcut-intro' }, h('h2', { text: 'Already played' }),
        h('p', { class: 'su-muted', text: 'Today’s score: ' + done.summary + '. Come back for the next pressing.' }), Sunup.countdownNode()));
    } else if (st.phase === 'play') {
      renderPlay();
    } else if (st.phase === 'reveal' && st.res[st.i]) {
      renderReveal();
    } else {
      st.phase = 'intro'; st.i = 0; st.res = [];
      renderIntro();
    }
  }).catch(function (e) { Sunup.fail(root, e); });
}).call(this);
