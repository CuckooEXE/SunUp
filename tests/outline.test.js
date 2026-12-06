/* Outline: name the country from its silhouette in six guesses. */
T.suite('outline', function () {
  'use strict';
  var SLUG = 'outline';
  var DAY = 5;                       // an archive day: results are recorded but leave the streak alone
  var MAX = 6;
  var CARD = 4000;                   // generous wait for the end card (it opens 0.9 s after the last guess)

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
  // Heading from a to b on a north-up (Mercator) map, the short way round: degrees clockwise from north.
  function mapHeading(a, b) {
    var dLon = b.lon - a.lon;
    while (dLon > 180) dLon -= 360;
    while (dLon < -180) dLon += 360;
    var y = function (lat) { return Math.asinh(Math.tan(rad(Math.max(-85, Math.min(85, lat))))); };
    return (Math.atan2(rad(dLon), y(b.lat) - y(a.lat)) * 180 / Math.PI + 360) % 360;
  }
  var POINTS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
  var ARROWS = ['\u2B06\uFE0F', '\u2197\uFE0F', '\u27A1\uFE0F', '\u2198\uFE0F', '\u2B07\uFE0F', '\u2199\uFE0F', '\u2B05\uFE0F', '\u2196\uFE0F'];
  function compass(deg) { return Math.round(deg / 45) % 8; }
  function closeness(km) { return Math.max(0, Math.min(99, Math.floor((1 - km / 20000) * 100))); }
  function commas(n) { return String(n).replace(/\B(?=(\d{3})+$)/g, ','); }
  // Accents, capitals and punctuation do not matter when a name is typed.
  function fold(s) {
    return String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }
  function plain(s) { return String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
  function names(c) { return [c.name].concat(c.alt || []); }
  function hasWord(text, phrase) { return (' ' + fold(text) + ' ').indexOf(' ' + fold(phrase) + ' ') !== -1; }

  // What a wrong guess of country c should show when the answer is `target`.
  function expected(c, target) {
    var km = greatCircleKm(c, target), pct = closeness(km), dir = compass(mapHeading(c, target));
    return { name: c.name, dist: commas(Math.max(1, Math.round(km))) + ' km', dir: 'head ' + POINTS[dir], turn: dir * 45,
      pct: pct + '%', fill: pct + '%', band: pct >= 85 ? 'near' : 'far' };
  }
  // Can that row be predicted without any doubt about rounding? (Not within a whisker of a rounding
  // boundary, a compass-point boundary, or the pole where a flat map gives up.)
  function clearCut(c, target) {
    var km = greatCircleKm(c, target), pct = (1 - km / 20000) * 100, h = mapHeading(c, target);
    var off = function (v, edge) { return Math.abs(v - edge); };
    return Math.abs(c.lat) <= 80 &&
      off(km - Math.floor(km), 0.5) > 0.02 &&
      off(pct, Math.round(pct)) > 0.01 &&
      off(((h % 45) + 45) % 45, 22.5) > 2 &&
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
  function squares(list, target) {
    return list.map(function (c) { return c.code === target.code ? '🟩' : closeness(greatCircleKm(c, target)) >= 85 ? '🟨' : '⬛'; }).join('');
  }
  function arrows(list, target) {
    return list.map(function (c) { return c.code === target.code ? '🎯' : ARROWS[compass(mapHeading(c, target))]; }).join('');
  }

  /* ---------- data ---------- */

  var cache = null, answersCache = null;
  function data(t) {
    if (!cache) {
      cache = Promise.all([t.json('resources/outline/countries.json'), t.json('resources/outline/meta.json')]).then(function (r) {
        var byCode = {};
        r[0].forEach(function (c) { byCode[c.code] = c; });
        return { countries: r[0], byCode: byCode, count: r[1].count };
      });
      cache.catch(function () { cache = null; });          // a failed load is not kept for the next test
    }
    return cache;
  }
  // The answer's code in every puzzle file, in order (fetched once per run).
  function answers(t) {
    if (!answersCache) {
      answersCache = data(t).then(async function (d) {
        var out = [];
        for (var from = 0; from < d.count; from += 25) {
          var batch = [];
          for (var n = from; n < Math.min(d.count, from + 25); n++) batch.push(t.json('resources/outline/' + n + '.json'));
          (await Promise.all(batch)).forEach(function (p) { out.push(p.code); });
        }
        return out;
      });
      answersCache.catch(function () { answersCache = null; });
    }
    return answersCache;
  }
  // The first archive day whose answer satisfies `want(country)`.
  async function dayWhere(t, want, what) {
    var d = await data(t), codes = await answers(t);
    for (var n = 0; n < codes.length; n++) if (n !== t.realDay() && d.byCode[codes[n]] && want(d.byCode[codes[n]])) return n;
    throw new Error('no puzzle whose answer ' + what);
  }

  /* ---------- driving the page ---------- */

  // day: a number for an archive day, undefined for DAY, null for today's puzzle (no ?day in the address).
  async function start(t, day) {
    var d = await data(t);
    var n = day === null ? t.realDay() : day === undefined ? DAY : day;
    var puzzle = await t.puzzle(SLUG, n);
    var page = await t.open('games/outline/' + (day === null ? '' : '?day=' + n), { wait: '.outline-shape' });
    return { page: page, day: n, number: n + 1, target: d.byCode[puzzle.code], countries: d.countries, byCode: d.byCode };
  }
  function guess(page, name) {
    page.fill('#outline-input', name);
    page.submit('.outline-form');
  }
  // Enter in the box: the game may take the key for itself; otherwise the browser submits the form.
  function pressEnter(page) {
    if (page.key('Enter', '#outline-input')) page.submit('.outline-form');
  }
  function saved(t, day) { var s = t.store.get(SLUG + ':state:' + day); return s ? s.guesses : null; }
  function codes(list) { return list.map(function (c) { return c.code; }); }
  function readRow(page, i) {
    var li = page.$$('.outline-row')[i];
    if (!li) return null;
    if (li.classList.contains('outline-empty')) return { empty: li.textContent.trim() };
    var get = function (sel) { var el = li.querySelector(sel); return el ? el.textContent.trim() : null; };
    var dir = li.querySelector('.outline-dir'), arrow = li.querySelector('.outline-arrow');
    var turn = arrow ? /rotate\((-?\d+)deg\)/.exec(arrow.style.transform) : null;
    return { name: get('.outline-name'), dist: get('.outline-dist'), dir: dir.getAttribute('aria-label'),
      turn: turn ? Number(turn[1]) : null, pct: get('.outline-pct'), fill: li.querySelector('.outline-fill').style.width,
      band: ['hit', 'near', 'far'].filter(function (b) { return li.classList.contains('outline-' + b); })[0] };
  }
  function options(page) {
    return page.$$('#outline-list .outline-opt').map(function (li) {
      var note = li.querySelector('.outline-opt-note');
      return { el: li, name: li.querySelector('.outline-opt-name').textContent, note: note ? note.textContent : null,
        active: li.classList.contains('outline-active'), selected: li.getAttribute('aria-selected') };
    });
  }
  function listOpen(page) { return !page.$('#outline-list').hidden; }
  function activeIndex(page) {
    var hit = -1;
    options(page).forEach(function (o, i) { if (o.active) hit = i; });
    return hit;
  }
  function noSidewaysScroll(t, page, when) {
    var el = page.doc.documentElement;
    t.ok(el.scrollWidth <= el.clientWidth, 'no sideways scrolling ' + when + ' (page is ' + el.scrollWidth + ' px wide in a ' + el.clientWidth + ' px window)');
  }

  /* ---------- first visit, header ---------- */

  T.test('first visit shows the help, with the "Inspired by" credit', async function (t) {
    t.store.del('outline:seenHelp');
    var page = await t.open('games/outline/?day=' + DAY, { wait: '.su-modal' });
    t.match(page.modalTitle(), /How to play Outline/);
    t.includes(page.text('.su-modal'), 'Inspired by Worldle');
    t.includes(page.text('.su-modal'), 'six guesses');
    t.includes(page.text('.su-modal'), 'Distance');
    page.clickText('Got it');
    t.ok(!page.modal(), 'help closes');
    await page.reload();
    await page.waitFor('.outline-shape');
    t.ok(!page.modal(), 'help is not shown a second time');
    page.clickText('How to play');
    t.match(page.modalTitle(), /How to play Outline/, 'the ? button reopens it');
  });

  T.test('header shows the puzzle number, date and archive marker; the board starts empty', async function (t) {
    var s = await start(t), page = s.page;
    var date = new Date(Date.UTC(2026, 0, 1 + DAY)).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
    t.eq(page.text('.su-title h1'), 'Outline');
    t.eq(page.text('.su-sub'), '#' + (DAY + 1) + ' · ' + date + ' · archive');
    t.eq(page.text('.outline-ask'), 'Which country is this?');
    t.eq(page.text('.outline-left'), '6 guesses left');
    t.eq(page.texts('.outline-row.outline-empty .outline-slot'), ['1', '2', '3', '4', '5', '6']);
    t.ok(page.visible('#outline-input') && page.visible('.outline-go'), 'the name box and the Guess button are shown');
    t.eq(page.text('.outline-go'), 'Guess');
    t.ok(!page.has('.su-error'), 'no load error');
  });

  /* ---------- the silhouette ---------- */

  T.test('the silhouette is loaded from the shape file and drawn', async function (t) {
    var s = await start(t), page = s.page;
    var file = await t.fetchText('resources/outline/shapes/' + s.target.code + '.svg');
    var ds = [];
    file.replace(/<path d="([^"]+)"/g, function (all, d) { ds.push(d); return all; });
    t.ok(ds.length > 0, 'the shape file has paths in it');
    var shape = page.$('svg.outline-shape'), paths = page.$$('svg.outline-shape path');
    t.eq(paths.length, ds.length, 'one path on the page per path in the file');
    t.ok(paths.every(function (p, i) { return p.getAttribute('d') === ds[i]; }), 'the path geometry is the file’s');
    t.eq(shape.getAttribute('viewBox'), /viewBox="([^"]+)"/.exec(file)[1]);
    t.eq(shape.getAttribute('role'), 'img');
    // It is really on screen: sized, painted, and filling a good part of its frame.
    var r = shape.getBoundingClientRect(), frame = page.$('.outline-stage').getBoundingClientRect();
    t.ok(page.visible(shape) && r.height >= 150 && r.width >= 200, 'the silhouette has a sensible size (' + Math.round(r.width) + ' × ' + Math.round(r.height) + ')');
    t.ok(r.left >= frame.left && r.right <= frame.right + 0.5, 'it stays inside its frame');
    var fill = page.win.getComputedStyle(paths[0]).fill;
    t.ok(/^rgb/.test(fill) && fill !== 'rgba(0, 0, 0, 0)', 'the shape is painted (fill ' + fill + ')');
    var box = shape.getBBox(), view = shape.getAttribute('viewBox').split(/\s+/).map(Number);
    t.ok(box.width > 0 && box.height > 0, 'the drawing is not empty');
    t.ok(box.x >= view[0] - 1 && box.y >= view[1] - 1 && box.x + box.width <= view[0] + view[2] + 1 && box.y + box.height <= view[1] + view[3] + 1,
      'the drawing lies inside the viewBox');
    t.ok(Math.max(box.width / view[2], box.height / view[3]) > 0.5, 'the drawing fills most of the viewBox one way or the other');
  });

  T.test('nothing on the page names the country before the game is over', async function (t) {
    var s = await start(t), page = s.page, target = s.target;
    var giveaways = names(target).filter(function (n) { return n === target.name || fold(n).length >= 4; });
    function check(when) {
      var html = page.doc.documentElement.outerHTML;
      giveaways.forEach(function (n) { t.ok(!hasWord(html, n), '"' + n + '" appears nowhere in the page ' + when); });
      t.ok(!hasWord(page.doc.title, target.name), 'not in the page title ' + when);
      // The two-letter country code must not sit in any attribute either (file names, ids, labels…).
      // Path geometry is left out: its letters are drawing commands.
      page.$$('#game *').forEach(function (el) {
        Array.prototype.forEach.call(el.attributes, function (a) {
          if (el.localName === 'path' && a.name === 'd') return;
          var words = a.value.toLowerCase().split(/[^a-z0-9]+/);
          if (words.indexOf(target.code) !== -1) t.fail('the country code "' + target.code + '" is in ' + el.localName + '[' + a.name + '="' + a.value + '"] ' + when);
        });
      });
    }
    var shape = page.$('svg.outline-shape');
    t.eq(shape.getAttribute('aria-label'), 'Silhouette of today’s mystery country');
    // The silhouette is drawn inline: there is no image whose address could carry the country's code.
    // (The page does fetch resources/outline/shapes/<code>.svg, so the code shows in the browser's
    // network panel; it is not in the page itself.)
    t.eq(page.$$('#game img, #game image, #game use, #game object, #game iframe').length, 0, 'no image element');
    t.eq(page.$$('#game [src], #game [href], #game [data-code], #game title, #game desc').length, 0, 'no address, title or description on the drawing');
    check('at the start');
    var file = await t.fetchText('resources/outline/shapes/' + target.code + '.svg');
    t.ok(!/<title|<desc|<metadata|<!--|\bid=/.test(file), 'the shape file carries no title, description, comment or id');
    giveaways.forEach(function (n) { t.ok(!hasWord(file.replace(/ d="[^"]*"/g, ''), n), 'the shape file does not contain "' + n + '"'); });
    // Still true after a wrong guess (one whose own name does not contain the answer's).
    var wrong = wrongs(s, 12).filter(function (c) { return !giveaways.some(function (n) { return hasWord(names(c).join(' | '), n); }); })[0];
    guess(page, wrong.name);
    t.eq(readRow(page, 0).name, wrong.name);
    check('after a wrong guess');
    t.eq(shape.getAttribute('aria-label'), 'Silhouette of today’s mystery country');
  });

  /* ---------- the country box ---------- */

  T.test('typing filters the list of suggestions', async function (t) {
    var s = await start(t), page = s.page;
    var matching = function (query) {
      return s.countries.filter(function (c) { return names(c).some(function (n) { return fold(n).indexOf(query) !== -1; }); });
    };
    var isName = function (query) { return s.countries.some(function (c) { return names(c).some(function (n) { return fold(n) === query; }); }); };
    // A country whose first three letters are not a name in themselves (as "UAE" or "USA" would be).
    var probe = wrongs(s, 9).filter(function (c) { return !isName(fold(c.name).slice(0, 3)); })[0];
    var key = fold(probe.name), q = key.slice(0, 3);
    t.ok(!listOpen(page), 'the list is closed until something is typed');
    page.fill('#outline-input', q.toUpperCase());
    t.ok(listOpen(page) && page.visible('#outline-list'), 'typing opens the list');
    t.eq(page.$('#outline-input').getAttribute('aria-expanded'), 'true');
    var shown = options(page);
    t.eq(shown.length, Math.min(40, matching(q).length), 'every country matching "' + q + '" is offered');
    shown.forEach(function (o) {
      var c = s.countries.filter(function (x) { return x.name === o.name; })[0];
      t.ok(c, '"' + o.name + '" is a country on the list');
      t.ok(names(c).some(function (n) { return fold(n).indexOf(q) !== -1; }), '"' + o.name + '" matches "' + q + '"');
    });
    // Names that start with the text come before names that merely contain it.
    var starts = s.countries.filter(function (c) { return fold(c.name).indexOf(q) === 0; }).map(function (c) { return c.name; }).sort();
    t.eq(shown.slice(0, starts.length).map(function (o) { return o.name; }).sort(), starts, 'names starting with "' + q + '" come first');
    t.includes(shown.map(function (o) { return o.name; }), probe.name);
    t.eq([shown[0].active, shown[0].selected], [true, 'true'], 'the first suggestion is highlighted');
    // More letters, fewer suggestions; the whole name puts that country on top.
    page.fill('#outline-input', key.slice(0, 5));
    t.ok(options(page).length <= shown.length && options(page).length >= 1, 'a longer text narrows the list');
    page.fill('#outline-input', probe.name);
    t.eq(options(page)[0].name, probe.name);
    page.fill('#outline-input', 'qqzzxx');
    t.eq(options(page).length, 0);
    t.eq(page.text('#outline-list'), 'No country matches that.');
    page.fill('#outline-input', '');
    t.ok(!listOpen(page), 'clearing the box closes the list');
    t.eq(page.$('#outline-input').getAttribute('aria-expanded'), 'false');
    t.eq(saved(t, s.day), null, 'looking at suggestions uses no guess');
  });

  T.test('a suggestion can be picked with a click, then guessed', async function (t) {
    var s = await start(t), page = s.page, want = wrongs(s, 1)[0];
    page.fill('#outline-input', fold(want.name).slice(0, 3));
    var opt = options(page).filter(function (o) { return o.name === want.name; })[0];
    t.ok(opt, want.name + ' is suggested');
    page.tap(opt.el);
    t.eq(page.$('#outline-input').value, want.name, 'the name goes into the box');
    t.ok(!listOpen(page), 'the list closes');
    t.eq(saved(t, s.day), null, 'picking a name is not yet a guess');
    t.eq(page.text('.outline-left'), '6 guesses left');
    page.click('.outline-go');
    t.eq(readRow(page, 0), expected(want, s.target));
    t.eq(saved(t, s.day), [want.code]);
    t.eq(page.$('#outline-input').value, '', 'the box is emptied for the next guess');
    t.eq(page.text('.outline-left'), '5 guesses left');
  });

  T.test('suggestions can be picked with the arrow keys and Enter', async function (t) {
    var s = await start(t), page = s.page, input = '#outline-input';
    // A two-letter start that brings up a handful of countries.
    var counts = {};
    s.countries.forEach(function (c) { var k = fold(c.name).slice(0, 2); counts[k] = (counts[k] || 0) + 1; });
    var q = Object.keys(counts).sort().filter(function (k) { return counts[k] >= 4 && /^[a-z]{2}$/.test(k); })[0];
    page.fill(input, q);
    var shown = options(page), n = shown.length;
    t.ok(n >= 4, '"' + q + '" brings up several countries');
    t.eq(activeIndex(page), 0);
    page.key('ArrowDown', input);
    t.eq(activeIndex(page), 1, 'ArrowDown moves the highlight down');
    t.eq(page.$(input).getAttribute('aria-activedescendant'), shown[1].el.id);
    t.eq(options(page).map(function (o) { return o.selected; }).filter(function (v) { return v === 'true'; }).length, 1, 'only one suggestion is selected');
    page.key('ArrowDown', input);
    t.eq(activeIndex(page), 2);
    page.key('ArrowUp', input);
    t.eq(activeIndex(page), 1, 'ArrowUp moves it back');
    page.key('ArrowUp', input); page.key('ArrowUp', input);
    t.eq(activeIndex(page), n - 1, 'ArrowUp from the top wraps to the bottom');
    page.key('ArrowDown', input);
    t.eq(activeIndex(page), 0, 'ArrowDown from the bottom wraps to the top');
    // Highlight a country that is not the answer and press Enter: first it fills the box…
    var at = shown[1].name === s.target.name ? 2 : 1;
    for (var i = 0; i < at; i++) page.key('ArrowDown', input);
    var pick = s.countries.filter(function (c) { return c.name === shown[at].name; })[0];
    pressEnter(page);
    t.eq(page.$(input).value, pick.name, 'Enter puts the highlighted name in the box');
    t.ok(!listOpen(page));
    t.eq(saved(t, s.day), null, 'that Enter is not yet a guess');
    // …and Enter again makes the guess.
    pressEnter(page);
    t.eq(saved(t, s.day), [pick.code]);
    t.eq(readRow(page, 0).name, pick.name);
    // Escape closes the list, a second Escape clears the box; ArrowDown reopens the list.
    page.fill(input, q);
    t.ok(listOpen(page));
    page.key('Escape', input);
    t.ok(!listOpen(page), 'Escape closes the list');
    t.eq(page.$(input).value, q, 'and keeps the text');
    page.key('ArrowDown', input);
    t.ok(listOpen(page), 'ArrowDown reopens the list');
    page.key('Escape', input); page.key('Escape', input);
    t.eq(page.$(input).value, '', 'a second Escape clears the box');
  });

  T.test('names match without accents or capitals, and by their alternative names', async function (t) {
    var s = await start(t), page = s.page, used = [s.target.code];
    // A name with accents, typed in plain capitals.
    var accented = s.countries.filter(function (c) { return used.indexOf(c.code) === -1 && plain(c.name) !== c.name; })[0];
    t.ok(accented, 'the list has a country with an accented name');
    var typed = plain(accented.name).toUpperCase();
    t.notEq(typed, accented.name.toUpperCase());
    page.fill('#outline-input', typed.slice(0, 4));
    t.includes(options(page).map(function (o) { return o.name; }), accented.name, typed.slice(0, 4) + ' suggests ' + accented.name);
    guess(page, typed);
    t.eq(readRow(page, 0).name, accented.name, typed + ' is taken as ' + accented.name);
    used.push(accented.code);
    // An alternative name that the usual name does not contain: suggested with a note, and accepted when typed out.
    var other = s.countries.filter(function (c) {
      return used.indexOf(c.code) === -1 && (c.alt || []).some(function (a) { return fold(c.name).indexOf(fold(a)) === -1; });
    })[0];
    t.ok(other, 'the list has a country with an alternative name');
    var alt = other.alt.filter(function (a) { return fold(other.name).indexOf(fold(a)) === -1; })[0];
    page.fill('#outline-input', alt.toLowerCase());
    var hit = options(page).filter(function (o) { return o.name === other.name; })[0];
    t.ok(hit, '"' + alt + '" suggests ' + other.name);
    t.eq(hit.note, alt, 'the suggestion says which name matched');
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
    var day = await dayWhere(t, function (c) { return c.alt && c.alt.length; }, 'has an alternative name');
    var s = await start(t, day), page = s.page;
    guess(page, s.target.alt[0].toLowerCase());
    t.eq(readRow(page, 0).band, 'hit');
    t.eq(readRow(page, 0).name, s.target.name);
    t.eq(page.text('.outline-answer'), s.target.name);
    var done = t.store.get('outline:done:' + day);
    t.eq([done.won, done.score], [true, '1/6']);
  });

  /* ---------- wrong guesses ---------- */

  T.test('text that is not a country is rejected without using a guess', async function (t) {
    var s = await start(t), page = s.page;
    page.submit('.outline-form');
    await page.waitToast(/Type a country name first/);
    guess(page, 'Atlantis qqzz');
    await page.waitToast(/No country by that name/);
    // The start of a real name is not enough: the player is sent to the list.
    var part = s.countries.map(function (c) { return fold(c.name).slice(0, 4); }).filter(function (q) {
      return q.length === 4 && !s.countries.some(function (c) { return names(c).some(function (n) { return fold(n) === q; }); });
    })[0];
    guess(page, part);
    await page.waitToast(/Choose a country from the list/);
    t.ok(listOpen(page) && options(page).length >= 1, 'the list of matches is shown');
    t.eq(page.$('#outline-input').value, part, 'the text stays in the box');
    t.eq(saved(t, s.day), null, 'nothing was saved');
    t.eq(page.$$('.outline-row.outline-empty').length, MAX, 'no row was used');
    t.eq(page.text('.outline-left'), '6 guesses left');
    t.eq(t.store.get('outline:done:' + s.day), null);
  });

  T.test('the same country cannot be guessed twice', async function (t) {
    var s = await start(t), page = s.page, w = wrongs(s, 1)[0];
    guess(page, w.name);
    t.eq(saved(t, s.day), [w.code]);
    guess(page, w.name.toUpperCase());
    await page.waitToast(new RegExp('^Already guessed ' + w.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'));
    t.eq(saved(t, s.day), [w.code], 'the repeat was not recorded');
    t.eq(page.$$('.outline-row.outline-empty').length, MAX - 1);
    t.eq(page.text('.outline-left'), '5 guesses left');
    // In the list it is struck out and cannot be picked.
    page.fill('#outline-input', w.name);
    var opt = options(page).filter(function (o) { return o.name === w.name; })[0];
    t.eq(opt.note, 'guessed');
    t.ok(opt.el.classList.contains('outline-used') && opt.el.getAttribute('aria-disabled') === 'true', 'the suggestion is marked as used');
    page.fill('#outline-input', fold(w.name).slice(0, 3));
    var before = page.toasts().length;
    page.tap(options(page).filter(function (o) { return o.name === w.name; })[0].el);
    t.eq(page.toasts().length, before + 1, 'picking it only brings up the "Already guessed" message');
    t.eq(page.$('#outline-input').value, fold(w.name).slice(0, 3), 'the box is left as it was');
    t.eq(saved(t, s.day), [w.code]);
  });

  T.test('each wrong guess shows distance, direction and closeness, in the order guessed', async function (t) {
    // The yardsticks first: the independent formulas give the textbook values.
    t.ok(Math.abs(greatCircleKm({ lat: 0, lon: 0 }, { lat: 0, lon: 180 }) - 20015.09) < 0.01, 'half the equator');
    t.ok(Math.abs(greatCircleKm({ lat: 0, lon: 0 }, { lat: 90, lon: 0 }) - 10007.54) < 0.01, 'equator to pole');
    t.ok(Math.abs(greatCircleKm({ lat: 48.8566, lon: 2.3522 }, { lat: 40.7128, lon: -74.006 }) - 5837) < 3, 'Paris to New York');
    t.eq([POINTS[compass(mapHeading({ lat: 46, lon: 2 }, { lat: 51, lon: 9 }))], POINTS[compass(mapHeading({ lat: 46, lon: 2 }, { lat: 40, lon: -4 }))]],
      ['north-east', 'south-west'], 'France to Germany, France to Spain');
    t.eq(POINTS[compass(mapHeading({ lat: -18, lon: 175 }, { lat: -20, lon: -175 }))], 'east', 'Fiji to Tonga is east, across the date line');
    t.eq([closeness(0.4), closeness(3000), closeness(3001), closeness(20015)], [99, 85, 84, 0]);

    var s = await start(t), page = s.page, list = wrongs(s, 5);
    for (var i = 0; i < list.length; i++) {
      guess(page, list[i].name);
      for (var j = 0; j <= i; j++) t.eq(readRow(page, j), expected(list[j], s.target), 'row ' + (j + 1) + ' after ' + (i + 1) + ' guesses');
      for (var k = i + 1; k < MAX; k++) t.eq(readRow(page, k), { empty: String(k + 1) }, 'row ' + (k + 1) + ' is still free');
      t.eq(saved(t, s.day), codes(list.slice(0, i + 1)));
      t.eq(page.text('.outline-left'), (MAX - 1 - i) + (MAX - 1 - i === 1 ? ' guess left' : ' guesses left'));
    }
    t.eq(page.$$('.outline-row').length, MAX);
    // The arrow is a drawing, turned to the compass point, with the direction as a tooltip and label.
    var first = page.$$('.outline-row')[0], want = expected(list[0], s.target);
    t.eq(first.querySelector('.outline-dir').getAttribute('title'), 'Head ' + want.dir.slice(5));
    t.ok(page.visible(first.querySelector('svg.outline-arrow')), 'the arrow is drawn');
    t.ok(page.visible(first.querySelector('.outline-fill')) || want.fill === '0%', 'the closeness bar is drawn');
    t.ok(list.some(function (c) { return expected(c, s.target).band === 'far'; }), 'the guesses include a far one');
    t.eq(t.store.get('outline:done:' + s.day), null, 'five misses do not end the game');
    t.ok(page.has('#outline-input'), 'a sixth guess is still possible');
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
      t.ok(greatCircleKm(c, s.target) < 20016, 'no distance is longer than half the globe');
      });
    }
  });

  /* ---------- finishing ---------- */

  T.test('a correct first guess wins: result, end card, share text', async function (t) {
    var s = await start(t), page = s.page, name = s.target.name;
    guess(page, name);
    t.eq(readRow(page, 0), { name: name, dist: 'Here!', dir: 'correct', turn: null, pct: '100%', fill: '100%', band: 'hit' });
    t.eq(page.$$('.outline-row')[0].querySelector('.outline-dir').textContent, '✓');
    t.eq(page.text('.outline-answer'), name, 'the country is named under the silhouette');
    t.eq(page.text('.outline-verdict'), 'Named on the first guess!');
    t.ok(page.$('svg.outline-shape').classList.contains('outline-solved'), 'the silhouette turns green');
    t.eq(page.$('svg.outline-shape').getAttribute('aria-label'), 'Silhouette of ' + name);
    t.ok(!page.has('#outline-input') && !page.has('.outline-form'), 'no more guessing');
    var done = t.store.get('outline:done:' + s.day);
    t.eq([done.won, done.score, done.summary], [true, '1/6', '1/6']);
    t.ok(typeof done.at === 'number' && Math.abs(Date.now() - done.at) < 60000, 'the result is time-stamped');
    await page.waitFor('.su-modal', CARD, 'the end card');
    t.eq(page.modalTitle(), 'Named it!');
    t.eq(page.text('.su-modal .su-end-custom p'), 'You named ' + name + '. Score: 1/6');
    t.eq(page.texts('.su-modal .outline-share span'), ['🟩', '🎯']);
    t.eq(page.texts('.su-modal .su-stat span'), ['Played', 'Won', 'Streak', 'Best']);
    t.match(page.text('.su-modal .su-countdown'), /^Next puzzle in \d\d:\d\d:\d\d$/);
    t.ok(page.byText('More games', '.su-modal'), 'the card offers the other games');
    page.clickText('Share', '.su-modal');
    await page.waitToast(/Copied/);
    t.eq(page.shared, ['Outline #' + s.number + ' 1/6\n🟩\n🎯']);
    t.ok(!hasWord(page.shared[0], name), 'the share text does not give the country away');
    // Archive days are recorded but do not count towards the statistics.
    t.eq(t.store.get('outline:stats'), null);
    t.eq(page.texts('.su-modal .su-stat b'), ['0', '0%', '0', '0']);
  });

  T.test('winning after wrong guesses: score, squares and arrows', async function (t) {
    var s = await start(t), page = s.page, list = wrongs(s, 2).concat([s.target]);
    list.forEach(function (c) { guess(page, c.name); });
    t.eq(readRow(page, 2).band, 'hit');
    t.eq([readRow(page, 0), readRow(page, 1)], [expected(list[0], s.target), expected(list[1], s.target)], 'the earlier rows stay');
    t.eq([3, 4, 5].map(function (i) { return readRow(page, i); }), [{ empty: '4' }, { empty: '5' }, { empty: '6' }]);
    t.eq(page.text('.outline-verdict'), 'Named in 3 guesses.');
    var done = t.store.get('outline:done:' + s.day);
    t.eq([done.won, done.score, done.summary], [true, '3/6', '3/6']);
    t.eq(saved(t, s.day), codes(list));
    var text = 'Outline #' + s.number + ' 3/6\n' + squares(list, s.target) + '\n' + arrows(list, s.target);
    // Share straight from the page…
    page.clickText('Share', '.outline-done');
    await page.waitToast(/Copied/);
    t.eq(page.shared, [text]);
    // …and from the end card.
    await page.waitFor('.su-modal', CARD, 'the end card');
    t.includes(page.text('.su-modal'), 'You named ' + s.target.name + '. Score: 3/6');
    t.eq(page.texts('.su-modal .outline-share span'), [squares(list, s.target), arrows(list, s.target)]);
    page.clickText('Share', '.su-modal');
    t.eq(page.shared, [text, text]);
    var lines = text.split('\n');
    t.eq(lines.length, 3);
    t.match(lines[1], /^(🟨|⬛){2}🟩$/u);
    list.forEach(function (c) { t.ok(!hasWord(text, c.name), 'the share text does not mention ' + c.name); });
  });

  T.test('"near" starts at 3,000 km: rows and share squares either side of the line', async function (t) {
    var s = await start(t), page = s.page, list = edges(s, [3000]).concat([s.target]);
    t.ok(list.length >= 2, 'there is a country to try');
    list.forEach(function (c) { guess(page, c.name); });
    list.slice(0, -1).forEach(function (c, i) {
      var km = greatCircleKm(c, s.target);
      t.eq(readRow(page, i), expected(c, s.target), c.name + ', ' + Math.round(km) + ' km away');
      t.eq(readRow(page, i).band, km <= 3000 ? 'near' : 'far');
    });
    page.clickText('Share', '.outline-done');
    t.eq(page.shared, ['Outline #' + s.number + ' ' + list.length + '/6\n' + squares(list, s.target) + '\n' + arrows(list, s.target)]);
    t.eq(squares(list, s.target), list.map(function (c) { return c === s.target ? '🟩' : greatCircleKm(c, s.target) <= 3000 ? '🟨' : '⬛'; }).join(''));
  });

  T.test('six wrong guesses lose and reveal the answer', async function (t) {
    var s = await start(t), page = s.page, list = wrongs(s, 6), name = s.target.name;
    for (var i = 0; i < 5; i++) guess(page, list[i].name);
    t.eq(page.text('.outline-left'), '1 guess left');
    t.ok(!page.has('.outline-answer') && !page.modal(), 'nothing is revealed with a guess to go');
    guess(page, list[5].name);
    t.eq(readRow(page, 5), expected(list[5], s.target));
    t.eq(page.text('.outline-answer'), name, 'the answer is revealed');
    t.eq(page.text('.outline-verdict'), 'Out of guesses. Better luck tomorrow.');
    t.ok(page.$('svg.outline-shape').classList.contains('outline-missed'));
    t.eq(page.$('svg.outline-shape').getAttribute('aria-label'), 'Silhouette of ' + name);
    t.ok(!page.has('#outline-input'), 'no seventh guess');
    var done = t.store.get('outline:done:' + s.day);
    t.eq([done.won, done.score, done.summary], [false, 'X/6', 'X/6']);
    t.eq(saved(t, s.day), codes(list));
    await page.waitFor('.su-modal', CARD, 'the end card');
    t.eq(page.modalTitle(), 'Not this time');
    t.eq(page.text('.su-modal .su-end-custom p'), 'It was ' + name + '.');
    page.clickText('Share', '.su-modal');
    t.eq(page.shared, ['Outline #' + s.number + ' X/6\n' + squares(list, s.target) + '\n' + arrows(list, s.target)]);
    t.ok(page.shared[0].indexOf('🟩') === -1 && !hasWord(page.shared[0], name));
    t.eq(t.store.get('outline:stats'), null);
  });

  /* ---------- coming back ---------- */

  T.test('progress survives a reload; a finished game stays finished and the end card stays shut', async function (t) {
    var s = await start(t), page = s.page, list = wrongs(s, 2);
    guess(page, list[0].name);
    guess(page, list[1].name);
    await page.reload();
    await page.waitFor('.outline-shape');
    t.eq([readRow(page, 0), readRow(page, 1), readRow(page, 2)], [expected(list[0], s.target), expected(list[1], s.target), { empty: '3' }], 'both guesses are back');
    t.eq(page.text('.outline-left'), '4 guesses left');
    t.ok(page.has('#outline-input') && !page.has('.outline-answer'), 'the game carries on');
    guess(page, s.target.name);
    await page.waitFor('.su-modal', CARD, 'the end card');
    await page.reload();
    await page.waitFor('.outline-done');
    t.eq(page.text('.outline-answer'), s.target.name);
    t.eq(page.text('.outline-verdict'), 'Named in 3 guesses.');
    t.eq(readRow(page, 2).band, 'hit');
    t.ok(page.$('svg.outline-shape').classList.contains('outline-solved'));
    t.ok(!page.has('#outline-input'), 'no guessing on a finished day');
    await page.sleep(1300);          // the live game opens its card after 0.9 s; a revisit must not
    t.ok(!page.modal(), 'the end card does not pop up again on a revisit');
    page.clickText('Results', '.outline-done');
    t.eq(page.modalTitle(), 'Named it!');
    t.includes(page.text('.su-modal'), 'You named ' + s.target.name + '. Score: 3/6');
    page.closeModal();
    page.clickText('Share', '.outline-done');
    var all = list.concat([s.target]);
    t.eq(page.shared, ['Outline #' + s.number + ' 3/6\n' + squares(all, s.target) + '\n' + arrows(all, s.target)]);
    t.eq(t.store.get('outline:done:' + s.day).score, '3/6', 'the result is not recorded a second time');
  });

  T.test('saved data is tidied up, and a recorded result is final', async function (t) {
    var d = await data(t), puzzle = await t.puzzle(SLUG, DAY), target = d.byCode[puzzle.code];
    var s0 = { countries: d.countries, target: target }, list = wrongs(s0, 2);
    // Unknown codes, repeats and junk in the saved guesses are dropped.
    t.store.set('outline:state:' + DAY, { guesses: ['zz', list[0].code, list[0].code, 42, null, list[1].code] });
    var s = await start(t), page = s.page;
    t.eq([readRow(page, 0).name, readRow(page, 1).name, readRow(page, 2)], [list[0].name, list[1].name, { empty: '3' }]);
    t.eq(page.text('.outline-left'), '4 guesses left');
    // Saved guesses that already contain the answer, with no result on record: the result is recorded quietly.
    t.store.set('outline:state:' + DAY, { guesses: [list[0].code, target.code, list[1].code] });
    page = (await start(t)).page;
    await page.waitFor('.outline-done');
    t.eq(page.text('.outline-verdict'), 'Named in 2 guesses.');
    t.eq(page.$$('.outline-row.outline-empty').length, 4, 'nothing after the answer counts');
    var done = t.store.get('outline:done:' + DAY);
    t.eq([done.won, done.score, done.summary], [true, '2/6', '2/6']);
    // A result with no saved guesses at all still shows the day as finished, with the recorded score.
    t.store.del('outline:state:' + DAY);
    t.store.set('outline:done:' + DAY, { won: true, score: '4/6', summary: '4/6', at: Date.now() });
    page = (await start(t)).page;
    await page.waitFor('.outline-done');
    t.eq(page.text('.outline-answer'), target.name);
    t.eq(page.text('.outline-verdict'), 'Solved.');
    t.ok(!page.has('#outline-input'));
    page.clickText('Results', '.outline-done');
    t.includes(page.text('.su-modal'), 'You named ' + target.name + '. Score: 4/6');
    page.clickText('Share', '.su-modal');
    t.eq(page.shared, ['Outline #' + (DAY + 1) + ' 4/6']);
    // And a recorded loss stays a loss.
    t.store.set('outline:done:' + DAY, { won: false, score: 'X/6', summary: 'X/6', at: Date.now() });
    page = (await start(t)).page;
    await page.waitFor('.outline-done');
    t.eq(page.text('.outline-verdict'), 'Out of guesses. Better luck tomorrow.');
    t.eq(page.text('.outline-answer'), target.name);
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
    t.eq(t.store.get('outline:stats'), { played: 1, won: 1, streak: 1, best: 1, lastWonDay: today });
    t.eq(t.store.get('outline:done:' + today).summary, '2/6');
    t.eq(page.texts('.su-modal .su-stat b'), ['1', '100%', '1', '1']);
    page.closeModal();
    page.clickText('Statistics');
    t.match(page.modalTitle(), /Outline statistics/);
    t.includes(page.text('.su-modal .su-recent'), '2/6');
  });

  T.test('a streak carries on from yesterday, and a loss today resets it', async function (t) {
    var today = t.realDay();
    t.store.set('outline:stats', { played: 4, won: 3, streak: 2, best: 2, lastWonDay: today - 1 });
    var s = await start(t, null);
    guess(s.page, s.target.name);
    t.eq(t.store.get('outline:stats'), { played: 5, won: 4, streak: 3, best: 3, lastWonDay: today });
    // The same day again, lost this time.
    t.store.del('outline:done:' + today);
    t.store.del('outline:state:' + today);
    t.store.set('outline:stats', { played: 4, won: 3, streak: 2, best: 2, lastWonDay: today - 1 });
    s = await start(t, null);
    wrongs(s, 6).forEach(function (c) { guess(s.page, c.name); });
    t.eq(t.store.get('outline:stats'), { played: 5, won: 3, streak: 0, best: 2, lastWonDay: today - 1 });
    t.eq(t.store.get('outline:done:' + today).summary, 'X/6');
  });

  /* ---------- layout ---------- */

  T.test('fits a phone screen: no sideways scrolling at any point of a game', async function (t) {
    var stage = document.getElementById('stage'), w = stage.style.width, h = stage.style.height;
    try {
      for (var width = 320; width <= 390; width += 70) {
        t.viewport(width, 700);
        t.store.del('outline:state:' + DAY);
        t.store.del('outline:done:' + DAY);
        var s = await start(t), page = s.page;
        var fits = function (sel, what) {
          page.$$(sel).forEach(function (el) {
            var r = el.getBoundingClientRect();
            t.ok(r.left >= 0 && r.right <= page.doc.documentElement.clientWidth + 0.5, what + ' stays on screen at ' + width + ' px');
          });
        };
        noSidewaysScroll(t, page, 'at the start, ' + width + ' px wide');
        fits('svg.outline-shape, .outline-form, #outline-input, .outline-go', 'the board');
        page.fill('#outline-input', 'a');
        t.ok(options(page).length > 5, 'a long list of suggestions is open');
        noSidewaysScroll(t, page, 'with the suggestions open');
        fits('#outline-list', 'the suggestion list');
        // The longest names on the list, then the answer.
        var longest = s.countries.filter(function (c) { return c.code !== s.target.code; })
          .sort(function (a, b) { return b.name.length - a.name.length; }).slice(0, 3);
        longest.forEach(function (c) { guess(page, c.name); });
        t.eq(readRow(page, 2).name, longest[2].name);
        noSidewaysScroll(t, page, 'with long names guessed');
        fits('.outline-row, .outline-row .outline-pct, .outline-row .outline-dist, .outline-row .outline-dir', 'each part of a guess row');
        guess(page, s.target.name);
        noSidewaysScroll(t, page, 'once finished');
        fits('.outline-answer, .outline-done .su-btn', 'the finished view');
        await page.waitFor('.su-modal', CARD, 'the end card');
        noSidewaysScroll(t, page, 'with the end card open');
        fits('.su-modal', 'the end card');
      }
    } finally {
      stage.style.width = w; stage.style.height = h;
    }
  });

  /* ---------- data ---------- */

  T.test('every day has a listed country with coordinates and a silhouette file', async function (t) {
    var d = await data(t), all = await answers(t);
    t.eq(all.length, d.count);
    var seen = {};
    d.countries.forEach(function (c) {
      t.ok(/^[a-z]{2}$/.test(c.code) && !seen[c.code], 'country code ' + c.code + ' is two letters and unique');
      seen[c.code] = true;
      t.ok(typeof c.lat === 'number' && typeof c.lon === 'number' && Math.abs(c.lat) <= 90 && Math.abs(c.lon) <= 180, c.name + ' has coordinates');
    });
    var keys = {};
    d.countries.forEach(function (c) {
      names(c).forEach(function (n) {
        t.ok(!keys[fold(n)] || keys[fold(n)] === c.code, '"' + n + '" names one country only');
        keys[fold(n)] = c.code;
      });
    });
    var missing = all.filter(function (code) { return !d.byCode[code]; });
    t.eq(missing, [], 'every answer is on the country list');
    for (var from = 0; from < all.length; from += 25) {
      var part = all.slice(from, from + 25);
      var found = await Promise.all(part.map(function (code) {
        return fetch(T.root + 'resources/outline/shapes/' + code + '.svg', { method: 'HEAD', cache: 'no-store' }).then(function (r) { return r.ok; });
      }));
      t.eq(part.filter(function (code, i) { return !found[i]; }), [], 'silhouette files exist');
    }
  });
});
