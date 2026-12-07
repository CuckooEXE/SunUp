/* Sunup — shared runtime for every game page and the landing page.
 * Classic script (no modules, no build). Exposes one global: `Sunup`.
 * See README.md for the conventions every game follows.
 */
(function () {
  'use strict';

  var DAY_MS = 86400000;
  // Puzzles roll over at midnight Eastern Standard Time (UTC-5, fixed all year) = 05:00 UTC.
  // Day 0 started 2026-01-01 00:00 EST. Derived purely from the visitor's clock.
  var EPOCH = Date.UTC(2026, 0, 1, 5, 0, 0);
  var ROOT = new URL('../', document.currentScript.src).href;
  var NS = 'sunup:';

  // Every game the code knows about. `hidden: true` takes a game off the landing page and the
  // history page without removing anything: its page, puzzles and saved results stay, and it
  // still opens at games/<slug>/. Delete the flag to list the game again.
  var ALL_GAMES = [
    { slug: 'fiver',       name: 'Fiver',       icon: '🔤', color: '#1f9d8b', tagline: 'Find the five-letter word in six tries.', inspiredBy: 'Wordle' },
    { slug: 'minigrid',    name: 'Minigrid',    icon: '▦',  color: '#3b6fd4', tagline: 'A bite-size crossword. Race the clock.', inspiredBy: 'the NYT Mini Crossword' },
    { slug: 'fourfold',    name: 'Fourfold',    icon: '🧩', color: '#8e5bd0', tagline: 'Sort sixteen words into four hidden groups.', inspiredBy: 'NYT Connections' },
    { slug: 'insideout',   name: 'Inside Out',  icon: '[ ]', color: '#2f8fb5', tagline: 'Crack the clues nested inside other clues.', inspiredBy: 'Bracket City' },
    { slug: 'outline',     name: 'Outline',     icon: '🗺️', color: '#d9662b', tagline: 'Name the country from its silhouette.', inspiredBy: 'Worldle' },
    { slug: 'cargo',       name: 'Cargo',       icon: '📦', color: '#b0762a', tagline: 'Name the country from what it exports.', inspiredBy: 'Tradle' },
    { slug: 'whereabouts', name: 'Whereabouts', icon: '📍', color: '#d0456a', tagline: 'Pin the photo on the world map.', inspiredBy: 'GeoGuessr' },
    { slug: 'deepcut',     name: 'Deep Cut',    icon: '💿', color: '#c2478f', tagline: 'Seven prompts. Rarer answers score higher.', inspiredBy: 'Krillion' },
    { slug: 'toscale',     name: 'To Scale',    icon: '📏', color: '#4c9a3f', tagline: 'Resize one thing until it matches another.', inspiredBy: 'Size It Up', hidden: true },
    { slug: 'opcode',      name: 'Opcode',      icon: '⛳', color: '#5b63d3', tagline: 'Reach the target state in the fewest bytes of x86.', hidden: true }
  ];
  var GAMES = ALL_GAMES.filter(function (g) { return !g.hidden; });

  /* ---------- time ---------- */

  function realDay(now) {
    return Math.floor(((now == null ? Date.now() : now) - EPOCH) / DAY_MS);
  }
  // Current puzzle day. `?day=N` overrides it (archive / testing).
  function today() {
    var q = new URLSearchParams(location.search).get('day');
    if (q !== null && /^-?\d+$/.test(q)) return parseInt(q, 10);
    return realDay();
  }
  function isArchive() { return today() !== realDay(); }
  function dateLabel(day) {
    return new Date(EPOCH + day * DAY_MS).toLocaleDateString('en-US', {
      timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric'
    });
  }
  function msUntilNext() {
    return EPOCH + (realDay() + 1) * DAY_MS - Date.now();
  }
  function clock(ms) {
    var s = Math.max(0, Math.floor(ms / 1000));
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return p(Math.floor(s / 3600)) + ':' + p(Math.floor(s / 60) % 60) + ':' + p(s % 60);
  }

  /* ---------- resources ---------- */

  function url(path) { return new URL(path, ROOT).href; }
  function fetchJSON(path, opts) {
    return fetch(url(path), opts || {}).then(function (r) {
      if (!r.ok) throw new Error(path + ' → HTTP ' + r.status);
      return r.json();
    });
  }
  function fetchText(path, opts) {
    return fetch(url(path), opts || {}).then(function (r) {
      if (!r.ok) throw new Error(path + ' → HTTP ' + r.status);
      return r.text();
    });
  }
  var metaCache = {};
  function meta(slug) {
    if (!metaCache[slug]) metaCache[slug] = fetchJSON('resources/' + slug + '/meta.json', { cache: 'no-cache' });
    return metaCache[slug];
  }
  // Fetches today's puzzle: resources/<slug>/<index>.json where index = day mod count.
  function loadDaily(slug) {
    return meta(slug).then(function (m) {
      var day = today();
      var index = ((day % m.count) + m.count) % m.count;
      return fetchJSON('resources/' + slug + '/' + index + '.json').then(function (puzzle) {
        return { day: day, number: day + 1, index: index, count: m.count, date: dateLabel(day), puzzle: puzzle, meta: m };
      });
    });
  }

  /* ---------- storage ---------- */

  function sget(key, fallback) {
    try {
      var v = localStorage.getItem(NS + key);
      return v == null ? fallback : JSON.parse(v);
    } catch (e) { return fallback; }
  }
  function sset(key, value) {
    try { localStorage.setItem(NS + key, JSON.stringify(value)); } catch (e) { /* private mode */ }
  }
  function sdel(key) { try { localStorage.removeItem(NS + key); } catch (e) {} }

  // In-progress state for one game on one day.
  function state(slug, day) {
    var key = slug + ':state:' + day;
    return {
      get: function (fallback) { return sget(key, fallback === undefined ? null : fallback); },
      set: function (v) { sset(key, v); },
      clear: function () { sdel(key); }
    };
  }
  function result(slug, day) { return sget(slug + ':done:' + day, null); }
  function stats(slug) {
    return sget(slug + ':stats', { played: 0, won: 0, streak: 0, best: 0, lastWonDay: null });
  }
  // Every finished day for one game, newest first: [{ day, won, score, summary, at }]
  function history(slug) {
    var out = [], prefix = NS + slug + ':done:';
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf(prefix) === 0 && /^-?\d+$/.test(k.slice(prefix.length))) {
          var r = sget(k.slice(NS.length), null);
          if (r) out.push({ day: parseInt(k.slice(prefix.length), 10), won: !!r.won, score: r.score, summary: r.summary, at: r.at });
        }
      }
    } catch (e) {}
    return out.sort(function (a, b) { return b.day - a.day; });
  }
  // Ask the browser not to evict this site's storage (best effort; silently ignored where unsupported).
  function keepStorage() {
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {}); } catch (e) {}
  }
  // Everything this site has stored, as a plain object (for backup / moving to another device).
  function exportData() {
    var data = {};
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf(NS) === 0) data[k.slice(NS.length)] = localStorage.getItem(k);
      }
    } catch (e) {}
    return { app: 'sunup', version: 1, exported: new Date().toISOString(), data: data };
  }
  // Merge a backup in. Existing entries win unless overwrite is true. Returns the number of entries written.
  function importData(obj, overwrite) {
    if (!obj || obj.app !== 'sunup' || !obj.data) throw new Error('Not a SunUp backup file');
    var n = 0;
    Object.keys(obj.data).forEach(function (k) {
      if (typeof obj.data[k] !== 'string') return;
      try {
        if (!overwrite && localStorage.getItem(NS + k) != null) return;
        localStorage.setItem(NS + k, obj.data[k]); n++;
      } catch (e) {}
    });
    return n;
  }

  // Record the outcome for a day (idempotent). res = { won: bool, score: string|number, summary: string }
  function finish(slug, day, res) {
    var existing = result(slug, day);
    if (existing) return stats(slug);
    keepStorage();
    sset(slug + ':done:' + day, { won: !!res.won, score: res.score == null ? '' : res.score, summary: res.summary || '', at: Date.now() });
    var st = stats(slug);
    if (day !== realDay()) return st;   // archive plays are recorded but do not touch streaks
    st.played += 1;
    if (res.won) {
      st.won += 1;
      st.streak = (st.lastWonDay === day - 1) ? st.streak + 1 : 1;
      st.lastWonDay = day;
      st.best = Math.max(st.best, st.streak);
    } else {
      st.streak = 0;
    }
    sset(slug + ':stats', st);
    return st;
  }

  // Days with saved progress but no result yet, for one game.
  function inProgress(slug) {
    var out = [], prefix = NS + slug + ':state:';
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf(prefix) === 0 && /^-?\d+$/.test(k.slice(prefix.length))) {
          var d = parseInt(k.slice(prefix.length), 10);
          if (!result(slug, d)) out.push(d);
        }
      }
    } catch (e) {}
    return out;
  }

  // Forget one game's progress and result for a day, so it can be played again from scratch.
  // Undoing today's result also takes it back out of the totals; a streak that a loss had already
  // broken cannot be rebuilt, so it stays at zero. Returns true if anything was stored.
  function reset(slug, day) {
    var done = result(slug, day), had = !!done || sget(slug + ':state:' + day, null) !== null;
    sdel(slug + ':state:' + day);
    sdel(slug + ':done:' + day);
    if (done && day === realDay()) {
      var st = stats(slug);
      st.played = Math.max(0, st.played - 1);
      if (done.won) {
        st.won = Math.max(0, st.won - 1);
        if (st.lastWonDay === day) {
          st.streak = Math.max(0, st.streak - 1);
          st.lastWonDay = st.streak ? day - 1 : null;
        }
      }
      sset(slug + ':stats', st);
    }
    return had;
  }

  /* ---------- tiny DOM helpers ---------- */

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  // h('div', {class:'x', onclick: fn}, child, 'text', [more])
  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === 'class') el.className = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.slice(0, 2) === 'on' && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    });
    for (var i = 2; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  }
  function append(el, child) {
    if (child == null || child === false) return;
    if (Array.isArray(child)) child.forEach(function (c) { append(el, c); });
    else el.appendChild(child.nodeType ? child : document.createTextNode(String(child)));
  }
  function gameInfo(slug) {
    for (var i = 0; i < ALL_GAMES.length; i++) if (ALL_GAMES[i].slug === slug) return ALL_GAMES[i];
    return null;
  }

  /* ---------- toast / modal ---------- */

  var toastBox;
  function toast(text, ms) {
    if (!toastBox) { toastBox = h('div', { class: 'su-toasts', 'aria-live': 'polite' }); document.body.appendChild(toastBox); }
    var t = h('div', { class: 'su-toast', text: text });
    toastBox.appendChild(t);
    setTimeout(function () { t.classList.add('out'); setTimeout(function () { t.remove(); }, 250); }, ms || 1800);
  }

  // modal({ title, body: Node|htmlString, actions: [{label, primary, onClick, keepOpen}], onClose })
  function modal(opts) {
    var body = h('div', { class: 'su-modal-body' });
    if (typeof opts.body === 'string') body.innerHTML = opts.body; else append(body, opts.body);
    var foot = h('div', { class: 'su-modal-foot' });
    var overlay, prevFocus = document.activeElement;
    function close() {
      if (!overlay.isConnected) return;
      overlay.remove();
      document.removeEventListener('keydown', onKey, true);
      if (prevFocus && prevFocus.focus) prevFocus.focus();
      if (opts.onClose) opts.onClose();
    }
    function onKey(e) { if (e.key === 'Escape') { e.stopPropagation(); close(); } }
    (opts.actions || []).forEach(function (a) {
      foot.appendChild(h('button', {
        class: 'su-btn' + (a.primary ? ' su-btn-primary' : ''), type: 'button', text: a.label,
        onclick: function () { if (a.onClick) a.onClick(); if (!a.keepOpen) close(); }
      }));
    });
    var closeBtn = h('button', { class: 'su-icon-btn su-modal-x', type: 'button', 'aria-label': 'Close', text: '✕', onclick: close });
    var box = h('div', { class: 'su-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': opts.title || 'Dialog' },
      h('div', { class: 'su-modal-head' }, h('h2', { text: opts.title || '' }), closeBtn), body, foot.children.length ? foot : null);
    overlay = h('div', { class: 'su-overlay', onclick: function (e) { if (e.target === overlay) close(); } }, box);
    document.body.appendChild(overlay);
    document.addEventListener('keydown', onKey, true);
    closeBtn.focus();
    return { close: close, el: box };
  }

  function share(text) {
    var done = function () { toast('Copied to clipboard'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text); done(); });
    } else { fallbackCopy(text); done(); }
  }
  function fallbackCopy(text) {
    var ta = h('textarea', { style: { position: 'fixed', opacity: '0' } });
    ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } catch (e) {}
    ta.remove();
  }

  /* ---------- page shell ---------- */

  var shellInfo = null;

  // shell({ slug, help: htmlString }) — builds the header bar, sets the accent colour and title,
  // shows the help dialog on a first visit, and watches for the midnight rollover.
  function shell(opts) {
    var g = gameInfo(opts.slug) || { name: opts.slug, color: '#e0a100' };
    shellInfo = { slug: opts.slug, help: opts.help, game: g };
    document.documentElement.style.setProperty('--accent', g.color);
    document.title = g.name + ' · SunUp';
    var day = today();
    var sub = h('span', { class: 'su-sub', text: '#' + (day + 1) + ' · ' + dateLabel(day) + (isArchive() ? ' · archive' : '') });
    var bar = h('header', { class: 'su-bar' },
      h('a', { class: 'su-home', href: url('index.html'), 'aria-label': 'All games' }, h('span', { class: 'su-sun', 'aria-hidden': 'true' }), h('span', { class: 'su-home-text', text: 'SunUp' })),
      h('div', { class: 'su-title' }, h('h1', { text: g.name }), sub),
      h('div', { class: 'su-actions' },
        h('button', { class: 'su-icon-btn', type: 'button', 'aria-label': 'Statistics', text: '▮▮▮', style: { letterSpacing: '-2px', fontSize: '11px' }, onclick: function () { showStats(); } }),
        opts.help ? h('button', { class: 'su-icon-btn', type: 'button', 'aria-label': 'How to play', text: '?', onclick: showHelp }) : null));
    document.body.insertBefore(bar, document.body.firstChild);
    if (opts.help && !sget(opts.slug + ':seenHelp', false)) { sset(opts.slug + ':seenHelp', true); showHelp(); }
    if (!isArchive()) watchRollover(day);
    return { bar: bar, setSub: function (t) { sub.textContent = t; } };
  }
  function showHelp() {
    if (!shellInfo || !shellInfo.help) return;
    var credit = shellInfo.game.inspiredBy ? '<p class="su-muted su-credit">Inspired by ' + esc(shellInfo.game.inspiredBy) + '.</p>' : '';
    modal({ title: 'How to play ' + shellInfo.game.name, body: shellInfo.help + credit, actions: [{ label: 'Got it', primary: true }] });
  }
  function statsNode(slug) {
    var st = stats(slug);
    var pct = st.played ? Math.round(100 * st.won / st.played) : 0;
    var cell = function (n, label) { return h('div', { class: 'su-stat' }, h('b', { text: String(n) }), h('span', { text: label })); };
    return h('div', { class: 'su-stats' }, cell(st.played, 'Played'), cell(pct + '%', 'Won'), cell(st.streak, 'Streak'), cell(st.best, 'Best'));
  }
  function recentNode(slug, limit) {
    var rows = history(slug).slice(0, limit || 7);
    if (!rows.length) return h('p', { class: 'su-muted su-center', text: 'No finished puzzles yet.' });
    return h('div', { class: 'su-recent' }, rows.map(function (r) {
      return h('a', { class: 'su-recent-row' + (r.won ? ' won' : ''), href: url('games/' + slug + '/?day=' + r.day) },
        h('span', { text: '#' + (r.day + 1) + ' · ' + dateLabel(r.day) }), h('b', { text: r.summary || (r.won ? 'Solved' : 'Played') }));
    }));
  }
  function showStats() {
    if (!shellInfo) return;
    modal({
      title: shellInfo.game.name + ' statistics',
      body: h('div', null, statsNode(shellInfo.slug), h('h3', { class: 'su-h3', text: 'Recent results' }), recentNode(shellInfo.slug)),
      actions: [{ label: 'Full history', onClick: function () { location.href = url('history.html'); } }, { label: 'Close', primary: true }]
    });
  }
  function countdownNode() {
    var b = h('b', { text: clock(msUntilNext()) });
    var node = h('div', { class: 'su-countdown' }, 'Next puzzle in ', b);
    var t = setInterval(function () {
      if (!node.isConnected) { clearInterval(t); return; }
      b.textContent = clock(msUntilNext());
    }, 1000);
    return node;
  }
  function watchRollover(day) {
    var t = setInterval(function () {
      if (realDay() !== day) {
        clearInterval(t);
        var bar = h('div', { class: 'su-rollover' }, 'A new puzzle is out. ',
          h('button', { class: 'su-btn su-btn-primary', type: 'button', text: 'Load it', onclick: function () { location.reload(); } }));
        document.body.appendChild(bar);
      }
    }, 15000);
  }

  // endCard({ heading, body: Node|htmlString, shareText }) — the standard results dialog:
  // your content, then stats, countdown to the next puzzle, Share and More games.
  function endCard(opts) {
    var slug = shellInfo ? shellInfo.slug : opts.slug;
    var body = h('div', null);
    var custom = h('div', { class: 'su-end-custom' });
    if (typeof opts.body === 'string') custom.innerHTML = opts.body; else append(custom, opts.body);
    append(body, [custom, statsNode(slug), countdownNode()]);
    var actions = [];
    if (opts.shareText) actions.push({ label: 'Share', primary: true, keepOpen: true, onClick: function () { share(opts.shareText); } });
    actions.push({ label: 'More games', onClick: function () { location.href = url('index.html'); } });
    return modal({ title: opts.heading || 'Done', body: body, actions: actions });
  }

  // Small deterministic PRNG for games that need repeatable shuffles: rng(seed)() → [0,1)
  function rng(seed) {
    var a = (seed + 0x9E3779B9) >>> 0;   // offset so seeds 0 and 1 give different streams
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function shuffle(arr, rand) {
    var a = arr.slice(), r = rand || Math.random;
    for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(r() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
  function fail(container, err) {
    console.error(err);
    (container || document.body).appendChild(h('div', { class: 'su-error' },
      h('b', { text: 'Could not load today’s puzzle.' }), h('div', { text: String(err && err.message || err) })));
  }

  window.Sunup = {
    GAMES: GAMES, ALL_GAMES: ALL_GAMES, EPOCH: EPOCH, DAY_MS: DAY_MS, root: ROOT,
    today: today, realDay: realDay, isArchive: isArchive, dateLabel: dateLabel, msUntilNext: msUntilNext, clock: clock,
    url: url, fetchJSON: fetchJSON, fetchText: fetchText, meta: meta, loadDaily: loadDaily,
    get: sget, set: sset, del: sdel, state: state, result: result, stats: stats, finish: finish,
    history: history, inProgress: inProgress, reset: reset, exportData: exportData, importData: importData, keepStorage: keepStorage,
    esc: esc, h: h, game: gameInfo,
    toast: toast, modal: modal, share: share,
    shell: shell, showHelp: showHelp, showStats: showStats, statsNode: statsNode, countdownNode: countdownNode, endCard: endCard,
    rng: rng, shuffle: shuffle, fail: fail
  };
})();
