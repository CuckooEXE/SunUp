/* Outline — bonus rounds about the day's country, offered once the silhouette game is over.
 * Classic script, loaded before game.js; exposes one global, `OutlineBonus`.
 *
 * Facts:    resources/outline/facts.json    {sources, countries: [{code, name, capital, borders, …}]}
 * Maps:     resources/outline/atlas.json    {unit, shapes: {cc: [ring, …]}, views: {cc: {main, near, pins}}}
 *           a ring is [x0, y0, dx, dy, dx, dy, …] in steps of `unit` degrees (x = longitude, y = latitude)
 * Flags:    resources/outline/flags/<cc>.png
 * Saved in: the day's state, under `bonus`: {cur: "flag", r: {flag: {picks: ["td"], res: "good"}, …}}
 *
 * Every fact shown comes from those files, which tools/builders/outline.py packs from
 * data/outline/ (see data/outline/SOURCES.md). Nothing here changes the day's result or streak:
 * a round only records its own outcome, `res`: "good", "near" or "miss".
 */
(function () {
  'use strict';

  var h = Sunup.h;
  var SVG_NS = 'http://www.w3.org/2000/svg';

  var ROUNDS = [
    { id: 'borders', label: 'Borders' },
    { id: 'capital', label: 'Capital' },
    { id: 'flag', label: 'Flag' },
    { id: 'languages', label: 'Languages' },
    { id: 'currency', label: 'Currency' },
    { id: 'population', label: 'Population' },
    { id: 'gdp', label: 'GDP' },
    { id: 'area', label: 'Area' },
    { id: 'cities', label: 'Biggest city' }
  ];
  var MARK = { good: '✓', near: '≈', miss: '✗' };
  var WORD = { good: 'right', near: 'close', miss: 'missed' };
  var SQUARE = { good: '🟩', near: '🟨', miss: '⬛' };

  var MAX_MISSES = 3;           // wrong neighbours allowed
  var CAPITAL_TRIES = 3;
  var FLAG_COUNT = 8, FLAG_TRIES = 3;
  var LANGUAGE_COUNT = 8, LANGUAGE_ASK = 3;
  var PIN_MIN_AREA = 1000;      // km²: smaller countries are a dot on their own map
  var PIN_NEAR_KM = 50, PIN_NEAR_SHARE = 0.15;      // "close" is 50 km or 15% of the map's diagonal

  var BUCKETS = {
    population: {
      ask: function (n) { return 'How many people live in ' + n + '?' },
      edges: [1e5, 1e6, 5e6, 1e7, 2.5e7, 5e7, 1e8],
      labels: ['Under 100,000', '100,000 – 1 million', '1 – 5 million', '5 – 10 million', '10 – 25 million', '25 – 50 million', '50 – 100 million', 'Over 100 million'],
      show: function (v) { return v.toLocaleString('en-US') + ' people'; }
    },
    gdp: {
      ask: function (n) { return 'What is ' + n + '’s GDP per person, in US dollars a year?' },
      edges: [1000, 2500, 5000, 10000, 20000, 40000, 80000],
      labels: ['Under $1,000', '$1,000 – $2,500', '$2,500 – $5,000', '$5,000 – $10,000', '$10,000 – $20,000', '$20,000 – $40,000', '$40,000 – $80,000', 'Over $80,000'],
      show: function (v) { return '$' + v.toLocaleString('en-US') + ' per person'; }
    },
    area: {
      ask: function (n) { return 'How big is ' + n + '?' },
      edges: [1e3, 1e4, 5e4, 1.5e5, 5e5, 1e6, 2.5e6],
      labels: ['Under 1,000 km²', '1,000 – 10,000 km²', '10,000 – 50,000 km²', '50,000 – 150,000 km²', '150,000 – 500,000 km²', '500,000 – 1 million km²', '1 – 2.5 million km²', 'Over 2.5 million km²'],
      show: function (v) { return v.toLocaleString('en-US') + ' km²'; }
    }
  };

  /* ---------- pure helpers (no DOM) ---------- */

  function list(v) { return Array.isArray(v) ? v : []; }
  function uniq(arr) { return arr.filter(function (v, i) { return arr.indexOf(v) === i; }); }
  function has(arr, v) { return list(arr).indexOf(v) >= 0; }

  // Which bucket a value falls in: the number of edges at or below it.
  function bucketOf(value, edges) {
    var n = 0;
    while (n < edges.length && value >= edges[n]) n++;
    return n;
  }

  // The value a bucket round is about, with the year it is for (if the source dates it).
  function bucketFact(id, row) {
    if (id === 'area') return typeof row.area === 'number' ? { value: row.area } : null;
    return row[id] && typeof row[id].value === 'number' ? row[id] : null;
  }

  // GeoNames and the country table disagree, and GeoNames says the capital is the place itself
  // (Hong Kong): there is no fair question to ask.
  function capitalIsItself(row, fold) {
    return !!row.pin && fold(row.pin.name) === fold(row.name) && !list(row.capital).some(function (n) { return fold(n) === fold(row.name); });
  }

  function available(id, row, fold) {
    if (id === 'borders') return list(row.borders).length > 0;
    if (id === 'capital') return list(row.capital).length > 0 && !capitalIsItself(row, fold);
    if (id === 'flag') return row.flag === true;
    if (id === 'languages') return list(row.languages).length > 0;
    if (id === 'currency') return list(row.currencies).length > 0;
    if (id === 'cities') return list(row.cities).length >= 3;
    return !!bucketFact(id, row);
  }

  function twins(a, b) { return has(a.flagTwins, b.code) || has(b.flagTwins, a.code); }

  // Rows to draw wrong answers from, nearest first: neighbours, the same subregion, the same
  // region, everyone. Each group is shuffled; the caller takes what it needs from the front.
  function nearby(row, rows, byCode, rand) {
    var groups = [
      list(row.borders).map(function (c) { return byCode[c]; }).filter(Boolean),
      rows.filter(function (r) { return r.subregion && r.subregion === row.subregion; }),
      rows.filter(function (r) { return r.region && r.region === row.region; }),
      rows
    ];
    var out = [];
    groups.forEach(function (g) {
      Sunup.shuffle(g, rand).forEach(function (r) { if (r.code !== row.code && out.indexOf(r) < 0) out.push(r); });
    });
    return out;
  }

  // Eight flags: the country's and seven others, none of which looks like another one shown.
  function flagOptions(row, rows, byCode, rand) {
    var out = [row];
    nearby(row, rows, byCode, rand).forEach(function (r) {
      if (out.length < FLAG_COUNT && r.flag === true && !out.some(function (o) { return twins(o, r); })) out.push(r);
    });
    return Sunup.shuffle(out, rand).map(function (r) { return r.code; });
  }

  // {ask: the languages to find (at most three), options: those plus languages not spoken officially there}.
  function languageOptions(row, rows, byCode, rand) {
    var ask = list(row.languages).slice(0, LANGUAGE_ASK), out = ask.slice();
    nearby(row, rows, byCode, rand).forEach(function (r) {
      list(r.languages).forEach(function (name) {
        if (out.length < LANGUAGE_COUNT && !has(row.languages, name) && out.indexOf(name) < 0) out.push(name);
      });
    });
    return { ask: ask, options: Sunup.shuffle(out, rand) };
  }

  // Four currencies: the country's own (the first listed) and three it does not use.
  function currencyOptions(row, rows, byCode, rand) {
    var mine = list(row.currencies), out = [mine[0]];
    nearby(row, rows, byCode, rand).forEach(function (r) {
      var c = list(r.currencies)[0];
      if (!c || out.length >= 4) return;
      if (mine.some(function (m) { return m.code === c.code || m.name === c.name; })) return;
      if (out.some(function (o) { return o.code === c.code || o.name === c.name; })) return;
      out.push(c);
    });
    return Sunup.shuffle(out, rand);
  }

  // How a round turned out, from what was picked.
  function pickResult(picks, isRight) {
    var at = -1;
    picks.forEach(function (p, i) { if (at < 0 && isRight(p)) at = i; });
    return at === 0 ? 'good' : at > 0 ? 'near' : 'miss';
  }
  function bordersResult(found, total) {
    return found >= total ? 'good' : found * 2 >= total && found > 0 ? 'near' : 'miss';
  }
  function capitalResult(named, pinned, close) {
    if (!pinned) return named ? 'good' : 'miss';
    return named && close ? 'good' : named || close ? 'near' : 'miss';
  }

  function shareLine(state) {
    var out = '';
    ROUNDS.forEach(function (r) {
      var s = state && state.r && state.r[r.id];
      if (s && SQUARE[s.res]) out += SQUARE[s.res];
    });
    return out ? 'Bonus ' + out : '';
  }

  // Saved state → {cur, r}. Each round tidies its own part when it is drawn.
  function clean(saved) {
    var out = { cur: null, r: {} };
    if (!saved || typeof saved !== 'object') return out;
    if (typeof saved.cur === 'string') out.cur = saved.cur;
    if (saved.r && typeof saved.r === 'object') {
      ROUNDS.forEach(function (r) {
        var s = saved.r[r.id];
        if (s && typeof s === 'object' && !Array.isArray(s)) out.r[r.id] = s;
      });
    }
    return out;
  }

  /* ---------- maps ---------- */

  function svgEl(tag, attrs) {
    var el = document.createElementNS(SVG_NS, tag);
    if (attrs) Object.keys(attrs).forEach(function (k) { if (attrs[k] != null) el.setAttribute(k, attrs[k]); });
    return el;
  }

  // A ring is stored as a start point and steps, which is also an SVG path with relative lines.
  function pathData(rings) {
    return rings.map(function (r) { return 'M' + r[0] + ' ' + r[1] + 'l' + r.slice(2).join(' ') + 'z'; }).join('');
  }

  // The drawing frame for a [x0, y0, x1, y1] box of map steps: east-west squeezed by k (the
  // cosine of the middle latitude), north up, padded, and widened or heightened until its
  // shape is between square and 1.7 : 1 so every map gets a sensible amount of screen.
  function frameFor(box, unit, pad) {
    var k = Math.cos(((box[1] + box[3]) / 2) * unit * Math.PI / 180);
    var w = (box[2] - box[0]) * k, ht = box[3] - box[1];
    var p = Math.max(w, ht) * pad;
    var x = box[0] * k - p, y = -box[3] - p;
    w += 2 * p; ht += 2 * p;
    if (w / ht < 1) { x -= (ht - w) / 2; w = ht; }
    else if (w / ht > 1.7) { y -= (w / 1.7 - ht) / 2; ht = w / 1.7; }
    return { k: k, x: x, y: y, w: w, h: ht };
  }

  // Numbered pins of small neighbours land on top of each other (Russia's western border).
  // Nudge every pair closer than `gap` apart, a little at a time, and keep them in the frame.
  function spreadPins(pins, gap, frame, edge) {
    for (var round = 0; round < 60; round++) {
      var moved = false;
      for (var i = 0; i < pins.length; i++) {
        for (var j = i + 1; j < pins.length; j++) {
          var a = pins[i], b = pins[j], dx = b.x - a.x, dy = b.y - a.y, d = Math.sqrt(dx * dx + dy * dy);
          if (d >= gap) continue;
          if (d < gap / 1000) { dx = Math.cos(i + j); dy = Math.sin(i + j); d = 1; }   // same spot: any fixed direction
          var push = (gap - d) / 2 * 0.6;
          a.x -= dx / d * push; a.y -= dy / d * push;
          b.x += dx / d * push; b.y += dy / d * push;
          moved = true;
        }
      }
      pins.forEach(function (p) {
        p.x = Math.max(frame.x + edge, Math.min(frame.x + frame.w - edge, p.x));
        p.y = Math.max(frame.y + edge, Math.min(frame.y + frame.h - edge, p.y));
      });
      if (!moved) break;
    }
    return pins;
  }

  function mapSvg(frame, label) {
    var svg = svgEl('svg', { class: 'outline-map', viewBox: [frame.x, frame.y, frame.w, frame.h].join(' '), role: 'img', 'aria-label': label });
    svg.style.aspectRatio = String(frame.w / frame.h);
    var land = svgEl('g', { transform: 'scale(' + frame.k + ',-1)' });
    svg.appendChild(land);
    return { svg: svg, land: land };
  }

  /* ---------- the panel ---------- */

  function mount(o) {
    var state = clean(o.saved);
    var box = h('section', { class: 'outline-bonus', 'aria-label': 'Bonus rounds' },
      h('p', { class: 'outline-bonus-wait su-muted', text: 'Loading bonus rounds…' }));
    o.host.appendChild(box);
    Sunup.fetchJSON('resources/outline/facts.json').then(function (doc) {
      if (!run(o, box, doc, state)) o.host.remove();
    }).catch(function (e) { console.error(e); o.host.remove(); });
    return { shareLine: function () { return shareLine(state); } };
  }

  function run(o, box, doc, state) {
    var kit = o.kit, fold = kit.fold;
    var rows = list(doc && doc.countries).filter(function (r) { return r && typeof r.code === 'string' && typeof r.name === 'string'; });
    var byCode = Object.create(null);
    rows.forEach(function (r) { byCode[r.code] = r; });
    var t = byCode[o.code];
    if (!t) return false;
    var rounds = ROUNDS.filter(function (r) { return available(r.id, t, fold); });
    if (!rounds.length) return false;
    var name = o.name || t.name;
    var coarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);

    // Options are shuffled the same way every time the day is opened.
    var memo = {};
    function options(id, make) {
      if (!memo[id]) memo[id] = make(Sunup.rng(o.day * 100 + ROUNDS.map(function (r) { return r.id; }).indexOf(id)));
      return memo[id];
    }

    // The atlas is only fetched when a round with a map is opened. undefined = not asked for,
    // null = could not be loaded (the rounds then run without a map).
    var atlas;
    function needAtlas() {
      if (atlas !== undefined) return atlas !== 'loading';
      atlas = 'loading';
      Sunup.fetchJSON('resources/outline/atlas.json').then(function (a) {
        atlas = a && a.shapes && a.views && typeof a.unit === 'number' ? a : null;
      }, function () { atlas = null; }).then(function () { render(false); });
      return false;
    }

    function st(id) { return state.r[id] || (state.r[id] = {}); }
    function res(id) { return state.r[id] ? state.r[id].res : undefined; }
    function isDone(id) { return !!MARK[res(id)]; }
    function persist() { state.cur = cur; o.save(JSON.parse(JSON.stringify(state))); }
    function settle(id, outcome) { st(id).res = outcome; persist(); render(false); }

    var cur = rounds.some(function (r) { return r.id === state.cur; }) ? state.cur
      : (rounds.filter(function (r) { return !isDone(r.id); })[0] || rounds[0]).id;

    var score = h('span', { class: 'outline-bonus-score' });
    var tabs = h('nav', { class: 'outline-tabs', 'aria-label': 'Bonus rounds' });
    var panel = h('div', { class: 'outline-round' });
    box.textContent = '';
    box.appendChild(h('div', { class: 'outline-bonus-head' }, h('h2', { text: 'Bonus rounds' }), score));
    box.appendChild(tabs);
    box.appendChild(panel);
    render(false);
    return true;

    function go(id, focus) { cur = id; state.cur = id; render(focus); }

    function render(focus) {
      var played = rounds.filter(function (r) { return isDone(r.id); });
      score.textContent = played.length
        ? played.filter(function (r) { return res(r.id) === 'good'; }).length + ' of ' + rounds.length + ' right'
        : rounds.length + (rounds.length === 1 ? ' optional round about ' : ' optional rounds about ') + name;
      tabs.textContent = '';
      rounds.forEach(function (r) {
        var out = res(r.id);
        tabs.appendChild(h('button', {
          class: 'outline-tab' + (MARK[out] ? ' outline-' + out : ''), type: 'button', 'data-round': r.id,
          'aria-current': r.id === cur ? 'true' : null,
          'aria-label': r.label + (MARK[out] ? ': ' + WORD[out] : ''),
          onclick: function () { go(r.id, false); }
        }, h('span', { text: r.label }), MARK[out] ? h('span', { class: 'outline-tab-mark', 'aria-hidden': 'true', text: MARK[out] }) : null));
      });
      panel.textContent = '';
      panel.setAttribute('data-round', cur);
      draw(cur, focus);
    }

    /* ----- shared pieces ----- */

    function ask(text) { return h('h3', { class: 'outline-q', text: text }); }
    function source(text) { return h('p', { class: 'outline-src', text: 'Source: ' + text }); }
    function loading() { panel.appendChild(h('p', { class: 'su-muted', text: 'Loading the map…' })); }

    // Under a finished round: how it went, the fact, where it comes from, and the way onward.
    function closing(id, fact, src) {
      var out = res(id), next = rounds.filter(function (r) { return !isDone(r.id); })[0];
      var foot = h('div', { class: 'outline-after' },
        h('p', { class: 'outline-result outline-' + out },
          h('b', { text: out === 'good' ? 'Right. ' : out === 'near' ? 'Close. ' : 'Not this time. ' }), fact),
        src ? source(src) : null);
      if (next) {
        foot.appendChild(h('div', { class: 'su-row' }, h('button', {
          class: 'su-btn su-btn-primary outline-next', type: 'button', text: 'Next: ' + next.label,
          onclick: function () { go(next.id, true); }
        })));
      } else {
        var good = rounds.filter(function (r) { return res(r.id) === 'good'; }).length;
        foot.appendChild(h('p', { class: 'outline-allplayed', text: 'All rounds played: ' + good + ' of ' + rounds.length + ' right.' }));
        if (o.share) foot.appendChild(h('div', { class: 'su-row' }, h('button', { class: 'su-btn outline-bonus-share', type: 'button', text: 'Share with bonus', onclick: o.share })));
      }
      panel.appendChild(foot);
    }

    function giveUp(label, fn) {
      return h('div', { class: 'su-row outline-skip' }, h('button', { class: 'su-btn outline-giveup', type: 'button', text: label || 'Show answer', onclick: fn }));
    }

    // A grid of answer buttons. cfg: {cls, items: [{id, node}], state(id) → '' | 'right' | 'wrong' | 'near',
    // locked(id), pressed(id) (for pick-several rounds), onPick(id)}.
    function choices(cfg) {
      return h('div', { class: 'outline-choices ' + (cfg.cls || '') }, cfg.items.map(function (it) {
        var mark = cfg.state(it.id);
        return h('button', {
          class: 'outline-choice' + (mark ? ' outline-' + mark : ''), type: 'button', 'data-id': String(it.id),
          disabled: cfg.locked(it.id), 'aria-pressed': cfg.pressed ? String(!!cfg.pressed(it.id)) : null,
          'aria-label': it.label || null,
          onclick: function () { cfg.onPick(it.id); }
        }, it.node);
      }));
    }

    function focusFirst(sel) {
      var el = panel.querySelector(sel);
      if (el && !document.querySelector('.su-overlay')) el.focus({ preventScroll: true });
    }

    /* ----- the rounds ----- */

    // (A function, not a table: this part of run() sits after its return, where only
    // function declarations are in effect.)
    function draw(id, focus) {
      var fn = { borders: drawBorders, capital: drawCapital, flag: drawFlag, languages: drawLanguages,
        currency: drawCurrency, cities: drawCities }[id] || drawBucket;
      fn(focus);
    }

    function countryItems() {
      return options('countryItems', function () {
        return rows.map(function (r) {
          var alt = list(r.alt).filter(function (a) { return typeof a === 'string'; });
          return { code: r.code, name: r.name, key: fold(r.name), alt: alt, altKeys: alt.map(fold) };
        });
      });
    }

    function drawBorders(focus) {
      var s = st('borders'), all = t.borders, over = isDone('borders');
      s.hits = uniq(list(s.hits).filter(function (c) { return has(all, c); }));
      s.misses = uniq(list(s.misses).filter(function (c) { return byCode[c] && c !== t.code && !has(all, c); })).slice(0, MAX_MISSES);
      if (!needAtlas()) { loading(); return; }
      var view = atlas && atlas.shapes[t.code] && atlas.views[t.code] && atlas.views[t.code].near ? atlas.views[t.code] : null;
      // Numbered clockwise from north as the atlas has them; without a map, by name.
      var order = view ? view.pins.map(function (p) { return p[0]; }).filter(function (c) { return has(all, c); }) : [];
      all.slice().sort(function (a, b) { return byCode[a].name < byCode[b].name ? -1 : 1; })
        .forEach(function (c) { if (order.indexOf(c) < 0) order.push(c); });

      var n = all.length;
      panel.appendChild(ask(n === 1 ? 'One country borders ' + name + '. Which?' : n + ' countries border ' + name + '. Name them.'));
      if (view) panel.appendChild(bordersMap(view, order, s, over));

      if (!over) {
        var combo = kit.makeCombo({
          id: 'outline-b', items: countryItems(), noun: 'country', label: 'Neighbouring country', listLabel: 'Matching countries',
          placeholder: 'Type a neighbour…',
          used: function (c) { return has(s.hits, c.code) || has(s.misses, c.code); },
          onGuess: function (c) {
            if (c.code === t.code) { Sunup.toast('That is ' + name + ' itself'); return; }
            if (has(all, c.code)) s.hits.push(c.code); else { s.misses.push(c.code); Sunup.toast(c.name + ' does not border ' + name); }
            if (s.hits.length === n || s.misses.length >= MAX_MISSES) settle('borders', bordersResult(s.hits.length, n));
            else { persist(); render(!coarse); }
          }
        });
        panel.appendChild(combo.form);
        var left = MAX_MISSES - s.misses.length;
        panel.appendChild(h('p', { class: 'outline-lives', text: s.hits.length + ' of ' + n + ' found · ' + left + (left === 1 ? ' miss left' : ' misses left') }));
      }

      panel.appendChild(h('ol', { class: 'outline-nb', 'aria-label': 'Neighbours' }, order.map(function (c, i) {
        var hit = has(s.hits, c), shown = hit || over;
        return h('li', { class: 'outline-nb-row' + (hit ? ' outline-good' : over ? ' outline-miss' : ''), 'data-code': shown ? c : null },
          h('span', { class: 'outline-nb-n', text: String(i + 1) }),
          h('span', { class: 'outline-nb-name', text: shown ? byCode[c].name : '?' }));
      })));
      if (s.misses.length) {
        panel.appendChild(h('p', { class: 'outline-wrongs', text: 'Not neighbours: ' + s.misses.map(function (c) { return byCode[c].name; }).join(', ') }));
      }

      if (over) closing('borders', s.hits.length + ' of ' + n + ' found.', 'mledoze/countries (borders), Natural Earth (map)');
      else {
        panel.appendChild(giveUp('Show the rest', function () { settle('borders', bordersResult(s.hits.length, n)); }));
        if (focus) focusFirst('.outline-input');
      }
    }

    function bordersMap(view, order, s, over) {
      var frame = frameFor(view.near, atlas.unit, 0);
      var m = mapSvg(frame, 'Map of ' + name + ' and the countries around it, numbered');
      order.forEach(function (c) {
        if (!atlas.shapes[c]) return;
        var hit = has(s.hits, c);
        m.land.appendChild(svgEl('path', { class: 'outline-map-nb' + (hit ? ' outline-map-hit' : over ? ' outline-map-lost' : ''), d: pathData(atlas.shapes[c]) }));
      });
      m.land.appendChild(svgEl('path', { class: 'outline-map-home', d: pathData(atlas.shapes[t.code]) }));
      var pins = [];
      view.pins.forEach(function (p) {
        var i = order.indexOf(p[0]);
        if (i >= 0 && p.length >= 3) pins.push({ code: p[0], n: i + 1, x: p[1] * frame.k, y: -p[2] });
      });
      var r = frame.w * (pins.length > 8 ? 0.026 : 0.032);
      spreadPins(pins, r * 2.1, frame, r);
      pins.forEach(function (p) {
        var g = svgEl('g', { class: 'outline-pin' + (has(s.hits, p.code) ? ' outline-map-hit' : ''), transform: 'translate(' + p.x + ',' + p.y + ')' });
        g.appendChild(svgEl('circle', { r: r }));
        var label = svgEl('text', { 'font-size': r * 1.25, 'text-anchor': 'middle', dy: '0.35em' });
        label.textContent = String(p.n);
        g.appendChild(label);
        m.svg.appendChild(g);
      });
      return m.svg;
    }

    function capitalItems() {
      return options('capitalItems', function () {
        var seen = Object.create(null), out = [];
        rows.forEach(function (r) {
          list(r.capital).concat(list(r.capitalAlt)).forEach(function (n) {
            var key = fold(n);
            if (!key || seen[key]) return;
            seen[key] = true;
            // "N'Djamena" folds to "n djamena"; also accept it typed as one word.
            var tight = key.replace(/ /g, '');
            out.push({ name: n, key: key, alt: tight !== key ? [''] : [], altKeys: tight !== key ? [tight] : [] });
          });
        });
        return out;
      });
    }

    function drawCapital(focus) {
      var s = st('capital'), over = isDone('capital'), items = capitalItems();
      var mine = list(t.capital).concat(list(t.capitalAlt)).map(fold);
      var byKey = Object.create(null);
      items.forEach(function (it) { byKey[it.key] = it; });
      s.tries = uniq(list(s.tries).filter(function (k) { return typeof k === 'string' && byKey[k]; })).slice(0, CAPITAL_TRIES);
      var hitAt = -1;
      s.tries.forEach(function (k, i) { if (hitAt < 0 && has(mine, k)) hitAt = i; });
      if (hitAt >= 0) s.tries = s.tries.slice(0, hitAt + 1);
      if (typeof s.named !== 'boolean' && (hitAt >= 0 || s.tries.length >= CAPITAL_TRIES)) s.named = hitAt >= 0;
      var named = typeof s.named === 'boolean';

      panel.appendChild(ask('What is the capital of ' + name + '?'));
      if (!named) {
        var combo = kit.makeCombo({
          id: 'outline-b', items: items, noun: 'capital', label: 'Capital city', listLabel: 'Matching capitals',
          placeholder: 'Type a capital city…',
          used: function (it) { return has(s.tries, it.key); },
          onGuess: function (it) {
            s.tries.push(it.key);
            if (!has(mine, it.key)) Sunup.toast(it.name + ' is not it');
            persist(); render(!coarse);
          }
        });
        panel.appendChild(combo.form);
        var left = CAPITAL_TRIES - s.tries.length;
        panel.appendChild(h('p', { class: 'outline-lives', text: left + (left === 1 ? ' guess left' : ' guesses left') }));
      }
      if (s.tries.length) {
        panel.appendChild(h('ol', { class: 'outline-tries', 'aria-label': 'Your guesses' }, s.tries.map(function (k) {
          var ok = has(mine, k);
          return h('li', { class: 'outline-try ' + (ok ? 'outline-good' : 'outline-miss') },
            h('span', { text: byKey[k].name }), h('span', { 'aria-label': ok ? 'correct' : 'wrong', text: ok ? '✓' : '✗' }));
        })));
      }
      if (!named) {
        panel.appendChild(giveUp('Show answer', function () { s.named = false; persist(); render(false); }));
        if (focus) focusFirst('.outline-input');
        return;
      }

      var answer = t.capital.join(', ') + (list(t.capitalAlt).length ? ' (also ' + t.capitalAlt.join(', ') + ')' : '');
      panel.appendChild(h('p', { class: 'outline-fact' }, t.capital.length > 1 ? 'Capitals: ' : 'Capital: ', h('b', { class: 'outline-capital', text: answer })));

      // Second step, where there is a map worth pointing at: put the capital on it.
      var pinned = Array.isArray(s.pin) && s.pin.length === 2 && typeof s.km === 'number';
      var mayPin = !!t.pin && typeof t.area === 'number' && t.area >= PIN_MIN_AREA && !s.noPin;
      var view = null;
      if (over ? pinned : mayPin) {
        if (!needAtlas()) { loading(); return; }
        view = atlas && atlas.shapes[t.code] && atlas.views[t.code] ? atlas.views[t.code] : null;
      }
      if (!over && !view) { settle('capital', capitalResult(s.named, false, false)); return; }
      if (view) panel.appendChild(pinMap(view, s, over, focus));
      if (over) {
        var fact = pinned ? 'Your pin was ' + kit.kmLabel(s.km) + ' from ' + t.pin.name + '.' : (s.named ? 'You named it.' : 'The capital is ' + t.capital[0] + '.');
        closing('capital', fact, 'mledoze/countries (capital)' + (pinned ? ', GeoNames (location), Natural Earth (map)' : ''));
      }
    }

    function pinMap(view, s, pinned, focus) {
      var unit = atlas.unit, frame = frameFor(view.main, unit, 0.1), k = frame.k;
      var wrap = h('div', { class: 'outline-pinstage' });
      if (!pinned) wrap.appendChild(h('p', { class: 'outline-q2', text: 'Now tap where ' + t.pin.name + ' is, then confirm.' }));
      var m = mapSvg(frame, pinned ? 'Map of ' + name + ' with your pin and ' + t.pin.name : 'Map of ' + name + '. Tap to place a pin, or move it with the arrow keys.');
      m.land.appendChild(svgEl('path', { class: 'outline-map-home', d: pathData(atlas.shapes[t.code]) }));
      var r = frame.w * 0.02;
      function dot(cls, lat, lon) {
        var c = svgEl('circle', { class: cls, r: r, cx: lon / unit * k, cy: -lat / unit });
        m.svg.appendChild(c);
        return c;
      }
      wrap.appendChild(m.svg);
      if (pinned) {
        m.svg.appendChild(svgEl('line', { class: 'outline-pin-gap', x1: s.pin[1] / unit * k, y1: -s.pin[0] / unit, x2: t.pin.lon / unit * k, y2: -t.pin.lat / unit }));
        dot('outline-pin-mine', s.pin[0], s.pin[1]);
        dot('outline-pin-true', t.pin.lat, t.pin.lon);
        wrap.appendChild(h('p', { class: 'outline-legend' },
          h('span', { class: 'outline-key outline-key-true' }), t.pin.name, ' ', h('span', { class: 'outline-key outline-key-mine' }), 'your pin'));
        return wrap;
      }

      var at = null, mark = null;
      var confirm = h('button', { class: 'su-btn su-btn-primary outline-confirm', type: 'button', text: 'Confirm pin', disabled: true, onclick: function () {
        if (!at) return;
        var corner = function (x, y) { return { lat: y * unit, lon: x * unit }; };
        var diagonal = kit.distanceKm(corner(view.main[0], view.main[1]), corner(view.main[2], view.main[3]));
        s.pin = [Math.round(at.lat * 1000) / 1000, Math.round(at.lon * 1000) / 1000];
        s.km = Math.round(kit.distanceKm({ lat: s.pin[0], lon: s.pin[1] }, t.pin));
        s.close = s.km <= Math.max(PIN_NEAR_KM, PIN_NEAR_SHARE * diagonal);
        settle('capital', capitalResult(s.named, true, s.close));
      } });
      function place(x, y) {
        x = Math.max(frame.x, Math.min(frame.x + frame.w, x));
        y = Math.max(frame.y, Math.min(frame.y + frame.h, y));
        at = { lat: -y * unit, lon: x / k * unit };
        if (!mark) mark = dot('outline-pin-mine', at.lat, at.lon);
        mark.setAttribute('cx', x); mark.setAttribute('cy', y);
        confirm.disabled = false;
      }
      m.svg.classList.add('outline-map-live');
      m.svg.setAttribute('tabindex', '0');
      m.svg.addEventListener('click', function (e) {
        var ctm = m.svg.getScreenCTM();
        if (!ctm) return;
        var p = m.svg.createSVGPoint();
        p.x = e.clientX; p.y = e.clientY;
        p = p.matrixTransform(ctm.inverse());
        place(p.x, p.y);
      });
      m.svg.addEventListener('keydown', function (e) {
        var step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
        if (e.key === 'Enter' && at) { e.preventDefault(); confirm.click(); return; }
        if (!step) return;
        e.preventDefault();
        var x = at ? at.lon / unit * k : frame.x + frame.w / 2, y = at ? -at.lat / unit : frame.y + frame.h / 2;
        var by = frame.w * (e.shiftKey ? 0.1 : 0.02);
        place(x + step[0] * by, y + step[1] * by);
      });
      wrap.appendChild(h('div', { class: 'su-row outline-skip' }, confirm,
        h('button', { class: 'su-btn outline-giveup', type: 'button', text: 'Skip the map', onclick: function () { s.noPin = true; persist(); render(false); } })));
      return wrap;
    }

    function flagUrl(code) { return Sunup.url('resources/outline/flags/' + code + '.png'); }

    function drawFlag() {
      var s = st('flag'), over = isDone('flag');
      var opts = options('flag', function (rand) { return flagOptions(t, rows, byCode, rand); });
      s.picks = uniq(list(s.picks).filter(function (c) { return has(opts, c); })).slice(0, FLAG_TRIES);
      if (has(s.picks, t.code)) s.picks = s.picks.slice(0, s.picks.indexOf(t.code) + 1);
      panel.appendChild(ask('Which flag is ' + name + '’s?'));
      panel.appendChild(choices({
        cls: 'outline-flags',
        items: opts.map(function (c, i) {
          var shown = over || has(s.picks, c);
          return { id: c, label: shown ? 'Flag of ' + byCode[c].name : 'Flag ' + (i + 1), node: [
            h('img', { class: 'outline-flag', src: flagUrl(c), alt: '', draggable: 'false' }),
            shown ? h('span', { class: 'outline-flag-name', text: byCode[c].name }) : null] };
        }),
        state: function (c) { return c === t.code ? (over || has(s.picks, c) ? 'right' : '') : has(s.picks, c) ? 'wrong' : ''; },
        locked: function (c) { return over || has(s.picks, c); },
        onPick: function (c) {
          s.picks.push(c);
          if (c === t.code || s.picks.length >= FLAG_TRIES) settle('flag', pickResult(s.picks, function (p) { return p === t.code; }));
          else { persist(); render(false); }
        }
      }));
      if (over) closing('flag', has(s.picks, t.code) ? 'Found on pick ' + s.picks.length + '.' : 'It is the one marked.', 'Flagpedia');
      else {
        var left = FLAG_TRIES - s.picks.length;
        panel.appendChild(h('p', { class: 'outline-lives', text: left + (left === 1 ? ' pick left' : ' picks left') }));
        panel.appendChild(giveUp('Show answer', function () { settle('flag', 'miss'); }));
      }
    }

    function drawLanguages() {
      var s = st('languages'), over = isDone('languages');
      var q = options('languages', function (rand) { return languageOptions(t, rows, byCode, rand); });
      var want = q.ask.length, single = want === 1;
      s.picks = uniq(list(s.picks).filter(function (n) { return has(q.options, n); })).slice(0, single ? 2 : want);
      var right = function (n) { return has(q.ask, n); };
      panel.appendChild(ask(single ? 'Which of these is an official language of ' + name + '?'
        : 'Which ' + want + ' of these are official languages of ' + name + '?'));
      var grid = function () {
        return choices({
          items: q.options.map(function (n) { return { id: n, node: h('span', { text: n }) }; }),
          state: function (n) {
            if (single) return right(n) ? (over || has(s.picks, n) ? 'right' : '') : has(s.picks, n) ? 'wrong' : '';
            return over ? (right(n) ? 'right' : has(s.picks, n) ? 'wrong' : '') : has(s.picks, n) ? 'picked' : '';
          },
          locked: function (n) { return over || (single && has(s.picks, n)); },
          pressed: single ? null : function (n) { return has(s.picks, n); },
          onPick: function (n) {
            if (single) {
              s.picks.push(n);
              if (right(n) || s.picks.length >= 2) settle('languages', pickResult(s.picks, right));
              else { persist(); render(false); }
              return;
            }
            if (has(s.picks, n)) s.picks.splice(s.picks.indexOf(n), 1);
            else if (s.picks.length < want) s.picks.push(n);
            else { Sunup.toast('Pick ' + want + ' only'); return; }
            persist(); render(false);
            focusFirst('.outline-choice[data-id="' + n.replace(/["\\]/g, '\\$&') + '"]');
          }
        });
      };
      panel.appendChild(grid());
      if (over) {
        var extra = t.languages.length > want ? ' ' + name + ' has ' + t.languages.length + ' in all: ' + t.languages.join(', ') + '.' : '';
        closing('languages', (single ? 'It is ' + q.ask[0] + '.' : s.picks.filter(right).length + ' of ' + want + ' right.') + extra, 'mledoze/countries (official languages)');
        return;
      }
      var row = h('div', { class: 'su-row outline-skip' });
      if (!single) {
        row.appendChild(h('button', { class: 'su-btn su-btn-primary outline-check', type: 'button', text: 'Check', disabled: s.picks.length !== want, onclick: function () {
          var n = s.picks.filter(right).length;
          settle('languages', n === want ? 'good' : n > 0 ? 'near' : 'miss');
        } }));
      }
      row.appendChild(h('button', { class: 'su-btn outline-giveup', type: 'button', text: 'Show answer', onclick: function () { s.picks = []; settle('languages', 'miss'); } }));
      panel.appendChild(row);
    }

    // One pick from a short list: right or not.
    function onePick(id, question, items, isRight, fact, src) {
      var s = st(id), over = isDone(id);
      var ids = items.map(function (it) { return it.id; });
      if (!has(ids, s.pick)) delete s.pick;
      panel.appendChild(ask(question));
      panel.appendChild(choices({
        items: items,
        state: function (v) { return isRight(v) ? (over ? 'right' : '') : over && s.pick === v ? 'wrong' : ''; },
        locked: function () { return over; },
        onPick: function (v) { s.pick = v; settle(id, isRight(v) ? 'good' : 'miss'); }
      }));
      if (over) closing(id, fact, src);
      else panel.appendChild(giveUp('Show answer', function () { delete s.pick; settle(id, 'miss'); }));
    }

    function drawCurrency() {
      var opts = options('currency', function (rand) { return currencyOptions(t, rows, byCode, rand); });
      var mine = t.currencies, more = mine.slice(1).map(function (c) { return c.name; });
      onePick('currency', 'Which currency does ' + name + ' use?',
        opts.map(function (c) { return { id: c.code, node: h('span', { text: c.name }) }; }),
        function (code) { return code === mine[0].code; },
        mine[0].name + ' (' + mine[0].code + ').' + (more.length ? ' Also used: ' + more.join(', ') + '.' : ''),
        'mledoze/countries (currencies)');
    }

    function drawCities() {
      var opts = options('cities', function (rand) { return Sunup.shuffle(t.cities, rand); });
      var over = isDone('cities'), top = t.cities[0][0];
      onePick('cities', 'Which of these is the most populous city in ' + name + '?',
        opts.map(function (c) {
          return { id: c[0], node: [h('span', { text: c[0] }), over ? h('span', { class: 'outline-sub', text: c[1].toLocaleString('en-US') }) : null] };
        }),
        function (n) { return n === top; },
        top + ', with ' + t.cities[0][1].toLocaleString('en-US') + ' people.', 'GeoNames (city populations)');
    }

    function drawBucket() {
      var id = cur, def = BUCKETS[id], fact = bucketFact(id, t), s = st(id), over = isDone(id);
      var right = bucketOf(fact.value, def.edges);
      if (!(Number.isInteger(s.pick) && s.pick >= 0 && s.pick < def.labels.length)) delete s.pick;
      panel.appendChild(ask(def.ask(name)));
      panel.appendChild(choices({
        items: def.labels.map(function (label, i) { return { id: i, node: h('span', { text: label }) }; }),
        state: function (i) { return !over ? '' : i === right ? 'right' : s.pick === i ? (Math.abs(i - right) === 1 ? 'near' : 'wrong') : ''; },
        locked: function () { return over; },
        onPick: function (i) { s.pick = i; settle(id, i === right ? 'good' : Math.abs(i - right) === 1 ? 'near' : 'miss'); }
      }));
      if (over) {
        var src = id === 'area' ? 'mledoze/countries (land area)' : 'World Bank' + (fact.year ? ', ' + fact.year : '');
        closing(id, def.show(fact.value) + '.', src);
      } else {
        panel.appendChild(h('p', { class: 'outline-lives', text: 'One pick. The band next to the right one counts as close.' }));
        panel.appendChild(giveUp('Show answer', function () { delete s.pick; settle(id, 'miss'); }));
      }
    }
  }

  window.OutlineBonus = {
    mount: mount, ROUNDS: ROUNDS, BUCKETS: BUCKETS,
    // exposed for the tests
    pure: { bucketOf: bucketOf, available: available, flagOptions: flagOptions, languageOptions: languageOptions,
      currencyOptions: currencyOptions, pickResult: pickResult, bordersResult: bordersResult, capitalResult: capitalResult,
      shareLine: shareLine, clean: clean, frameFor: frameFor, spreadPins: spreadPins }
  };
})();
