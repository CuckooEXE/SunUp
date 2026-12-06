/* Cargo: name the country from a treemap of what it exports, in six guesses. */
T.suite('cargo', function () {
  'use strict';
  var SLUG = 'cargo';
  var DAY = 5;                       // an archive day: results are recorded but leave the streak alone
  var MAX = 6;
  var CARD = 4000;                   // generous wait for the end card (it opens 0.7 s after the last guess)
  var INPUT = '#cargo-input', FORM = '.cargo-entry';

  /* ---------- the game's rules, worked out here independently of game.js ---------- */

  function rad(deg) { return deg * Math.PI / 180; }
  // Great-circle distance in km on a sphere of radius 6371 km (arctangent form; the game uses the haversine form).
  function greatCircleKm(a, b) {
    var p1 = rad(a.lat), p2 = rad(b.lat), dl = rad(b.lon - a.lon);
    var x = Math.cos(p2) * Math.sin(dl);
    var y = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
    var z = Math.sin(p1) * Math.sin(p2) + Math.cos(p1) * Math.cos(p2) * Math.cos(dl);
    return 6371 * Math.atan2(Math.sqrt(x * x + y * y), z);
  }
  // Heading from a to b on a flat (Mercator) map, the short way round: degrees clockwise from north.
  function mapHeading(a, b) {
    var dLon = b.lon - a.lon;
    while (dLon > 180) dLon -= 360;
    while (dLon < -180) dLon += 360;
    var y = function (lat) { return Math.asinh(Math.tan(rad(lat))); };
    return (Math.atan2(rad(dLon), y(b.lat) - y(a.lat)) * 180 / Math.PI + 360) % 360;
  }
  var POINTS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
  function compass(deg) { return Math.round(deg / 45) % 8; }
  function closeness(km) { return Math.max(0, Math.min(99, Math.round((1 - km / 20000) * 100))); }
  function commas(n) { return String(n).replace(/\B(?=(\d{3})+$)/g, ','); }
  function fold(s) {
    return String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }
  function plain(s) { return String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
  function names(c) { return [c.name].concat(c.alt || []); }
  function hasWord(text, phrase) { return (' ' + fold(text) + ' ').indexOf(' ' + fold(phrase) + ' ') !== -1; }
  function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  // Shares as the chart writes them: short on a block ("46%", "6.7%", "<0.1%"), fuller in the tooltip.
  function shareText(share, short) {
    var p = share * 100;
    if (short) return (p >= 10 ? p.toFixed(0) : p >= 0.1 ? p.toFixed(1) : '<0.1') + '%';
    return (p >= 1 ? p.toFixed(1) : p >= 0.01 ? p.toFixed(2) : '<0.01') + '%';
  }
  // Dollar amounts to three figures: $5.13B, $62.2B, $163M.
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

  // What a wrong guess of country c should show when the answer is `target`.
  function expected(c, target) {
    var km = greatCircleKm(c, target), pct = closeness(km), h = mapHeading(c, target);
    return { name: c.name, km: commas(Math.round(km)) + ' km', dir: 'head ' + POINTS[compass(h)], turn: Math.round(h) % 360,
      pct: pct + '%', bar: pct + '%', band: km <= 5000 ? 'near' : 'miss' };
  }
  // Can that row be predicted without any doubt about rounding?
  function clearCut(c, target) {
    var km = greatCircleKm(c, target), pct = (1 - km / 20000) * 100, h = mapHeading(c, target);
    var off = function (v, edge) { return Math.abs(v - edge); };
    return Math.abs(c.lat) <= 80 && Math.abs(target.lat) <= 80 &&
      off(km - Math.floor(km), 0.5) > 0.02 &&
      off(pct - Math.floor(pct), 0.5) > 0.01 &&
      off(h - Math.floor(h), 0.5) > 0.02 &&
      off(((h % 45) + 45) % 45, 22.5) > 2 &&
      off(km, 2000) > 2 && off(km, 5000) > 2 &&
      off(Math.abs(c.lon - target.lon), 180) > 0.01;        // exactly half-way round: east and west are both right
  }
  // n countries that are not the answer, spread from the nearest to the farthest, and ordered
  // far, near, far, near… so that rows in guessing order are not also in order of distance.
  function wrongs(s, n) {
    var pool = s.countries.filter(function (c) { return c.code !== s.target.code && clearCut(c, s.target); })
      .sort(function (a, b) { return greatCircleKm(a, s.target) - greatCircleKm(b, s.target); });
    if (pool.length < n) throw new Error('not enough countries to guess wrongly with');
    var picks = [], out = [];
    for (var i = 0; i < n; i++) picks.push(pool[n === 1 ? 0 : Math.round(i * (pool.length - 1) / (n - 1))]);
    while (picks.length) { out.push(picks.pop()); if (picks.length) out.push(picks.shift()); }
    return out;
  }
  // For each distance limit, the two countries either side of it: the farthest inside and the nearest outside.
  function edges(s, limits) {
    var pool = s.countries.filter(function (c) { return c.code !== s.target.code && clearCut(c, s.target); })
      .sort(function (a, b) { return greatCircleKm(a, s.target) - greatCircleKm(b, s.target); }), out = [];
    limits.forEach(function (km) {
      var inside = pool.filter(function (c) { return greatCircleKm(c, s.target) <= km; }).pop();
      var outside = pool.filter(function (c) { return greatCircleKm(c, s.target) > km; })[0];
      [inside, outside].forEach(function (c) { if (c && out.indexOf(c) === -1) out.push(c); });
    });
    return out;
  }
  // The share text: green for the answer, then yellow / orange / red by distance, white for unused guesses.
  function squares(list, target, pad) {
    var out = list.map(function (c) {
      var km = greatCircleKm(c, target);
      return c.code === target.code ? '🟩' : km <= 2000 ? '🟨' : km <= 5000 ? '🟧' : '🟥';
    }).join('');
    for (var i = list.length; pad && i < MAX; i++) out += '⬜';
    return out;
  }
  function shared(s, score, list) {
    return 'Cargo #' + s.number + ' ' + score + '\n' + squares(list, s.target, true) + '\n' + T.root + 'games/cargo/';
  }
  // Product indexes, biggest share first (the order the keyboard steps through).
  function bySize(products) {
    return products.map(function (p, i) { return i; }).sort(function (a, b) { return products[b].share - products[a].share || a - b; });
  }
  function sectorTotals(products) {
    var map = {}, list = [];
    products.forEach(function (p) {
      if (!map[p.sector]) { map[p.sector] = { sector: p.sector, share: 0 }; list.push(map[p.sector]); }
      map[p.sector].share += p.share;
    });
    return list.sort(function (a, b) { return b.share - a.share; });
  }

  /* ---------- data ---------- */

  var cache = null, puzzlesCache = null;
  function data(t) {
    if (!cache) {
      cache = Promise.all([t.json('resources/cargo/countries.json'), t.json('resources/cargo/meta.json')]).then(function (r) {
        var byCode = {}, label = {};
        r[0].forEach(function (c) { byCode[c.code] = c; });
        r[1].sectors.forEach(function (x) { label[x.id] = x.label; });
        return { countries: r[0], byCode: byCode, meta: r[1], count: r[1].count, label: label };
      });
    }
    return cache;
  }
  // Every puzzle file, in order (fetched once per run).
  function puzzles(t) {
    if (!puzzlesCache) {
      puzzlesCache = data(t).then(async function (d) {
        var out = [];
        for (var from = 0; from < d.count; from += 25) {
          var batch = [];
          for (var n = from; n < Math.min(d.count, from + 25); n++) batch.push(t.json('resources/cargo/' + n + '.json'));
          (await Promise.all(batch)).forEach(function (p) { out.push(p); });
        }
        return out;
      });
    }
    return puzzlesCache;
  }
  // The first archive day whose answer satisfies `want(country)`.
  async function dayWhere(t, want, what) {
    var d = await data(t), all = await puzzles(t);
    for (var n = 0; n < all.length; n++) {
      var c = d.byCode[all[n].answer];
      if (n !== t.realDay() && c && want(c)) return n;
    }
    throw new Error('no puzzle whose answer ' + what);
  }

  // An archive day with a crowded chart: many products and no single one dominating.
  async function busyDay(t) {
    var all = await puzzles(t), best = -1;
    for (var n = 0; n < all.length; n++) {
      if (n === t.realDay() || n === DAY) continue;
      var top = Math.max.apply(null, all[n].products.map(function (p) { return p.share; }));
      if (all[n].products.length >= 30 && top <= 0.3) return n;
      if (best < 0 || all[n].products.length > all[best].products.length) best = n;
    }
    return best;
  }

  /* ---------- driving the page ---------- */

  // day: a number for an archive day, undefined for DAY, null for today's puzzle (no ?day in the address).
  async function start(t, day) {
    var d = await data(t);
    var n = day === null ? t.realDay() : day === undefined ? DAY : day;
    var puzzle = await t.puzzle(SLUG, n);
    var page = await t.open('games/cargo/' + (day === null ? '' : '?day=' + n), { wait: '.cargo-cell' });
    return { page: page, day: n, number: n + 1, puzzle: puzzle, products: puzzle.products, target: d.byCode[puzzle.answer],
      countries: d.countries, byCode: d.byCode, meta: d.meta, label: d.label };
  }
  function guess(page, name) {
    page.fill(INPUT, name);
    page.submit(FORM);
  }
  // Enter in the box: the game may take the key for itself; otherwise the browser submits the form.
  function pressEnter(page) {
    if (page.key('Enter', INPUT)) page.submit(FORM);
  }
  function saved(t, day) { var s = t.store.get(SLUG + ':state:' + day); return s ? s.guesses : null; }
  function codes(list) { return list.map(function (c) { return c.code; }); }
  function readRow(page, i) {
    var li = page.$$('.cargo-guesses .cargo-row')[i];
    if (!li) return null;
    if (li.classList.contains('is-empty')) return { empty: li.textContent.trim() };
    var get = function (sel) { var el = li.querySelector(sel); return el ? el.textContent.trim() : null; };
    var arrow = li.querySelector('.cargo-arrow'), turn = arrow ? /rotate\((-?\d+)deg\)/.exec(arrow.style.transform) : null;
    return { name: get('.cargo-row-name'), km: get('.cargo-row-km'), dir: li.querySelector('.cargo-row-dir').getAttribute('aria-label'),
      turn: turn ? Number(turn[1]) % 360 : null, pct: get('.cargo-row-pct'), bar: li.querySelector('.cargo-row-bar i').style.width,
      band: ['hit', 'near', 'miss'].filter(function (b) { return li.classList.contains('is-' + b); })[0] };
  }
  function emptyRows(page) { return page.texts('.cargo-guesses .cargo-row.is-empty'); }
  function options(page) {
    return page.$$('#cargo-options li').map(function (li) {
      return { el: li, name: li.textContent, active: li.classList.contains('is-active'), selected: li.getAttribute('aria-selected') };
    });
  }
  function optionNames(page) { return options(page).map(function (o) { return o.name; }); }
  function listOpen(page) { return !page.$('#cargo-options').hidden; }
  function activeIndex(page) {
    var hit = -1;
    options(page).forEach(function (o, i) { if (o.active) hit = i; });
    return hit;
  }
  // The blocks of the chart, in the order of the puzzle's product list.
  function cells(page) {
    return page.$$('.cargo-map .cargo-cell').map(function (el) {
      var st = el.style, name = el.querySelector('.cargo-cell-name'), pct = el.querySelector('.cargo-cell-pct');
      return { el: el, x: parseFloat(st.left), y: parseFloat(st.top), w: parseFloat(st.width), h: parseFloat(st.height),
        name: name.textContent, pct: pct.textContent, nameEl: name, pctEl: pct, nameShown: !name.hidden, pctShown: !pct.hidden,
        sector: (/cargo-s-([a-z]+)/.exec(el.className) || [])[1], tiny: el.classList.contains('is-tiny') };
    });
  }
  function chartSize(page) {
    return { W: page.$('.cargo-map-wrap').clientWidth, H: parseFloat(page.$('.cargo-map').style.height) };
  }
  // The tooltip as shown, or null while it is hidden.
  function tip(page) {
    var el = page.$('.cargo-tip');
    if (el.hidden) return null;
    return { name: el.querySelector('b').textContent, sector: el.querySelector('.cargo-tip-sector').textContent,
      dot: (/cargo-s-([a-z]+)/.exec(el.querySelector('.cargo-dot').className) || [])[1], num: el.querySelector('.cargo-tip-num').textContent };
  }
  function tipFor(s, i) {
    var p = s.products[i];
    return { name: p.name, sector: s.label[p.sector], dot: p.sector,
      num: shareText(p.share) + ' of exports · ' + money(p.share * s.puzzle.total_usd) };
  }
  function activeCells(page) {
    return page.$$('.cargo-cell.is-active').map(function (el) { return Number(el.getAttribute('data-i')); });
  }
  function noSidewaysScroll(t, page, when) {
    var el = page.doc.documentElement;
    t.ok(el.scrollWidth <= el.clientWidth, 'no sideways scrolling ' + when + ' (page is ' + el.scrollWidth + ' px wide in a ' + el.clientWidth + ' px window)');
  }

  /* ---------- first visit, header ---------- */

  T.test('first visit shows the help, with the "Inspired by" credit and the data source', async function (t) {
    t.store.del('cargo:seenHelp');
    var page = await t.open('games/cargo/?day=' + DAY, { wait: '.su-modal' });
    t.match(page.modalTitle(), /How to play Cargo/);
    t.includes(page.text('.su-modal'), 'Inspired by Tradle');
    t.includes(page.text('.su-modal'), 'six guesses');
    t.includes(page.text('.su-modal'), 'BACI');
    t.match(page.$('.su-modal a').getAttribute('href'), /^https:\/\/www\.cepii\.fr\//, 'the data source is linked');
    page.clickText('Got it');
    t.ok(!page.modal(), 'help closes');
    await page.reload();
    await page.waitFor('.cargo-cell');
    t.ok(!page.modal(), 'help is not shown a second time');
    page.clickText('How to play');
    t.match(page.modalTitle(), /How to play Cargo/, 'the ? button reopens it');
  });

  T.test('header, export total and an empty board; nothing names the country yet', async function (t) {
    var s = await start(t), page = s.page;
    var date = new Date(Date.UTC(2026, 0, 1 + DAY)).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
    t.eq(page.text('.su-title h1'), 'Cargo');
    t.eq(page.text('.su-sub'), '#' + (DAY + 1) + ' · ' + date + ' · archive');
    t.eq(page.text('.cargo-prompt'), 'Who ships this?');
    t.eq(page.text('.cargo-total'), money(s.puzzle.total_usd) + ' of goods exported in ' + s.puzzle.year);
    t.match(page.text('.cargo-total'), /^\$\d+(\.\d+)?[KMBT] of goods exported in 20\d\d$/);
    t.eq(page.text('.cargo-count'), '6 of 6 guesses left');
    t.eq(emptyRows(page), ['Guess 1', 'Guess 2', 'Guess 3', 'Guess 4', 'Guess 5', 'Guess 6']);
    t.ok(page.visible(INPUT) && page.visible('.cargo-go'), 'the name box and the Guess button are shown');
    t.eq(page.text('.cargo-go'), 'Guess');
    t.eq(page.text('.cargo-credit'), s.meta.credit, 'the data credit is on the page');
    t.ok(!page.has('.su-error'), 'no load error');
    // The answer is nowhere outside the product names (which are the puzzle).
    t.ok(page.$('.cargo-reveal').hidden && page.$('.cargo-reveal').textContent === '', 'the reveal is hidden and empty');
    var chrome = [page.doc.title, page.text('.su-bar'), page.text('.cargo-head'), page.text('.cargo-legend'), page.text(FORM), page.text('.cargo-guesses'),
      page.$('.cargo-map').getAttribute('aria-label')].join(' | ');
    names(s.target).forEach(function (n) { t.ok(!hasWord(chrome, n), '"' + n + '" is not on the page'); });
    page.$$('#game *').forEach(function (el) {
      Array.prototype.forEach.call(el.attributes, function (a) {
        if (a.value.split(/[^A-Za-z0-9]+/).indexOf(s.target.code) !== -1) t.fail('the country code is in ' + el.localName + '[' + a.name + '="' + a.value + '"]');
      });
    });
  });

  /* ---------- the treemap ---------- */

  T.test('treemap: one block per product, sized by share, grouped by sector', async function (t) {
    await checkLayout(t, await start(t));
    await checkLayout(t, await start(t, await busyDay(t)));
  });
  async function checkLayout(t, s) {
    var page = s.page, products = s.products, cs = cells(page), size = chartSize(page);
    var W = size.W, H = size.H, total = products.reduce(function (sum, p) { return sum + p.share; }, 0);
    t.ok(products.length >= 5, 'the puzzle has a range of products');
    t.eq(cs.length, products.length, 'one block per product');
    t.eq(cs.map(function (c) { return c.sector; }), products.map(function (p) { return p.sector; }), 'each block carries its sector');
    t.ok(W >= 250 && H >= 260 && H <= 460, 'the chart has a sensible size (' + W + ' × ' + H + ')');
    var box = page.$('.cargo-map').getBoundingClientRect();
    t.ok(page.visible('.cargo-map') && Math.abs(box.width - W) <= 1 && Math.abs(box.height - H) <= 1, 'the chart is drawn at that size');
    // Every block lies inside the chart and no two overlap.
    cs.forEach(function (c, i) {
      t.ok(c.x >= -0.01 && c.y >= -0.01 && c.x + c.w <= W + 0.01 && c.y + c.h <= H + 0.01, 'block "' + products[i].name + '" is inside the chart');
    });
    for (var a = 0; a < cs.length; a++) {
      for (var b = a + 1; b < cs.length; b++) {
        var ox = Math.min(cs[a].x + cs[a].w, cs[b].x + cs[b].w) - Math.max(cs[a].x, cs[b].x);
        var oy = Math.min(cs[a].y + cs[a].h, cs[b].y + cs[b].h) - Math.max(cs[a].y, cs[b].y);
        if (ox > 0.02 && oy > 0.02) t.fail('blocks "' + products[a].name + '" and "' + products[b].name + '" overlap');
      }
    }
    // Area is proportional to share (each block gives up 1 px on two sides as a gutter).
    var covered = 0;
    cs.forEach(function (c, i) {
      var area = (c.w + 1) * (c.h + 1), want = products[i].share / total * W * H;
      if (c.w > 0 && c.h > 0) covered += area;
      if (c.w >= 4 && c.h >= 4) t.ok(Math.abs(area - want) <= 0.03 * want + 2, '"' + products[i].name + '" (' + shareText(products[i].share) + ') covers ' + area.toFixed(0) + ' px², expected about ' + want.toFixed(0));
    });
    t.ok(covered <= W * H * 1.005 && covered >= W * H * 0.97, 'together the blocks fill the chart (' + (100 * covered / (W * H)).toFixed(1) + '%)');
    var order = bySize(products);
    t.ok(cs.every(function (c) { return c.w * c.h <= cs[order[0]].w * cs[order[0]].h + 0.01; }), 'the biggest product has the biggest block');
    var drawn = cs[order[0]].el.getBoundingClientRect();
    t.ok(Math.abs(drawn.width - cs[order[0]].w) <= 1 && Math.abs(drawn.height - cs[order[0]].h) <= 1 && page.visible(cs[order[0]].el), 'the biggest block is drawn at its size');
    // Each sector's blocks form one rectangle of their own, sized by the sector's share.
    var boxes = {};
    cs.forEach(function (c) {
      var r = boxes[c.sector] || (boxes[c.sector] = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
      r.x0 = Math.min(r.x0, c.x); r.y0 = Math.min(r.y0, c.y); r.x1 = Math.max(r.x1, c.x + c.w); r.y1 = Math.max(r.y1, c.y + c.h);
    });
    var ids = Object.keys(boxes);
    ids.forEach(function (p, i) {
      ids.slice(i + 1).forEach(function (q) {
        var ox = Math.min(boxes[p].x1, boxes[q].x1) - Math.max(boxes[p].x0, boxes[q].x0), oy = Math.min(boxes[p].y1, boxes[q].y1) - Math.max(boxes[p].y0, boxes[q].y0);
        if (ox > 0.02 && oy > 0.02) t.fail('sectors ' + p + ' and ' + q + ' are interleaved');
      });
    });
    sectorTotals(products).forEach(function (sec) {
      var r = boxes[sec.sector], area = (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1), want = sec.share / total * W * H;
      if (sec.share / total >= 0.02) t.ok(Math.abs(area - want) <= 0.03 * want + 2, 'sector ' + sec.sector + ' covers its share of the chart');
    });
  }

  T.test('treemap: blocks are labelled with product name and share where there is room', async function (t) {
    var busy = await busyDay(t), stage = document.getElementById('stage'), w = stage.style.width, h = stage.style.height;
    checkLabels(t, await start(t), 2);
    t.ok(checkLabels(t, await start(t, busy), 6) >= 6, 'a crowded chart still names its main products');
    try {
      t.viewport(320, 700);                       // and on a small phone
      checkLabels(t, await start(t, busy), 3);
    } finally {
      stage.style.width = w; stage.style.height = h;
    }
  });
  function checkLabels(t, s, atLeast) {
    var page = s.page, products = s.products, cs = cells(page), order = bySize(products);
    t.eq(cs.map(function (c) { return c.name; }), products.map(function (p) { return p.name; }), 'every block carries its product name');
    t.eq(cs.map(function (c) { return c.pct; }), products.map(function (p) { return shareText(p.share, true); }), 'and its share');
    products.forEach(function (p) { t.match(shareText(p.share, true), /^(\d{2,3}|\d\.\d|<0\.1)%$/); });
    var big = cs[order[0]];
    t.ok(big.nameShown && big.pctShown && page.visible(big.nameEl) && page.visible(big.pctEl), 'the biggest block shows both name and share');
    t.ok(parseFloat(page.win.getComputedStyle(big.el).fontSize) >= 10, 'in readable type');
    var named = 0;
    cs.forEach(function (c, i) {
      var what = '"' + products[i].name + '" (' + c.w + ' × ' + c.h + ')';
      t.eq(c.tiny, !c.nameShown, what + ': small blocks, and only those, drop the name');
      t.ok(c.pctShown || !c.nameShown, what + ': a block with a name also shows its share');
      t.eq([page.visible(c.nameEl), page.visible(c.pctEl)], [c.nameShown, c.pctShown], what + ': hidden labels take no room');
      if (c.nameShown) {
        named++;
        var r = c.el.getBoundingClientRect(), n = c.nameEl.getBoundingClientRect(), p = c.pctEl.getBoundingClientRect();
        t.ok(n.left >= r.left - 0.5 && n.right <= r.right + 0.5 && n.top >= r.top - 0.5, what + ': the name stays inside the block');
        t.ok(p.left >= r.left - 0.5 && p.right <= r.right + 0.5 && p.bottom <= r.bottom + 0.5, what + ': the share is not cut off');
      }
    });
    t.ok(named >= atLeast, named + ' blocks are big enough for a name (expected at least ' + atLeast + ')');
    return named;
  }

  T.test('treemap: sector colours and the legend', async function (t) {
    checkLegend(t, await start(t));
    checkLegend(t, await start(t, await busyDay(t)));
  });
  function checkLegend(t, s) {
    var page = s.page, cs = cells(page), totals = sectorTotals(s.products);
    var colour = function (el) { return page.win.getComputedStyle(el).backgroundColor; };
    var items = page.$$('.cargo-legend li').map(function (li) {
      var dot = li.querySelector('.cargo-dot');
      return { sector: (/cargo-s-([a-z]+)/.exec(dot.className) || [])[1], label: li.querySelector('span').textContent,
        pct: li.querySelector('.cargo-legend-pct').textContent, colour: colour(dot), dot: dot };
    });
    t.eq(items.map(function (x) { return x.sector; }), totals.map(function (x) { return x.sector; }), 'one legend entry per sector, biggest first');
    t.eq(items.map(function (x) { return x.label; }), totals.map(function (x) { return s.label[x.sector]; }), 'with the sector’s name');
    t.eq(items.map(function (x) { return x.pct; }), totals.map(function (x) { return shareText(x.share, true); }), 'and its share of exports');
    items.forEach(function (x) {
      t.ok(page.visible(x.dot), 'the colour swatch for ' + x.label + ' is shown');
      t.ok(/^rgb/.test(x.colour) && x.colour !== 'rgba(0, 0, 0, 0)', x.label + ' has a colour');
    });
    t.eq(items.map(function (x) { return x.colour; }).filter(function (c, i, all) { return all.indexOf(c) === i; }).length, items.length, 'every sector has its own colour');
    // Blocks wear the colour of their sector's legend entry, and their lettering can be read against it.
    cs.forEach(function (c) {
      var entry = items.filter(function (x) { return x.sector === c.sector; })[0];
      t.eq(colour(c.el), entry.colour, 'block "' + c.name + '" has the ' + c.sector + ' colour');
    });
    var lum = function (rgb) {
      var v = rgb.match(/[\d.]+/g).slice(0, 3).map(function (x) { x = Number(x) / 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); });
      return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
    };
    items.forEach(function (x) {
      var block = cs.filter(function (c) { return c.sector === x.sector; })[0];
      var a = lum(x.colour), b = lum(page.win.getComputedStyle(block.el).color), ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      t.ok(ratio >= 4.5, 'lettering on ' + x.label + ' has enough contrast (' + ratio.toFixed(1) + ':1)');
    });
  }

  T.test('treemap tooltip: tapping a block shows product, sector, share and value', async function (t) {
    checkTaps(t, await start(t));
    checkTaps(t, await start(t, await busyDay(t)));
  });
  function checkTaps(t, s) {
    var page = s.page, cs = cells(page), order = bySize(s.products), size = chartSize(page);
    var big = order[0], next = order[1], small = order[order.length - 1];
    t.eq(tip(page), null, 'no tooltip to begin with');
    page.click(cs[big].el);
    t.eq(tip(page), tipFor(s, big));
    t.ok(page.visible('.cargo-tip'), 'the tooltip is on screen');
    t.match(tip(page).num, /^(\d+\.\d+|<0\.01)% of exports · \$\d+(\.\d+)?[KMBT]?$/);
    t.eq(activeCells(page), [big], 'the block is outlined');
    page.click(cs[next].el);
    t.eq(tip(page), tipFor(s, next), 'tapping another block moves the tooltip');
    t.eq(activeCells(page), [next]);
    page.click(cs[next].el);
    t.eq(tip(page), null, 'tapping the same block again hides it');
    t.eq(activeCells(page), []);
    // The smallest block has no room for a label; the tooltip is how its product is read.
    page.click(cs[small].el);
    t.eq(tip(page), tipFor(s, small));
    page.pointer('.cargo-prompt', 'pointerdown', 5, 5);
    t.eq(tip(page), null, 'a press outside the chart hides it');
    // Wherever the block is, the tooltip stays inside the chart sideways.
    var el = page.$('.cargo-tip');
    cs.forEach(function (c, i) {
      if (!(c.w > 0 && c.h > 0)) return;
      page.pointer('.cargo-prompt', 'pointerdown', 5, 5);
      page.click(c.el);
      t.eq(tip(page).name, s.products[i].name);
      t.ok(el.offsetLeft >= 0 && el.offsetLeft + el.offsetWidth <= size.W + 0.5, 'the tooltip for "' + s.products[i].name + '" stays inside the chart');
      t.ok(el.offsetTop >= 0, 'and is not cut off at the top');
    });
    t.eq(saved(t, s.day), null, 'looking at tooltips uses no guess');
  }

  T.test('treemap tooltip: follows the mouse, and works from the keyboard', async function (t) {
    var s = await start(t), page = s.page, cs = cells(page), order = bySize(s.products), W = page.win;
    var big = order[0], next = order[1], last = order[order.length - 1];
    var at = function (i) { var r = cs[i].el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
    // Mouse: hovering shows it, moving on changes it, leaving the chart hides it.
    page.pointer(cs[big].el, 'pointermove', at(big).x, at(big).y);
    t.eq(tip(page), tipFor(s, big), 'hovering a block shows its tooltip');
    t.eq(activeCells(page), [big]);
    var el = page.$('.cargo-tip'), wrap = page.$('.cargo-map-wrap').getBoundingClientRect();
    var mid = el.offsetLeft + el.offsetWidth / 2, px = at(big).x - wrap.left;
    t.ok(Math.abs(mid - px) <= el.offsetWidth / 2 + 1, 'the tooltip sits by the pointer');
    page.pointer(cs[next].el, 'pointermove', at(next).x, at(next).y);
    t.eq(tip(page), tipFor(s, next));
    page.pointer('.cargo-map', 'pointerleave', 0, 0);
    t.eq(tip(page), null, 'leaving the chart hides it');
    page.pointer(cs[big].el, 'pointermove', at(big).x, at(big).y, { pointerType: 'touch' });
    t.eq(tip(page), null, 'a finger sliding over the chart does not count as hovering');
    // A mouse click keeps the tooltip up (it is already showing from the hover).
    var click = function (i) {
      cs[i].el.dispatchEvent(new W.PointerEvent('click', { bubbles: true, cancelable: true, pointerType: 'mouse', detail: 1, clientX: at(i).x, clientY: at(i).y }));
    };
    click(big); click(big);
    t.eq(tip(page), tipFor(s, big), 'clicking with the mouse does not toggle it away');
    page.pointer('.cargo-map', 'pointerleave', 0, 0);

    // Keyboard: the chart can be focused and the arrow keys step through the products, biggest first.
    var map = page.$('.cargo-map');
    t.eq(map.getAttribute('tabindex'), '0');
    t.match(map.getAttribute('aria-label'), /arrow keys/);
    map.focus();
    page.key('ArrowRight', map);
    t.eq(tip(page), tipFor(s, big), 'ArrowRight starts at the biggest product');
    page.key('ArrowDown', map);
    t.eq(tip(page), tipFor(s, next), 'the next key moves to the second biggest');
    page.key('ArrowLeft', map);
    t.eq(tip(page), tipFor(s, big));
    page.key('ArrowUp', map);
    t.eq(tip(page), tipFor(s, last), 'stepping back from the first wraps to the smallest');
    page.key('Home', map);
    t.eq(tip(page), tipFor(s, big));
    page.key('End', map);
    t.eq(tip(page), tipFor(s, last));
    t.eq(activeCells(page), [last]);
    page.key('Escape', map);
    t.eq(tip(page), null, 'Escape hides it');
    // Every product can be reached, each once per lap.
    var seen = [];
    for (var i = 0; i < order.length; i++) { page.key('ArrowRight', map); seen.push(tip(page).name); }
    t.eq(seen, order.map(function (k) { return s.products[k].name; }));
    page.key('ArrowRight', map);
    t.eq(tip(page), tipFor(s, big), 'and the lap starts again');
    map.dispatchEvent(new W.FocusEvent('blur'));
    t.eq(tip(page), null, 'moving focus away hides the tooltip');
    t.eq(saved(t, s.day), null, 'exploring the chart uses no guess');
  });

  /* ---------- the country box ---------- */

  T.test('typing filters the list of suggestions', async function (t) {
    var s = await start(t), page = s.page;
    var has = function (c, q) { return names(c).some(function (n) { return fold(n).indexOf(q) !== -1; }); };
    var isName = function (q) { return s.countries.some(function (c) { return names(c).some(function (n) { return fold(n) === q; }); }); };
    // A country whose first three letters are not a name in themselves (as "UAE" or "USA" would be).
    var probe = wrongs(s, 9).filter(function (c) { return !isName(fold(c.name).slice(0, 3)); })[0];
    var key = fold(probe.name), q = key.slice(0, 3);
    t.ok(!listOpen(page), 'the list is closed until something is typed');
    page.fill(INPUT, q.toUpperCase());
    t.ok(listOpen(page) && page.visible('#cargo-options'), 'typing opens the list');
    t.eq(page.$(INPUT).getAttribute('aria-expanded'), 'true');
    var shown = options(page);
    var byName = s.countries.filter(function (c) { return fold(c.name).indexOf(q) !== -1; }).length;
    var byAny = s.countries.filter(function (c) { return has(c, q); }).length;
    t.ok(shown.length >= Math.min(6, byName) && shown.length <= Math.min(6, byAny), 'up to six matches are offered (' + shown.length + ')');
    shown.forEach(function (o) {
      var c = s.countries.filter(function (x) { return x.name === o.name; })[0];
      t.ok(c, '"' + o.name + '" is a country on the list');
      t.ok(has(c, q), '"' + o.name + '" matches "' + q + '"');
    });
    // Names that start with the text come before names that merely contain it.
    var starts = s.countries.filter(function (c) { return fold(c.name).indexOf(q) === 0; }).map(function (c) { return c.name; });
    shown.slice(0, Math.min(starts.length, 6)).forEach(function (o) { t.includes(starts, o.name, 'names starting with "' + q + '" come first'); });
    if (starts.length <= 6) t.includes(optionNames(page), probe.name);
    t.eq([shown[0].active, shown[0].selected], [true, 'true'], 'the first suggestion is highlighted');
    t.eq(page.$(INPUT).getAttribute('aria-activedescendant'), shown[0].el.id);
    // More letters, fewer suggestions; the whole name puts that country on top.
    page.fill(INPUT, key.slice(0, 5));
    t.ok(options(page).length <= shown.length && options(page).length >= 1, 'a longer text narrows the list');
    page.fill(INPUT, probe.name);
    t.eq(optionNames(page)[0], probe.name);
    page.fill(INPUT, 'qqzzxx');
    t.ok(!listOpen(page) && options(page).length === 0, 'text that matches nothing closes the list');
    page.fill(INPUT, q);
    t.ok(listOpen(page));
    page.fill(INPUT, '');
    t.ok(!listOpen(page), 'clearing the box closes the list');
    t.eq(page.$(INPUT).getAttribute('aria-expanded'), 'false');
    t.eq(saved(t, s.day), null, 'looking at suggestions uses no guess');
  });

  T.test('a suggestion can be picked with a click, then guessed', async function (t) {
    var s = await start(t), page = s.page, want = wrongs(s, 1)[0];
    page.fill(INPUT, fold(want.name).slice(0, 5));
    var opt = options(page).filter(function (o) { return o.name === want.name; })[0];
    t.ok(opt, want.name + ' is suggested');
    page.tap(opt.el);
    t.eq(page.$(INPUT).value, want.name, 'the name goes into the box');
    t.ok(!listOpen(page), 'the list closes');
    t.eq(saved(t, s.day), null, 'picking a name is not yet a guess');
    t.eq(page.text('.cargo-count'), '6 of 6 guesses left');
    page.click('.cargo-go');
    t.eq(readRow(page, 0), expected(want, s.target));
    t.eq(saved(t, s.day), [want.code]);
    t.eq(page.$(INPUT).value, '', 'the box is emptied for the next guess');
    t.eq(page.text('.cargo-count'), '5 of 6 guesses left');
  });

  T.test('suggestions can be picked with the arrow keys and Enter', async function (t) {
    var s = await start(t), page = s.page;
    // A two-letter start that brings up a handful of countries.
    var counts = {};
    s.countries.forEach(function (c) { var k = fold(c.name).slice(0, 2); counts[k] = (counts[k] || 0) + 1; });
    var q = Object.keys(counts).sort().filter(function (k) { return counts[k] >= 4 && /^[a-z]{2}$/.test(k); })[0];
    page.fill(INPUT, q);
    var shown = options(page), n = shown.length;
    t.ok(n >= 4 && n <= 6, '"' + q + '" brings up several countries');
    t.eq(activeIndex(page), 0);
    page.key('ArrowDown', INPUT);
    t.eq(activeIndex(page), 1, 'ArrowDown moves the highlight down');
    t.eq(page.$(INPUT).getAttribute('aria-activedescendant'), shown[1].el.id);
    t.eq(options(page).filter(function (o) { return o.selected === 'true'; }).length, 1, 'only one suggestion is selected');
    page.key('ArrowDown', INPUT);
    t.eq(activeIndex(page), 2);
    page.key('ArrowUp', INPUT);
    t.eq(activeIndex(page), 1, 'ArrowUp moves it back');
    page.key('ArrowUp', INPUT); page.key('ArrowUp', INPUT);
    t.eq(activeIndex(page), n - 1, 'ArrowUp from the top wraps to the bottom');
    page.key('ArrowDown', INPUT);
    t.eq(activeIndex(page), 0, 'ArrowDown from the bottom wraps to the top');
    // Highlight a country that is not the answer and press Enter: first it fills the box…
    var at = shown[1].name === s.target.name ? 2 : 1;
    for (var i = 0; i < at; i++) page.key('ArrowDown', INPUT);
    var pick = s.countries.filter(function (c) { return c.name === shown[at].name; })[0];
    pressEnter(page);
    t.eq(page.$(INPUT).value, pick.name, 'Enter puts the highlighted name in the box');
    t.ok(!listOpen(page));
    t.eq(saved(t, s.day), null, 'that Enter is not yet a guess');
    // …and Enter again makes the guess.
    pressEnter(page);
    t.eq(saved(t, s.day), [pick.code]);
    t.eq(readRow(page, 0).name, pick.name);
    // A name typed out in full is guessed by a single Enter.
    var other = wrongs(s, 3).filter(function (c) { return c.code !== pick.code; })[0];
    page.fill(INPUT, other.name.toLowerCase());
    pressEnter(page);
    t.eq(saved(t, s.day), [pick.code, other.code]);
    // Escape closes the list and keeps the text; ArrowDown reopens it.
    page.fill(INPUT, q);
    t.ok(listOpen(page));
    page.key('Escape', INPUT);
    t.ok(!listOpen(page), 'Escape closes the list');
    t.eq(page.$(INPUT).value, q, 'and keeps the text');
    page.key('ArrowDown', INPUT);
    t.ok(listOpen(page), 'ArrowDown reopens the list');
    t.eq(saved(t, s.day), [pick.code, other.code]);
  });

  T.test('names match without accents or capitals, and by their alternative names', async function (t) {
    var s = await start(t), page = s.page, used = [s.target.code];
    // A name with accents, typed in plain capitals.
    var accented = s.countries.filter(function (c) { return used.indexOf(c.code) === -1 && plain(c.name) !== c.name; })[0];
    t.ok(accented, 'the list has a country with an accented name');
    var typed = plain(accented.name).toUpperCase();
    t.notEq(typed, accented.name.toUpperCase());
    page.fill(INPUT, typed.slice(0, 4));
    t.includes(optionNames(page), accented.name, typed.slice(0, 4) + ' suggests ' + accented.name);
    guess(page, typed);
    t.eq(readRow(page, 0).name, accented.name, typed + ' is taken as ' + accented.name);
    used.push(accented.code);
    // An alternative name that the usual name does not contain: it brings the country up, and is accepted when typed out.
    var other = s.countries.filter(function (c) {
      return used.indexOf(c.code) === -1 && (c.alt || []).some(function (a) { return fold(c.name).indexOf(fold(a)) === -1; });
    })[0];
    t.ok(other, 'the list has a country with an alternative name');
    var alt = other.alt.filter(function (a) { return fold(other.name).indexOf(fold(a)) === -1; })[0];
    page.fill(INPUT, alt.toLowerCase());
    t.includes(optionNames(page), other.name, '"' + alt + '" suggests ' + other.name);
    guess(page, '  ' + alt.toUpperCase() + ' ');
    t.eq(readRow(page, 1).name, other.name, alt + ' is taken as ' + other.name);
    t.eq(saved(t, s.day), [accented.code, other.code]);
    // Punctuation does not matter either.
    var dotted = s.countries.filter(function (c) { return used.concat(other.code).indexOf(c.code) === -1 && /[^A-Za-z ]/.test(plain(c.name)); })[0];
    if (dotted) {
      guess(page, fold(dotted.name));
      t.eq(readRow(page, 2).name, dotted.name, '"' + fold(dotted.name) + '" is taken as ' + dotted.name);
    }
  });

  T.test('the answer can be given by an alternative name', async function (t) {
    var day = await dayWhere(t, function (c) { return (c.alt || []).some(function (a) { return fold(c.name).indexOf(fold(a)) === -1; }); }, 'has an alternative name');
    var s = await start(t, day), page = s.page;
    var alt = s.target.alt.filter(function (a) { return fold(s.target.name).indexOf(fold(a)) === -1; })[0];
    guess(page, alt.toLowerCase());
    t.eq(readRow(page, 0).band, 'hit');
    t.eq(readRow(page, 0).name, s.target.name);
    t.eq(page.text('.cargo-reveal-name'), s.target.name);
    var done = t.store.get('cargo:done:' + day);
    t.eq([done.won, done.score], [true, '1/6']);
  });

  /* ---------- wrong guesses ---------- */

  T.test('text that is not a country is rejected without using a guess', async function (t) {
    var s = await start(t), page = s.page;
    page.submit(FORM);
    await page.waitToast(/Type a country first/);
    guess(page, 'Atlantis qqzz');
    await page.waitToast(/Not on the list/);
    // The start of a real name is not enough either.
    var part = s.countries.map(function (c) { return fold(c.name).slice(0, 4); }).filter(function (q) {
      return q.length === 4 && !s.countries.some(function (c) { return names(c).some(function (n) { return fold(n) === q; }); });
    })[0];
    var before = page.toasts().length;
    guess(page, part);
    t.eq(page.toasts().length, before + 1, 'a second "Not on the list" message');
    t.match(page.toasts()[before], /Not on the list — pick a suggestion/);
    t.eq(page.$(INPUT).value, part, 'the text stays in the box');
    t.eq(saved(t, s.day), null, 'nothing was saved');
    t.eq(emptyRows(page).length, MAX, 'no row was used');
    t.eq(page.text('.cargo-count'), '6 of 6 guesses left');
    t.eq(t.store.get('cargo:done:' + s.day), null);
  });

  T.test('the same country cannot be guessed twice', async function (t) {
    var s = await start(t), page = s.page, w = wrongs(s, 1)[0];
    guess(page, w.name);
    t.eq(saved(t, s.day), [w.code]);
    // It is no longer offered…
    page.fill(INPUT, w.name);
    t.ok(optionNames(page).indexOf(w.name) === -1, w.name + ' is gone from the suggestions');
    // …and typing it out is refused.
    guess(page, w.name.toUpperCase());
    await page.waitToast(new RegExp('^Already guessed ' + escapeRe(w.name) + '$'));
    t.eq(saved(t, s.day), [w.code], 'the repeat was not recorded');
    t.eq(emptyRows(page).length, MAX - 1);
    t.eq(page.text('.cargo-count'), '5 of 6 guesses left');
  });

  T.test('each wrong guess shows distance, direction and closeness, in the order guessed', async function (t) {
    // The yardsticks first: the independent formulas give the textbook values.
    t.ok(Math.abs(greatCircleKm({ lat: 0, lon: 0 }, { lat: 0, lon: 180 }) - 20015.09) < 0.01, 'half the equator');
    t.ok(Math.abs(greatCircleKm({ lat: 0, lon: 0 }, { lat: 90, lon: 0 }) - 10007.54) < 0.01, 'equator to pole');
    t.ok(Math.abs(greatCircleKm({ lat: 48.8566, lon: 2.3522 }, { lat: 40.7128, lon: -74.006 }) - 5837) < 3, 'Paris to New York');
    t.eq([POINTS[compass(mapHeading({ lat: 46, lon: 2 }, { lat: 51, lon: 9 }))], POINTS[compass(mapHeading({ lat: 46, lon: 2 }, { lat: 40, lon: -4 }))]],
      ['north-east', 'south-west'], 'France to Germany, France to Spain');
    t.eq(POINTS[compass(mapHeading({ lat: -18, lon: 175 }, { lat: -20, lon: -175 }))], 'east', 'Fiji to Tonga is east, across the date line');
    t.eq([closeness(40), closeness(5000), closeness(10100), closeness(20015)], [99, 75, 50, 0]);

    var s = await start(t), page = s.page, list = wrongs(s, 5);
    for (var i = 0; i < list.length; i++) {
      guess(page, list[i].name);
      for (var j = 0; j <= i; j++) t.eq(readRow(page, j), expected(list[j], s.target), 'row ' + (j + 1) + ' after ' + (i + 1) + ' guesses');
      for (var k = i + 1; k < MAX; k++) t.eq(readRow(page, k), { empty: 'Guess ' + (k + 1) }, 'row ' + (k + 1) + ' is still free');
      t.eq(saved(t, s.day), codes(list.slice(0, i + 1)));
      t.eq(page.text('.cargo-count'), (MAX - 1 - i) + ' of 6 guesses left');
    }
    t.eq(page.$$('.cargo-guesses .cargo-row').length, MAX);
    var first = page.$$('.cargo-guesses .cargo-row')[0];
    t.eq(first.querySelector('.cargo-arrow').textContent, '↑', 'the arrow is an up-arrow, turned to the heading');
    t.ok(page.visible(first.querySelector('.cargo-arrow')), 'the arrow is drawn');
    t.ok(list.some(function (c) { return expected(c, s.target).band === 'miss'; }), 'the guesses include a far one');
    t.eq(t.store.get('cargo:done:' + s.day), null, 'five misses do not end the game');
    t.ok(page.visible(INPUT), 'a sixth guess is still possible');
    t.eq(page.text('.cargo-prompt'), 'Who ships this?');
  });

  T.test('the arrow takes the short way across the date line, in both directions', async function (t) {
    var d = await data(t);
    var across = function (target) {
      return d.countries.filter(function (c) { return Math.abs(c.lon - target.lon) > 180 && c.code !== target.code && clearCut(c, target); });
    };
    // One answer in the far west of the map (reached by going east from the far east), and one the other way round.
    var days = [
      await dayWhere(t, function (c) { return c.lon < 0 && Math.abs(c.lat) < 60 && across(c).length > 0; }, 'lies just east of the date line'),
      await dayWhere(t, function (c) { return c.lon > 0 && Math.abs(c.lat) < 60 && across(c).length > 0; }, 'lies just west of the date line')
    ];
    for (var n = 0; n < days.length; n++) {
      var s = await start(t, days[n]), page = s.page;
      var list = across(s.target).sort(function (a, b) { return greatCircleKm(a, s.target) - greatCircleKm(b, s.target); }).slice(0, 3);
      list.forEach(function (c, i) {
        guess(page, c.name);
        var row = readRow(page, i);
        t.eq(row, expected(c, s.target), c.name + ' → ' + s.target.name);
        // The answer lies east of a guess in the far east (and west of one in the far west), unless it is due north or south.
        if (!/^head (north|south)$/.test(row.dir)) t.match(row.dir, c.lon > 0 ? /east/ : /west/, c.name + ' (lon ' + c.lon + ') → ' + s.target.name + ' (lon ' + s.target.lon + ')');
      if (row.turn !== 0 && row.turn !== 180) t.eq(row.turn < 180, c.lon > 0, 'the arrow itself leans the same way');
      });
    }
  });

  /* ---------- finishing ---------- */

  // The three biggest named products, as the end card lists them.
  function biggestLines(products) {
    return bySize(products).filter(function (i) { return products[i].code.indexOf('x-') !== 0; }).slice(0, 3)
      .map(function (i) { return products[i].name + ' ' + shareText(products[i].share, true); }).join(', ');
  }

  T.test('a correct first guess wins: result, end card, share text', async function (t) {
    var s = await start(t), page = s.page, name = s.target.name, map = cells(page).map(function (c) { return [c.x, c.y, c.w, c.h]; });
    guess(page, name);
    t.eq(readRow(page, 0), { name: name, km: '0 km', dir: 'correct', turn: null, pct: '100%', bar: '100%', band: 'hit' });
    t.eq(page.$$('.cargo-guesses .cargo-row')[0].querySelector('.cargo-row-dir').textContent, '✓');
    t.eq(emptyRows(page), ['—', '—', '—', '—', '—'], 'the unused rows are closed off');
    t.eq(page.text('.cargo-prompt'), 'Shipped by ' + name);
    t.ok(page.visible('.cargo-reveal') && page.$('.cargo-reveal').classList.contains('is-won'), 'the reveal panel is shown');
    t.eq(page.text('.cargo-reveal-label'), 'Solved 1/6 — it was');
    t.eq(page.text('.cargo-reveal-name'), name);
    t.ok(!page.visible(FORM) && !page.visible(INPUT), 'no more guessing');
    t.eq(page.text('.cargo-count'), '');
    t.eq(cells(page).map(function (c) { return [c.x, c.y, c.w, c.h]; }), map, 'the chart stays as it was');
    var done = t.store.get('cargo:done:' + s.day);
    t.eq([done.won, done.score, done.summary], [true, '1/6', '1/6']);
    t.ok(typeof done.at === 'number' && Math.abs(Date.now() - done.at) < 60000, 'the result is time-stamped');
    await page.waitFor('.su-modal', CARD, 'the end card');
    t.eq(page.modalTitle(), 'Delivered!');
    t.eq(page.text('.su-modal .su-end-custom p'), 'You named the exporter (1/6): ' + name + '.');
    t.eq(page.text('.su-modal .cargo-end-squares'), '🟩');
    t.eq(page.text('.su-modal .cargo-end-top'), 'Biggest lines: ' + biggestLines(s.products) + '.');
    t.includes(page.text('.su-modal .su-end-custom'), s.meta.credit);
    t.eq(page.texts('.su-modal .su-stat span'), ['Played', 'Won', 'Streak', 'Best']);
    t.match(page.text('.su-modal .su-countdown'), /^Next puzzle in \d\d:\d\d:\d\d$/);
    t.ok(page.byText('More games', '.su-modal'), 'the card offers the other games');
    page.clickText('Share', '.su-modal');
    await page.waitToast(/Copied/);
    t.eq(page.shared, ['Cargo #' + s.number + ' 1/6\n🟩⬜⬜⬜⬜⬜\n' + T.root + 'games/cargo/']);
    names(s.target).forEach(function (n) { t.ok(!hasWord(page.shared[0], n), 'the share text does not give the country away'); });
    t.ok(page.shared[0].indexOf('day=') === -1, 'the shared link is the plain game address');
    // Archive days are recorded but do not count towards the statistics.
    t.eq(t.store.get('cargo:stats'), null);
    t.eq(page.texts('.su-modal .su-stat b'), ['0', '0%', '0', '0']);
  });

  T.test('winning after wrong guesses: score and squares', async function (t) {
    var s = await start(t), page = s.page, list = wrongs(s, 2).concat([s.target]);
    list.forEach(function (c) { guess(page, c.name); });
    t.eq(readRow(page, 2).band, 'hit');
    t.eq([readRow(page, 0), readRow(page, 1)], [expected(list[0], s.target), expected(list[1], s.target)], 'the earlier rows stay');
    t.eq(emptyRows(page), ['—', '—', '—']);
    t.eq(page.text('.cargo-reveal-label'), 'Solved 3/6 — it was');
    var done = t.store.get('cargo:done:' + s.day);
    t.eq([done.won, done.score, done.summary], [true, '3/6', '3/6']);
    t.eq(saved(t, s.day), codes(list));
    await page.waitFor('.su-modal', CARD, 'the end card');
    t.eq(page.text('.su-modal .su-end-custom p'), 'You named the exporter (3/6): ' + s.target.name + '.');
    t.eq(page.text('.su-modal .cargo-end-squares'), squares(list, s.target, false));
    page.clickText('Share', '.su-modal');
    t.eq(page.shared, [shared(s, '3/6', list)]);
    var lines = page.shared[0].split('\n');
    t.eq(lines.length, 3);
    t.match(lines[1], /^(🟨|🟧|🟥){2}🟩⬜{3}$/u);
    list.forEach(function (c) { t.ok(!hasWord(page.shared[0], c.name), 'the share text does not mention ' + c.name); });
    // The squares mean what they should: yellow within 2,000 km, orange within 5,000 km, red beyond.
    var one = function (km) { return squares([{ code: 'xx', lat: 0, lon: km / (2 * Math.PI * 6371 / 360) }], { code: 'yy', lat: 0, lon: 0 }, false); };
    t.eq([one(1500), one(2500), one(4900), one(5100), one(15000)], ['🟨', '🟧', '🟧', '🟥', '🟥']);
  });

  T.test('colour bands change at 2,000 and 5,000 km: rows and share squares either side of each line', async function (t) {
    var s = await start(t), page = s.page, list = edges(s, [2000, 5000]).concat([s.target]);
    t.ok(list.length >= 3 && list.length <= 5, 'there are countries to try');
    list.forEach(function (c) { guess(page, c.name); });
    list.slice(0, -1).forEach(function (c, i) {
      var km = greatCircleKm(c, s.target);
      t.eq(readRow(page, i), expected(c, s.target), c.name + ', ' + Math.round(km) + ' km away');
      t.eq(readRow(page, i).band, km <= 5000 ? 'near' : 'miss');
    });
    await page.waitFor('.su-modal', CARD, 'the end card');
    t.eq(page.text('.su-modal .cargo-end-squares'), squares(list, s.target, false));
    page.clickText('Share', '.su-modal');
    t.eq(page.shared, [shared(s, list.length + '/6', list)]);
  });

  T.test('six wrong guesses lose and reveal the answer', async function (t) {
    var s = await start(t), page = s.page, list = wrongs(s, 6), name = s.target.name;
    for (var i = 0; i < 5; i++) guess(page, list[i].name);
    t.eq(page.text('.cargo-count'), '1 of 6 guesses left');
    t.ok(page.$('.cargo-reveal').hidden && !page.modal() && page.text('.cargo-prompt') === 'Who ships this?', 'nothing is revealed with a guess to go');
    guess(page, list[5].name);
    t.eq(readRow(page, 5), expected(list[5], s.target));
    t.eq(page.text('.cargo-prompt'), 'Shipped by ' + name, 'the answer is revealed');
    t.eq(page.text('.cargo-reveal-label'), 'Out of guesses — it was');
    t.eq(page.text('.cargo-reveal-name'), name);
    t.ok(page.$('.cargo-reveal').classList.contains('is-lost'));
    t.ok(!page.visible(FORM), 'no seventh guess');
    var done = t.store.get('cargo:done:' + s.day);
    t.eq([done.won, done.score, done.summary], [false, 'X/6', 'X/6']);
    t.eq(saved(t, s.day), codes(list));
    await page.waitFor('.su-modal', CARD, 'the end card');
    t.eq(page.modalTitle(), 'Lost in transit');
    t.eq(page.text('.su-modal .su-end-custom p'), 'The exporter was ' + name + '.');
    t.eq(page.text('.su-modal .cargo-end-squares'), squares(list, s.target, false));
    page.clickText('Share', '.su-modal');
    t.eq(page.shared, [shared(s, 'X/6', list)]);
    t.ok(page.shared[0].indexOf('🟩') === -1 && page.shared[0].indexOf('⬜') === -1 && !hasWord(page.shared[0], name));
    t.eq(t.store.get('cargo:stats'), null);
  });

  /* ---------- coming back ---------- */

  T.test('progress survives a reload; a finished game stays finished and the end card stays shut', async function (t) {
    var s = await start(t), page = s.page, list = wrongs(s, 2);
    guess(page, list[0].name);
    guess(page, list[1].name);
    await page.reload();
    await page.waitFor('.cargo-cell');
    t.eq([readRow(page, 0), readRow(page, 1), readRow(page, 2)], [expected(list[0], s.target), expected(list[1], s.target), { empty: 'Guess 3' }], 'both guesses are back');
    t.eq(page.text('.cargo-count'), '4 of 6 guesses left');
    t.ok(page.visible(INPUT) && page.$('.cargo-reveal').hidden, 'the game carries on');
    page.fill(INPUT, list[0].name);
    t.ok(optionNames(page).indexOf(list[0].name) === -1, 'earlier guesses are still left out of the suggestions');
    guess(page, s.target.name);
    await page.waitFor('.su-modal', CARD, 'the end card');
    await page.reload();
    await page.waitFor('.cargo-cell');
    t.eq(page.text('.cargo-prompt'), 'Shipped by ' + s.target.name);
    t.eq(page.text('.cargo-reveal-label'), 'Solved 3/6 — it was');
    t.eq(readRow(page, 2).band, 'hit');
    t.eq(emptyRows(page), ['—', '—', '—']);
    t.ok(!page.visible(FORM), 'no guessing on a finished day');
    t.eq(cells(page).length, s.products.length, 'the chart is still there');
    await page.sleep(1100);          // the live game opens its card after 0.7 s; a revisit must not
    t.ok(!page.modal(), 'the end card does not pop up again on a revisit');
    page.clickText('Results', '.cargo-reveal');
    t.eq(page.modalTitle(), 'Delivered!');
    t.eq(page.text('.su-modal .su-end-custom p'), 'You named the exporter (3/6): ' + s.target.name + '.');
    page.clickText('Share', '.su-modal');
    t.eq(page.shared, [shared(s, '3/6', list.concat([s.target]))]);
    t.eq(t.store.get('cargo:done:' + s.day).score, '3/6', 'the result is not recorded a second time');
  });

  T.test('saved data is tidied up, and a recorded result is final', async function (t) {
    var d = await data(t), puzzle = await t.puzzle(SLUG, DAY), target = d.byCode[puzzle.answer];
    var list = wrongs({ countries: d.countries, target: target }, 2);
    // Unknown codes and repeats in the saved guesses are dropped.
    t.store.set('cargo:state:' + DAY, { guesses: ['ZZ', list[0].code, list[0].code, 42, null, list[1].code] });
    var s = await start(t), page = s.page;
    t.eq([readRow(page, 0).name, readRow(page, 1).name, readRow(page, 2)], [list[0].name, list[1].name, { empty: 'Guess 3' }]);
    t.eq(page.text('.cargo-count'), '4 of 6 guesses left');
    // Saved guesses that already end with the answer, with no result on record: the result is recorded.
    t.store.set('cargo:state:' + DAY, { guesses: [list[0].code, target.code] });
    page = (await start(t)).page;
    t.eq(page.text('.cargo-reveal-label'), 'Solved 2/6 — it was');
    var done = t.store.get('cargo:done:' + DAY);
    t.eq([done.won, done.score, done.summary], [true, '2/6', '2/6']);
    // A result with no saved guesses at all still shows the day as finished, with the recorded score.
    t.store.del('cargo:state:' + DAY);
    t.store.set('cargo:done:' + DAY, { won: true, score: '4/6', summary: '4/6', at: Date.now() });
    page = (await start(t)).page;
    t.eq(page.text('.cargo-prompt'), 'Shipped by ' + target.name);
    t.eq(page.text('.cargo-reveal-label'), 'Solved 4/6 — it was');
    t.eq(emptyRows(page), ['—', '—', '—', '—', '—', '—']);
    t.ok(!page.visible(FORM));
    page.clickText('Results', '.cargo-reveal');
    t.eq(page.text('.su-modal .su-end-custom p'), 'You named the exporter (4/6): ' + target.name + '.');
    page.clickText('Share', '.su-modal');
    t.eq(page.shared, ['Cargo #' + (DAY + 1) + ' 4/6\n⬜⬜⬜⬜⬜⬜\n' + T.root + 'games/cargo/']);
    // And a recorded loss stays a loss.
    t.store.set('cargo:done:' + DAY, { won: false, score: 'X/6', summary: 'X/6', at: Date.now() });
    page = (await start(t)).page;
    t.eq(page.text('.cargo-reveal-label'), 'Out of guesses — it was');
    t.eq(page.text('.cargo-reveal-name'), target.name);
    page.clickText('Results', '.cargo-reveal');
    t.eq(page.modalTitle(), 'Lost in transit');
  });

  /* ---------- statistics ---------- */

  T.test('winning today counts towards the statistics and streak', async function (t) {
    var today = t.realDay();
    var s = await start(t, null), page = s.page;          // no ?day: today's puzzle
    t.eq(page.text('.su-sub').indexOf('archive'), -1, 'today is not marked as archive');
    t.match(page.text('.su-sub'), new RegExp('^#' + (today + 1) + ' · '));
    var wrong = wrongs(s, 1)[0];
    guess(page, wrong.name);
    guess(page, s.target.name);
    await page.waitFor('.su-modal', CARD, 'the end card');
    t.eq(t.store.get('cargo:stats'), { played: 1, won: 1, streak: 1, best: 1, lastWonDay: today });
    t.eq(t.store.get('cargo:done:' + today).summary, '2/6');
    t.eq(page.texts('.su-modal .su-stat b'), ['1', '100%', '1', '1']);
    page.closeModal();
    page.clickText('Statistics');
    t.match(page.modalTitle(), /Cargo statistics/);
    t.includes(page.text('.su-modal .su-recent'), '2/6');
  });

  T.test('a streak carries on from yesterday, and a loss today resets it', async function (t) {
    var today = t.realDay();
    t.store.set('cargo:stats', { played: 4, won: 3, streak: 2, best: 2, lastWonDay: today - 1 });
    var s = await start(t, null);
    guess(s.page, s.target.name);
    t.eq(t.store.get('cargo:stats'), { played: 5, won: 4, streak: 3, best: 3, lastWonDay: today });
    // The same day again, lost this time.
    t.store.del('cargo:done:' + today);
    t.store.del('cargo:state:' + today);
    t.store.set('cargo:stats', { played: 4, won: 3, streak: 2, best: 2, lastWonDay: today - 1 });
    s = await start(t, null);
    wrongs(s, 6).forEach(function (c) { guess(s.page, c.name); });
    t.eq(t.store.get('cargo:stats'), { played: 5, won: 3, streak: 0, best: 2, lastWonDay: today - 1 });
    t.eq(t.store.get('cargo:done:' + today).summary, 'X/6');
  });

  /* ---------- layout ---------- */

  T.test('fits a phone screen: no sideways scrolling at any point of a game', async function (t) {
    var stage = document.getElementById('stage'), w = stage.style.width, h = stage.style.height;
    try {
      for (var width = 320; width <= 390; width += 70) {
        t.viewport(width, 700);
        t.store.del('cargo:state:' + DAY);
        t.store.del('cargo:done:' + DAY);
        var s = await start(t), page = s.page, clientWidth = page.doc.documentElement.clientWidth;
        var fits = function (sel, what) {
          page.$$(sel).forEach(function (el) {
            var r = el.getBoundingClientRect();
            if (!(r.width > 0)) return;
            t.ok(r.left >= 0 && r.right <= clientWidth + 0.5, what + ' stays on screen at ' + width + ' px');
          });
        };
        noSidewaysScroll(t, page, 'at the start, ' + width + ' px wide');
        fits('.cargo-head, .cargo-map, .cargo-cell, .cargo-legend li, ' + FORM + ', ' + INPUT + ', .cargo-go', 'the board');
        t.eq(chartSize(page).W, page.$('.cargo-map-wrap').clientWidth);
        t.ok(chartSize(page).W <= clientWidth, 'the chart is laid out for this width');
        // Tooltips for blocks at either edge.
        var cs = cells(page);
        var left = cs.reduce(function (a, b) { return b.x < a.x ? b : a; }), right = cs.reduce(function (a, b) { return b.x + b.w > a.x + a.w ? b : a; });
        [left, right].forEach(function (c) {
          page.pointer('.cargo-prompt', 'pointerdown', 5, 5);
          page.click(c.el);
          t.ok(tip(page), 'a tooltip opens');
          fits('.cargo-tip', 'the tooltip');
          noSidewaysScroll(t, page, 'with a tooltip open');
        });
        page.pointer('.cargo-prompt', 'pointerdown', 5, 5);
        page.fill(INPUT, 'a');
        t.ok(options(page).length === 6, 'a full list of suggestions is open');
        noSidewaysScroll(t, page, 'with the suggestions open');
        fits('#cargo-options', 'the suggestion list');
        // The longest names on the list, then the answer.
        var longest = s.countries.filter(function (c) { return c.code !== s.target.code; })
          .sort(function (a, b) { return b.name.length - a.name.length; }).slice(0, 3);
        longest.forEach(function (c) { guess(page, c.name); });
        t.eq(readRow(page, 2).name, longest[2].name);
        noSidewaysScroll(t, page, 'with long names guessed');
        fits('.cargo-row, .cargo-row .cargo-row-pct, .cargo-row .cargo-row-km, .cargo-row .cargo-row-dir', 'each part of a guess row');
        guess(page, s.target.name);
        noSidewaysScroll(t, page, 'once finished');
        fits('.cargo-prompt, .cargo-reveal, .cargo-reveal .su-btn', 'the finished view');
        await page.waitFor('.su-modal', CARD, 'the end card');
        noSidewaysScroll(t, page, 'with the end card open');
        fits('.su-modal', 'the end card');
      }
    } finally {
      stage.style.width = w; stage.style.height = h;
    }
  });

  /* ---------- data ---------- */

  T.test('every day has a listed country and a full set of export shares; every sector has a name and a colour', async function (t) {
    var d = await data(t), all = await puzzles(t), sectorIds = d.meta.sectors.map(function (x) { return x.id; });
    t.eq(all.length, d.count);
    var seen = {}, keys = {};
    d.countries.forEach(function (c) {
      t.ok(/^[A-Z]{2}$/.test(c.code) && !seen[c.code], 'country code ' + c.code + ' is two letters and unique');
      seen[c.code] = true;
      t.ok(typeof c.lat === 'number' && typeof c.lon === 'number' && Math.abs(c.lat) <= 90 && Math.abs(c.lon) <= 180, c.name + ' has coordinates');
      names(c).forEach(function (n) {
        t.ok(!keys[fold(n)] || keys[fold(n)] === c.code, '"' + n + '" names one country only');
        keys[fold(n)] = c.code;
      });
    });
    all.forEach(function (p, n) {
      var where = 'puzzle ' + n + ' (' + p.answer + ')';
      t.ok(d.byCode[p.answer], where + ': the answer is on the country list');
      t.ok(p.total_usd > 0 && /^20\d\d$/.test(String(p.year)), where + ': has a total and a year');
      t.ok(Array.isArray(p.products) && p.products.length >= 5, where + ': has products');
      var sum = 0, codesSeen = {};
      p.products.forEach(function (x) {
        t.ok(x.share > 0 && x.share <= 1 && typeof x.name === 'string' && x.name.trim() !== '', where + ': product "' + x.name + '" has a name and a share');
        t.ok(sectorIds.indexOf(x.sector) !== -1, where + ': sector "' + x.sector + '" is a known sector');
        t.ok(!codesSeen[x.code], where + ': product code ' + x.code + ' appears once');
        codesSeen[x.code] = true;
        sum += x.share;
      });
      t.ok(Math.abs(sum - 1) < 0.001, where + ': shares add up to 100% (' + (sum * 100).toFixed(3) + '%)');
    });
    // The palette covers every sector the data can use.
    var page = await t.open('games/cargo/?day=' + DAY, { wait: '.cargo-cell' }), colours = {};
    d.meta.sectors.forEach(function (x) {
      t.ok(x.label && x.label.trim(), 'sector ' + x.id + ' has a label');
      var probe = page.doc.createElement('i');
      probe.className = 'cargo-s-' + x.id;
      page.$('#game').appendChild(probe);
      var c = page.win.getComputedStyle(probe).backgroundColor;
      probe.remove();
      t.ok(/^rgb/.test(c) && c !== 'rgba(0, 0, 0, 0)', 'sector ' + x.id + ' has a colour');
      t.ok(!colours[c], 'the colour of ' + x.id + ' is not also used for ' + colours[c]);
      colours[c] = x.id;
    });
  });
});
