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

  /* ================= bonus rounds (games/outline/bonus.js) ================= */

  /* ---------- their rules, worked out here independently of bonus.js ---------- */

  var BONUS = [['borders', 'Borders'], ['capital', 'Capital'], ['flag', 'Flag'], ['languages', 'Languages'], ['currency', 'Currency'],
    ['population', 'Population'], ['gdp', 'GDP'], ['area', 'Area'], ['cities', 'Biggest city']];
  var BANDS = {
    population: [100000, 1000000, 5000000, 10000000, 25000000, 50000000, 100000000],
    gdp: [1000, 2500, 5000, 10000, 20000, 40000, 80000],
    area: [1000, 10000, 50000, 150000, 500000, 1000000, 2500000]
  };
  var BONUS_SQUARE = { good: '🟩', near: '🟨', miss: '⬛' };
  function band(value, edges) { return edges.filter(function (e) { return value >= e; }).length; }
  function arr(v) { return Array.isArray(v) ? v : []; }
  // The rounds a facts row can support, in the order they are offered.
  function roundsFor(row) {
    var own = arr(row.capital).some(function (n) { return fold(n) === fold(row.name); });
    var can = {
      borders: arr(row.borders).length > 0,
      // No capital round where the gazetteer says the capital is the place itself and the country table disagrees.
      capital: arr(row.capital).length > 0 && !(row.pin && fold(row.pin.name) === fold(row.name) && !own),
      flag: row.flag === true,
      languages: arr(row.languages).length > 0,
      currency: arr(row.currencies).length > 0,
      population: !!row.population && typeof row.population.value === 'number',
      gdp: !!row.gdp && typeof row.gdp.value === 'number',
      area: typeof row.area === 'number',
      cities: arr(row.cities).length >= 3
    };
    return BONUS.filter(function (r) { return can[r[0]]; });
  }
  function bordersOutcome(found, total) { return found === total ? 'good' : found > 0 && found * 2 >= total ? 'near' : 'miss'; }
  function isTwin(a, b) { return arr(a.flagTwins).indexOf(b.code) !== -1 || arr(b.flagTwins).indexOf(a.code) !== -1; }
  function simple(name) { return /^[A-Za-z]+( [A-Za-z]+)*$/.test(name); }

  /* ---------- data and driving ---------- */

  var bonusCache = null;
  function bonusData(t) {
    if (!bonusCache) {
      bonusCache = Promise.all([t.json('resources/outline/facts.json'), t.json('resources/outline/atlas.json')]).then(function (r) {
        var byCode = {};
        r[0].countries.forEach(function (c) { byCode[c.code] = c; });
        return { rows: r[0].countries, byCode: byCode, sources: r[0].sources, atlas: r[1] };
      });
      bonusCache.catch(function () { bonusCache = null; });
    }
    return bonusCache;
  }
  // The first archive day whose answer's facts satisfy `want(row, facts)`; null if `optional` and there is none.
  async function bonusDay(t, want, what, optional) {
    var b = await bonusData(t), codes = await answers(t);
    for (var n = 0; n < codes.length; n++) if (n !== t.realDay() && b.byCode[codes[n]] && want(b.byCode[codes[n]], b)) return n;
    if (optional) return null;
    throw new Error('no puzzle whose answer ' + what);
  }
  function hasAll(row) { return roundsFor(row).length === BONUS.length; }
  // Win the day in one guess, shut the end card, and wait for the bonus rounds.
  async function playedOut(t, day) {
    var s = await start(t, day), b = await bonusData(t);
    guess(s.page, s.target.name);
    await s.page.waitFor('.su-modal', CARD, 'the end card');
    s.page.closeModal();
    await s.page.waitFor('.outline-tabs', 8000, 'the bonus rounds');
    s.row = b.byCode[s.target.code];
    s.facts = b;
    return s;
  }
  // Forget the bonus rounds played so far and load the finished day again.
  async function replay(t, s) {
    var st = t.store.get('outline:state:' + s.day);
    delete st.bonus;
    t.store.set('outline:state:' + s.day, st);
    await s.page.reload();
    await s.page.waitFor('.outline-tabs', 8000, 'the bonus rounds');
  }
  function bonusState(t, day) { var st = t.store.get('outline:state:' + day); return st && st.bonus ? st.bonus : null; }
  function roundState(t, day, id) { var b = bonusState(t, day); return b && b.r ? b.r[id] : undefined; }
  function tabList(page) {
    return page.$$('.outline-tab').map(function (el) {
      var mark = el.querySelector('.outline-tab-mark');
      return { id: el.getAttribute('data-round'), label: el.querySelector('span').textContent, mark: mark ? mark.textContent : '',
        res: ['good', 'near', 'miss'].filter(function (k) { return el.classList.contains('outline-' + k); })[0] || null,
        current: el.getAttribute('aria-current') === 'true' };
    });
  }
  function tabOf(page, id) { return tabList(page).filter(function (x) { return x.id === id; })[0]; }
  async function openRound(page, id) {
    page.click('.outline-tab[data-round="' + id + '"]');
    await page.waitFor(function () { return page.$('.outline-round').getAttribute('data-round') === id && page.has('.outline-round .outline-q'); }, 8000, 'the ' + id + ' round');
  }
  function choiceEls(page) { return page.$$('.outline-round .outline-choice'); }
  function choiceIds(page) { return choiceEls(page).map(function (el) { return el.getAttribute('data-id'); }); }
  function choice(page, id) { return choiceEls(page).filter(function (el) { return el.getAttribute('data-id') === String(id); })[0]; }
  function pick(page, id) { choice(page, id).click(); }
  function marked(page, id) {
    var el = choice(page, id);
    return ['right', 'wrong', 'near', 'picked'].filter(function (k) { return el.classList.contains('outline-' + k); })[0] || '';
  }
  function bonusGuess(page, name) {
    page.fill('#outline-b-input', name);
    page.submit('.outline-b-form');
  }
  function rounded(page) { return page.text('.outline-round .outline-result'); }
  function sourced(page) { return page.text('.outline-round .outline-src'); }
  // Where a place is on the capital map, in page pixels.
  function mapPoint(page, lat, lon, unit) {
    var svg = page.$('svg.outline-map-live');
    var k = Number(/scale\(([0-9.eE+-]+),/.exec(svg.querySelector('g[transform]').getAttribute('transform'))[1]);
    var p = svg.createSVGPoint();
    p.x = lon / unit * k; p.y = -lat / unit;
    p = p.matrixTransform(svg.getScreenCTM());
    return { x: p.x, y: p.y };
  }
  function clickAt(page, sel, pt) {
    page.$(sel).dispatchEvent(new page.win.MouseEvent('click', { bubbles: true, cancelable: true, view: page.win, clientX: pt.x, clientY: pt.y }));
  }
  // Rows that can be typed without any doubt about which country is meant, and are not `row` or next to it.
  function strangers(b, row, n) {
    var out = b.rows.filter(function (r) { return r.code !== row.code && arr(row.borders).indexOf(r.code) === -1 && simple(r.name) && !hasWord(row.name, r.name); });
    if (out.length < n) throw new Error('not enough other countries');
    var step = Math.floor(out.length / n);
    return out.filter(function (_, i) { return i % step === 0; }).slice(0, n);
  }
  // Capital names that are not this country's.
  function otherCapitals(b, row, n) {
    var mine = arr(row.capital).concat(arr(row.capitalAlt)).map(fold), seen = {}, out = [];
    b.rows.forEach(function (r) {
      var name = arr(r.capital)[0];
      if (!name || !simple(name) || mine.indexOf(fold(name)) !== -1 || seen[fold(name)]) return;
      seen[fold(name)] = true;
      out.push(name);
    });
    var step = Math.floor(out.length / n);
    return out.filter(function (_, i) { return i % step === 0; }).slice(0, n);
  }
  function capitalShown(row) {
    return row.capital.join(', ') + (arr(row.capitalAlt).length ? ' (also ' + row.capitalAlt.join(', ') + ')' : '');
  }
  function pinnable(row, b) {
    var v = b.atlas.views[row.code], u = b.atlas.unit;
    return roundsFor(row).some(function (r) { return r[0] === 'capital'; }) && !!row.pin && typeof row.area === 'number' && row.area >= 1000 &&
      !!b.atlas.shapes[row.code] && !!v && Math.abs(row.pin.lon) < 170 &&
      v.main[0] <= row.pin.lon / u && row.pin.lon / u <= v.main[2] && v.main[1] <= row.pin.lat / u && row.pin.lat / u <= v.main[3];
  }

  /* ---------- when they appear ---------- */

  T.test('bonus: nothing until the day is over; then a tab for every round, after a loss too', async function (t) {
    var day = await bonusDay(t, hasAll, 'has every bonus round');
    var s = await start(t, day), page = s.page, b = await bonusData(t), row = b.byCode[s.target.code], list = wrongs(s, 6);
    t.ok(!page.has('.outline-bonus'), 'no bonus rounds at the start');
    for (var i = 0; i < 5; i++) guess(page, list[i].name);
    await page.sleep(300);
    t.ok(!page.has('.outline-bonus') && !page.has('.outline-bonus-host'), 'none with a guess to go');
    guess(page, list[5].name);
    await page.waitFor('.su-modal', CARD, 'the end card');
    page.closeModal();
    await page.waitFor('.outline-tabs', 8000, 'the bonus rounds');
    var done = t.store.get('outline:done:' + day);
    t.eq(page.text('.outline-bonus h2'), 'Bonus rounds');
    t.eq(page.text('.outline-bonus-score'), '9 optional rounds about ' + row.name);
    t.eq(tabList(page).map(function (x) { return [x.id, x.label]; }), BONUS);
    t.eq(tabList(page).filter(function (x) { return x.current; }).map(function (x) { return x.id; }), ['borders'], 'the first round is open');
    t.ok(tabList(page).every(function (x) { return !x.mark && !x.res; }), 'no round is marked yet');
    t.ok(page.has('#outline-b-input') && !page.has('#outline-input'), 'the only name box is the bonus round\'s');
    // Playing a round leaves the day's result alone.
    await openRound(page, 'currency');
    pick(page, row.currencies[0].code);
    t.eq(tabOf(page, 'currency').res, 'good');
    t.eq(t.store.get('outline:done:' + day), done, 'the recorded result is untouched');
    t.eq(saved(t, day), codes(list), 'the guesses are still saved');
    t.eq(t.store.get('outline:stats'), null);
    t.eq(page.errors, []);
  }, { timeout: 45000 });

  T.test('bonus: rounds the data cannot support are left out', async function (t) {
    var b = await bonusData(t), all = await answers(t);
    var fewest = BONUS.length;
    all.forEach(function (code) { if (b.byCode[code]) fewest = Math.min(fewest, roundsFor(b.byCode[code]).length); });
    t.ok(fewest >= 1, 'every answer has at least one round');
    var days = [
      await bonusDay(t, function (r) { return roundsFor(r).length === fewest; }, 'has the fewest rounds'),
      await bonusDay(t, function (r) { return arr(r.capital).length > 0 && roundsFor(r).every(function (x) { return x[0] !== 'capital'; }); }, 'is its own capital', true),
      await bonusDay(t, function (r) { return !arr(r.borders).length && roundsFor(r).length >= 5; }, 'is an island')
    ].filter(function (d, i, a) { return d !== null && a.indexOf(d) === i; });
    for (var i = 0; i < days.length; i++) {
      var s = await playedOut(t, days[i]), want = roundsFor(s.row);
      t.eq(tabList(s.page).map(function (x) { return x.label; }), want.map(function (r) { return r[1]; }), 'rounds offered for ' + s.row.name);
      t.eq(s.page.text('.outline-bonus-score'), want.length + (want.length === 1 ? ' optional round about ' : ' optional rounds about ') + s.row.name);
      t.eq(s.page.$('.outline-round').getAttribute('data-round'), want[0][0]);
      t.eq(s.page.errors, []);
    }
  }, { timeout: 60000 });

  /* ---------- borders ---------- */

  T.test('bonus borders: naming every neighbour, with the map and the list in step', async function (t) {
    var day = await bonusDay(t, function (r, b) {
      var v = b.atlas.views[r.code];
      return arr(r.borders).length >= 3 && arr(r.borders).length <= 6 && v && v.near && arr(v.pins).filter(function (p) { return p.length === 3; }).length === r.borders.length &&
        r.borders.every(function (c) { return simple(b.byCode[c].name); });
    }, 'has three to six neighbours on the map');
    var s = await playedOut(t, day), page = s.page, row = s.row, b = s.facts, n = row.borders.length, name = row.name;
    await page.waitFor('.outline-round svg.outline-map', 8000, 'the neighbour map');
    t.eq(page.text('.outline-q'), n + ' countries border ' + name + '. Name them.');
    t.eq(page.texts('.outline-pin text').map(Number).sort(function (x, y) { return x - y; }), row.borders.map(function (_, i) { return i + 1; }), 'one numbered pin per neighbour');
    t.eq(page.$$('.outline-map-nb').length, row.borders.filter(function (c) { return b.atlas.shapes[c]; }).length, 'every neighbour with an outline is drawn');
    t.eq(page.$$('.outline-map-home').length, 1);
    t.eq(page.texts('.outline-nb-row .outline-nb-name'), row.borders.map(function () { return '?'; }), 'no neighbour is named');
    t.ok(!page.has('.outline-nb-row[data-code]'), 'and none is in the markup');
    row.borders.forEach(function (c) {
      if (!hasWord(name, b.byCode[c].name)) t.ok(!hasWord(page.$('.outline-bonus').textContent, b.byCode[c].name), b.byCode[c].name + ' is not given away');
    });
    t.eq(page.text('.outline-lives'), '0 of ' + n + ' found · 3 misses left');

    bonusGuess(page, name);
    await page.waitToast(/itself/);
    t.eq(page.text('.outline-lives'), '0 of ' + n + ' found · 3 misses left', 'naming the country itself costs nothing');
    var far = strangers(b, row, 1)[0];
    bonusGuess(page, far.name.toLowerCase());
    await page.waitToast(new RegExp(far.name + ' does not border ' + name));
    t.eq(page.text('.outline-lives'), '0 of ' + n + ' found · 2 misses left');
    t.eq(page.text('.outline-wrongs'), 'Not neighbours: ' + far.name);
    bonusGuess(page, far.name);
    await page.waitToast(/Already guessed/);
    t.eq(page.text('.outline-lives'), '0 of ' + n + ' found · 2 misses left', 'a repeat costs nothing');

    var first = row.borders[0];
    bonusGuess(page, b.byCode[first].name.toUpperCase());
    var hitRow = page.$('.outline-nb-row[data-code="' + first + '"]');
    t.ok(hitRow && hitRow.classList.contains('outline-good'), 'the neighbour is filled in');
    t.eq(hitRow.querySelector('.outline-nb-name').textContent, b.byCode[first].name);
    t.eq(page.texts('.outline-pin.outline-map-hit text'), [hitRow.querySelector('.outline-nb-n').textContent], 'the pin with the same number lights up');
    t.eq(page.$$('.outline-map-nb.outline-map-hit').length, 1);
    t.eq(page.text('.outline-lives'), '1 of ' + n + ' found · 2 misses left');
    t.eq(roundState(t, day, 'borders'), { hits: [first], misses: [far.code] });
    t.ok(!tabOf(page, 'borders').res, 'the round is still open');

    row.borders.slice(1).forEach(function (c) { bonusGuess(page, b.byCode[c].name); });
    t.eq(rounded(page), 'Right. ' + n + ' of ' + n + ' found.');
    t.eq(sourced(page), 'Source: mledoze/countries (borders), Natural Earth (map)');
    t.eq([tabOf(page, 'borders').res, tabOf(page, 'borders').mark], ['good', '✓']);
    t.ok(!page.has('#outline-b-input') && !page.has('.outline-giveup'), 'nothing more to type');
    t.eq(page.$$('.outline-nb-row.outline-good').length, n);
    t.eq(page.texts('.outline-nb-row .outline-nb-name').slice().sort(), row.borders.map(function (c) { return b.byCode[c].name; }).sort());
    t.eq(roundState(t, day, 'borders').res, 'good');
    t.eq(page.text('.outline-bonus-score'), '1 of ' + roundsFor(row).length + ' right');
    t.eq(page.text('.outline-next'), 'Next: ' + roundsFor(row)[1][1]);
    page.click('.outline-next');
    t.eq(page.$('.outline-round').getAttribute('data-round'), roundsFor(row)[1][0]);
    t.eq(page.errors, []);
  }, { timeout: 45000 });

  T.test('bonus borders: three misses end the round, and "Show the rest" gives up', async function (t) {
    var day = await bonusDay(t, function (r, b) { return arr(r.borders).length >= 3 && r.borders.every(function (c) { return simple(b.byCode[c].name); }); }, 'has three neighbours');
    var s = await playedOut(t, day), page = s.page, row = s.row, b = s.facts, n = row.borders.length;
    await page.waitFor('#outline-b-input', 8000, 'the neighbour box');
    var wrong = strangers(b, row, 3);
    bonusGuess(page, b.byCode[row.borders[0]].name);
    bonusGuess(page, wrong[0].name);
    bonusGuess(page, wrong[1].name);
    t.eq(page.text('.outline-lives'), '1 of ' + n + ' found · 1 miss left');
    bonusGuess(page, wrong[2].name);
    var out = bordersOutcome(1, n);
    t.eq(rounded(page), (out === 'near' ? 'Close. ' : 'Not this time. ') + '1 of ' + n + ' found.');
    t.eq(tabOf(page, 'borders').res, out);
    t.eq(page.$$('.outline-nb-row.outline-good').length, 1);
    t.eq(page.$$('.outline-nb-row.outline-miss').length, n - 1, 'the ones not found are shown as missed');
    t.eq(page.texts('.outline-nb-row .outline-nb-name').slice().sort(), row.borders.map(function (c) { return b.byCode[c].name; }).sort(), 'every neighbour is named at the end');
    t.eq(page.text('.outline-wrongs'), 'Not neighbours: ' + wrong.map(function (c) { return c.name; }).join(', '));
    t.eq(roundState(t, day, 'borders'), { hits: [row.borders[0]], misses: codes(wrong), res: out });

    await replay(t, s);
    await page.waitFor('.outline-giveup', 8000, 'the give-up button');
    t.eq(page.text('.outline-giveup'), 'Show the rest');
    page.click('.outline-giveup');
    t.eq(rounded(page), 'Not this time. 0 of ' + n + ' found.');
    t.eq([tabOf(page, 'borders').res, tabOf(page, 'borders').mark], ['miss', '✗']);
    t.eq(page.errors, []);
  }, { timeout: 45000 });

  T.test('bonus borders: one neighbour is asked for in the singular, and a country off the map still plays', async function (t) {
    var one = await bonusDay(t, function (r, b) { return arr(r.borders).length === 1 && simple(b.byCode[r.borders[0]].name); }, 'has one neighbour');
    var s = await playedOut(t, one), page = s.page;
    await page.waitFor('#outline-b-input', 8000, 'the neighbour box');
    t.eq(page.text('.outline-q'), 'One country borders ' + s.row.name + '. Which?');
    bonusGuess(page, s.facts.byCode[s.row.borders[0]].name);
    t.eq(rounded(page), 'Right. 1 of 1 found.');

    var bare = await bonusDay(t, function (r, b) {
      var v = b.atlas.views[r.code];
      return arr(r.borders).length > 0 && !(b.atlas.shapes[r.code] && v && v.near) && simple(b.byCode[r.borders[0]].name);
    }, 'has neighbours but no map', true);
    if (bare === null) { t.log('every country with neighbours has a map'); return; }
    s = await playedOut(t, bare); page = s.page;
    await page.waitFor('#outline-b-input', 8000, 'the neighbour box');
    t.ok(!page.has('.outline-round svg.outline-map'), 'no map is drawn');
    t.eq(page.$$('.outline-nb-row').length, s.row.borders.length);
    bonusGuess(page, s.facts.byCode[s.row.borders[0]].name);
    t.eq(page.$$('.outline-nb-row.outline-good').length, 1);
    t.eq(page.errors, []);
  }, { timeout: 45000 });

  /* ---------- capital ---------- */

  T.test('bonus capital: named, then pinned on the map', async function (t) {
    var day = await bonusDay(t, pinnable, 'has a capital that can be pinned');
    var s = await playedOut(t, day), page = s.page, row = s.row, b = s.facts, unit = b.atlas.unit;
    await openRound(page, 'capital');
    t.eq(page.text('.outline-q'), 'What is the capital of ' + row.name + '?');
    t.eq(page.text('.outline-lives'), '3 guesses left');
    t.ok(!hasWord(page.$('.outline-round').textContent, row.capital[0]) || hasWord(row.name, row.capital[0]), 'the capital is not given away');
    var other = otherCapitals(b, row, 1)[0];
    bonusGuess(page, other);
    await page.waitToast(new RegExp(other + ' is not it'));
    t.eq(page.text('.outline-lives'), '2 guesses left');
    t.eq(page.texts('.outline-try span:first-child'), [other]);
    t.ok(page.$('.outline-try').classList.contains('outline-miss'));
    bonusGuess(page, other);
    await page.waitToast(/Already guessed/);
    t.eq(page.text('.outline-lives'), '2 guesses left');

    bonusGuess(page, fold(row.capital[0]));
    await page.waitFor('svg.outline-map-live', 8000, 'the map to pin');
    t.eq(page.text('.outline-capital'), capitalShown(row));
    t.ok(!page.has('#outline-b-input'), 'no more naming');
    t.eq(page.$$('.outline-try.outline-good').length, 1);
    t.ok(!tabOf(page, 'capital').res, 'the round waits for the pin');
    t.eq(roundState(t, day, 'capital').tries, [fold(other), fold(row.capital[0])], 'both guesses are saved');
    t.ok(page.$('.outline-confirm').disabled, 'nothing to confirm before a pin is placed');
    t.ok(!page.has('.outline-pin-mine') && !page.has('.outline-pin-true'), 'the map does not show where the capital is');

    clickAt(page, 'svg.outline-map-live', mapPoint(page, row.pin.lat, row.pin.lon, unit));
    t.eq(page.$$('.outline-pin-mine').length, 1);
    t.ok(!page.$('.outline-confirm').disabled);
    t.ok(!tabOf(page, 'capital').res, 'placing a pin is not final');
    page.click('.outline-confirm');
    var st = roundState(t, day, 'capital');
    t.ok(Math.abs(st.pin[0] - row.pin.lat) < 0.2 && Math.abs(st.pin[1] - row.pin.lon) < 0.2, 'the pin landed where it was put (' + st.pin + ')');
    t.ok(st.km <= 20 && st.close === true && st.res === 'good', 'a pin on the spot is right (' + st.km + ' km)');
    t.match(rounded(page), new RegExp('^Right\\. Your pin was [0-9,]+ km from '));
    t.includes(rounded(page), ' km from ' + row.pin.name + '.');
    t.eq(sourced(page), 'Source: mledoze/countries (capital), GeoNames (location), Natural Earth (map)');
    t.eq([page.$$('.outline-pin-mine').length, page.$$('.outline-pin-true').length, page.$$('.outline-pin-gap').length], [1, 1, 1]);
    t.ok(!page.has('svg.outline-map-live') && !page.has('.outline-confirm'), 'the map is no longer live');
    t.eq(tabOf(page, 'capital').res, 'good');

    // A pin in the far corner, after giving up on the name.
    await replay(t, s);
    await openRound(page, 'capital');
    page.click('.outline-giveup');
    await page.waitFor('svg.outline-map-live', 8000, 'the map to pin');
    t.eq(page.text('.outline-capital'), capitalShown(row), 'giving up shows the capital');
    var at = mapPoint(page, row.pin.lat, row.pin.lon, unit), box = page.$('svg.outline-map-live').getBoundingClientRect();
    var corner = [[box.left + 3, box.top + 3], [box.right - 3, box.top + 3], [box.left + 3, box.bottom - 3], [box.right - 3, box.bottom - 3]]
      .map(function (c) { return { x: c[0], y: c[1] }; })
      .sort(function (p, q) { return Math.hypot(q.x - at.x, q.y - at.y) - Math.hypot(p.x - at.x, p.y - at.y); })[0];
    clickAt(page, 'svg.outline-map-live', corner);
    page.click('.outline-confirm');
    st = roundState(t, day, 'capital');
    var km = greatCircleKm({ lat: st.pin[0], lon: st.pin[1] }, row.pin), view = b.atlas.views[row.code].main;
    var limit = Math.max(50, 0.15 * greatCircleKm({ lat: view[1] * unit, lon: view[0] * unit }, { lat: view[3] * unit, lon: view[2] * unit }));
    t.ok(Math.abs(st.km - km) <= 1, 'the distance is the great-circle distance (' + st.km + ' km, expected ' + Math.round(km) + ')');
    t.includes(rounded(page), 'Your pin was ' + commas(st.km) + ' km from ' + row.pin.name + '.');
    if (Math.abs(km - limit) > 2) {
      t.eq(st.close, km <= limit, 'close means within ' + Math.round(limit) + ' km here');
      t.eq(st.res, km <= limit ? 'near' : 'miss', 'unnamed, so the pin alone decides');
    }

    // Arrow keys place and move the pin; Enter confirms.
    await replay(t, s);
    await openRound(page, 'capital');
    bonusGuess(page, row.capital[0]);
    await page.waitFor('svg.outline-map-live', 8000, 'the map to pin');
    t.eq(page.$('svg.outline-map-live').getAttribute('tabindex'), '0', 'the map can be reached with the keyboard');
    page.key('ArrowRight', 'svg.outline-map-live');
    t.eq(page.$$('.outline-pin-mine').length, 1);
    var x0 = Number(page.$('.outline-pin-mine').getAttribute('cx'));
    page.key('ArrowLeft', 'svg.outline-map-live');
    page.key('ArrowLeft', 'svg.outline-map-live');
    t.ok(Number(page.$('.outline-pin-mine').getAttribute('cx')) < x0, 'the pin moves west');
    page.key('Enter', 'svg.outline-map-live');
    t.includes(['good', 'near'], roundState(t, day, 'capital').res, 'named, so at least close');

    // Skipping the map leaves the name to decide.
    await replay(t, s);
    await openRound(page, 'capital');
    page.click('.outline-giveup');
    await page.waitFor('svg.outline-map-live', 8000, 'the map to pin');
    page.clickText('Skip the map', '.outline-round');
    t.eq(rounded(page), 'Not this time. The capital is ' + row.capital[0] + '.');
    t.eq(sourced(page), 'Source: mledoze/countries (capital)');
    t.eq(tabOf(page, 'capital').res, 'miss');
    t.eq(page.errors, []);
  }, { timeout: 90000 });

  T.test('bonus capital: a small country is only named; three wrong names end it', async function (t) {
    var day = await bonusDay(t, function (r) {
      return roundsFor(r).some(function (x) { return x[0] === 'capital'; }) && typeof r.area === 'number' && r.area < 1000;
    }, 'is too small to pin a capital on');
    var s = await playedOut(t, day), page = s.page, row = s.row;
    await openRound(page, 'capital');
    bonusGuess(page, row.capital[0]);
    t.eq(rounded(page), 'Right. You named it.');
    t.ok(!page.has('.outline-round svg.outline-map'), 'no map for a country this small');
    t.eq(tabOf(page, 'capital').res, 'good');

    await replay(t, s);
    await openRound(page, 'capital');
    var wrong = otherCapitals(s.facts, row, 3);
    bonusGuess(page, wrong[0]);
    bonusGuess(page, wrong[1]);
    t.eq(page.text('.outline-lives'), '1 guess left');
    t.ok(!page.has('.outline-capital'), 'not revealed with a guess to go');
    bonusGuess(page, wrong[2]);
    t.eq(page.text('.outline-capital'), capitalShown(row));
    t.eq(rounded(page), 'Not this time. The capital is ' + row.capital[0] + '.');
    t.eq(page.texts('.outline-try span:first-child'), wrong);
    t.eq(tabOf(page, 'capital').res, 'miss');
    t.eq(page.errors, []);
  }, { timeout: 45000 });

  /* ---------- flag ---------- */

  T.test('bonus flag: eight flags, no look-alikes, three picks', async function (t) {
    var day = await bonusDay(t, function (r) { return r.flag === true && arr(r.flagTwins).length > 0; }, 'has a flag with a look-alike');
    var s = await playedOut(t, day), page = s.page, row = s.row, b = s.facts;
    await openRound(page, 'flag');
    t.eq(page.text('.outline-q'), 'Which flag is ' + row.name + '’s?');
    var ids = choiceIds(page);
    t.eq(ids.length, 8);
    t.eq(ids.filter(function (c, i) { return ids.indexOf(c) === i; }).length, 8, 'eight different flags');
    t.includes(ids, row.code);
    ids.forEach(function (x, i) {
      t.ok(b.byCode[x].flag === true, x + ' has a flag of its own');
      ids.slice(i + 1).forEach(function (y) { t.ok(!isTwin(b.byCode[x], b.byCode[y]), 'the flags of ' + x + ' and ' + y + ' are not look-alikes'); });
    });
    await page.waitFor(function () { return page.$$('.outline-flag').every(function (img) { return img.complete && img.naturalWidth > 0; }); }, 8000, 'the flag pictures');
    t.eq(page.$$('.outline-flag').map(function (img) { return img.getAttribute('alt'); }), ids.map(function () { return ''; }));
    t.eq(choiceEls(page).map(function (el) { return el.getAttribute('aria-label'); }), ids.map(function (_, i) { return 'Flag ' + (i + 1); }), 'no flag is labelled with its country');
    t.ok(!page.has('.outline-flag-name'));
    t.eq(page.text('.outline-lives'), '3 picks left');

    var wrong = ids.filter(function (c) { return c !== row.code; });
    pick(page, wrong[0]);
    t.eq(marked(page, wrong[0]), 'wrong');
    t.ok(choice(page, wrong[0]).disabled);
    t.eq(page.texts('.outline-flag-name'), [b.byCode[wrong[0]].name], 'a wrong pick is named');
    t.eq(choice(page, wrong[0]).getAttribute('aria-label'), 'Flag of ' + b.byCode[wrong[0]].name);
    t.eq(marked(page, row.code), '', 'the right one is not shown yet');
    t.eq(page.text('.outline-lives'), '2 picks left');
    await page.reload();
    await page.waitFor('.outline-round .outline-choice', 8000, 'the flag round');
    t.eq(page.$('.outline-round').getAttribute('data-round'), 'flag', 'the round that was open is open again');
    t.eq(choiceIds(page), ids, 'the same flags in the same places');
    t.eq(marked(page, wrong[0]), 'wrong');
    pick(page, row.code);
    t.eq(rounded(page), 'Close. Found on pick 2.');
    t.eq(sourced(page), 'Source: Flagpedia');
    t.eq(marked(page, row.code), 'right');
    t.eq(page.texts('.outline-flag-name'), ids.map(function (c) { return b.byCode[c].name; }), 'every flag is named at the end');
    t.ok(choiceEls(page).every(function (el) { return el.disabled; }));
    t.eq(roundState(t, day, 'flag'), { picks: [wrong[0], row.code], res: 'near' });
    t.eq([tabOf(page, 'flag').res, tabOf(page, 'flag').mark], ['near', '≈']);

    await replay(t, s);
    await openRound(page, 'flag');
    t.eq(choiceIds(page), ids);
    pick(page, row.code);
    t.eq(rounded(page), 'Right. Found on pick 1.');
    t.eq(tabOf(page, 'flag').res, 'good');

    await replay(t, s);
    await openRound(page, 'flag');
    pick(page, wrong[0]); pick(page, wrong[1]);
    t.eq(page.text('.outline-lives'), '1 pick left');
    pick(page, wrong[2]);
    t.eq(rounded(page), 'Not this time. It is the one marked.');
    t.eq(marked(page, row.code), 'right');
    t.eq(wrong.slice(0, 3).map(function (c) { return marked(page, c); }), ['wrong', 'wrong', 'wrong']);
    t.eq(tabOf(page, 'flag').res, 'miss');
    t.eq(page.errors, []);
  }, { timeout: 60000 });

  /* ---------- languages ---------- */

  T.test('bonus languages: pick the official ones, then check', async function (t) {
    var day = await bonusDay(t, function (r) { return arr(r.languages).length >= 4; }, 'has four official languages');
    var s = await playedOut(t, day), page = s.page, row = s.row, want = 3;
    await openRound(page, 'languages');
    t.eq(page.text('.outline-q'), 'Which 3 of these are official languages of ' + row.name + '?');
    var ids = choiceIds(page), ask = row.languages.slice(0, 3);
    t.eq(ids.length, 8);
    t.eq(ids.filter(function (c, i) { return ids.indexOf(c) === i; }).length, 8);
    ask.forEach(function (n) { t.includes(ids, n); });
    var wrong = ids.filter(function (n) { return ask.indexOf(n) === -1; });
    wrong.forEach(function (n) { t.ok(row.languages.indexOf(n) === -1, n + ' is not one of the country\'s languages'); });
    t.ok(page.$('.outline-check').disabled, 'nothing to check yet');

    pick(page, wrong[0]); pick(page, ask[0]);
    t.ok(page.$('.outline-check').disabled, 'two picked: one more to go');
    pick(page, ask[1]);
    t.ok(!page.$('.outline-check').disabled);
    t.eq(ids.filter(function (n) { return choice(page, n).getAttribute('aria-pressed') === 'true'; }).sort(), [wrong[0], ask[0], ask[1]].sort());
    pick(page, ask[2]);
    await page.waitToast(/Pick 3 only/);
    t.eq(choice(page, ask[2]).getAttribute('aria-pressed'), 'false', 'a fourth pick is refused');
    pick(page, wrong[0]);
    t.eq(marked(page, wrong[0]), '', 'a pick can be taken back');
    t.ok(page.$('.outline-check').disabled);
    pick(page, ask[2]);
    t.ok(!tabOf(page, 'languages').res, 'nothing is decided until Check');
    page.click('.outline-check');
    t.eq(rounded(page), 'Right. 3 of 3 right. ' + row.name + ' has ' + row.languages.length + ' in all: ' + row.languages.join(', ') + '.');
    t.eq(sourced(page), 'Source: mledoze/countries (official languages)');
    t.eq(ask.map(function (n) { return marked(page, n); }), ['right', 'right', 'right']);
    t.eq(tabOf(page, 'languages').res, 'good');

    await replay(t, s);
    await openRound(page, 'languages');
    pick(page, wrong[0]); pick(page, wrong[1]); pick(page, ask[0]);
    page.click('.outline-check');
    t.match(rounded(page), /^Close\. 1 of 3 right\./);
    t.eq([marked(page, wrong[0]), marked(page, wrong[1]), marked(page, ask[0]), marked(page, ask[1])], ['wrong', 'wrong', 'right', 'right'], 'wrong picks and all the right answers are shown');
    t.eq(tabOf(page, 'languages').res, 'near');

    await replay(t, s);
    await openRound(page, 'languages');
    pick(page, wrong[0]); pick(page, wrong[1]); pick(page, wrong[2]);
    page.click('.outline-check');
    t.match(rounded(page), /^Not this time\. 0 of 3 right\./);
    t.eq(tabOf(page, 'languages').res, 'miss');
    t.eq(page.errors, []);
  }, { timeout: 60000 });

  T.test('bonus languages: with one official language there are two tries', async function (t) {
    var day = await bonusDay(t, function (r) { return arr(r.languages).length === 1; }, 'has one official language');
    var s = await playedOut(t, day), page = s.page, row = s.row, lang = row.languages[0];
    await openRound(page, 'languages');
    t.eq(page.text('.outline-q'), 'Which of these is an official language of ' + row.name + '?');
    t.ok(!page.has('.outline-check'), 'no Check button for a single pick');
    var ids = choiceIds(page), wrong = ids.filter(function (n) { return n !== lang; });
    t.includes(ids, lang);
    t.ok(ids.length >= 4 && ids.length <= 8, ids.length + ' options');
    pick(page, wrong[0]);
    t.eq(marked(page, wrong[0]), 'wrong');
    t.ok(choice(page, wrong[0]).disabled && !tabOf(page, 'languages').res, 'one more try');
    pick(page, lang);
    t.eq(rounded(page), 'Close. It is ' + lang + '.');
    t.eq(tabOf(page, 'languages').res, 'near');
    await replay(t, s);
    await openRound(page, 'languages');
    pick(page, lang);
    t.eq(rounded(page), 'Right. It is ' + lang + '.');
    await replay(t, s);
    await openRound(page, 'languages');
    pick(page, wrong[0]); pick(page, wrong[1]);
    t.eq(rounded(page), 'Not this time. It is ' + lang + '.');
    t.eq(marked(page, lang), 'right');
    t.eq(page.errors, []);
  }, { timeout: 45000 });

  /* ---------- one-pick rounds ---------- */

  T.test('bonus currency and biggest city: one pick each', async function (t) {
    var day = await bonusDay(t, function (r) { return arr(r.currencies).length > 0 && arr(r.cities).length >= 3; }, 'has a currency and cities');
    var s = await playedOut(t, day), page = s.page, row = s.row, b = s.facts, mine = row.currencies[0];
    await openRound(page, 'currency');
    t.eq(page.text('.outline-q'), 'Which currency does ' + row.name + ' use?');
    var ids = choiceIds(page);
    t.eq(ids.length, 4);
    t.includes(ids, mine.code);
    ids.filter(function (c) { return c !== mine.code; }).forEach(function (c) {
      t.ok(row.currencies.every(function (m) { return m.code !== c; }), c + ' is not one of the country\'s currencies');
    });
    var names = page.texts('.outline-round .outline-choice');
    t.eq(names.filter(function (n, i) { return names.indexOf(n) === i; }).length, 4, 'four different names');
    var also = row.currencies.slice(1).map(function (c) { return c.name; });
    var fact = mine.name + ' (' + mine.code + ').' + (also.length ? ' Also used: ' + also.join(', ') + '.' : '');
    var other = ids.filter(function (c) { return c !== mine.code; })[0];
    pick(page, other);
    t.eq(rounded(page), 'Not this time. ' + fact);
    t.eq(sourced(page), 'Source: mledoze/countries (currencies)');
    t.eq([marked(page, other), marked(page, mine.code)], ['wrong', 'right']);
    t.ok(choiceEls(page).every(function (el) { return el.disabled; }), 'one pick only');
    t.eq(roundState(t, day, 'currency'), { pick: other, res: 'miss' });

    await openRound(page, 'cities');
    t.eq(page.text('.outline-q'), 'Which of these is the most populous city in ' + row.name + '?');
    var top = row.cities.slice().sort(function (x, y) { return y[1] - x[1]; })[0];
    t.eq(choiceIds(page).slice().sort(), row.cities.map(function (c) { return c[0]; }).sort());
    t.ok(!page.has('.outline-round .outline-sub'), 'populations are hidden until the pick');
    pick(page, top[0]);
    t.eq(rounded(page), 'Right. ' + top[0] + ', with ' + commas(top[1]) + ' people.');
    t.eq(sourced(page), 'Source: GeoNames (city populations)');
    t.eq(page.texts('.outline-round .outline-sub').slice().sort(), row.cities.map(function (c) { return commas(c[1]); }).sort(), 'every city\'s population is shown afterwards');
    t.eq(marked(page, top[0]), 'right');
    t.eq(tabOf(page, 'cities').res, 'good');

    await replay(t, s);
    await openRound(page, 'currency');
    t.eq(choiceIds(page), ids, 'the same options in the same order');
    pick(page, mine.code);
    t.eq(rounded(page), 'Right. ' + fact);
    await openRound(page, 'cities');
    var small = row.cities.filter(function (c) { return c[0] !== top[0]; })[0];
    pick(page, small[0]);
    t.match(rounded(page), /^Not this time\. /);
    t.eq([marked(page, small[0]), marked(page, top[0])], ['wrong', 'right']);
    t.eq(page.errors, []);
  }, { timeout: 45000 });

  T.test('bonus population, GDP and area: the right band, the one next to it, and a far one', async function (t) {
    var day = await bonusDay(t, function (r) {
      return r.population && r.gdp && Number.isInteger(r.area) && ['population', 'gdp', 'area'].every(function (id) {
        var at = band(id === 'area' ? r.area : r[id].value, BANDS[id]);
        return at >= 1 && at <= 6;            // room for a neighbouring band on either side
      });
    }, 'has population, GDP and area in the middle bands');
    var s = await playedOut(t, day), page = s.page, row = s.row;
    var labels = { population: 'How many people live in ' + row.name + '?', gdp: 'What is ' + row.name + '’s GDP per person, in US dollars a year?', area: 'How big is ' + row.name + '?' };
    var value = { population: row.population.value, gdp: row.gdp.value, area: row.area };
    var fact = { population: commas(value.population) + ' people.', gdp: '$' + commas(value.gdp) + ' per person.', area: commas(value.area) + ' km².' };
    var src = { population: 'Source: World Bank, ' + row.population.year, gdp: 'Source: World Bank, ' + row.gdp.year, area: 'Source: mledoze/countries (land area)' };
    var ids = ['population', 'gdp', 'area'];
    // Each round is played three ways, one way per visit: exact, one band out, two or more bands out.
    var plans = [
      { population: 0, gdp: 1, area: 3 },
      { population: -1, gdp: -2, area: 0 },
      { population: 2, gdp: 0, area: -1 }
    ];
    for (var v = 0; v < plans.length; v++) {
      if (v) await replay(t, s);
      for (var i = 0; i < ids.length; i++) {
        var id = ids[i], right = band(value[id], BANDS[id]), off = plans[v][id];
        var mine = right + off;
        if (mine < 0 || mine > 7) mine = right - off;
        await openRound(page, id);
        t.eq(page.text('.outline-q'), labels[id]);
        t.eq(choiceIds(page), ['0', '1', '2', '3', '4', '5', '6', '7'], 'eight bands, smallest first');
        t.ok(choiceEls(page).every(function (el) { return !/outline-(right|wrong|near)/.test(el.className); }), 'no band is marked before the pick');
        pick(page, mine);
        var out = mine === right ? 'good' : Math.abs(mine - right) === 1 ? 'near' : 'miss';
        t.eq(rounded(page), { good: 'Right. ', near: 'Close. ', miss: 'Not this time. ' }[out] + fact[id], id + ', ' + off + ' bands out');
        t.eq(sourced(page), src[id]);
        t.eq(marked(page, right), 'right');
        if (out !== 'good') t.eq(marked(page, mine), out === 'near' ? 'near' : 'wrong');
        t.ok(choiceEls(page).every(function (el) { return el.disabled; }));
        t.eq(roundState(t, day, id), { pick: mine, res: out });
        t.eq(tabOf(page, id).res, out);
      }
    }
    t.eq(page.errors, []);
  }, { timeout: 60000 });

  /* ---------- coming back, sharing ---------- */

  T.test('bonus: progress survives a reload, finished rounds stay finished, and the share text gains a line', async function (t) {
    var day = await bonusDay(t, function (r, b) { return hasAll(r) && r.borders.length >= 2 && simple(b.byCode[r.borders[0]].name); }, 'has every bonus round');
    var s = await playedOut(t, day), page = s.page, row = s.row, b = s.facts;
    var plain = 'Outline #' + s.number + ' 1/6\n🟩\n🎯';
    page.clickText('Share', '.outline-done');
    t.eq(page.shared, [plain], 'no bonus line before a bonus round is finished');
    var done = t.store.get('outline:done:' + day);

    await openRound(page, 'flag');
    pick(page, row.code);
    await openRound(page, 'currency');
    pick(page, choiceIds(page).filter(function (c) { return c !== row.currencies[0].code; })[0]);
    await openRound(page, 'borders');
    await page.waitFor('#outline-b-input', 8000, 'the neighbour box');
    bonusGuess(page, b.byCode[row.borders[0]].name);
    t.eq(page.text('.outline-lives'), '1 of ' + row.borders.length + ' found · 3 misses left');

    await page.reload();
    await page.waitFor('.outline-nb-row', 8000, 'the bonus rounds');
    t.eq(page.$('.outline-round').getAttribute('data-round'), 'borders', 'the round in progress is open');
    t.eq(page.texts('.outline-nb-row[data-code] .outline-nb-name'), [b.byCode[row.borders[0]].name], 'the neighbour found is still there');
    t.eq(page.text('.outline-lives'), '1 of ' + row.borders.length + ' found · 3 misses left');
    t.eq(tabList(page).filter(function (x) { return x.res; }).map(function (x) { return [x.id, x.res, x.mark]; }), [['flag', 'good', '✓'], ['currency', 'miss', '✗']]);
    t.eq(page.text('.outline-bonus-score'), '1 of 9 right');
    await openRound(page, 'flag');
    t.ok(choiceEls(page).every(function (el) { return el.disabled; }), 'a finished round cannot be played again');
    t.eq(rounded(page), 'Right. Found on pick 1.');
    t.eq(page.text('.outline-next'), 'Next: Borders', 'the way onward is the first round not yet finished');
    await page.sleep(1300);
    t.ok(!page.modal(), 'the end card stays shut');

    page.clickText('Share', '.outline-done');
    t.eq(page.shared.slice(1), [plain + '\nBonus 🟩⬛'], 'one square per finished round, in round order');
    page.clickText('Results', '.outline-done');
    page.clickText('Share', '.su-modal');
    t.eq(page.shared.slice(2), [plain + '\nBonus 🟩⬛'], 'the end card shares the same text');
    t.ok(!hasWord(page.shared[2], row.name));
    t.eq(t.store.get('outline:done:' + day), done, 'the day\'s result is as it was');
    t.eq(saved(t, day), [row.code]);
    t.eq(page.errors, []);
  }, { timeout: 45000 });

  T.test('bonus: giving up on every round still ends with a summary and a share button', async function (t) {
    var day = await bonusDay(t, function (r, b) { return hasAll(r) && pinnable(r, b); }, 'has every bonus round');
    var s = await playedOut(t, day), page = s.page, list = roundsFor(s.row);
    for (var i = 0; i < list.length; i++) {
      t.eq(page.$('.outline-round').getAttribute('data-round'), list[i][0]);
      for (var presses = 0; presses < 3; presses++) {
        await page.waitFor('.outline-round .outline-giveup, .outline-round .outline-after', 8000, 'the ' + list[i][0] + ' round');
        if (page.has('.outline-round .outline-after')) break;
        page.click('.outline-round .outline-giveup');
      }
      t.match(rounded(page), /^Not this time\. /, list[i][1]);
      t.eq(tabOf(page, list[i][0]).res, 'miss');
      if (i < list.length - 1) {
        t.eq(page.text('.outline-next'), 'Next: ' + list[i + 1][1]);
        t.ok(!page.has('.outline-allplayed'));
        page.click('.outline-next');
      }
    }
    t.ok(!page.has('.outline-next'), 'nowhere further to go');
    t.eq(page.text('.outline-allplayed'), 'All rounds played: 0 of 9 right.');
    t.eq(page.text('.outline-bonus-score'), '0 of 9 right');
    page.click('.outline-bonus-share');
    await page.waitToast(/Copied/);
    t.eq(page.shared, ['Outline #' + s.number + ' 1/6\n🟩\n🎯\nBonus ' + list.map(function () { return BONUS_SQUARE.miss; }).join('')]);
    t.eq(page.errors, []);
  }, { timeout: 45000 });

  T.test('bonus: broken saved data is tidied up, never trusted', async function (t) {
    var day = await bonusDay(t, hasAll, 'has every bonus round');
    var s = await playedOut(t, day), page = s.page, row = s.row, b = s.facts;
    var stranger = strangers(b, row, 1)[0];
    var junk = ['x', 7, [], { cur: 'nope', r: 'x' }, { cur: 7, r: { flag: [], borders: null, gdp: 'x' } }, {
      cur: 'borders',
      r: {
        borders: { hits: ['zz', row.borders[0], row.borders[0], row.code, stranger.code], misses: [row.borders[0], 'zz', row.code, stranger.code, stranger.code], res: 7 },
        capital: { tries: [1, 'zz zz', null], pin: 'x', km: 'far' },
        flag: { picks: 'td' },
        languages: { picks: ['Klingon', 4] },
        population: { pick: 99 },
        area: { pick: '3', res: 'won' },
        cities: { pick: 'Atlantis' },
        bogus: { res: 'good' }
      }
    }];
    for (var i = 0; i < junk.length; i++) {
      t.store.set('outline:state:' + day, { guesses: [row.code], bonus: junk[i] });
      await page.reload();
      await page.waitFor('.outline-tabs', 8000, 'the bonus rounds, with saved bonus data ' + JSON.stringify(junk[i]));
      t.eq(tabList(page).map(function (x) { return x.id; }), BONUS.map(function (r) { return r[0]; }));
      t.ok(tabList(page).every(function (x) { return !x.res; }), 'no round counts as finished');
      t.eq(page.errors, []);
    }
    // The last one: what could be true is kept, the rest is dropped.
    await page.waitFor('.outline-nb-row', 8000, 'the neighbours');
    t.eq(page.$$('.outline-nb-row[data-code]').map(function (el) { return el.getAttribute('data-code'); }), [row.borders[0]], 'only a real neighbour counts as found');
    t.eq(page.text('.outline-lives'), '1 of ' + row.borders.length + ' found · 2 misses left', 'only a real non-neighbour counts as a miss');
    for (var k = 1; k < BONUS.length; k++) {
      await openRound(page, BONUS[k][0]);
      t.ok(!page.has('.outline-round .outline-after'), BONUS[k][1] + ' is open to play');
      t.ok(!page.has('.outline-round .outline-right, .outline-round .outline-wrong, .outline-round .outline-picked'), BONUS[k][1] + ' shows no answer');
    }
    t.eq(page.errors, []);
    // A result saved for the day is not made up from bonus data.
    t.eq(t.store.get('outline:done:' + day).score, '1/6');
  }, { timeout: 60000 });

  /* ---------- layout ---------- */

  T.test('bonus: every round fits a phone screen, before and after it is played', async function (t) {
    var stage = document.getElementById('stage'), w = stage.style.width, h = stage.style.height;
    var day = await bonusDay(t, function (r, b) {
      return hasAll(r) && pinnable(r, b) && r.borders.length >= 4;
    }, 'has every bonus round');
    try {
      for (var width = 320; width <= 390; width += 70) {
        t.viewport(width, 700);
        t.store.del('outline:state:' + day);
        t.store.del('outline:done:' + day);
        var s = await playedOut(t, day), page = s.page, list = roundsFor(s.row);
        var fits = function (when) {
          noSidewaysScroll(t, page, when + ', ' + width + ' px wide');
          page.$$('.outline-bonus, .outline-tab, .outline-q, .outline-choice, svg.outline-map, .outline-b-form, #outline-b-input, .outline-nb-row, .outline-try, .outline-bonus .su-btn, .outline-result, .outline-src').forEach(function (el) {
            var r = el.getBoundingClientRect();
            t.ok(r.left >= 0 && r.right <= page.doc.documentElement.clientWidth + 0.5, when + ': ' + (el.getAttribute('class') || el.tagName) + ' stays on screen at ' + width + ' px');
          });
        };
        for (var i = 0; i < list.length; i++) {
          await openRound(page, list[i][0]);
          await page.waitFor('.outline-round .outline-giveup', 8000, 'the ' + list[i][0] + ' round');
          fits(list[i][1] + ' round');
          if (list[i][0] === 'flag') {
            t.ok(page.$$('.outline-flag').every(function (img) { return img.getBoundingClientRect().width >= 40; }), 'flags are big enough to tell apart');
          }
          if (list[i][0] === 'borders') {
            page.fill('#outline-b-input', 'a');
            t.ok(page.$$('#outline-b-list .outline-opt').length > 5, 'a long list of suggestions is open');
            fits('with the suggestions open');
            page.fill('#outline-b-input', '');
          }
          for (var presses = 0; presses < 3 && !page.has('.outline-round .outline-after'); presses++) {
            page.click('.outline-round .outline-giveup');
            await page.waitFor('.outline-round .outline-giveup, .outline-round .outline-after', 8000, 'the ' + list[i][0] + ' round');
            if (list[i][0] === 'capital' && presses === 0) fits('Capital round with the map to pin');
          }
          fits(list[i][1] + ' round, finished');
        }
        fits('with every round played');
        t.eq(page.errors, []);
      }
    } finally {
      stage.style.width = w; stage.style.height = h;
    }
  }, { timeout: 90000 });

  /* ---------- the rules on their own, for every country ---------- */

  T.test('bonus: scoring rules, and fair options for every day\'s country', async function (t) {
    var s = await start(t), W = s.page.win, pure = W.OutlineBonus.pure, b = await bonusData(t), all = await answers(t);
    t.eq(W.OutlineBonus.ROUNDS.map(function (r) { return [r.id, r.label]; }), BONUS);
    Object.keys(BANDS).forEach(function (id) {
      var def = W.OutlineBonus.BUCKETS[id];
      t.eq(def.edges, BANDS[id], id + ' bands');
      t.eq(def.labels.length, BANDS[id].length + 1, 'a label for every band of ' + id);
      BANDS[id].forEach(function (edge, i) {
        t.eq([pure.bucketOf(edge - 1, def.edges), pure.bucketOf(edge, def.edges)], [i, i + 1], 'a value on the line belongs to the band above (' + id + ' ' + edge + ')');
      });
    });
    t.eq([[3, 3], [2, 3], [2, 4], [1, 3], [0, 3], [1, 1], [0, 1], [1, 2]].map(function (x) { return pure.bordersResult(x[0], x[1]); }),
      ['good', 'near', 'near', 'miss', 'miss', 'good', 'miss', 'near'], 'borders: all, at least half, fewer');
    t.eq([[true, false, false], [false, false, false], [true, true, true], [true, true, false], [false, true, true], [false, true, false]]
      .map(function (x) { return pure.capitalResult(x[0], x[1], x[2]); }), ['good', 'miss', 'good', 'near', 'near', 'miss'], 'capital: name and pin');
    var isA = function (x) { return x === 'a'; };
    t.eq([pure.pickResult(['a'], isA), pure.pickResult(['b', 'a'], isA), pure.pickResult(['b', 'c', 'a'], isA), pure.pickResult(['b', 'c'], isA), pure.pickResult([], isA)],
      ['good', 'near', 'near', 'miss', 'miss'], 'picks: first, later, never');
    t.eq(pure.shareLine({ r: { cities: { res: 'near' }, borders: { res: 'good' }, flag: { picks: ['x'] }, gdp: { res: 'miss' }, area: { res: 'nope' } } }), 'Bonus 🟩⬛🟨', 'the share line follows round order and skips unfinished rounds');
    t.eq([pure.shareLine({ r: {} }), pure.shareLine(null), pure.shareLine({ r: { flag: { picks: ['x'] } } })], ['', '', ''], 'no line without a finished round');
    // Pins that start on top of each other end up apart, and on the map.
    var frame = { x: 0, y: 0, w: 100, h: 60 }, gap = 6;
    var pins = pure.spreadPins([[50, 30], [50, 30], [51, 30], [50, 31], [99, 1], [99, 2], [10, 10]].map(function (p) { return { x: p[0], y: p[1] }; }), gap, frame, 3);
    pins.forEach(function (p, i) {
      t.ok(p.x >= 3 && p.x <= 97 && p.y >= 3 && p.y <= 57, 'pin ' + i + ' is inside the map');
      pins.slice(i + 1).forEach(function (q) { t.ok(Math.hypot(p.x - q.x, p.y - q.y) >= gap * 0.8, 'pins ' + i + ' and the next ones do not overlap'); });
    });
    t.eq([pins[6].x, pins[6].y], [10, 10], 'a pin with room around it stays where it is');

    // Every day's country gets options that are answerable and fair.
    var roundIndex = function (id) { return BONUS.map(function (r) { return r[0]; }).indexOf(id); };
    all.forEach(function (code, day) {
      var row = b.byCode[code];
      if (!row) return;
      var can = roundsFor(row).map(function (r) { return r[0]; });
      t.eq(BONUS.map(function (r) { return r[0]; }).filter(function (id) { return pure.available(id, row, fold); }), can, 'rounds offered for ' + row.name);
      if (can.indexOf('flag') !== -1) {
        var flags = pure.flagOptions(row, b.rows, b.byCode, W.Sunup.rng(day * 100 + roundIndex('flag')));
        t.ok(flags.length === 8 && flags.indexOf(code) !== -1 && flags.every(function (c, i) { return flags.indexOf(c) === i && b.byCode[c].flag === true; }), row.name + ': eight different flags, its own among them');
        flags.forEach(function (x, i) { flags.slice(i + 1).forEach(function (y) { t.ok(!isTwin(b.byCode[x], b.byCode[y]), row.name + ': ' + x + ' and ' + y + ' are not shown together'); }); });
      }
      if (can.indexOf('languages') !== -1) {
        var q = pure.languageOptions(row, b.rows, b.byCode, W.Sunup.rng(day * 100 + roundIndex('languages')));
        t.eq(q.ask, row.languages.slice(0, 3), row.name + ': asks for its first three languages at most');
        t.ok(q.options.length === 8 && q.options.every(function (n, i) { return q.options.indexOf(n) === i; }), row.name + ': eight different languages');
        t.ok(q.options.every(function (n) { return q.ask.indexOf(n) !== -1 || row.languages.indexOf(n) === -1; }), row.name + ': no wrong option is one of its languages');
      }
      if (can.indexOf('currency') !== -1) {
        var cur = pure.currencyOptions(row, b.rows, b.byCode, W.Sunup.rng(day * 100 + roundIndex('currency')));
        t.ok(cur.length === 4 && cur.filter(function (c) { return c.code === row.currencies[0].code; }).length === 1, row.name + ': four currencies, its own once');
        t.ok(cur.every(function (c, i) { return cur.every(function (d, j) { return i === j || (c.code !== d.code && c.name !== d.name); }); }), row.name + ': four different currencies');
        t.ok(cur.every(function (c) { return c.code === row.currencies[0].code || row.currencies.every(function (m) { return m.code !== c.code && m.name !== c.name; }); }), row.name + ': no wrong option is one of its currencies');
      }
    });
  }, { timeout: 45000 });

  /* ---------- the facts ---------- */

  T.test('bonus data: every day\'s country has sourced facts, a flag file and a sound map', async function (t) {
    var d = await data(t), b = await bonusData(t), all = await answers(t), unit = b.atlas.unit;
    ['countries', 'population', 'gdp', 'cities', 'flags', 'maps'].forEach(function (k) {
      t.ok(typeof b.sources[k] === 'string' && b.sources[k].length > 5, 'the facts file names its source for ' + k);
    });
    t.eq(all.filter(function (code) { return !b.byCode[code]; }), [], 'every answer has a row of facts');
    all.forEach(function (code) { t.eq(b.byCode[code].name, d.byCode[code].name, 'the facts use the game\'s name for ' + code); });
    var seen = {}, thisYear = new Date().getUTCFullYear();
    b.rows.forEach(function (r) {
      var who = r.name + ' (' + r.code + ')';
      t.ok(/^[a-z]{2}$/.test(r.code) && !seen[r.code], who + ': a unique two-letter code');
      seen[r.code] = true;
      arr(r.borders).forEach(function (c) {
        t.ok(b.byCode[c] && c !== r.code, who + ': neighbour ' + c + ' is a listed country');
        t.includes(arr(b.byCode[c].borders), r.code, who + ' and ' + c + ' agree that they share a border');
      });
      t.eq(arr(r.borders).slice().sort(), arr(r.borders), who + ': neighbours are in order');
      arr(r.capital).concat(arr(r.languages)).forEach(function (n) { t.ok(typeof n === 'string' && n.trim() === n && n.length > 0, who + ': a clean name (' + n + ')'); });
      t.eq(arr(r.languages).filter(function (n, i) { return r.languages.indexOf(n) !== i; }), [], who + ': no language twice');
      arr(r.currencies).forEach(function (c) { t.ok(/^[A-Z]{3}$/.test(c.code) && typeof c.name === 'string' && c.name.length > 2, who + ': currency ' + c.code); });
      if (r.pin) t.ok(typeof r.pin.name === 'string' && Math.abs(r.pin.lat) <= 90 && Math.abs(r.pin.lon) <= 180, who + ': the capital has coordinates');
      if (r.area !== undefined) t.ok(typeof r.area === 'number' && r.area > 0, who + ': area');
      ['population', 'gdp'].forEach(function (k) {
        if (r[k] === undefined) return;
        t.ok(Number.isInteger(r[k].value) && r[k].value > 0, who + ': ' + k + ' is a whole positive number');
        t.ok(Number.isInteger(r[k].year) && r[k].year >= thisYear - 8 && r[k].year <= thisYear, who + ': ' + k + ' is dated, and recent (' + r[k].year + ')');
      });
      if (r.cities) {
        t.ok(r.cities.length >= 3 && r.cities.length <= 4, who + ': three or four cities');
        r.cities.forEach(function (c, i) {
          t.ok(typeof c[0] === 'string' && Number.isInteger(c[1]) && c[1] > 0, who + ': city ' + c[0]);
          if (i === 1) t.ok(c[1] < r.cities[0][1], who + ': ' + r.cities[0][0] + ' is strictly larger than ' + c[0] + ', so there is one right answer');
          if (i > 1) t.ok(c[1] <= r.cities[i - 1][1], who + ': cities are listed largest first');
        });
        t.eq(r.cities.map(function (c) { return c[0]; }).filter(function (n, i, a) { return a.indexOf(n) !== i; }), [], who + ': no city twice');
      }
      arr(r.flagTwins).forEach(function (c) {
        t.ok(r.flag === true && b.byCode[c] && b.byCode[c].flag === true, who + ': look-alike ' + c + ' has a flag');
        t.includes(arr(b.byCode[c].flagTwins), r.code, who + ' and ' + c + ' are look-alikes both ways');
      });
      var v = b.atlas.views[r.code];
      if (v) {
        t.ok(Array.isArray(b.atlas.shapes[r.code]) && b.atlas.shapes[r.code].length > 0, who + ': a map view has an outline to show');
        t.ok(v.main.length === 4 && v.main[0] < v.main[2] && v.main[1] < v.main[3], who + ': the map frame is a box');
        if (r.pin && typeof r.area === 'number' && r.area >= 1000 && Math.abs(r.pin.lon) < 170) {
          var x = r.pin.lon / unit, y = r.pin.lat / unit, padX = (v.main[2] - v.main[0]) * 0.1 + 50, padY = (v.main[3] - v.main[1]) * 0.1 + 50;
          t.ok(x >= v.main[0] - padX && x <= v.main[2] + padX && y >= v.main[1] - padY && y <= v.main[3] + padY, who + ': the capital is on its map');
        }
        arr(v.pins).forEach(function (p) { t.includes(arr(r.borders), p[0], who + ': map pin ' + p[0] + ' is a neighbour'); });
        if (v.near) {
          t.eq(arr(v.pins).map(function (p) { return p[0]; }).slice().sort(), r.borders, who + ': every neighbour is on the pin list');
          t.ok(v.near[0] <= v.main[0] && v.near[1] <= v.main[1] && v.near[2] >= v.main[2] && v.near[3] >= v.main[3], who + ': the neighbour map shows the whole country');
        }
      }
    });
    var flagged = b.rows.filter(function (r) { return r.flag === true; }).map(function (r) { return r.code; });
    t.ok(flagged.length >= 200, flagged.length + ' flags');
    for (var from = 0; from < flagged.length; from += 25) {
      var part = flagged.slice(from, from + 25);
      var found = await Promise.all(part.map(function (code) {
        return fetch(T.root + 'resources/outline/flags/' + code + '.png', { cache: 'no-store' }).then(function (r) {
          return r.ok ? r.arrayBuffer().then(function (buf) { var u = new Uint8Array(buf); return u.length > 100 && u[0] === 0x89 && u[1] === 0x50 && u[2] === 0x4e && u[3] === 0x47; }) : false;
        });
      }));
      t.eq(part.filter(function (code, i) { return !found[i]; }), [], 'flag files exist and are PNG pictures');
    }
  }, { timeout: 60000 });
});
