/* Outline — name the country from its silhouette.
 * Classic script; everything shared comes from the `Sunup` runtime in assets/site.js.
 *
 * Puzzle file:   resources/outline/<n>.json            {"code": "fr"}
 * Guess table:   resources/outline/countries.json      [{code, name, lat, lon, alt?}, …]
 * Silhouettes:   resources/outline/shapes/<code>.svg   colourless paths, painted by game.css
 * Saved state:   Sunup.state('outline', day)            {guesses: ["de", "es", …], bonus?: {…}}
 *
 * Once the day is over, bonus.js adds optional rounds about the same country (neighbours,
 * capital, flag, …). They never change the day's result; see the top of that file.
 */
(function () {
  'use strict';

  var SLUG = 'outline';
  var h = Sunup.h;
  var root = document.getElementById('game');

  /* ---------- pure helpers (no DOM; exercised on their own in testing) ---------- */

  var MAX_GUESSES = 6;
  var EARTH_RADIUS_KM = 6371;
  var FAR_SIDE_KM = 20000;      // closeness is 1 - distance / this
  var NEAR_PCT = 85;            // from here up (within 3,000 km) a miss counts as "near"
  var COMPASS = [
    { name: 'north', arrow: '⬆️' }, { name: 'north-east', arrow: '↗️' },
    { name: 'east', arrow: '➡️' }, { name: 'south-east', arrow: '↘️' },
    { name: 'south', arrow: '⬇️' }, { name: 'south-west', arrow: '↙️' },
    { name: 'west', arrow: '⬅️' }, { name: 'north-west', arrow: '↖️' }
  ];

  // "São Tomé and Príncipe" → "sao tome and principe"; "Guinea-Bissau" → "guinea bissau".
  // tools/builders/outline.py applies the same rule when it checks names for clashes.
  function fold(text) {
    return String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ').trim();
  }

  function rad(deg) { return deg * Math.PI / 180; }

  // Great-circle distance between two {lat, lon} points (haversine).
  function distanceKm(a, b) {
    var p1 = rad(a.lat), p2 = rad(b.lat);
    var sLat = Math.sin((p2 - p1) / 2), sLon = Math.sin(rad(b.lon - a.lon) / 2);
    var x = sLat * sLat + Math.cos(p1) * Math.cos(p2) * sLon * sLon;
    return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(x)));
  }

  // Which of the eight compass points leads from a to b on a north-up map. This is the
  // constant-heading (rhumb line) bearing, taking the shorter way round the globe, so the
  // arrow agrees with what you would see on a wall map.
  function mapY(lat) {
    var p = rad(Math.max(-85, Math.min(85, lat)));
    return Math.log(Math.tan(Math.PI / 4 + p / 2));
  }
  function compassIndex(a, b) {
    var dLon = ((b.lon - a.lon + 540) % 360) - 180;
    var dY = mapY(b.lat) - mapY(a.lat);
    if (dLon === 0 && dY === 0) return 0;
    var deg = Math.atan2(rad(dLon), dY) * 180 / Math.PI;      // 0 = north, 90 = east
    return ((Math.round(deg / 45) % 8) + 8) % 8;
  }

  // Closeness of a wrong guess, 0–99 (only the answer itself earns 100).
  function proximity(km) {
    return Math.max(0, Math.min(99, Math.floor((1 - km / FAR_SIDE_KM) * 100)));
  }

  function assess(guess, target) {
    if (guess.code === target.code) return { hit: true, km: 0, pct: 100, dir: -1, band: 'hit' };
    var km = distanceKm(guess, target), pct = proximity(km);
    return { hit: false, km: km, pct: pct, dir: compassIndex(guess, target), band: pct >= NEAR_PCT ? 'near' : 'far' };
  }

  // How well a folded name answers a folded query: 0 exact, 1 starts with it,
  // 2 a later word starts with it, 3 contains it, -1 no match.
  function rank(key, q) {
    if (key === q) return 0;
    var at = key.indexOf(q);
    if (at < 0) return -1;
    if (at === 0) return 1;
    return (' ' + key).indexOf(' ' + q) >= 0 ? 2 : 3;
  }

  // Countries matching a folded query, best first. `via` is the alternative name that
  // matched when the usual name did not match as well.
  function search(countries, q, limit) {
    var out = [];
    if (!q) return out;
    countries.forEach(function (c) {
      var best = rank(c.key, q), via = null;
      c.altKeys.forEach(function (k, i) {
        var r = rank(k, q);
        if (r >= 0 && (best < 0 || r + 0.5 < best)) { best = r + 0.5; via = c.alt[i]; }
      });
      if (best >= 0) out.push({ country: c, score: best, via: via });
    });
    out.sort(function (m, n) {
      return m.score - n.score || (m.country.key < n.country.key ? -1 : m.country.key > n.country.key ? 1 : 0);
    });
    return limit ? out.slice(0, limit) : out;
  }

  // The one country a folded query names in full (by name or alternative name), or null.
  function exact(countries, q) {
    if (!q) return null;
    for (var i = 0; i < countries.length; i++) {
      if (countries[i].key === q || countries[i].altKeys.indexOf(q) >= 0) return countries[i];
    }
    return null;
  }

  // Turns the fetched table into search-ready records.
  function indexCountries(table) {
    var list = [], byCode = Object.create(null);
    (Array.isArray(table) ? table : []).forEach(function (row) {
      if (!row || typeof row.code !== 'string' || typeof row.name !== 'string') return;
      if (typeof row.lat !== 'number' || typeof row.lon !== 'number' || byCode[row.code]) return;
      var alt = (Array.isArray(row.alt) ? row.alt : []).filter(function (s) { return typeof s === 'string'; });
      var c = { code: row.code, name: row.name, lat: row.lat, lon: row.lon, key: fold(row.name), alt: alt, altKeys: alt.map(fold) };
      list.push(c);
      byCode[c.code] = c;
    });
    return { list: list, byCode: byCode };
  }

  // Saved guesses → a clean list: known codes only, no repeats, nothing after the answer.
  function restore(saved, byCode, targetCode) {
    var raw = saved && Array.isArray(saved.guesses) ? saved.guesses : [], out = [];
    for (var i = 0; i < raw.length && out.length < MAX_GUESSES; i++) {
      var code = raw[i];
      if (typeof code !== 'string' || !byCode[code] || out.indexOf(code) >= 0) continue;
      out.push(code);
      if (code === targetCode) break;
    }
    return out;
  }

  // Share text: a square per guess (green = named it, yellow = near, black = far),
  // then the way each guess was told to go.
  function shareLines(marks) {
    return [
      marks.map(function (m) { return m.hit ? '🟩' : m.pct >= NEAR_PCT ? '🟨' : '⬛'; }).join(''),
      marks.map(function (m) { return m.hit ? '🎯' : COMPASS[m.dir].arrow; }).join('')
    ];
  }
  function shareText(number, score, marks, extra) {
    return ['Outline #' + number + ' ' + score].concat(marks.length ? shareLines(marks) : [], extra ? [extra] : []).join('\n');
  }

  function kmLabel(km) {
    return Math.max(1, Math.round(km)).toLocaleString('en-US') + ' km';
  }

  /* ---------- end pure helpers ---------- */

  var HELP =
    '<p>Every day there is one silhouette. Name the country or territory it belongs to in <b>six guesses</b> or fewer.</p>' +
    '<p>Start typing, choose a name from the list, then press <b>Guess</b>.</p>' +
    '<p>A miss is still a clue. Each one tells you:</p>' +
    '<ul>' +
    '<li><b>Distance</b>: kilometres from the middle of your guess to the middle of the answer.</li>' +
    '<li><b>Arrow</b>: which way to head from your guess on a north-up map.</li>' +
    '<li><b>Closeness</b>: 100% is the answer itself, 0% is the opposite side of the planet. The bar under each guess fills up as you get closer.</li>' +
    '</ul>' +
    '<p class="su-muted">Every silhouette is stretched to fill the frame, so size is not a clue.</p>' +
    '<p>When the day is over, <b>bonus rounds</b> ask about the same country: its neighbours, capital, flag, ' +
    'languages, currency, population, wealth, size and biggest city. They are optional and never change your result or streak.</p>' +
    '<p class="su-muted">Bonus facts: mledoze/countries, the World Bank, GeoNames and Natural Earth. Flags: Flagpedia.</p>';

  var SVG_NS = 'http://www.w3.org/2000/svg';

  // Rebuilds the silhouette from the builder's cleaned file. Only the viewBox, the group
  // transform and path geometry are taken from the text; nothing is inserted as markup.
  function shapeNode(svgText) {
    var box = /viewBox="([0-9. -]+)"/.exec(svgText);
    var move = /<g transform="([a-z0-9.,() -]+)"/.exec(svgText);
    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'outline-shape');
    svg.setAttribute('viewBox', box ? box[1] : '0 0 1024 1024');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Silhouette of today’s mystery country');
    var g = document.createElementNS(SVG_NS, 'g');
    if (move) g.setAttribute('transform', move[1]);
    var re = /<path d="([^"]+)"/g, m, count = 0;
    while ((m = re.exec(svgText))) {
      var p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', m[1]);
      g.appendChild(p);
      count++;
    }
    if (!count) throw new Error('The silhouette file has no shape in it');
    svg.appendChild(g);
    return svg;
  }

  // A small arrow that points north until it is turned to one of the eight compass points.
  function arrowNode(dir) {
    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'outline-arrow');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.transform = 'rotate(' + (dir * 45) + 'deg)';
    var p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', 'M12 2.5l7.5 9h-5v10h-5v-10h-5z');
    svg.appendChild(p);
    return svg;
  }

  // A text box with a list of matching names under it (a combobox). The main game uses it for
  // countries; the bonus rounds reuse it for neighbours and capitals.
  //   cfg.id        prefix for the element ids and the form's class ("outline" → #outline-input,
  //                 #outline-list, form.outline-form)
  //   cfg.items     search-ready records: {name, key, alt, altKeys}
  //   cfg.noun      what one item is called in messages ("country")
  //   cfg.label, cfg.listLabel, cfg.placeholder   accessible names and the hint in the box
  //   cfg.used(item)   true when the item was already guessed
  //   cfg.onGuess(item)   called with a new, complete guess
  // Returns {form, input, stop()}.
  function makeCombo(cfg) {
    var items = cfg.items, id = cfg.id, noun = cfg.noun;
    var coarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    var matches = [], active = -1, open = false, closeTimer = null, stopped = false;

    var input = h('input', {
      class: 'outline-input', id: id + '-input', type: 'text', role: 'combobox',
      'aria-label': cfg.label, 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': id + '-list',
      autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'go',
      maxlength: '60', placeholder: cfg.placeholder,
      oninput: refresh, onkeydown: onKey,
      onfocus: function () { clearTimeout(closeTimer); },
      // Delayed so a tap on the list lands before the list goes away.
      onblur: function () { clearTimeout(closeTimer); closeTimer = setTimeout(function () { if (!stopped) setOpen(false); }, 150); }
    });
    var list = h('ul', {
      class: 'outline-list', id: id + '-list', role: 'listbox', 'aria-label': cfg.listLabel, hidden: true,
      onmousedown: function (e) { e.preventDefault(); },      // keep the caret in the input
      onclick: function (e) {
        var li = e.target && e.target.closest ? e.target.closest('li[data-i]') : null;
        if (li) pick(matches[parseInt(li.getAttribute('data-i'), 10)]);
      }
    });
    var form = h('form', { class: id + '-form', novalidate: true, onsubmit: function (e) { e.preventDefault(); submit(); } },
      h('div', { class: 'outline-combo' }, input, list),
      h('button', { class: 'su-btn su-btn-primary outline-go', type: 'submit', text: 'Guess' }));

    function refresh() {
      var q = fold(input.value);
      matches = search(items, q, 40);
      active = matches.length ? 0 : -1;
      setOpen(!!q);
    }

    function setOpen(flag) {
      open = flag;
      list.hidden = !open;
      list.textContent = '';
      input.setAttribute('aria-expanded', open ? 'true' : 'false');
      input.removeAttribute('aria-activedescendant');
      if (!open) return;
      if (!matches.length) {
        list.appendChild(h('li', { class: 'outline-none', text: 'No ' + noun + ' matches that.' }));
        return;
      }
      matches.forEach(function (m, i) {
        var used = cfg.used(m.country);
        list.appendChild(h('li', {
          class: 'outline-opt' + (used ? ' outline-used' : ''), role: 'option', id: id + '-opt-' + i, 'data-i': String(i),
          'aria-selected': 'false', 'aria-disabled': used ? 'true' : null
        },
          h('span', { class: 'outline-opt-name', text: m.country.name }),
          used ? h('span', { class: 'outline-opt-note', text: 'guessed' }) : m.via ? h('span', { class: 'outline-opt-note', text: m.via }) : null));
      });
      list.scrollTop = 0;
      setActive(active);
    }

    function setActive(i) {
      var kids = list.children;
      if (active >= 0 && kids[active]) {
        kids[active].classList.remove('outline-active');
        kids[active].setAttribute('aria-selected', 'false');
      }
      active = i;
      var el = active >= 0 ? kids[active] : null;
      if (!el) { input.removeAttribute('aria-activedescendant'); return; }
      el.classList.add('outline-active');
      el.setAttribute('aria-selected', 'true');
      input.setAttribute('aria-activedescendant', el.id);
      // Keep the highlighted row inside the scrolling list without moving the page.
      if (el.offsetTop < list.scrollTop) list.scrollTop = el.offsetTop;
      else if (el.offsetTop + el.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = el.offsetTop + el.offsetHeight - list.clientHeight;
    }

    function onKey(e) {
      if (e.isComposing) return;
      var key = e.key;
      if (key === 'ArrowDown' || key === 'ArrowUp') {
        e.preventDefault();
        if (!open) { refresh(); return; }
        var n = matches.length;
        if (!n) return;
        if (key === 'ArrowDown') setActive(active < 0 ? 0 : (active + 1) % n);
        else setActive(active < 0 ? n - 1 : (active + n - 1) % n);
      } else if (key === 'Enter') {
        // First Enter puts the highlighted name in the box; Enter on a complete name guesses it
        // (that part is the form's submit event).
        if (open && active >= 0 && exact(items, fold(input.value)) !== matches[active].country) {
          e.preventDefault();
          pick(matches[active]);
        }
      } else if (key === 'Escape') {
        if (open) { e.preventDefault(); setOpen(false); }
        else if (input.value) { e.preventDefault(); input.value = ''; }
      }
    }

    function pick(m) {
      if (!m || stopped) return;
      if (cfg.used(m.country)) { Sunup.toast('Already guessed ' + m.country.name); return; }
      input.value = m.country.name;
      matches = []; active = -1;
      setOpen(false);
      input.focus();
    }

    function submit() {
      if (stopped) return;
      var q = fold(input.value);
      if (!q) { Sunup.toast('Type a ' + noun + ' name first'); input.focus(); return; }
      var c = exact(items, q);
      if (!c) {
        refresh();
        Sunup.toast(matches.length ? 'Choose a ' + noun + ' from the list' : 'No ' + noun + ' by that name');
        input.focus();
        return;
      }
      if (cfg.used(c)) { Sunup.toast('Already guessed ' + c.name); input.select(); return; }
      input.value = '';
      matches = []; active = -1;
      setOpen(false);
      cfg.onGuess(c);
      if (stopped || !form.isConnected) return;
      // On a phone, put the keyboard away so the new clue is visible.
      if (coarse) input.blur(); else input.focus();
    }

    return { form: form, input: input, stop: function () { stopped = true; clearTimeout(closeTimer); } };
  }

  Sunup.shell({ slug: SLUG, help: HELP });

  Sunup.loadDaily(SLUG).then(function (d) {
    var code = d.puzzle && typeof d.puzzle.code === 'string' ? d.puzzle.code : '';
    if (!/^[a-z]{2}$/.test(code)) throw new Error('The puzzle file does not name a country');
    return Promise.all([
      Sunup.fetchJSON('resources/' + SLUG + '/countries.json'),
      Sunup.fetchText('resources/' + SLUG + '/shapes/' + code + '.svg')
    ]).then(function (got) { start(d, code, got[0], got[1]); });
  }).catch(function (e) { Sunup.fail(root, e); });

  function start(d, code, table, svgText) {
    var index = indexCountries(table);
    var countries = index.list, byCode = index.byCode;
    var target = byCode[code];
    if (!target) throw new Error('Today’s country is missing from the country list');

    var store = Sunup.state(SLUG, d.day);
    var guesses = restore(store.get(), byCode, code);
    var done = Sunup.result(SLUG, d.day);
    // A recorded result is final, even if the saved guesses were lost or the puzzle changed.
    var won = done ? !!done.won : guesses.indexOf(code) >= 0;
    var over = !!done || won || guesses.length >= MAX_GUESSES;
    var coarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);

    var shape = shapeNode(svgText);
    var caption = h('p', { class: 'outline-caption', 'aria-live': 'polite' });
    var controls = h('div', { class: 'outline-controls' });
    var rows = h('ol', { class: 'outline-rows', 'aria-label': 'Your guesses' });
    root.textContent = '';
    root.appendChild(h('div', { class: 'outline-stage' }, shape));
    root.appendChild(caption);
    root.appendChild(controls);
    root.appendChild(rows);

    var combo = null;         // the name box, while the game is on
    var bonus = null;         // the bonus rounds, once it is over
    var bonusSaved = (store.get() || {}).bonus;

    renderRows(-1);
    if (over) {
      if (!done) record();
      showFinished(false);
    } else {
      combo = makeCombo({
        id: 'outline', items: countries, noun: 'country', label: 'Country name', listLabel: 'Matching countries',
        placeholder: 'Type a country…',
        used: function (c) { return guesses.indexOf(c.code) >= 0; },
        onGuess: addGuess
      });
      controls.appendChild(combo.form);
      renderCaption();
      if (!coarse && !document.querySelector('.su-overlay')) combo.input.focus();
    }

    /* ----- board ----- */

    function marks() {
      return guesses.map(function (g) { return assess(byCode[g], target); });
    }

    function score() {
      if (done && done.score) return String(done.score);
      return (won ? guesses.length : 'X') + '/' + MAX_GUESSES;
    }

    function renderCaption() {
      var left = MAX_GUESSES - guesses.length;
      caption.textContent = '';
      caption.appendChild(h('span', { class: 'outline-ask', text: 'Which country is this?' }));
      caption.appendChild(h('span', { class: 'outline-left', text: left + (left === 1 ? ' guess left' : ' guesses left') }));
    }

    function renderRows(fresh) {
      rows.textContent = '';
      for (var i = 0; i < MAX_GUESSES; i++) {
        if (i >= guesses.length) {
          rows.appendChild(h('li', { class: 'outline-row outline-empty' }, h('span', { class: 'outline-slot', text: String(i + 1) })));
          continue;
        }
        var c = byCode[guesses[i]], a = assess(c, target);
        var pointer = a.hit
          ? h('span', { class: 'outline-dir', role: 'img', 'aria-label': 'correct', text: '✓' })
          : h('span', { class: 'outline-dir', role: 'img', 'aria-label': 'head ' + COMPASS[a.dir].name, title: 'Head ' + COMPASS[a.dir].name }, arrowNode(a.dir));
        rows.appendChild(h('li', { class: 'outline-row outline-' + a.band + (i === fresh ? ' outline-fresh' : '') },
          h('span', { class: 'outline-name', title: c.name, text: c.name }),
          h('span', { class: 'outline-dist', text: a.hit ? 'Here!' : kmLabel(a.km) }),
          pointer,
          h('span', { class: 'outline-pct', text: a.pct + '%' }),
          h('span', { class: 'outline-meter', 'aria-hidden': 'true' }, h('span', { class: 'outline-fill', style: { width: a.pct + '%' } }))));
      }
    }

    function addGuess(c) {
      guesses.push(c.code);
      store.set({ guesses: guesses });
      renderRows(guesses.length - 1);
      if (c.code === code) { won = true; over = true; }
      else if (guesses.length >= MAX_GUESSES) over = true;
      if (over) {
        record();
        showFinished(true);
      } else {
        renderCaption();
      }
    }

    function fullShareText() {
      return shareText(d.number, score(), marks(), bonus ? bonus.shareLine() : '');
    }

    function record() {
      var s = score();
      Sunup.finish(SLUG, d.day, { won: won, score: s, summary: s });
    }

    function showFinished(live) {
      if (combo) { combo.stop(); combo = null; }
      var at = guesses.indexOf(code);
      var verdict = !won ? 'Out of guesses. Better luck tomorrow.'
        : at < 0 ? 'Solved.'
        : at === 0 ? 'Named on the first guess!'
        : 'Named in ' + (at + 1) + ' guesses.';
      shape.setAttribute('class', 'outline-shape ' + (won ? 'outline-solved' : 'outline-missed'));
      shape.setAttribute('aria-label', 'Silhouette of ' + target.name);
      caption.textContent = '';
      caption.appendChild(h('span', { class: 'outline-answer', text: target.name }));
      controls.textContent = '';
      controls.appendChild(h('div', { class: 'outline-done' },
        h('p', { class: 'outline-verdict', text: verdict }),
        h('div', { class: 'su-row' },
          h('button', { class: 'su-btn su-btn-primary', type: 'button', text: 'Share', onclick: function () { Sunup.share(fullShareText()); } }),
          h('button', { class: 'su-btn', type: 'button', text: 'Results', onclick: openCard }))));
      mountBonus();
      if (live) setTimeout(openCard, 900);
    }

    // The optional rounds about the same country. The game is complete without them, so a
    // missing bonus.js or facts file only means they are not offered.
    function mountBonus() {
      if (bonus || !window.OutlineBonus) return;
      var host = h('div', { class: 'outline-bonus-host' });
      root.insertBefore(host, rows);
      bonus = window.OutlineBonus.mount({
        host: host, day: d.day, code: code, name: target.name, saved: bonusSaved,
        save: function (state) { bonusSaved = state; store.set({ guesses: guesses, bonus: state }); },
        share: function () { Sunup.share(fullShareText()); },
        kit: { fold: fold, search: search, exact: exact, makeCombo: makeCombo, distanceKm: distanceKm, kmLabel: kmLabel }
      });
    }

    function openCard() {
      var m = marks(), s = score();
      var body = h('div', null,
        h('p', null, won ? 'You named ' : 'It was ', h('b', { text: target.name }), won ? '. Score: ' + s : '.'),
        m.length ? h('p', { class: 'outline-share', 'aria-hidden': 'true' }, shareLines(m).map(function (line) { return h('span', { text: line }); })) : null);
      Sunup.endCard({ heading: won ? 'Named it!' : 'Not this time', body: body, shareText: fullShareText() });
    }
  }
})();
