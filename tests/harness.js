/* Sunup test harness.
 *
 * Plain browser JavaScript, no dependencies. tests/index.html loads this file and the *.test.js
 * suites; each test drives a real page of the site inside the <iframe id="stage"> (same origin, so
 * the test can read the DOM and localStorage directly) and makes assertions.
 *
 *   T.suite('fiver', function () {
 *     T.test('accepts a real word', async function (t) {
 *       var page = await t.open('games/fiver/?day=5');
 *       page.type('cyber'); page.key('Enter');
 *       await page.waitFor(function () { return page.$$('.fiver-tile.good, .fiver-tile.near, .fiver-tile.miss').length === 5; });
 *       t.eq(t.store.get('fiver:state:5').guesses, ['cyber']);
 *     });
 *   });
 *
 * Query string of tests/index.html:
 *   only=fiver,site   run only these suites          grep=share   only tests whose name contains this
 *   run=1             start without the button       report=1     POST the results to /__results (tools/test.py)
 *   size=desktop      1000x800 stage instead of a phone-sized one
 *
 * Saved Sunup data in this browser is backed up before a run and put back afterwards.
 */
(function () {
  'use strict';

  var NS = 'sunup:';
  var BACKUP_KEY = 'sunup-tests:backup';
  var ROOT = new URL('..', document.currentScript.src).href;      // site root, with trailing slash
  var params = new URLSearchParams(location.search);
  var suites = [], current = null;

  var T = window.T = {};
  T.root = ROOT;
  T.suite = function (name, define) {
    current = { name: name, tests: [] };
    suites.push(current);
    define();
    current = null;
  };
  // T.test(name, async function (t) { ... }, { timeout: ms })
  T.test = function (name, fn, opts) {
    if (!current) throw new Error('T.test("' + name + '") must be called inside T.suite()');
    current.tests.push({ name: name, fn: fn, timeout: (opts && opts.timeout) || 30000 });
  };

  /* ---------- small utilities ---------- */

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function show(v) {
    if (typeof v === 'string') return JSON.stringify(v);
    try { var s = JSON.stringify(v); return s === undefined ? String(v) : s; } catch (e) { return String(v); }
  }
  // Structural comparison that ignores the order of object keys.
  function canon(v) {
    if (Array.isArray(v)) return v.map(canon);
    if (v && typeof v === 'object') {
      var out = {};
      Object.keys(v).sort().forEach(function (k) { out[k] = canon(v[k]); });
      return out;
    }
    return v;
  }
  function same(a, b) { return a === b || show(canon(a)) === show(canon(b)); }
  function AssertionError(msg) { var e = new Error(msg); e.name = 'AssertionError'; return e; }

  // Poll until cond() is truthy (or, for a string, until that selector exists). Resolves to the value.
  function waitFor(cond, timeout, label, doc) {
    var limit = timeout || 5000, start = Date.now();
    var check = typeof cond === 'string' ? function () { return doc.querySelector(cond); } : cond;
    return new Promise(function (resolve, reject) {
      (function poll() {
        var v;
        try { v = check(); } catch (e) { v = null; }
        if (v) return resolve(v);
        if (Date.now() - start > limit) {
          return reject(AssertionError('timed out after ' + limit + ' ms waiting for ' + (label || (typeof cond === 'string' ? cond : 'condition'))));
        }
        setTimeout(poll, 25);
      })();
    });
  }

  /* ---------- storage (the site's own keys, prefix "sunup:") ---------- */

  var store = {
    raw: function (key) { return localStorage.getItem(NS + key); },
    get: function (key, fallback) {
      var v = localStorage.getItem(NS + key);
      if (v == null) return fallback === undefined ? null : fallback;
      try { return JSON.parse(v); } catch (e) { return v; }
    },
    set: function (key, value) { localStorage.setItem(NS + key, JSON.stringify(value)); },
    del: function (key) { localStorage.removeItem(NS + key); },
    keys: function (prefix) {
      var out = [];
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k.indexOf(NS + (prefix || '')) === 0) out.push(k.slice(NS.length));
      }
      return out.sort();
    },
    clear: function () { store.keys().forEach(store.del); },
    // A clean slate with every game's first-visit help already dismissed.
    fresh: function () {
      store.clear();
      Sunup.ALL_GAMES.forEach(function (g) { store.set(g.slug + ':seenHelp', true); });
    }
  };

  function backup() {
    if (localStorage.getItem(BACKUP_KEY) != null) return;      // an interrupted run left one: keep the older copy
    var data = {};
    store.keys().forEach(function (k) { data[k] = store.raw(k); });
    localStorage.setItem(BACKUP_KEY, JSON.stringify(data));
  }
  function restore() {
    var saved = localStorage.getItem(BACKUP_KEY);
    if (saved == null) return;
    store.clear();
    try {
      var data = JSON.parse(saved);
      Object.keys(data).forEach(function (k) { localStorage.setItem(NS + k, data[k]); });
    } catch (e) { /* nothing to put back */ }
    localStorage.removeItem(BACKUP_KEY);
  }

  /* ---------- puzzle data ---------- */

  // GET a file of the site. A request that fails at the network level (a busy local server dropping a
  // connection) is tried again; an HTTP error is not.
  function get(path, tries) {
    return fetch(new URL(path, ROOT).href, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status + ' for ' + path);
      return r;
    }, function (e) {
      if (tries <= 1) throw new Error('could not fetch ' + path + ': ' + (e && e.message || e));
      return sleep(150).then(function () { return get(path, tries - 1); });
    });
  }
  function json(path) { return get(path, 4).then(function (r) { return r.json(); }); }
  function text(path) { return get(path, 4).then(function (r) { return r.text(); }); }
  // The puzzle file a game loads on a given day: resources/<slug>/<day mod count>.json
  function puzzle(slug, day) {
    return json('resources/' + slug + '/meta.json').then(function (meta) {
      var n = ((day % meta.count) + meta.count) % meta.count;
      return json('resources/' + slug + '/' + n + '.json');
    });
  }

  /* ---------- a page loaded in the stage ---------- */

  var frame;

  function Page() {
    this.shared = [];        // every text passed to the clipboard or the share sheet
    this.downloads = [];     // every file the page tried to save: { name, text }
  }
  Page.prototype = {
    get win() { return frame.contentWindow; },
    get doc() { return frame.contentDocument; },

    // Path of the page relative to the site root, e.g. "games/fiver/?day=5"
    path: function () { return this.win.location.href.slice(ROOT.length); },

    /* ----- finding things ----- */
    $: function (sel) {
      var el = typeof sel === 'string' ? this.doc.querySelector(sel) : sel;
      if (!el) throw AssertionError('no element matches ' + sel);
      return el;
    },
    $$: function (sel) { return Array.prototype.slice.call(this.doc.querySelectorAll(sel)); },
    has: function (sel) { return !!this.doc.querySelector(sel); },
    text: function (sel) { return this.$(sel).textContent.replace(/\s+/g, ' ').trim(); },
    texts: function (sel) { return this.$$(sel).map(function (el) { return el.textContent.replace(/\s+/g, ' ').trim(); }); },
    // Is the element rendered (not display:none / hidden, and with some size)?
    visible: function (sel) {
      var el = typeof sel === 'string' ? this.doc.querySelector(sel) : sel;
      if (!el || !el.isConnected) return false;
      var r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && this.win.getComputedStyle(el).visibility !== 'hidden';
    },
    // The first button, link or [role=button] whose text is, or starts with, `label` (optionally inside `scope`).
    byText: function (label, scope) {
      var rootEl = scope ? this.$(scope) : this.doc;
      var all = Array.prototype.slice.call(rootEl.querySelectorAll('button, a, [role="button"], summary'));
      var norm = function (el) { return el.textContent.replace(/\s+/g, ' ').trim(); };
      var hit = all.filter(function (el) { return norm(el) === label; })[0] ||
        all.filter(function (el) { return norm(el).indexOf(label) === 0; })[0] ||
        all.filter(function (el) { return (el.getAttribute('aria-label') || '') === label; })[0];
      if (!hit) throw AssertionError('no button or link labelled ' + show(label));
      return hit;
    },

    /* ----- acting ----- */
    click: function (target) { this.$(target).click(); },
    clickText: function (label, scope) { this.byText(label, scope).click(); },
    // A full press: pointerdown, pointerup, click (for controls that listen to pointer events).
    tap: function (target) {
      var el = this.$(target), r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
      this.pointer(el, 'pointerdown', x, y);
      this.pointer(el, 'pointerup', x, y);
      el.click();
    },
    pointer: function (target, type, x, y, extra) {
      var el = this.$(target), W = this.win;
      var init = { pointerId: 1, pointerType: 'mouse', isPrimary: true, bubbles: true, cancelable: true, composed: true,
        clientX: x, clientY: y, button: 0, buttons: type === 'pointerup' ? 0 : 1 };
      if (extra) Object.keys(extra).forEach(function (k) { init[k] = extra[k]; });
      return el.dispatchEvent(new W.PointerEvent(type, init));
    },
    // Press on `target` at `from`, move to `to` in a few steps, release. Points are {x, y} in page pixels;
    // leave `from` out to start at the element's centre and give `to` as an offset {dx, dy}.
    drag: function (target, from, to, steps) {
      var el = this.$(target), r = el.getBoundingClientRect();
      if (to === undefined) { to = from; from = null; }
      var a = from || { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      var b = to.dx !== undefined || to.dy !== undefined ? { x: a.x + (to.dx || 0), y: a.y + (to.dy || 0) } : to;
      var n = steps || 4;
      this.pointer(el, 'pointerdown', a.x, a.y);
      for (var i = 1; i <= n; i++) this.pointer(el, 'pointermove', a.x + (b.x - a.x) * i / n, a.y + (b.y - a.y) * i / n);
      this.pointer(el, 'pointerup', b.x, b.y);
    },
    // A key press. Goes to `target` if given, else the focused element, else <body>; it bubbles to document.
    key: function (key, target, extra) {
      var W = this.win, D = this.doc;
      var el = target ? this.$(target) : (D.activeElement && D.activeElement !== D.body ? D.activeElement : D.body);
      var init = { key: key, bubbles: true, cancelable: true, composed: true };
      if (extra) Object.keys(extra).forEach(function (k) { init[k] = extra[k]; });
      var went = el.dispatchEvent(new W.KeyboardEvent('keydown', init));
      el.dispatchEvent(new W.KeyboardEvent('keyup', init));
      return went;
    },
    // One key press per character (for games that listen for keys on the document).
    type: function (str, target) { for (var i = 0; i < str.length; i++) this.key(str[i], target); },
    // Put text into an <input>/<textarea>/<select> the way typing would, firing input and change.
    fill: function (target, value) {
      var el = this.$(target), W = this.win;
      var proto = el instanceof W.HTMLTextAreaElement ? W.HTMLTextAreaElement.prototype :
        el instanceof W.HTMLSelectElement ? W.HTMLSelectElement.prototype : W.HTMLInputElement.prototype;
      el.focus();
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
      el.dispatchEvent(new W.Event('input', { bubbles: true }));
      el.dispatchEvent(new W.Event('change', { bubbles: true }));
    },
    // Submit a form as pressing Enter in it would.
    submit: function (target) {
      var form = this.$(target);
      if (form.requestSubmit) form.requestSubmit(); else form.dispatchEvent(new this.win.Event('submit', { bubbles: true, cancelable: true }));
    },
    // Choose a file in an <input type="file">.
    upload: function (target, name, content, type) {
      var el = this.$(target), W = this.win, dt = new W.DataTransfer();
      dt.items.add(new W.File([content], name, { type: type || 'application/json' }));
      el.files = dt.files;
      el.dispatchEvent(new W.Event('change', { bubbles: true }));
    },

    /* ----- waiting ----- */
    sleep: sleep,
    waitFor: function (cond, timeout, label) { return waitFor(cond, timeout, label, this.doc); },
    waitGone: function (sel, timeout) {
      var self = this;
      return waitFor(function () { return !self.doc.querySelector(sel); }, timeout, sel + ' to go away');
    },
    // Click something that navigates the page, and wait for the next page to be ready.
    follow: function (target) {
      var el = typeof target === 'string' && !this.has(target) ? this.byText(target) : this.$(target);
      var loaded = nextLoad(this);
      el.click();
      return loaded;
    },
    reload: function () {
      var loaded = nextLoad(this);
      this.win.location.reload();
      return loaded;
    },
    // Wait for a navigation the page starts by itself (location.href = ...).
    navigated: function () { return nextLoad(this); },

    /* ----- the site's shared UI ----- */
    modal: function () { return this.doc.querySelector('.su-overlay .su-modal'); },
    modalTitle: function () { var m = this.modal(); return m ? m.querySelector('h2').textContent.trim() : null; },
    closeModal: function () { var m = this.modal(); if (m) m.querySelector('.su-modal-x').click(); },
    toasts: function () { return this.texts('.su-toast'); },
    waitToast: function (re, timeout) {
      var self = this;
      return waitFor(function () { return self.toasts().filter(function (s) { return re.test ? re.test(s) : s === re; })[0]; },
        timeout, 'a toast matching ' + re);
    }
  };

  // Replace the parts of the browser a test cannot otherwise observe: the clipboard, the share sheet,
  // and file downloads. Called every time a page finishes loading in the stage.
  function instrument(page) {
    var W = frame.contentWindow, nav = W.navigator;
    try {
      Object.defineProperty(nav, 'clipboard', { configurable: true, value: {
        writeText: function (s) { page.shared.push(String(s)); return W.Promise.resolve(); }
      } });
    } catch (e) { /* leave the real one */ }
    try { Object.defineProperty(nav, 'share', { configurable: true, value: undefined }); } catch (e) {}
    var blobs = {}, make = W.URL.createObjectURL;
    W.URL.createObjectURL = function (blob) { var u = make.call(W.URL, blob); blobs[u] = blob; return u; };
    var realClick = W.HTMLAnchorElement.prototype.click;
    W.HTMLAnchorElement.prototype.click = function () {
      if (!this.hasAttribute('download')) return realClick.call(this);
      var entry = { name: this.getAttribute('download'), text: null }, blob = blobs[this.href];
      page.downloads.push(entry);
      if (blob) { var fr = new FileReader(); fr.onload = function () { entry.text = String(fr.result); }; fr.readAsText(blob); }
    };
    W.addEventListener('error', function (e) { page.errors.push(String(e.message || e)); });
    W.addEventListener('unhandledrejection', function (e) { page.errors.push('unhandled rejection: ' + String(e.reason && e.reason.message || e.reason)); });
  }

  function nextLoad(page) {
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () { frame.removeEventListener('load', onLoad); reject(AssertionError('page did not load within 15 s')); }, 15000);
      function onLoad() {
        clearTimeout(timer);
        frame.removeEventListener('load', onLoad);
        instrument(page);
        resolve(page);
      }
      frame.addEventListener('load', onLoad);
    });
  }

  /* ---------- the object handed to each test ---------- */

  function Context() { this.asserts = 0; this.notes = []; this.page = null; }
  Context.prototype = {
    store: store,
    json: json,
    fetchText: text,
    puzzle: puzzle,
    sleep: sleep,
    games: function () { return Sunup.GAMES; },          // the ones listed on the site
    allGames: function () { return Sunup.ALL_GAMES; },   // including any marked hidden

    realDay: function () { return Sunup.realDay(); },
    log: function (msg) { this.notes.push(String(msg)); },

    // Load a page of the site in the stage. `path` is relative to the site root.
    // opts.wait: a selector or function to wait for once the page has loaded (default: nothing extra).
    open: function (path, opts) {
      var page = this.page = new Page();
      page.errors = [];
      var loaded = nextLoad(page);
      frame.src = new URL(path, ROOT).href;
      return loaded.then(function () {
        return opts && opts.wait ? page.waitFor(opts.wait, opts.timeout || 8000).then(function () { return page; }) : page;
      });
    },
    viewport: function (w, h) { frame.style.width = w + 'px'; frame.style.height = h + 'px'; },

    ok: function (value, msg) {
      this.asserts++;
      if (!value) throw AssertionError(msg || 'expected a truthy value, got ' + show(value));
    },
    eq: function (actual, expected, msg) {
      this.asserts++;
      if (!same(actual, expected)) throw AssertionError((msg ? msg + ': ' : '') + 'expected ' + show(expected) + ', got ' + show(actual));
    },
    notEq: function (actual, unexpected, msg) {
      this.asserts++;
      if (same(actual, unexpected)) throw AssertionError((msg ? msg + ': ' : '') + 'did not expect ' + show(actual));
    },
    match: function (str, re, msg) {
      this.asserts++;
      if (!re.test(String(str))) throw AssertionError((msg ? msg + ': ' : '') + show(str) + ' does not match ' + re);
    },
    includes: function (haystack, needle, msg) {
      this.asserts++;
      var found = typeof haystack === 'string' ? haystack.indexOf(needle) !== -1 :
        haystack.some(function (x) { return same(x, needle); });
      if (!found) throw AssertionError((msg ? msg + ': ' : '') + show(haystack) + ' does not include ' + show(needle));
    },
    fail: function (msg) { throw AssertionError(msg); }
  };

  /* ---------- running ---------- */

  var listEl, summaryEl, results = [], running = false;

  function stageSize() {
    var desktop = params.get('size') === 'desktop';
    frame.style.width = desktop ? '1000px' : '';
    frame.style.height = desktop ? '800px' : '';
  }

  function selected() {
    var only = (params.get('only') || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    var grep = (params.get('grep') || '').toLowerCase();
    var out = [];
    suites.forEach(function (s) {
      if (only.length && only.indexOf(s.name) === -1) return;
      s.tests.forEach(function (test) {
        if (grep && (s.name + ' ' + test.name).toLowerCase().indexOf(grep) === -1) return;
        out.push({ suite: s.name, test: test });
      });
    });
    return out;
  }

  function row(item) {
    var li = document.createElement('li');
    li.className = 'pending';
    li.innerHTML = '<span class="mark"></span><span class="suite"></span><span class="name"></span><span class="ms"></span>';
    li.querySelector('.suite').textContent = item.suite;
    li.querySelector('.name').textContent = item.test.name;
    listEl.appendChild(li);
    return li;
  }

  // Empty the stage and wait for the old page to go. A page may save on its way out (pagehide), so
  // this has to happen before storage is wiped for the next test or put back at the end of a run.
  function blank() {
    return new Promise(function (resolve) {
      var here = '';
      try { here = frame.contentWindow.location.href; } catch (e) { /* not ours to read */ }
      if (here === 'about:blank') return resolve();
      var timer = setTimeout(done, 3000);
      function done() { clearTimeout(timer); frame.removeEventListener('load', done); resolve(); }
      frame.addEventListener('load', done);
      frame.src = 'about:blank';
    });
  }

  function runOne(item, li) {
    var t = new Context(), start = Date.now(), timer;
    store.fresh();
    stageSize();                 // undo any t.viewport() from the test before
    li.className = 'running';
    li.scrollIntoView({ block: 'nearest' });
    var timeout = new Promise(function (_, reject) {
      timer = setTimeout(function () { reject(AssertionError('test timed out after ' + item.test.timeout + ' ms')); }, item.test.timeout);
    });
    var body;
    try { body = Promise.resolve(item.test.fn(t)); } catch (e) { body = Promise.reject(e); }
    return Promise.race([body, timeout]).then(function () {
      // A test that passes its own checks still fails if the page threw along the way.
      if (t.page && t.page.errors.length) throw AssertionError('the page reported an error: ' + t.page.errors[0]);
      return null;
    }, function (e) { return e; }).then(function (err) {
      clearTimeout(timer);
      var res = { suite: item.suite, name: item.test.name, ok: !err, ms: Date.now() - start, asserts: t.asserts, notes: t.notes };
      if (err) {
        res.error = String(err && err.message || err);
        res.where = t.page && frame.contentWindow ? (function () { try { return t.page.path(); } catch (e) { return ''; } })() : '';
        res.stack = err && err.name !== 'AssertionError' && err.stack ? String(err.stack).split('\n').slice(0, 4).join('\n') : '';
      }
      results.push(res);
      li.className = res.ok ? 'pass' : 'fail';
      li.querySelector('.ms').textContent = res.ms + ' ms';
      if (!res.ok || res.notes.length) {
        var pre = document.createElement('pre');
        pre.textContent = (res.ok ? '' : res.error + (res.where ? '\n  at page: ' + res.where : '') + (res.stack ? '\n' + res.stack : '') + (res.notes.length ? '\n' : '')) + res.notes.join('\n');
        li.appendChild(pre);
      }
      report('/__progress', res);
      return res;
    });
  }

  function report(path, payload) {
    if (!params.has('report')) return Promise.resolve();
    return fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }).catch(function () {});
  }

  function run() {
    if (running) return;
    running = true;
    var items = selected(), started = Date.now();
    results = [];
    listEl.textContent = '';
    var rows = items.map(row);
    summaryEl.className = 'summary';
    summaryEl.textContent = 'Running ' + items.length + ' tests…';
    backup();
    var chain = Promise.resolve();
    items.forEach(function (item, i) {
      chain = chain.then(blank).then(function () { return runOne(item, rows[i]); });
    });
    return chain.then(blank).then(function () {
      restore();
      var failed = results.filter(function (r) { return !r.ok; });
      var out = { total: results.length, passed: results.length - failed.length, failed: failed.length,
        ms: Date.now() - started, userAgent: navigator.userAgent, results: results };
      if (!items.length) { out.failed = 1; out.error = 'no tests matched'; }
      window.__sunupTests = out;
      summaryEl.className = 'summary ' + (out.failed ? 'bad' : 'good');
      summaryEl.textContent = (out.failed ? 'FAILED: ' + out.failed + ' of ' + out.total : 'PASSED: all ' + out.total) +
        ' tests · ' + (out.ms / 1000).toFixed(1) + ' s';
      document.title = (out.failed ? 'FAIL ' : 'PASS ') + out.passed + '/' + out.total + ' · SunUp tests';
      running = false;
      return report('/__results', out);
    });
  }

  window.addEventListener('pagehide', function () { if (running) restore(); });

  document.addEventListener('DOMContentLoaded', function () {
    frame = document.getElementById('stage');
    listEl = document.getElementById('list');
    summaryEl = document.getElementById('summary');
    stageSize();
    restore();        // in case an earlier run was cut short
    var items = selected();
    items.forEach(row);
    summaryEl.textContent = items.length + ' tests in ' + suites.length + ' suites: ' + suites.map(function (s) { return s.name; }).join(', ');
    var go = document.getElementById('run');
    go.addEventListener('click', run);
    var local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
    if (params.has('run') || params.has('report') || (local && !params.has('manual'))) run();
  });

  T.run = run;
})();
