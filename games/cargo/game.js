/* Cargo — name the country from a treemap of what it exports.
 * Daily puzzle: resources/cargo/<n>.json  { answer, year, total_usd, products:[{code,name,sector,share}] }
 * Guess table:  resources/cargo/countries.json  [{ code, name, lat, lon, alt? }]
 * Sector labels and the data credit come from resources/cargo/meta.json (written by the builder).
 */
(function () {
  'use strict';

  var SLUG = 'cargo';
  var MAX_GUESSES = 6;
  var EARTH_KM = 6371;
  var FAR_KM = 20000;          // proximity is 1 - distance / FAR_KM
  var NEAR_AT = 0.75;          // proximity from which a miss counts as "near" (within 5,000 km)
  var COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];

  /* ================= pure helpers (no DOM; unit-tested under jsc) ================= */

  var LETTERS = { 'ø': 'o', 'æ': 'ae', 'œ': 'oe', 'ð': 'd', 'þ': 'th', 'ß': 'ss', 'ł': 'l', 'đ': 'd', 'ı': 'i' };

  // Lower-case, strip accents and punctuation: "Côte d'Ivoire" → "cote d ivoire".
  function fold(s) {
    return String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[øæœðþßłđı]/g, function (ch) { return LETTERS[ch]; })
      .replace(/[^a-z0-9]+/g, ' ').trim();
  }

  function rad(deg) { return deg * Math.PI / 180; }

  // Great-circle distance between two { lat, lon } points, in km.
  function distanceKm(a, b) {
    var dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
    var s = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(s)));
  }

  // Constant-heading (rhumb line) bearing from a to b, 0–360° clockwise from north.
  // This is the direction you would draw on a flat map, which is what the arrow is for.
  function bearingDeg(a, b) {
    var dLon = rad(b.lon - a.lon);
    if (dLon > Math.PI) dLon -= 2 * Math.PI;
    if (dLon < -Math.PI) dLon += 2 * Math.PI;
    var clampLat = function (lat) { return Math.max(-89.9, Math.min(89.9, lat)); };
    var p1 = rad(clampLat(a.lat)), p2 = rad(clampLat(b.lat));
    var dPsi = Math.log(Math.tan(Math.PI / 4 + p2 / 2) / Math.tan(Math.PI / 4 + p1 / 2));
    var deg = Math.atan2(dLon, dPsi) * 180 / Math.PI;
    return (deg + 360) % 360;
  }

  function compassName(deg) { return COMPASS[Math.round(deg / 45) % 8]; }

  function proximity(km) { return Math.max(0, Math.min(1, 1 - km / FAR_KM)); }

  // Whole-number percentage for display; only an exact hit may read 100.
  function proximityPct(km, hit) {
    if (hit) return 100;
    return Math.min(99, Math.round(proximity(km) * 100));
  }

  // One emoji per guess for the share text.
  function square(km, hit) {
    if (hit) return '🟩';
    if (km <= 2000) return '🟨';
    if (km <= 5000) return '🟧';
    return '🟥';
  }

  function money(usd) {
    var units = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']];
    for (var i = 0; i < units.length; i++) {
      if (usd >= units[i][0]) {
        var n = usd / units[i][0];
        return '$' + (n >= 100 ? n.toFixed(0) : n >= 10 ? n.toFixed(1) : n.toFixed(2)) + units[i][1];
      }
    }
    return '$' + Math.round(usd);
  }

  function pctText(share, compact) {
    var p = share * 100;
    if (compact) return (p >= 10 ? p.toFixed(0) : p >= 0.1 ? p.toFixed(1) : '<0.1') + '%';
    return (p >= 1 ? p.toFixed(1) : p >= 0.01 ? p.toFixed(2) : '<0.01') + '%';
  }

  // Squarified treemap of one level. `values` are positive numbers, largest first.
  // Returns one { x, y, w, h } per value, tiling the rectangle exactly.
  function squarify(values, x, y, w, h) {
    var n = values.length, out = new Array(n), total = 0, i, k;
    for (i = 0; i < n; i++) total += values[i];
    if (!(total > 0) || !(w > 0) || !(h > 0)) {
      for (i = 0; i < n; i++) out[i] = { x: x, y: y, w: 0, h: 0 };
      return out;
    }
    var scale = w * h / total;
    var worst = function (sum, max, min, side) {
      var s2 = side * side, sum2 = sum * sum;
      return Math.max(s2 * max / sum2, sum2 / (s2 * min));
    };
    i = 0;
    while (i < n) {
      var side = Math.min(w, h);
      var first = values[i] * scale;
      var sum = first, max = first, min = first, j = i + 1;
      var best = worst(sum, max, min, side);
      while (j < n) {
        var a = values[j] * scale;
        var w2 = worst(sum + a, Math.max(max, a), Math.min(min, a), side);
        if (w2 > best) break;
        sum += a; max = Math.max(max, a); min = Math.min(min, a); best = w2; j++;
      }
      var last = j === n;                      // the final row takes whatever is left (absorbs rounding)
      var thick = last ? Math.max(w, h) : sum / side;
      var off = 0;
      for (k = i; k < j; k++) {
        var len = k === j - 1 ? side - off : values[k] * scale / thick;
        if (w >= h) out[k] = { x: x, y: y + off, w: thick, h: len };
        else out[k] = { x: x + off, y: y, w: len, h: thick };
        off += len;
      }
      if (w >= h) { x += thick; w -= thick; } else { y += thick; h -= thick; }
      i = j;
    }
    return out;
  }

  // Two-level treemap: sectors tile the box, products tile their sector.
  // Returns an array aligned with `products` (undefined for entries with no share).
  function treemap(products, w, h) {
    var bySector = {}, groups = [], out = new Array(products.length);
    products.forEach(function (p, i) {
      if (!(p.share > 0)) return;
      var g = bySector[p.sector];
      if (!g) { g = bySector[p.sector] = { sector: p.sector, total: 0, items: [] }; groups.push(g); }
      g.total += p.share;
      g.items.push({ i: i, v: p.share });
    });
    groups.sort(function (a, b) { return b.total - a.total; });
    var boxes = squarify(groups.map(function (g) { return g.total; }), 0, 0, w, h);
    groups.forEach(function (g, gi) {
      g.items.sort(function (a, b) { return b.v - a.v; });
      var b = boxes[gi];
      var inner = squarify(g.items.map(function (it) { return it.v; }), b.x, b.y, b.w, b.h);
      g.items.forEach(function (it, k) { out[it.i] = inner[k]; });
    });
    return out;
  }

  // Sector totals for the legend, largest first: [{ sector, share }]
  function sectorTotals(products) {
    var map = {}, list = [];
    products.forEach(function (p) {
      if (!(p.share > 0)) return;
      if (!map[p.sector]) { map[p.sector] = { sector: p.sector, share: 0 }; list.push(map[p.sector]); }
      map[p.sector].share += p.share;
    });
    return list.sort(function (a, b) { return b.share - a.share; });
  }

  /* ----- country search ----- */

  function buildIndex(countries) {
    return countries.map(function (c) {
      return { c: c, keys: [fold(c.name)].concat((c.alt || []).map(fold)) };
    });
  }
  function rank(entry, q) {
    var best = 99;
    for (var i = 0; i < entry.keys.length; i++) {
      var k = entry.keys[i], r = 99;
      if (k === q) r = 0;
      else if (k.indexOf(q) === 0) r = 1;
      else if ((' ' + k).indexOf(' ' + q) !== -1) r = 2;
      else if (i === 0 && k.indexOf(q) !== -1) r = 3;
      if (i > 0 && r < 99) r += 0.5;            // an alias ranks just behind the same kind of name match
      if (r < best) best = r;
    }
    return best;
  }
  function search(index, text, limit) {
    var q = fold(text), hits = [];
    if (!q) return [];
    index.forEach(function (e) {
      var r = rank(e, q);
      if (r < 99) hits.push({ c: e.c, r: r });
    });
    hits.sort(function (a, b) { return a.r - b.r || (a.c.name < b.c.name ? -1 : a.c.name > b.c.name ? 1 : 0); });
    return hits.slice(0, limit || 8).map(function (x) { return x.c; });
  }
  // Exact (accent-insensitive) name or alias → country, else null.
  function resolve(index, text) {
    var q = fold(text);
    if (!q) return null;
    for (var i = 0; i < index.length; i++) if (index[i].keys.indexOf(q) !== -1) return index[i].c;
    return null;
  }

  var Core = {
    fold: fold, distanceKm: distanceKm, bearingDeg: bearingDeg, compassName: compassName,
    proximity: proximity, proximityPct: proximityPct, square: square, money: money, pctText: pctText,
    squarify: squarify, treemap: treemap, sectorTotals: sectorTotals,
    buildIndex: buildIndex, search: search, resolve: resolve
  };
  // No DOM (unit tests): hand the pure helpers to the caller and stop here.
  if (typeof document === 'undefined') { (typeof globalThis !== 'undefined' ? globalThis : this).CargoCore = Core; return; }

  /* ================= page ================= */

  var h = Sunup.h, esc = Sunup.esc;
  var root = document.getElementById('game');

  var CREDIT_HTML = 'Trade figures: <a href="https://www.cepii.fr/CEPII/en/bdd_modele/bdd_modele_item.asp?id=37" target="_blank" rel="noopener">BACI</a>, ' +
    'CEPII (Gaulier &amp; Zignago, 2010), version 202601, used under the Etalab Open Licence 2.0. ' +
    'Country names and coordinates: mledoze/countries (ODbL 1.0).';

  var HELP =
    '<p>The coloured blocks are everything one country sells abroad in goods. A bigger block means a bigger slice of its export earnings; the colour tells you the kind of product.</p>' +
    '<ul>' +
    '<li>Tap or hover a block to see the product, its share and its value. With a keyboard, focus the chart and use the arrow keys.</li>' +
    '<li>You have <b>six guesses</b> to name the country.</li>' +
    '<li>A wrong guess shows how far its centre is from the answer, an arrow pointing the way on a flat map, and a closeness score (100% is a hit, 0% is the far side of the planet).</li>' +
    '</ul>' +
    '<p>Blocks named “Other …” collect a sector’s smaller products. Services such as tourism or banking are not goods, so they are not shown.</p>' +
    '<p class="cargo-small">' + CREDIT_HTML + '</p>';

  Sunup.shell({ slug: SLUG, help: HELP });

  Promise.all([Sunup.loadDaily(SLUG), Sunup.fetchJSON('resources/' + SLUG + '/countries.json')])
    .then(function (r) { start(r[0], r[1]); })
    .catch(function (e) { Sunup.fail(root, e); });

  function start(d, countries) {
    var puzzle = d.puzzle;
    var byCode = {};
    countries.forEach(function (c) { byCode[c.code] = c; });
    var target = byCode[puzzle.answer];
    if (!target) throw new Error('Unknown answer code in puzzle: ' + puzzle.answer);
    var products = (puzzle.products || []).filter(function (p) { return p.share > 0; });
    if (!products.length) throw new Error('Puzzle has no export data');

    var sectorLabel = {};
    ((d.meta && d.meta.sectors) || []).forEach(function (s) { sectorLabel[s.id] = s.label; });
    var labelOf = function (id) { return sectorLabel[id] || id; };
    var creditText = (d.meta && d.meta.credit) || 'Data: BACI, CEPII — Etalab Open Licence 2.0';

    var index = buildIndex(countries);
    var store = Sunup.state(SLUG, d.day);
    var saved = store.get({ guesses: [] }) || {};
    var guesses = (Array.isArray(saved.guesses) ? saved.guesses : [])
      .filter(function (code, i, arr) { return byCode[code] && arr.indexOf(code) === i; })
      .slice(0, MAX_GUESSES);
    var done = Sunup.result(SLUG, d.day);
    var finished = !!done;

    /* ----- headline ----- */

    var prompt = h('h2', { class: 'cargo-prompt', text: 'Who ships this?' });
    var head = h('section', { class: 'cargo-head' },
      prompt,
      h('p', { class: 'cargo-total' },
        h('b', { text: money(puzzle.total_usd) }),
        ' of goods exported in ' + puzzle.year));

    /* ----- treemap ----- */

    var tip = h('div', { class: 'cargo-tip', role: 'status', 'aria-live': 'polite', hidden: true });
    var map = h('div', {
      class: 'cargo-map', tabindex: '0', role: 'group',
      'aria-label': 'Exports by product, drawn as blocks sized by share. Use the arrow keys to step through the products.'
    });
    var mapWrap = h('div', { class: 'cargo-map-wrap' }, map, tip);

    // Keyboard order: biggest product first.
    var order = products.map(function (p, i) { return i; }).sort(function (a, b) { return products[b].share - products[a].share; });
    var cells = products.map(function (p) {
      var name = h('span', { class: 'cargo-cell-name', text: p.name });
      var pct = h('span', { class: 'cargo-cell-pct', text: pctText(p.share, true) });
      var el = h('div', { class: 'cargo-cell cargo-s-' + p.sector }, name, pct);
      map.appendChild(el);
      return { el: el, name: name, pct: pct, rect: null };
    });
    cells.forEach(function (c, i) { c.el.setAttribute('data-i', String(i)); });

    var active = -1;

    function drawMap() {
      var W = mapWrap.clientWidth;
      if (!W) return;
      var H = Math.round(Math.max(260, Math.min(460, W * (W < 480 ? 0.92 : 0.7))));
      map.style.height = H + 'px';
      var rects = treemap(products, W, H);
      cells.forEach(function (c, i) {
        var r = rects[i];
        c.rect = r;
        var w = Math.max(0, r.w - 1), ht = Math.max(0, r.h - 1);      // 1px gutter between blocks
        var s = c.el.style;
        s.left = r.x.toFixed(2) + 'px'; s.top = r.y.toFixed(2) + 'px';
        s.width = w.toFixed(2) + 'px'; s.height = ht.toFixed(2) + 'px';
        var fs = Math.max(10, Math.min(17, Math.sqrt(w * ht) / 7.5));
        var showPct = w >= 30 && ht >= 16;
        var lines = Math.floor((ht - 8 - fs * 1.2) / (fs * 1.15));
        var showName = showPct && w >= 48 && lines >= 1;
        s.fontSize = fs.toFixed(1) + 'px';
        c.name.hidden = !showName;
        c.pct.hidden = !showPct;
        if (showName) c.name.style.webkitLineClamp = String(Math.min(lines, 4));
        c.el.classList.toggle('is-tiny', !showName);
      });
      if (active >= 0) placeTip(active);
    }

    function tipHTML(p) {
      return '<b>' + esc(p.name) + '</b>' +
        '<span class="cargo-tip-sector"><i class="cargo-dot cargo-s-' + esc(p.sector) + '"></i>' + esc(labelOf(p.sector)) + '</span>' +
        '<span class="cargo-tip-num">' + pctText(p.share) + ' of exports · ' + money(p.share * puzzle.total_usd) + '</span>';
    }
    // Show the tooltip for product i. (px, py) is the anchor inside the chart; defaults to the block's centre.
    function placeTip(i, px, py) {
      var c = cells[i];
      if (!c || !c.rect) return;
      if (px == null) { px = c.rect.x + c.rect.w / 2; py = c.rect.y + c.rect.h / 2; }
      if (active !== i) {
        if (active >= 0) cells[active].el.classList.remove('is-active');
        active = i;
        c.el.classList.add('is-active');
        tip.innerHTML = tipHTML(products[i]);
      }
      tip.hidden = false;
      var W = mapWrap.clientWidth, tw = tip.offsetWidth, th = tip.offsetHeight;
      var left = Math.max(4, Math.min(W - tw - 4, px - tw / 2));
      var top = py - th - 12;
      if (top < 4) top = py + 16;
      tip.style.left = left + 'px';
      tip.style.top = top + 'px';
    }
    function hideTip() {
      if (active >= 0) cells[active].el.classList.remove('is-active');
      active = -1;
      tip.hidden = true;
    }
    function cellIndex(node) {
      var el = node && node.closest ? node.closest('.cargo-cell') : null;
      return el && map.contains(el) ? parseInt(el.getAttribute('data-i'), 10) : -1;
    }
    function localPoint(e) {
      var box = mapWrap.getBoundingClientRect();
      return { x: e.clientX - box.left, y: e.clientY - box.top };
    }

    map.addEventListener('pointermove', function (e) {
      if (e.pointerType !== 'mouse') return;
      var i = cellIndex(e.target);
      if (i < 0) { hideTip(); return; }
      var pt = localPoint(e);
      placeTip(i, pt.x, pt.y);
    });
    map.addEventListener('pointerleave', function (e) { if (e.pointerType === 'mouse') hideTip(); });
    map.addEventListener('click', function (e) {
      var i = cellIndex(e.target);
      if (i < 0) { hideTip(); return; }
      var wasOpen = active === i && !tip.hidden;
      var mouse = e.pointerType === 'mouse' || (e.detail > 0 && e.pointerType === undefined && window.matchMedia && window.matchMedia('(hover: hover)').matches);
      if (wasOpen && !mouse) { hideTip(); return; }               // second tap on the same block closes it
      if (mouse) { var pt = localPoint(e); placeTip(i, pt.x, pt.y); } else placeTip(i);
    });
    document.addEventListener('pointerdown', function (e) { if (!mapWrap.contains(e.target)) hideTip(); });
    map.addEventListener('keydown', function (e) {
      var pos = order.indexOf(active), next = null;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = pos < 0 ? 0 : (pos + 1) % order.length;
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = pos < 0 ? order.length - 1 : (pos - 1 + order.length) % order.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = order.length - 1;
      else if (e.key === 'Escape' && active >= 0) { hideTip(); e.stopPropagation(); return; }
      if (next === null) return;
      e.preventDefault();
      placeTip(order[next]);
    });
    map.addEventListener('blur', hideTip);

    var frame = 0;
    function queueDraw() {
      if (frame) return;
      frame = requestAnimationFrame(function () { frame = 0; drawMap(); });
    }
    if (typeof ResizeObserver === 'function') new ResizeObserver(queueDraw).observe(mapWrap);
    else window.addEventListener('resize', queueDraw);

    /* ----- legend ----- */

    var legend = h('ul', { class: 'cargo-legend', 'aria-label': 'Product sectors' },
      sectorTotals(products).map(function (s) {
        return h('li', null,
          h('i', { class: 'cargo-dot cargo-s-' + s.sector, 'aria-hidden': 'true' }),
          h('span', { text: labelOf(s.sector) }),
          h('span', { class: 'cargo-legend-pct', text: pctText(s.share, true) }));
      }));

    /* ----- guess entry (type-ahead) ----- */

    var options = [], optActive = -1;
    var list = h('ul', { class: 'cargo-options', id: 'cargo-options', role: 'listbox', 'aria-label': 'Matching countries', hidden: true });
    var input = h('input', {
      class: 'cargo-input', id: 'cargo-input', type: 'text', placeholder: 'Type a country…',
      autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'go',
      role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': 'cargo-options', 'aria-label': 'Your guess'
    });
    var counter = h('span', { class: 'cargo-count' });
    var form = h('form', { class: 'cargo-entry', novalidate: true },
      h('div', { class: 'cargo-combo' }, input, list),
      h('button', { class: 'su-btn su-btn-primary cargo-go', type: 'submit', text: 'Guess' }));

    function closeList() {
      options = []; optActive = -1;
      list.hidden = true; list.textContent = '';
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
    }
    function setActive(i) {
      optActive = i;
      Array.prototype.forEach.call(list.children, function (li, k) {
        li.classList.toggle('is-active', k === i);
        li.setAttribute('aria-selected', k === i ? 'true' : 'false');
      });
      if (i >= 0) {
        input.setAttribute('aria-activedescendant', 'cargo-opt-' + i);
        if (list.children[i].scrollIntoView) list.children[i].scrollIntoView({ block: 'nearest' });
      } else input.removeAttribute('aria-activedescendant');
    }
    function openList() {
      var found = search(index, input.value, 12).filter(function (c) { return guesses.indexOf(c.code) === -1; }).slice(0, 6);
      if (!found.length) { closeList(); return; }
      options = found;
      list.textContent = '';
      found.forEach(function (c, i) {
        list.appendChild(h('li', { id: 'cargo-opt-' + i, role: 'option', 'data-i': String(i), 'aria-selected': 'false', text: c.name }));
      });
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      setActive(0);
    }
    function pick(c) {
      input.value = c.name;
      closeList();
      input.focus();
    }
    input.addEventListener('input', openList);
    input.addEventListener('focus', function () { if (input.value) openList(); });
    input.addEventListener('blur', closeList);
    input.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (list.hidden) { openList(); e.preventDefault(); return; }
        var n = options.length, step = e.key === 'ArrowDown' ? 1 : -1;
        setActive(((optActive < 0 ? (step > 0 ? -1 : 0) : optActive) + step + n) % n);
        e.preventDefault();
      } else if (e.key === 'Escape') {
        if (!list.hidden) { closeList(); e.stopPropagation(); }
      } else if (e.key === 'Enter') {
        // A highlighted suggestion that differs from what is typed is filled in first; Enter again sends it.
        if (!list.hidden && optActive >= 0 && fold(options[optActive].name) !== fold(input.value)) {
          e.preventDefault();
          pick(options[optActive]);
        }
      }
    });
    // Pressing on a suggestion must not take focus away from the input (that would close the list before the click lands).
    list.addEventListener('pointerdown', function (e) { e.preventDefault(); });
    list.addEventListener('mousedown', function (e) { e.preventDefault(); });
    list.addEventListener('click', function (e) {
      var li = e.target.closest ? e.target.closest('li') : null;
      if (li && options[+li.getAttribute('data-i')]) pick(options[+li.getAttribute('data-i')]);
    });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (finished) return;
      var text = input.value;
      if (!fold(text)) { Sunup.toast('Type a country first'); input.focus(); return; }
      var c = resolve(index, text);
      if (!c) { Sunup.toast('Not on the list — pick a suggestion'); input.focus(); return; }
      if (guesses.indexOf(c.code) !== -1) { Sunup.toast('Already guessed ' + c.name); input.select(); return; }
      guesses.push(c.code);
      store.set({ guesses: guesses });
      input.value = '';
      closeList();
      drawGuesses(true);
      if (c.code === target.code) conclude(true);
      else if (guesses.length >= MAX_GUESSES) conclude(false);
      else input.focus();
    });

    /* ----- guess rows ----- */

    var rows = h('ol', { class: 'cargo-guesses', 'aria-label': 'Your guesses' });

    function guessInfo(code) {
      var c = byCode[code], hit = code === target.code;
      var km = hit ? 0 : distanceKm(c, target);
      return { c: c, hit: hit, km: km, deg: hit ? 0 : bearingDeg(c, target), pct: proximityPct(km, hit), near: !hit && proximity(km) >= NEAR_AT };
    }
    function drawGuesses(animateLast) {
      rows.textContent = '';
      for (var i = 0; i < MAX_GUESSES; i++) {
        if (i >= guesses.length) {
          rows.appendChild(h('li', { class: 'cargo-row is-empty' }, h('span', { class: 'cargo-row-name', text: finished ? '—' : 'Guess ' + (i + 1) })));
          continue;
        }
        var g = guessInfo(guesses[i]);
        var dir = g.hit
          ? h('span', { class: 'cargo-row-dir', 'aria-label': 'correct', text: '✓' })
          : h('span', { class: 'cargo-row-dir', role: 'img', 'aria-label': 'head ' + compassName(g.deg) },
              h('span', { class: 'cargo-arrow', 'aria-hidden': 'true', text: '↑', style: { transform: 'rotate(' + Math.round(g.deg) + 'deg)' } }));
        rows.appendChild(h('li', { class: 'cargo-row ' + (g.hit ? 'is-hit' : g.near ? 'is-near' : 'is-miss') + (animateLast && i === guesses.length - 1 ? ' is-new' : '') },
          h('span', { class: 'cargo-row-name', text: g.c.name }),
          h('span', { class: 'cargo-row-km', text: Math.round(g.km).toLocaleString('en-US') + ' km' }),
          dir,
          h('span', { class: 'cargo-row-pct', text: g.pct + '%' }),
          h('span', { class: 'cargo-row-bar', 'aria-hidden': 'true' }, h('i', { style: { width: g.pct + '%' } }))));
      }
      counter.textContent = finished ? '' : (MAX_GUESSES - guesses.length) + ' of ' + MAX_GUESSES + ' guesses left';
    }

    /* ----- finishing ----- */

    var reveal = h('div', { class: 'cargo-reveal', hidden: true });

    function wonNow() { return guesses.indexOf(target.code) !== -1; }
    function scoreText(won) { return (won ? guesses.length : 'X') + '/' + MAX_GUESSES; }
    // The recorded score wins over a recount, in case the saved guesses were lost but the result was not.
    function finalScore(won) { return (done && done.score) || scoreText(won); }
    function shareText(won) {
      var squares = guesses.map(function (code) { var g = guessInfo(code); return square(g.km, g.hit); }).join('');
      for (var i = guesses.length; i < MAX_GUESSES; i++) squares += '⬜';
      return 'Cargo #' + d.number + ' ' + finalScore(won) + '\n' + squares + '\n' + Sunup.url('games/' + SLUG + '/');
    }
    function openCard() {
      var won = done ? done.won : wonNow();
      var top = order.filter(function (i) { return products[i].code.indexOf('x-') !== 0; }).slice(0, 3)     // named products, not the "Other …" blocks
        .map(function (i) { return esc(products[i].name) + ' ' + pctText(products[i].share, true); }).join(', ');
      var squares = guesses.map(function (code) { var g = guessInfo(code); return square(g.km, g.hit); }).join('');
      Sunup.endCard({
        heading: won ? 'Delivered!' : 'Lost in transit',
        body: '<p>' + (won ? 'You named the exporter (' + esc(finalScore(true)) + '): ' : 'The exporter was ') +
          '<b>' + esc(target.name) + '</b>.</p>' +
          (squares ? '<p class="cargo-end-squares" aria-hidden="true">' + squares + '</p>' : '') +
          (top ? '<p class="cargo-end-top">Biggest lines: ' + top + '.</p>' : '') +
          '<p class="cargo-small">' + esc(creditText) + '</p>',
        shareText: shareText(won)
      });
    }
    function showFinished() {
      var won = done ? done.won : wonNow();
      finished = true;
      form.hidden = true;
      closeList();
      prompt.textContent = 'Shipped by ' + target.name;
      reveal.textContent = '';
      reveal.className = 'cargo-reveal su-card ' + (won ? 'is-won' : 'is-lost');
      reveal.appendChild(h('div', { class: 'cargo-reveal-text' },
        h('span', { class: 'cargo-reveal-label', text: won ? 'Solved ' + finalScore(true) + ' — it was' : 'Out of guesses — it was' }),
        h('b', { class: 'cargo-reveal-name', text: target.name })));
      reveal.appendChild(h('button', { class: 'su-btn su-btn-primary', type: 'button', text: 'Results', onclick: openCard }));
      reveal.hidden = false;
      drawGuesses(false);
    }
    function conclude(won) {
      var s = scoreText(won);
      Sunup.finish(SLUG, d.day, { won: won, score: s, summary: s });
      done = Sunup.result(SLUG, d.day) || { won: won };
      showFinished();
      setTimeout(openCard, 700);
    }

    /* ----- assemble ----- */

    root.textContent = '';
    root.appendChild(head);
    root.appendChild(mapWrap);
    root.appendChild(legend);
    root.appendChild(reveal);
    root.appendChild(form);
    root.appendChild(counter);
    root.appendChild(rows);
    root.appendChild(h('p', { class: 'cargo-credit cargo-small', text: creditText }));

    drawMap();
    if (finished) showFinished();
    else if (wonNow()) conclude(true);                       // state says solved but the result was never recorded
    else if (guesses.length >= MAX_GUESSES) conclude(false);
    else drawGuesses(false);
  }
})();
