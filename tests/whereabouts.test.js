/* Whereabouts: three photographs a day, pinned on a pannable world map and scored by distance. */
T.suite('whereabouts', function () {
  'use strict';
  var SLUG = 'whereabouts';
  var DAY = 5;                       // an archive day: results are recorded but leave the streak alone
  var KEY = SLUG + ':state:' + DAY, DONE = SLUG + ':done:' + DAY;
  var HIDDEN_CREDIT = 'Photographer, licence and source appear once you have guessed.';
  var MAP = '.wb-map';

  /* ----- the scoring rules, written out again so the game is checked against them ----- */

  // Great-circle distance in km (haversine, in its atan2 form).
  function km(lat1, lon1, lat2, lon2) {
    var k = Math.PI / 180, dLat = (lat2 - lat1) * k, dLon = (lon2 - lon1) * k;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(lat1 * k) * Math.cos(lat2 * k) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * 6371.0088 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  }
  // 5,000 within 25 km, then falling by a factor of e every 2,000 km.
  function points(d) { return d <= 25 ? 5000 : Math.max(0, Math.round(5000 * Math.exp(-(d - 25) / 2000))); }
  function num(n) { return Math.round(n).toLocaleString('en-US'); }
  function dist(d) { return d < 1 ? Math.max(1, Math.round(d * 1000)) + ' m' : d < 10 ? d.toFixed(1) + ' km' : num(d) + ' km'; }
  function dots(pts) { var n = Math.min(5, Math.max(0, Math.round(pts / 1000))); return '●●●●●'.slice(0, n) + '○○○○○'.slice(n); }
  function verdict(pts) {
    return pts >= 5000 ? 'Spot on' : pts >= 4500 ? 'Very close' : pts >= 3500 ? 'Right neighbourhood of the world' :
      pts >= 2000 ? 'Right continent, more or less' : pts >= 500 ? 'A long way off' : 'Other side of the planet';
  }
  function heading(total) {
    return total >= 14000 ? 'Human compass!' : total >= 12000 ? 'Well travelled' : total >= 9000 ? 'Good bearings' :
      total >= 5000 ? 'A bit lost' : 'Off the map';
  }
  function coord(lat, lon) {
    return Math.abs(lat).toFixed(2) + '°' + (lat >= 0 ? 'N' : 'S') + ', ' + Math.abs(lon).toFixed(2) + '°' + (lon >= 0 ? 'E' : 'W');
  }
  // What the game should make of these guesses: per-photo distance and points, total, share text.
  function expected(rounds, guesses, number) {
    var res = rounds.map(function (r, i) {
      var d = km(guesses[i].lat, guesses[i].lon, r.lat, r.lon);
      return { km: d, pts: points(d) };
    });
    var total = res.reduce(function (a, r) { return a + r.pts; }, 0);
    return {
      res: res, total: total,
      share: 'Whereabouts #' + number + ' — ' + num(total) + ' / 15,000\n' +
        res.map(function (r, i) { return (i + 1) + ' ' + dots(r.pts) + ' ' + dist(r.km); }).join('\n')
    };
  }

  /* ----- reading and working the map ----- */

  function near(a, b, tol) { return Math.abs(a - b) <= (tol === undefined ? 1e-6 : tol); }
  function norm(s) { return String(s).replace(/\s+/g, ' ').trim(); }
  // The map draws and animates on animation frames, and a browser gives none to a page nobody can see
  // (a background tab, a covered or hidden pane), without always saying so in document.hidden. So that
  // the suite runs there too, every frame the page asks for is also put on a short timer: whichever of
  // the two comes first runs it, once. A test can also have the waiting frames run at once, see painted().
  // Called as soon as a page has loaded.
  function keepFramesComing(page) {
    var W = page.win;
    if (W.__drawNow) return;
    var real = W.requestAnimationFrame.bind(W), waiting = {}, seq = 0;
    W.__drawNow = function () {
      Object.keys(waiting).forEach(function (id) {
        var fn = waiting[id];
        if (!fn) return;
        delete waiting[id];
        fn(W.performance.now());
      });
    };
    W.requestAnimationFrame = function (callback) {
      var id = ++seq;
      waiting[id] = callback;
      function run(ts) {
        var fn = waiting[id];
        if (!fn) return;
        delete waiting[id];
        fn(typeof ts === 'number' ? ts : W.performance.now());
      }
      real(run);
      W.setTimeout(function () { run(); }, 40);
      return id;
    };
    W.cancelAnimationFrame = function (id) { delete waiting[id]; };
  }
  // Run the frames the page is waiting for, now: whatever the game has asked to draw gets drawn, as it
  // would be a moment later anyway. (Safe to await; it returns nothing.)
  function painted(page) { page.win.__drawNow(); }
  // The view on screen, from the map's own SVG: page position of the drawing area, pixels per degree,
  // and the "world" point (degrees from the top-left corner of the map) at its top-left and centre.
  function view(page) {
    var el = page.$(MAP), r = el.getBoundingClientRect();
    var vb = page.$('.wb-map-base').getAttribute('viewBox').split(/\s+/).map(Number);
    return { left: r.left + el.clientLeft, top: r.top + el.clientTop, W: el.clientWidth, H: el.clientHeight,
      s: el.clientWidth / (vb[2] / 100), x0: vb[0] / 100, y0: vb[1] / 100, cx: (vb[0] + vb[2] / 2) / 100, cy: (vb[1] + vb[3] / 2) / 100 };
  }
  function limits(page) {
    var v = view(page), min = Math.min(v.W / 360, v.H / 180);
    return { min: min, max: Math.max(96, min * 16) };
  }
  // Where a place is on the page right now, and which place is under a point of the page.
  function pointOf(page, lat, lon) {
    var v = view(page);
    return { x: v.left + (lon + 180 - v.x0) * v.s, y: v.top + (90 - lat - v.y0) * v.s };
  }
  function geoAt(page, x, y) {
    var v = view(page);
    return { lat: 90 - ((y - v.top) / v.s + v.y0), lon: (x - v.left) / v.s + v.x0 - 180 };
  }
  function shown(el) { return !!el && el.style.display !== 'none'; }
  function pinShown(page) { return shown(page.doc.querySelector('.wb-pin')); }
  // Page position of a marker drawn on the map's overlay (the pin's tip, the centre of the answer ring).
  function markAt(page, sel) {
    var m = /translate\(([-\d.]+)[ ,]+([-\d.]+)\)/.exec(page.$(sel).getAttribute('transform') || '');
    if (!m) return null;
    var r = page.$('.wb-map-over').getBoundingClientRect();
    return { x: r.left + Number(m[1]), y: r.top + Number(m[2]) };
  }
  function clickMap(page, x, y) {
    page.pointer(MAP, 'pointerdown', x, y);
    page.pointer(MAP, 'pointerup', x, y);
  }
  // Wheel events carry whole-pixel positions (the browser drops any fraction), so pass whole numbers
  // when the exact spot matters.
  function wheel(page, x, y, deltaY) {
    page.$(MAP).dispatchEvent(new page.win.WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: x, clientY: y, deltaY: deltaY }));
  }
  // Wait for an animated zoom to arrive at `s` pixels per degree and come to rest.
  async function scaleIs(page, s, label) {
    await page.waitFor(function () { painted(page); return near(view(page).s / s, 1, 2e-3); }, 4000, label || 'the map to reach ' + s.toFixed(3) + ' px per degree');
    var last = '';
    for (var i = 0; i < 40; i++) {            // nearly there: let the last frames of the glide play out
      painted(page);
      var now = page.$('.wb-map-base').getAttribute('viewBox');
      if (now === last) return;
      last = now;
      await page.sleep(30);
    }
  }
  // Play like a careful player: scroll in on the spot as far as the map goes, then click it.
  async function pinAt(page, lat, lon, zoom) {
    for (var i = 0; zoom !== false && i < 12; i++) {
      var p = pointOf(page, lat, lon), before = view(page).s;
      wheel(page, p.x, p.y, -600);
      await painted(page);
      if (view(page).s <= before * 1.001) break;
    }
    var q = pointOf(page, lat, lon);
    clickMap(page, Math.round(q.x), Math.round(q.y));
    await painted(page);
  }
  function mainBtn(page) { return page.$('.wb-panel .su-btn'); }
  // Press Confirm and wait until the answer has been drawn and scored.
  async function confirm(page) {
    page.clickText('Confirm guess', '.wb-panel');
    await page.waitFor(function () { return page.has('.wb-result') && !mainBtn(page).disabled; }, 6000, 'the reveal to finish');
  }
  function saved(t) { return t.store.get(KEY); }

  /* ----- starting a page ----- */

  async function ready(page) {
    keepFramesComing(page);
    await page.waitFor('.wb-map-base[viewBox]', 8000);
    await painted(page);
    return page;
  }
  // day: a number, or null for today's puzzle (no ?day in the address).
  async function start(t, day) {
    var d = day === undefined ? DAY : day;
    var rounds = (await t.puzzle(SLUG, d === null ? t.realDay() : d)).rounds;
    var page = await ready(await t.open('games/' + SLUG + '/' + (d === null ? '' : '?day=' + d)));
    return { page: page, rounds: rounds };
  }
  function seed(t, rounds, guesses, seen, day) {
    t.store.set(SLUG + ':state:' + (day === undefined ? DAY : day),
      { ids: rounds.map(function (r) { return r.id; }).join(','), guesses: guesses, seen: seen === undefined ? guesses.length : seen, pin: null });
  }
  function spot(r) { return { lat: r.lat, lon: r.lon }; }
  function antipode(r) { return { lat: -r.lat, lon: r.lon > 0 ? r.lon - 180 : r.lon + 180 }; }
  // Fields of a round that would give its location away, and which of them are in the page right now.
  var SECRET = ['title', 'author', 'source_url', 'place', 'country'];
  function leaks(page, round, alreadyShown) {
    var html = page.doc.documentElement.outerHTML, known = JSON.stringify(alreadyShown);
    return SECRET.filter(function (k) { return known.indexOf(round[k]) === -1 && html.indexOf(round[k]) !== -1; });
  }
  function fits(t, page, label) {
    var de = page.doc.documentElement;
    t.ok(de.scrollWidth <= de.clientWidth, label + ': the page is ' + de.scrollWidth + ' px wide in a ' + de.clientWidth + ' px window');
    ['.su-bar', '.wb-top', '.wb-photo-btn', MAP, '.wb-panel', '.wb-panel .su-btn', '.wb-summary', '.wb-row', '.su-modal', '.whereabouts-lightbox img'].forEach(function (sel) {
      page.$$(sel).forEach(function (el) {
        var r = el.getBoundingClientRect();
        if (!r.width) return;
        t.ok(r.left >= -0.5 && r.right <= de.clientWidth + 0.5, label + ': ' + sel + ' stays on screen (' + r.left.toFixed(1) + ' to ' + r.right.toFixed(1) + ')');
      });
    });
  }

  /* ================= the tests ================= */

  T.test('the scoring rules used by these tests are the published ones', async function (t) {
    t.ok(near(km(0, 0, 0, 180), Math.PI * 6371.0088, 1e-6), 'half way round the equator');
    t.ok(near(km(48.8584, 2.2945, 51.5007, -0.1246), 340.5, 0.5), 'the Eiffel Tower to Big Ben is about 340 km');
    t.eq([points(0), points(25), points(2025), points(4025), points(20000)], [5000, 5000, 1839, 677, 0]);
    t.eq([dist(0.0004), dist(0.512), dist(3.14159), dist(1234.5)], ['1 m', '512 m', '3.1 km', '1,235 km']);
    t.eq([dots(5000), dots(4400), dots(2600), dots(499), dots(0)], ['●●●●●', '●●●●○', '●●●○○', '○○○○○', '○○○○○']);
    t.eq(coord(-33.8568, 151.2153), '33.86°S, 151.22°E');
  });

  T.test('first visit shows the help, with the "Inspired by" credit', async function (t) {
    t.store.del(SLUG + ':seenHelp');
    var page = await t.open('games/' + SLUG + '/?day=' + DAY, { wait: '.su-modal' });
    t.match(page.modalTitle(), /How to play Whereabouts/);
    var help = page.text('.su-modal');
    t.includes(help, 'Inspired by GeoGuessr');
    t.includes(help, 'full marks within 25 km');
    t.includes(help, 'Score 9,000 or more out of 15,000');
    await ready(page);
    page.key('Enter');
    t.eq(page.toasts(), [], 'Enter does not reach the game while the dialog is open');
    page.clickText('Got it');
    t.ok(!page.modal(), 'help closes');
    await page.reload();
    await ready(page);
    t.ok(!page.modal(), 'help is not shown a second time');
    page.clickText('How to play');
    t.match(page.modalTitle(), /How to play Whereabouts/, 'the ? button reopens it');
  });

  T.test('a new day starts on photo 1 with an empty map and nothing scored', async function (t) {
    var s = await start(t), page = s.page;
    t.eq(page.text('.su-title h1'), 'Whereabouts');
    t.match(page.text('.su-sub'), /^#6 · Jan 6, 2026 · archive$/);
    t.eq(s.rounds.length, 3);
    t.eq(page.texts('.wb-chip'), ['1', '2', '3']);
    t.eq(page.$$('.wb-chip').map(function (c) { return c.tagName + ':' + c.className; }),
      ['SPAN:wb-chip is-current', 'SPAN:wb-chip', 'SPAN:wb-chip'], 'chips are not buttons until the day is finished');
    t.eq(page.text('.wb-total'), '0 / 15,000');
    t.eq(page.text('.wb-prompt'), 'Photo 1 of 3: where was it taken?');
    t.eq(page.text('.wb-readout'), 'Tap the map to drop a pin.');
    t.eq(mainBtn(page).textContent, 'Confirm guess');
    t.ok(mainBtn(page).disabled, 'Confirm is disabled until a pin is on the map');
    t.ok(!pinShown(page) && !shown(page.$('.wb-truth')) && !page.$$('.wb-line').some(shown), 'no pin, no answer, no line');
    var v = view(page), lim = limits(page);
    t.ok(near(v.s, lim.min, 1e-3) && near(v.cx, 180, 0.01) && near(v.cy, 90, 0.01), 'the whole world is in view');
    t.ok(page.$$('.wb-land path').length > 150, 'the countries are drawn');
    t.ok(!page.$('#game').classList.contains('is-finished') && !page.visible('.wb-summary'), 'no summary yet');
    await page.waitFor(function () { var i = page.$('.wb-img'); return i.complete && i.naturalWidth > 0; }, 8000, 'the photograph to load');
    t.ok(!page.$('.wb-photo-btn').classList.contains('is-broken'), 'the photograph is not marked as broken');
    page.key('Enter');                 // nothing focused: Enter is the main button, and there is no pin yet
    await page.waitToast(/Drop a pin on the map first/);
    t.eq(saved(t), null, 'nothing was saved');
  });

  T.test('nothing about a photo\'s origin is in the page until its guess is confirmed', async function (t) {
    var s = await start(t), page = s.page, rounds = s.rounds;
    for (var i = 0; i < 3; i++) {
      var r = rounds[i], seen = rounds.slice(0, i);
      t.match(r.photo, /^resources\/whereabouts\/photos\/w[0-9a-f]{8}\.jpg$/, 'the photo file name is a hash, not a description');
      t.eq(page.$('.wb-img').getAttribute('src'), T.root + r.photo);
      t.eq(page.text('.wb-credit'), HIDDEN_CREDIT);
      t.eq(page.$$('.wb-credit a').length, 0, 'no source link before the guess');
      t.eq(page.$('.wb-img').alt, 'Mystery photograph ' + (i + 1) + ' of 3');
      page.click('.wb-photo-btn');          // the enlarged photo must not say more than the small one
      t.eq(page.$('.whereabouts-lightbox img').alt, 'Mystery photograph ' + (i + 1) + ' of 3');
      for (var j = i; j < 3; j++) t.eq(leaks(page, rounds[j], seen), [], 'photo ' + (j + 1) + ' while guessing photo ' + (i + 1));
      page.key('Escape');
      page.key('ArrowDown', MAP);           // a pin in the middle of the map (open sea), so the read-out names no country
      await painted(page);
      t.eq(page.text('.wb-readout'), 'Pin: open water · 0.00°N, 0.00°E');
      t.eq(leaks(page, r, seen), [], 'photo ' + (i + 1) + ' with a pin down');
      page.clickText('Confirm guess', '.wb-panel');
      // Confirmed: now the credit is owed, in full.
      t.eq(page.text('.wb-credit'), norm('Photo: “' + r.title + '” by ' + r.author + ' · ' + r.license + ' · via Wikimedia Commons'));
      var links = page.$$('.wb-credit a');
      t.eq(links.map(function (a) { return a.getAttribute('href'); }), [r.source_url, r.license_url]);
      t.eq(links.map(function (a) { return norm(a.textContent); }), [norm('“' + r.title + '”'), norm(r.license)]);
      t.ok(links.every(function (a) { return a.target === '_blank' && /noopener/.test(a.rel); }), 'credit links open in a new tab');
      t.match(r.source_url, /^https:\/\/commons\.wikimedia\.org\//);
      t.eq(page.$('.wb-img').alt, r.title);
      for (var k = i + 1; k < 3; k++) t.eq(leaks(page, rounds[k], rounds.slice(0, i + 1)), [], 'photo ' + (k + 1) + ' after photo ' + (i + 1) + ' was revealed');
      await page.waitFor(function () { return page.has('.wb-result') && !mainBtn(page).disabled; }, 6000, 'the reveal to finish');
      t.includes(page.text('.wb-place'), r.place);
      for (var m = i + 1; m < 3; m++) t.eq(leaks(page, rounds[m], rounds.slice(0, i + 1)), [], 'photo ' + (m + 1) + ' once photo ' + (i + 1) + ' is scored');
      if (i < 2) mainBtn(page).click();
    }
  });

  T.test('clicking drops the pin exactly there, clicking again moves it, and the read-out names the country', async function (t) {
    var page = (await start(t)).page;
    var a = pointOf(page, 46.5, 2.5);                      // the middle of France
    clickMap(page, a.x, a.y);
    await painted(page);
    var tip = markAt(page, '.wb-pin');
    t.ok(pinShown(page), 'a pin appears');
    t.ok(near(tip.x, a.x, 0.2) && near(tip.y, a.y, 0.2), 'the pin\'s tip is where the click was: clicked ' + a.x.toFixed(1) + ',' + a.y.toFixed(1) +
      ', pin at ' + tip.x.toFixed(1) + ',' + tip.y.toFixed(1));
    t.eq(page.text('.wb-readout'), 'Pin: France · 46.50°N, 2.50°E');
    t.ok(!mainBtn(page).disabled, 'Confirm is enabled once there is a pin');
    var pin = saved(t).pin;
    t.ok(near(pin.lat, 46.5, 1e-3) && near(pin.lon, 2.5, 1e-3), 'the pin is saved as it is placed');
    var b = pointOf(page, -25, 135);
    clickMap(page, b.x, b.y);
    await painted(page);
    t.eq(page.text('.wb-readout'), 'Pin: Australia · 25.00°S, 135.00°E');
    t.eq(page.$$('.wb-pin').length, 1, 'the pin moved; there is still only one');
    tip = markAt(page, '.wb-pin');
    t.ok(near(tip.x, b.x, 0.2) && near(tip.y, b.y, 0.2), 'the pin moved to the second click');
    var c = pointOf(page, 30, -40);
    clickMap(page, c.x, c.y);
    t.eq(page.text('.wb-readout'), 'Pin: open water · 30.00°N, 40.00°W');
    t.eq(saved(t).guesses, [], 'moving the pin is not a guess');
    // A right-click is not a tap.
    var d = pointOf(page, -10, -52);
    page.pointer(MAP, 'pointerdown', d.x, d.y, { button: 2, buttons: 2 });
    page.pointer(MAP, 'pointerup', d.x, d.y, { button: 2 });
    t.eq(page.text('.wb-readout'), 'Pin: open water · 30.00°N, 40.00°W');
  });

  T.test('keyboard: arrows drop and nudge the pin, Shift makes bigger steps, Enter confirms', async function (t) {
    var page = (await start(t)).page, s = view(page).s;
    page.key('ArrowLeft', MAP);
    await painted(page);
    t.eq(saved(t).pin, { lat: 0, lon: 0 }, 'the first arrow key drops the pin in the middle of the map');
    var mid = markAt(page, '.wb-pin'), v = view(page);
    t.ok(near(mid.x, v.left + v.W / 2, 0.2) && near(mid.y, v.top + v.H / 2, 0.2), 'drawn at the centre');
    page.key('ArrowRight', MAP);
    t.ok(near(saved(t).pin.lon, 10 / s, 1e-4) && saved(t).pin.lat === 0, 'right: 10 px east');
    page.key('ArrowUp', MAP);
    t.ok(near(saved(t).pin.lat, 10 / s, 1e-4), 'up: 10 px north');
    page.key('ArrowLeft', MAP, { shiftKey: true });
    t.ok(near(saved(t).pin.lon, -50 / s, 1e-4), 'Shift+left: 60 px west');
    page.key('ArrowDown', MAP, { shiftKey: true });
    t.ok(near(saved(t).pin.lat, -50 / s, 1e-4), 'Shift+down: 60 px south');
    t.eq(page.text('.wb-readout').split(' · ')[1], coord(saved(t).pin.lat, saved(t).pin.lon));
    page.key('ArrowLeft', MAP, { ctrlKey: true });
    t.ok(near(saved(t).pin.lon, -50 / s, 1e-4), 'browser shortcuts (Ctrl+arrow) are left alone');
    for (var i = 0; i < 8; i++) page.key('ArrowLeft', MAP, { shiftKey: true });
    for (var j = 0; j < 5; j++) page.key('ArrowUp', MAP, { shiftKey: true });
    t.eq(saved(t).pin, { lat: 90, lon: -180 }, 'the pin stops at the edge of the world');
    // Zoomed in, a pin nudged towards the edge takes the map with it.
    page.key('ArrowRight', MAP, { shiftKey: true });
    page.key('ArrowDown', MAP, { shiftKey: true });
    await painted(page);
    for (var z = 0; z < 3; z++) { var p = markAt(page, '.wb-pin'); wheel(page, p.x, p.y, -600); await painted(page); }
    for (var n = 0; n < 12; n++) page.key('ArrowRight', MAP, { shiftKey: true });
    await painted(page);
    v = view(page);
    var tip = markAt(page, '.wb-pin');
    t.ok(tip.x <= v.left + v.W - 29 && tip.x >= v.left + 29, 'the pin is still in view after walking it east (x = ' + (tip.x - v.left).toFixed(1) + ' of ' + v.W + ')');
    var pin = saved(t).pin;
    page.key('Enter', MAP);
    t.eq(saved(t).guesses, [pin], 'Enter on the map confirms the guess');
    t.eq(saved(t).pin, null);
    await page.waitFor(function () { return page.has('.wb-result') && !mainBtn(page).disabled; }, 6000, 'the reveal to finish');
    page.key('Enter', MAP);
    t.eq(page.text('.wb-prompt'), 'Photo 2 of 3: where was it taken?', 'Enter again moves on to the next photo');
    t.ok(!pinShown(page), 'the next photo starts without a pin');
  });

  T.test('keyboard players keep their place: focus goes from Confirm to Next to the map', async function (t) {
    var page = (await start(t)).page;
    page.$(MAP).focus();
    page.key('ArrowDown', MAP);
    mainBtn(page).focus();
    mainBtn(page).click();                         // Confirm pressed from the keyboard
    await page.waitFor(function () { return page.has('.wb-result') && !mainBtn(page).disabled; }, 6000, 'the reveal to finish');
    t.eq(page.text(page.doc.activeElement), 'Next photo', 'focus is on Next once the answer is drawn');
    page.doc.activeElement.click();
    t.eq(page.text('.wb-prompt'), 'Photo 2 of 3: where was it taken?');
    t.ok(page.doc.activeElement === page.$(MAP), 'and then on the map, so the arrow keys work straight away');
    page.key('ArrowDown');
    t.eq(saved(t).pin, { lat: 0, lon: 0 });
    // With the mouse, focus is left alone.
    page.doc.activeElement.blur();
    page.clickText('Confirm guess', '.wb-panel');
    await page.waitFor(function () { return page.has('.wb-result') && !mainBtn(page).disabled; }, 6000, 'the reveal to finish');
    t.ok(page.doc.activeElement === page.doc.body, 'a mouse click does not move the focus');
  });

  T.test('zoom buttons, zoom keys, the scroll wheel and the whole-world button', async function (t) {
    var page = (await start(t)).page, lim = limits(page);
    page.tap('.wb-zoom button[aria-label="Zoom out"]');
    await page.sleep(300);
    await painted(page);
    t.ok(near(view(page).s, lim.min, 1e-3), 'the map does not zoom out past the whole world');
    page.tap('.wb-zoom button[aria-label="Zoom in"]');
    await scaleIs(page, lim.min * 1.9);
    var v = view(page);
    t.ok(near(v.cx, 180, 0.02) && near(v.cy, 90, 0.02), 'with no pin, the button zooms on the middle of the map');
    t.ok(!pinShown(page) && saved(t) === null, 'pressing a zoom button does not drop a pin');
    page.tap('.wb-zoom button[aria-label="Zoom out"]');
    await scaleIs(page, lim.min);
    page.tap('.wb-zoom button[aria-label="Zoom in"]');
    await scaleIs(page, lim.min * 1.9);
    // With a pin down, zooming keeps the pin where it is on screen.
    var a = pointOf(page, 46.5, 2.5);
    clickMap(page, a.x, a.y);
    await painted(page);
    var tip = markAt(page, '.wb-pin');
    page.key('+', MAP);
    await scaleIs(page, lim.min * 1.9 * 1.7);
    var tip2 = markAt(page, '.wb-pin');
    t.ok(near(tip2.x, tip.x, 0.6) && near(tip2.y, tip.y, 0.6), 'the + key zooms in on the pin');
    page.key('=', MAP);
    await scaleIs(page, lim.min * 1.9 * 1.7 * 1.7);
    page.key('-', MAP);
    await scaleIs(page, lim.min * 1.9 * 1.7);
    page.key('_', MAP);
    await scaleIs(page, lim.min * 1.9);
    t.eq(page.text('.wb-readout'), 'Pin: France · 46.50°N, 2.50°E', 'zooming leaves the pin alone');
    // The wheel zooms on the pointer: the place under it stays put.
    v = view(page);
    var wx = Math.round(v.left + 90), wy = Math.round(v.top + 70), under = geoAt(page, wx, wy), s0 = v.s;
    wheel(page, wx, wy, -200);
    await painted(page);
    t.ok(near(view(page).s / s0, Math.exp(200 * 0.0022), 1e-3), 'one wheel notch zooms by a fixed factor');
    var now = geoAt(page, wx, wy);
    t.ok(near(now.lat, under.lat, 0.02) && near(now.lon, under.lon, 0.02), 'the place under the pointer does not move');
    wheel(page, wx, wy, 200);
    await painted(page);
    t.ok(near(view(page).s / s0, 1, 1e-3), 'and back out again');
    for (var i = 0; i < 12; i++) wheel(page, wx, wy, -600);
    await painted(page);
    t.ok(near(view(page).s / lim.max, 1, 1e-3), 'zooming in stops at about 1 km per pixel (' + view(page).s.toFixed(1) + ' px per degree)');
    page.key('0', MAP);
    await scaleIs(page, lim.min, 'the 0 key to show the whole world');
    for (var k = 0; k < 4; k++) wheel(page, wx, wy, -600);
    await painted(page);
    page.tap('.wb-zoom button[aria-label="Show the whole world"]');
    await scaleIs(page, lim.min, 'the ◎ button to show the whole world');
    v = view(page);
    t.ok(near(v.cx, 180, 0.02) && near(v.cy, 90, 0.02), 'the whole world is centred again');
    t.eq(page.text('.wb-readout'), 'Pin: France · 46.50°N, 2.50°E');
  });

  T.test('dragging pans the map without dropping a pin; a double tap zooms in; two fingers pinch', async function (t) {
    var page = (await start(t)).page, lim = limits(page), v = view(page), el = page.$(MAP);
    // The whole world cannot be dragged out of view.
    page.drag(MAP, { x: v.left + 200, y: v.top + 120 }, { x: v.left + 120, y: v.top + 60 });
    await painted(page);
    t.ok(near(view(page).cx, 180, 0.01) && near(view(page).cy, 90, 0.01), 'at full zoom-out there is nowhere to pan to');
    t.ok(!pinShown(page), 'a drag is not a tap');
    wheel(page, v.left + v.W / 2, v.top + v.H / 2, -600);
    wheel(page, v.left + v.W / 2, v.top + v.H / 2, -600);
    await painted(page);
    t.ok(near(view(page).s / lim.min, 4, 1e-2), 'two wheel notches: four times the whole-world scale');
    var from = { x: v.left + 200, y: v.top + 120 }, held = geoAt(page, from.x, from.y);
    page.pointer(MAP, 'pointerdown', from.x, from.y);
    page.pointer(MAP, 'pointermove', from.x - 30, from.y - 12);
    t.ok(el.classList.contains('is-dragging'), 'the map shows it is being dragged');
    page.pointer(MAP, 'pointermove', from.x - 70, from.y + 25);
    page.pointer(MAP, 'pointerup', from.x - 70, from.y + 25);
    await painted(page);
    t.ok(!el.classList.contains('is-dragging'), 'the dragging mark is gone once the map is let go');
    var after = geoAt(page, from.x - 70, from.y + 25);
    t.ok(near(after.lat, held.lat, 0.05) && near(after.lon, held.lon, 0.05), 'the place that was grabbed followed the pointer');
    t.ok(!pinShown(page) && saved(t) === null, 'panning drops no pin');
    // A press that wobbles by a couple of pixels is still a tap.
    page.pointer(MAP, 'pointerdown', from.x, from.y);
    page.pointer(MAP, 'pointermove', from.x + 2, from.y + 1);
    page.pointer(MAP, 'pointerup', from.x + 2, from.y + 1);
    await painted(page);
    t.ok(pinShown(page), 'a slightly shaky click still drops the pin');
    var pin = saved(t).pin, s0 = view(page).s;
    // Double tap: the first tap moves the pin, the second zooms in on the spot instead.
    var q = { x: v.left + 90, y: v.top + 150 }, spotQ = geoAt(page, q.x, q.y);
    clickMap(page, q.x, q.y);
    var tapped = saved(t).pin;
    t.ok(near(tapped.lat, spotQ.lat, 0.02) && near(tapped.lon, spotQ.lon, 0.02) && !near(tapped.lon, pin.lon, 1), 'first tap moves the pin');
    clickMap(page, q.x, q.y);
    await scaleIs(page, s0 * 2.2, 'the double tap to zoom in');
    t.eq(saved(t).pin, tapped, 'the second tap of a double tap does not move the pin');
    var tip = markAt(page, '.wb-pin');
    t.ok(near(tip.x, q.x, 1) && near(tip.y, q.y, 1), 'it zooms in on the tapped spot, which stays under the finger');
    // Pinch: two fingers moving apart zoom in between them, and letting go drops no pin.
    page.key('0', MAP);
    await scaleIs(page, lim.min);
    v = view(page);
    var mx = v.left + v.W / 2, my = v.top + v.H / 2, touch = { pointerType: 'touch' };
    page.pointer(MAP, 'pointerdown', mx - 20, my, touch);
    page.pointer(MAP, 'pointerdown', mx + 20, my, { pointerType: 'touch', pointerId: 2, isPrimary: false });
    page.pointer(MAP, 'pointermove', mx + 40, my, { pointerType: 'touch', pointerId: 2, isPrimary: false });
    page.pointer(MAP, 'pointermove', mx - 40, my, touch);
    await painted(page);
    t.ok(near(view(page).s / lim.min, 2, 1e-2), 'fingers twice as far apart: twice the zoom (got ' + (view(page).s / lim.min).toFixed(3) + 'x)');
    page.pointer(MAP, 'pointerup', mx + 40, my, { pointerType: 'touch', pointerId: 2, isPrimary: false });
    page.pointer(MAP, 'pointerup', mx - 40, my, touch);
    await painted(page);
    t.eq(saved(t).pin, tapped, 'a pinch does not move the pin');
  });

  T.test('the photo enlarges into a lightbox that Escape, Enter, Space, a click or its ✕ close', async function (t) {
    var s = await start(t), page = s.page, btn = page.$('.wb-photo-btn');
    t.eq(btn.getAttribute('aria-label'), 'Enlarge the photo');
    btn.click();
    var box = page.$('.whereabouts-lightbox');
    t.eq(box.getAttribute('role'), 'dialog');
    t.eq(box.querySelector('img').getAttribute('src'), page.$('.wb-img').getAttribute('src'), 'the same photograph, larger');
    t.eq(page.doc.activeElement.getAttribute('aria-label'), 'Close the photo', 'focus moves to the close button');
    btn.click();
    t.eq(page.$$('.whereabouts-lightbox').length, 1, 'only ever one lightbox');
    page.key('Escape');
    t.ok(!page.has('.whereabouts-lightbox'), 'Escape closes it');
    t.ok(page.doc.activeElement === btn, 'focus returns to the photo');
    // With a pin down, Enter in the lightbox closes the photo and does not confirm the guess.
    page.key('ArrowDown', MAP);
    btn.click();
    page.key('Enter');
    t.ok(!page.has('.whereabouts-lightbox'), 'Enter closes it');
    t.eq(saved(t).guesses, [], 'and the guess is not confirmed behind it');
    btn.click();
    page.key(' ');
    t.ok(!page.has('.whereabouts-lightbox'), 'Space closes it');
    btn.click();
    page.click('.whereabouts-lightbox-x');
    t.ok(!page.has('.whereabouts-lightbox'), 'the ✕ closes it');
    btn.click();
    page.click('.whereabouts-lightbox');
    t.ok(!page.has('.whereabouts-lightbox'), 'a click anywhere closes it');
    t.eq(page.text('.wb-prompt'), 'Photo 1 of 3: where was it taken?');
    // After the guess the enlarged photo carries the real title.
    await confirm(page);
    btn.click();
    t.eq(page.$('.whereabouts-lightbox img').alt, s.rounds[0].title);
    page.key('Escape');
  });

  T.test('confirming measures the guess: answer marker, line, distance, points, then the next photo', async function (t) {
    var s = await start(t), page = s.page, r = s.rounds[0];
    // Twenty degrees of latitude (about 2,200 km) off: a middling score.
    await pinAt(page, r.lat > 0 ? r.lat - 20 : r.lat + 20, r.lon, false);
    var pin = saved(t).pin, d = km(pin.lat, pin.lon, r.lat, r.lon), pts = points(d);
    t.ok(d > 2100 && d < 2350 && pts > 1500 && pts < 1800, 'a middling guess (' + pts + ' points for ' + Math.round(d) + ' km)');
    page.clickText('Confirm guess', '.wb-panel');
    // While the map flies to the answer the button waits.
    t.eq(page.text('.wb-prompt'), 'Measuring…');
    t.eq(mainBtn(page).textContent, 'Next photo');
    t.ok(mainBtn(page).disabled, 'Next is disabled until the answer is drawn');
    page.key('Enter', MAP);
    t.eq(page.text('.wb-prompt'), 'Measuring…', 'Enter cannot skip the measuring either');
    t.eq(saved(t).guesses, [pin], 'the guess is saved at once');
    t.eq(saved(t).seen, 0);
    t.ok(page.$(MAP).classList.contains('is-revealed'), 'the map is marked as revealed');
    await page.waitFor(function () { return page.has('.wb-result') && !mainBtn(page).disabled; }, 6000, 'the reveal to finish');
    await page.waitFor(function () { return page.text('.wb-pts') === '+' + num(pts); }, 4000, 'the points to count up to +' + num(pts));
    t.eq(page.text('.wb-headline'), dist(d) + ' away +' + num(pts));
    t.eq(page.text('.wb-place'), r.place + ' — ' + verdict(pts));
    t.ok(near(parseFloat(page.$('.wb-bar span').style.width), 100 * pts / 5000, 0.01), 'the bar is filled in proportion');
    t.eq(page.texts('.wb-chip'), ['1 · ' + num(pts), '2', '3']);
    t.eq(page.$$('.wb-chip')[0].className, 'wb-chip is-current is-done');
    t.eq(page.text('.wb-total'), num(pts) + ' / 15,000');
    // Both ends are on the map, joined by a line, and both are in view.
    await painted(page);
    var truth = markAt(page, '.wb-truth'), want = pointOf(page, r.lat, r.lon), tip = markAt(page, '.wb-pin'), mine = pointOf(page, pin.lat, pin.lon), v = view(page);
    t.ok(shown(page.$('.wb-truth')) && near(truth.x, want.x, 0.6) && near(truth.y, want.y, 0.6), 'the answer is marked at the photo\'s real location');
    t.ok(near(tip.x, mine.x, 0.6) && near(tip.y, mine.y, 0.6), 'the pin stays on the guess');
    [truth, tip].forEach(function (p) { t.ok(p.x > v.left && p.x < v.left + v.W && p.y > v.top && p.y < v.top + v.H, 'both are in view'); });
    var lines = page.$$('.wb-line');
    t.eq(lines.map(shown), [true, false], 'one line joins them');
    var over = page.$('.wb-map-over').getBoundingClientRect(), ends = ['x1', 'y1', 'x2', 'y2'].map(function (k) { return Number(lines[0].getAttribute(k)); });
    t.ok(near(ends[0], tip.x - over.left, 0.2) && near(ends[1], tip.y - over.top, 0.2), 'the line starts at the pin');
    t.ok(near(ends[2], truth.x - over.left, 0.2) && near(ends[3], truth.y - over.top, 0.2), 'and ends at the answer');
    t.ok(v.s > limits(page).min * 1.5, 'the map has zoomed in on the pair');
    t.eq(t.store.get(DONE), null, 'the day is not finished after one photo');
    // The pin is fixed now: a click or an arrow key no longer moves it (arrows pan the map instead).
    clickMap(page, v.left + 30, v.top + 30);
    page.key(v.cx < 180 ? 'ArrowRight' : 'ArrowLeft', MAP);
    await painted(page);
    t.eq(saved(t).guesses, [pin]);
    t.eq(saved(t).pin, null);
    t.ok(v.cx < 180 ? view(page).cx > v.cx + 1 : view(page).cx < v.cx - 1, 'arrow keys pan the map once the guess is in');
    mainBtn(page).click();
    t.eq(page.text('.wb-prompt'), 'Photo 2 of 3: where was it taken?');
    t.eq(saved(t).seen, 1);
    t.eq(page.$$('.wb-chip').map(function (c) { return c.className; }), ['wb-chip is-done', 'wb-chip is-current', 'wb-chip']);
    t.eq(page.$('.wb-img').getAttribute('src'), T.root + s.rounds[1].photo);
    t.eq(page.text('.wb-credit'), HIDDEN_CREDIT);
    await painted(page);
    t.ok(!pinShown(page) && !shown(page.$('.wb-truth')) && !page.$$('.wb-line').some(shown), 'a clean map for the next photo');
    t.ok(!page.$(MAP).classList.contains('is-revealed'), 'the map is no longer marked as revealed');
    t.ok(near(view(page).s, limits(page).min, 1e-3), 'showing the whole world again');
    t.ok(mainBtn(page).disabled, 'and Confirm waits for a new pin');
  });

  T.test('a game played well: 15,000 points, a win, the result, end card, share text and summary', async function (t) {
    var s = await start(t), page = s.page, rounds = s.rounds;
    for (var i = 0; i < 3; i++) {
      t.eq(page.text('.wb-prompt'), 'Photo ' + (i + 1) + ' of 3: where was it taken?');
      await pinAt(page, rounds[i].lat, rounds[i].lon);
      t.ok(near(view(page).s / limits(page).max, 1, 1e-3), 'zoomed right in for photo ' + (i + 1));
      await confirm(page);
      var g = saved(t).guesses[i], d = km(g.lat, g.lon, rounds[i].lat, rounds[i].lon);
      t.ok(d < 1, 'pin ' + (i + 1) + ' is within a kilometre of the spot (' + dist(d) + ')');
      await page.waitFor(function () { return page.text('.wb-pts') === '+5,000'; }, 4000, 'the points to count up');
      t.eq(page.text('.wb-headline'), dist(d) + ' away +5,000');
      t.eq(page.text('.wb-place'), rounds[i].place + ' — Spot on');
      t.eq(page.text('.wb-total'), num(5000 * (i + 1)) + ' / 15,000');
      t.eq(mainBtn(page).textContent, i < 2 ? 'Next photo' : 'See results');
      t.eq(!!t.store.get(DONE), i === 2, 'the result is recorded with the third guess, not before');
      t.ok(!page.modal(), 'no dialog is open');
      mainBtn(page).click();
    }
    await page.waitFor('.su-modal', 4000, 'the end card');
    var want = expected(rounds, saved(t).guesses, 6), done = t.store.get(DONE);
    t.eq(want.total, 15000);
    t.eq([done.won, done.score, done.summary], [true, 15000, '15,000 pts']);
    t.eq(saved(t).seen, 3);
    t.eq(page.modalTitle(), 'Human compass!');
    t.eq(page.text('.whereabouts-end-total'), '15,000 / 15,000');
    t.eq(page.texts('.whereabouts-end-meter'), ['●●●●●', '●●●●●', '●●●●●']);
    t.eq(page.texts('.whereabouts-end-place'), rounds.map(function (r) { return norm(r.place); }));
    t.eq(page.texts('.whereabouts-end-pts'), want.res.map(function (r) { return dist(r.km) + ' · 5,000'; }));
    t.includes(page.text('.su-modal'), 'That counts as a win (9,000 or more).');
    t.match(page.text('.su-modal .su-countdown'), /^Next puzzle in \d\d:\d\d:\d\d$/);
    page.clickText('Share', '.su-modal');
    await page.waitToast(/Copied/);
    t.eq(page.shared, [want.share]);
    t.match(page.shared[0], /^Whereabouts #6 — 15,000 \/ 15,000\n1 ●●●●● \d+ m\n2 ●●●●● \d+ m\n3 ●●●●● \d+ m$/);
    rounds.forEach(function (r) { t.ok(page.shared[0].indexOf(r.country) === -1, 'the share text does not give ' + r.country + ' away'); });
    t.ok(page.modal(), 'sharing keeps the card open');
    page.closeModal();
    // Behind the card: the summary.
    t.ok(page.$('#game').classList.contains('is-finished') && page.visible('.wb-summary'), 'the day is marked finished and the summary is shown');
    t.eq(page.text('.wb-summary h2'), 'Human compass!');
    t.eq(page.text('.wb-summary-total'), '15,000 / 15,000 points');
    t.eq(page.texts('.wb-row-main b'), rounds.map(function (r) { return norm(r.place); }));
    t.eq(page.texts('.wb-row-sub'), rounds.map(function (r, n) { return norm(dist(want.res[n].km) + ' away · photo by ' + r.author + ' (' + r.license + ')'); }));
    t.eq(page.texts('.wb-row-pts'), ['5,000●●●●●', '5,000●●●●●', '5,000●●●●●']);
    t.eq(page.texts('.wb-chip'), ['1 · 5,000', '2 · 5,000', '3 · 5,000']);
    page.clickText('Share', '.wb-summary');
    t.eq(page.shared, [want.share, want.share], 'the summary\'s own Share button copies the same text');
    // Archive days are recorded but do not count towards the statistics.
    t.eq(t.store.get(SLUG + ':stats'), null);
    t.eq(page.texts('.su-stat b'), []);
    page.clickText('Results', '.wb-summary');
    t.eq(page.texts('.su-modal .su-stat b'), ['0', '0%', '0', '0']);
  });

  T.test('a game played badly: far-away pins score little, no win, and the feedback says how far', async function (t) {
    var s = await start(t), page = s.page, rounds = s.rounds;
    // Photos 1 and 3: the far side of the planet. Photo 2: thirty degrees of latitude (some 3,300 km) out.
    var targets = [antipode(rounds[0]), { lat: rounds[1].lat > 0 ? rounds[1].lat - 30 : rounds[1].lat + 30, lon: rounds[1].lon }, antipode(rounds[2])];
    for (var i = 0; i < 3; i++) {
      await pinAt(page, targets[i].lat, targets[i].lon, false);
      await confirm(page);
      var g = saved(t).guesses[i], d = km(g.lat, g.lon, rounds[i].lat, rounds[i].lon), pts = points(d);
      t.ok(near(g.lat, targets[i].lat, 1.5) && near(g.lon, targets[i].lon, 1.5), 'pin ' + (i + 1) + ' went where it was aimed');
      if (i !== 1) {
        t.ok(d > 19500 && pts === 0, 'the antipode is ' + dist(d) + ' away and scores nothing');
        t.eq(page.text('.wb-place'), rounds[i].place + ' — Other side of the planet');
      } else {
        t.ok(d > 3200 && d < 3470 && pts > 850 && pts < 1050, 'thirty degrees out is ' + dist(d) + ' for ' + pts);
        t.eq(page.text('.wb-place'), rounds[i].place + ' — A long way off');
      }
      await page.waitFor(function () { return page.text('.wb-pts') === '+' + num(pts); }, 4000, 'the points to count up to +' + num(pts));
      t.eq(page.text('.wb-headline'), dist(d) + ' away +' + num(pts));
      mainBtn(page).click();
    }
    await page.waitFor('.su-modal', 4000, 'the end card');
    var want = expected(rounds, saved(t).guesses, 6), done = t.store.get(DONE);
    t.ok(want.total > 850 && want.total < 1050, 'a poor total (' + want.total + ')');
    t.eq([done.won, done.score, done.summary], [false, want.total, num(want.total) + ' pts']);
    t.eq(page.modalTitle(), 'Off the map');
    t.eq(page.text('.whereabouts-end-total'), num(want.total) + ' / 15,000');
    t.eq(page.texts('.whereabouts-end-meter'), want.res.map(function (r) { return dots(r.pts); }));
    t.eq(page.texts('.whereabouts-end-pts'), want.res.map(function (r) { return dist(r.km) + ' · ' + num(r.pts); }));
    t.includes(page.text('.su-modal'), 'Reach 9,000 to count the day as a win.');
    page.clickText('Share', '.su-modal');
    t.eq(page.shared, [want.share]);
    var lines = page.shared[0].split('\n');
    t.eq(lines[0], 'Whereabouts #6 — ' + num(want.total) + ' / 15,000');
    t.match(lines[1], /^1 ○○○○○ (19|20),\d\d\d km$/);
    t.match(lines[2], /^2 ●○○○○ 3,\d\d\d km$/);
    t.match(lines[3], /^3 ○○○○○ (19|20),\d\d\d km$/);
    page.closeModal();
    t.eq(page.text('.wb-summary h2'), 'Off the map');
    t.eq(page.text('.wb-summary-total'), num(want.total) + ' / 15,000 points');
    t.eq(page.texts('.wb-row-pts b'), want.res.map(function (r) { return num(r.pts); }));
    t.eq(t.store.get(SLUG + ':stats'), null);
  });

  T.test('a guess across the date line is measured, and drawn, the short way round', async function (t) {
    var rounds = (await t.puzzle(SLUG, DAY)).rounds, r = rounds[0];
    var guess = { lat: r.lat, lon: r.lon >= 0 ? Math.max(-180, r.lon - 190) : Math.min(180, r.lon + 190) };
    seed(t, rounds, [guess], 0);                   // guessed, reveal not yet dismissed
    var page = await ready(await t.open('games/' + SLUG + '/?day=' + DAY));
    await page.waitFor('.wb-result');
    var d = km(guess.lat, guess.lon, r.lat, r.lon);
    t.ok(d <= Math.PI * 6371.0088 + 1e-6, 'no two places are more than half the globe apart');
    t.eq(page.text('.wb-headline'), dist(d) + ' away +' + num(points(d)));
    if (Math.abs(r.lon - guess.lon) > 180) {
      t.eq(page.$$('.wb-line').map(shown), [true, true], 'the line leaves one edge of the map and comes back on the other');
      t.ok(near(view(page).s, limits(page).min, 1e-3), 'the whole world is shown');
      var a = page.$$('.wb-line')[0], b = page.$$('.wb-line')[1], W = view(page).W;
      var outA = Number(a.getAttribute('x2')), inB = Number(b.getAttribute('x1'));
      t.ok((outA <= 0 && inB >= W) || (outA >= W && inB <= 0), 'one half runs off one edge of the world, the other comes in from the opposite edge');
    } else {
      t.log('photo 1 of day ' + DAY + ' lies on the prime meridian: no date-line crossing to check');
    }
  });

  T.test('a reload keeps the pin, the reveal, the round reached and a finished day', async function (t) {
    var s = await start(t), page = s.page, rounds = s.rounds;
    await pinAt(page, rounds[0].lat, rounds[0].lon);
    var pin = saved(t).pin, readout = page.text('.wb-readout');
    t.ok(pin && near(pin.lat, rounds[0].lat, 0.05) && near(pin.lon, rounds[0].lon, 0.05), 'the pin was saved where it was dropped');
    await page.reload();
    await ready(page);
    t.ok(pinShown(page), 'the pin is back after a reload');
    var tip = markAt(page, '.wb-pin'), want = pointOf(page, pin.lat, pin.lon);
    t.ok(near(tip.x, want.x, 0.3) && near(tip.y, want.y, 0.3), 'in the same place');
    t.eq(page.text('.wb-readout'), readout.split(' · ')[0] + ' · ' + coord(pin.lat, pin.lon));
    t.ok(!mainBtn(page).disabled, 'and can be confirmed straight away');
    t.eq(page.text('.wb-credit'), HIDDEN_CREDIT);
    await confirm(page);
    // Reloading on the reveal comes back to the reveal, not to the next photo.
    await page.reload();
    await ready(page);
    await page.waitFor('.wb-result');
    t.eq(mainBtn(page).textContent, 'Next photo');
    t.ok(!mainBtn(page).disabled, 'the button is enabled');
    t.eq(page.text('.wb-pts'), '+5,000');
    t.eq(page.text('.wb-place'), rounds[0].place + ' — Spot on');
    t.eq(page.$('.wb-img').alt, rounds[0].title);
    t.eq(page.texts('.wb-chip'), ['1 · 5,000', '2', '3']);
    t.ok(shown(page.$('.wb-truth')) && pinShown(page), 'the answer and the pin are both back on the map');
    mainBtn(page).click();
    t.eq(page.text('.wb-prompt'), 'Photo 2 of 3: where was it taken?');
    await page.reload();
    await ready(page);
    t.eq(page.text('.wb-prompt'), 'Photo 2 of 3: where was it taken?', 'the second photo is still the one to guess');
    t.eq(page.texts('.wb-chip'), ['1 · 5,000', '2', '3']);
    t.eq(page.text('.wb-total'), '5,000 / 15,000');
    t.ok(!pinShown(page) && mainBtn(page).disabled, 'with no pin yet');
    for (var i = 1; i < 3; i++) {
      await pinAt(page, rounds[i].lat, rounds[i].lon);
      await confirm(page);
      mainBtn(page).click();
    }
    await page.waitFor('.su-modal', 4000, 'the end card');
    var done = t.store.get(DONE);
    t.eq([done.won, done.score], [true, 15000]);
    await page.reload();
    await ready(page);
    t.ok(!page.modal(), 'the end card does not pop up again on a revisit');
    t.ok(page.visible('.wb-summary'), 'the summary is shown');
    t.eq(page.text('.wb-summary-total'), '15,000 / 15,000 points');
    t.eq(page.$$('.wb-chip').map(function (c) { return c.tagName; }), ['BUTTON', 'BUTTON', 'BUTTON']);
    t.eq(page.$('.wb-img').alt, rounds[0].title, 'a revisit starts on the first photo');
    t.eq(t.store.get(DONE), done, 'the recorded result is untouched');
    page.clickText('Results', '.wb-summary');
    t.eq(page.modalTitle(), 'Human compass!');
  });

  T.test('the summary lets every photo be reviewed, by row or by chip', async function (t) {
    var rounds = (await t.puzzle(SLUG, DAY)).rounds;
    var guesses = [spot(rounds[0]), antipode(rounds[1]), { lat: rounds[2].lat > 0 ? rounds[2].lat - 25 : rounds[2].lat + 25, lon: rounds[2].lon }];
    seed(t, rounds, guesses);                        // all three answered, but no result recorded yet
    var page = await ready(await t.open('games/' + SLUG + '/?day=' + DAY));
    var want = expected(rounds, guesses, 6), done = t.store.get(DONE);
    t.eq([done.won, done.score, done.summary], [want.total >= 9000, want.total, num(want.total) + ' pts'], 'a finished day without a result gets one');
    t.ok(!page.modal(), 'no dialog is open');
    t.eq(page.text('.wb-summary h2'), heading(want.total));
    t.eq(page.texts('.wb-chip'), want.res.map(function (r, i) { return (i + 1) + ' · ' + num(r.pts); }));
    t.eq(page.$$('.wb-chip').map(function (c) { return c.getAttribute('aria-label'); }),
      want.res.map(function (r, i) { return 'Photo ' + (i + 1) + ', ' + num(r.pts) + ' points'; }));
    t.eq(page.texts('.wb-row-pts'), want.res.map(function (r) { return num(r.pts) + dots(r.pts); }));
    t.eq(page.$$('.wb-thumb').map(function (im) { return im.getAttribute('src'); }), rounds.map(function (r) { return T.root + r.photo; }));
    t.match(page.text('.wb-summary .su-countdown'), /^Next puzzle in \d\d:\d\d:\d\d$/);
    function showing(i) {
      var r = rounds[i];
      t.eq(page.$('.wb-img').getAttribute('src'), T.root + r.photo, 'photo ' + (i + 1) + ' is on screen');
      t.eq(page.$('.wb-img').alt, r.title);
      t.includes(page.text('.wb-credit'), norm(r.author));
      t.eq(page.text('.wb-headline'), dist(want.res[i].km) + ' away +' + num(want.res[i].pts));
      t.eq(page.text('.wb-place'), r.place + ' — ' + verdict(want.res[i].pts));
      t.eq(page.$$('.wb-row').map(function (row) { return row.getAttribute('aria-pressed'); }), [0, 1, 2].map(function (n) { return String(n === i); }));
      t.eq(page.$$('.wb-chip').map(function (c) { return c.getAttribute('aria-pressed'); }), [0, 1, 2].map(function (n) { return String(n === i); }));
      t.ok(page.$$('.wb-row')[i].classList.contains('is-current'), 'the row of the photo on screen is highlighted');
    }
    showing(0);
    page.$$('.wb-row')[1].click();
    showing(1);
    await painted(page);
    var truth = markAt(page, '.wb-truth'), at = pointOf(page, rounds[1].lat, rounds[1].lon);
    t.ok(near(truth.x, at.x, 0.6) && near(truth.y, at.y, 0.6), 'the map shows that photo\'s answer');
    page.$$('.wb-chip')[2].click();
    showing(2);
    page.$$('.wb-chip')[0].click();
    showing(0);
    t.eq(saved(t).guesses, guesses, 'reviewing changes nothing');
    // The game is over: the map can be explored but takes no more pins.
    var v = view(page);
    clickMap(page, v.left + 40, v.top + 40);
    page.key('Enter', MAP);
    page.key('Enter');
    await painted(page);
    t.eq(saved(t).guesses, guesses);
    t.ok(page.visible('.wb-summary') && !page.modal(), 'the summary is still there and no dialog opened');
  });

  T.test('"Photo credits" lists today\'s three photographs and every photo in the game', async function (t) {
    var rounds = (await t.puzzle(SLUG, DAY)).rounds, all = await t.json('resources/' + SLUG + '/credits.json');
    seed(t, rounds, rounds.map(spot));
    var page = await ready(await t.open('games/' + SLUG + '/?day=' + DAY));
    page.clickText('Photo credits', '.wb-summary');
    t.eq(page.modalTitle(), 'Photo credits');
    t.eq(page.texts('.whereabouts-credits h3'), ['Today’s photos', 'Every photo in the game']);
    var today = page.$$('.whereabouts-credits ul')[0];
    t.eq(Array.prototype.map.call(today.querySelectorAll('li'), function (li) { return norm(li.textContent); }),
      rounds.map(function (r) { return norm(r.title + ' — ' + r.author + ' · ' + r.license); }));
    t.eq(Array.prototype.map.call(today.querySelectorAll('a'), function (a) { return a.getAttribute('href'); }),
      rounds.reduce(function (out, r) { return out.concat([r.source_url, r.license_url]); }, []));
    await page.waitFor(function () { return page.$$('.whereabouts-credits ul').length === 2; }, 5000, 'the full list to load');
    var full = page.$$('.whereabouts-credits ul')[1].querySelectorAll('li');
    t.ok(all.photos.length >= 100, 'the credits file covers the whole game (' + all.photos.length + ' photos)');
    t.eq(full.length, all.photos.length);
    t.eq(norm(full[0].textContent), norm(all.photos[0].title + ' — ' + all.photos[0].author + ' · ' + all.photos[0].license));
    t.eq(full[0].querySelector('a').getAttribute('href'), all.photos[0].source_url);
    rounds.forEach(function (r) {
      t.ok(all.photos.some(function (p) { return p.source_url === r.source_url && p.author === r.author; }), '"' + r.title + '" is in the full list');
    });
    t.includes(page.text('.whereabouts-credits'), 'All photographs come from Wikimedia Commons');
    t.includes(page.text('.whereabouts-credits'), all.map);
    page.clickText('Close', '.su-modal');
    t.ok(!page.modal(), 'no dialog is open');
  });

  T.test('a result whose guesses are gone still shows the places, without scores', async function (t) {
    var rounds = (await t.puzzle(SLUG, DAY)).rounds;
    t.store.set(DONE, { won: true, score: 12345, summary: '12,345 pts', at: 1767700000000 });
    var page = await ready(await t.open('games/' + SLUG + '/?day=' + DAY));
    t.ok(page.visible('.wb-summary'), 'the summary is shown');
    t.eq(page.text('.wb-summary h2'), 'Today’s places');
    t.eq(page.text('.wb-total'), 'Played');
    t.eq(page.texts('.wb-chip'), ['1', '2', '3']);
    t.eq(page.texts('.wb-row-main b'), rounds.map(function (r) { return norm(r.place); }));
    t.eq(page.texts('.wb-row-sub'), rounds.map(function (r) { return norm('photo by ' + r.author + ' (' + r.license + ')'); }));
    t.includes(page.text('.wb-panel'), 'Your pin for this photo was not saved on this device.');
    t.ok(!pinShown(page) && shown(page.$('.wb-truth')), 'the answer is on the map, with no pin');
    t.eq(page.$$('.wb-summary .su-row button').map(function (b) { return b.textContent; }), ['Results', 'Photo credits'], 'nothing to share');
    page.clickText('Results', '.wb-summary');
    t.eq(page.modalTitle(), 'Whereabouts #6');
    t.includes(page.text('.su-modal'), 'You have already played today: 12,345 pts.');
    t.eq(t.store.get(DONE).score, 12345, 'the recorded result is left alone');
  });

  T.test('saved progress from a different set of photos is not reused', async function (t) {
    var rounds = (await t.puzzle(SLUG, DAY)).rounds;
    t.store.set(KEY, { ids: 'wold00001,wold00002,wold00003', guesses: [{ lat: 1, lon: 2 }, { lat: 3, lon: 4 }], seen: 2, pin: { lat: 5, lon: 6 } });
    var page = await ready(await t.open('games/' + SLUG + '/?day=' + DAY));
    t.eq(page.text('.wb-prompt'), 'Photo 1 of 3: where was it taken?');
    t.eq(page.text('.wb-total'), '0 / 15,000');
    t.ok(!pinShown(page), 'no pin on the map');
    // Nor is a guess that is not a place on Earth.
    seed(t, rounds, [{ lat: 123, lon: 0 }]);
    page = await ready(await t.open('games/' + SLUG + '/?day=' + DAY));
    t.eq(page.text('.wb-prompt'), 'Photo 1 of 3: where was it taken?');
    t.eq(page.texts('.wb-chip'), ['1', '2', '3']);
  });

  T.test('finishing today\'s puzzle counts towards the statistics and streak', async function (t) {
    var today = t.realDay(), s = await start(t, null), page = s.page, rounds = s.rounds;
    t.ok(!/archive/.test(page.text('.su-sub')), 'today is not marked as archive');
    t.match(page.text('.su-sub'), new RegExp('^#' + (today + 1) + ' · '));
    for (var i = 0; i < 3; i++) {
      await pinAt(page, rounds[i].lat, rounds[i].lon);
      await confirm(page);
      mainBtn(page).click();
    }
    await page.waitFor('.su-modal', 4000, 'the end card');
    var done = t.store.get(SLUG + ':done:' + today);
    t.eq([done.won, done.score, done.summary], [true, 15000, '15,000 pts']);
    t.eq(t.store.get(SLUG + ':stats'), { played: 1, won: 1, streak: 1, best: 1, lastWonDay: today });
    t.eq(page.texts('.su-modal .su-stat b'), ['1', '100%', '1', '1']);
    t.eq(page.shared.length, 0);
    page.clickText('Share', '.su-modal');
    t.eq(page.shared[0].split('\n')[0], 'Whereabouts #' + (today + 1) + ' — 15,000 / 15,000');
    page.closeModal();
    page.clickText('Statistics');
    t.match(page.modalTitle(), /Whereabouts statistics/);
    t.includes(page.text('.su-modal'), '15,000 pts');
  });

  T.test('a poor score today is a loss and ends the streak', async function (t) {
    var today = t.realDay(), rounds = (await t.puzzle(SLUG, today)).rounds;
    t.store.set(SLUG + ':stats', { played: 4, won: 3, streak: 2, best: 2, lastWonDay: today - 1 });
    seed(t, rounds, [antipode(rounds[0]), antipode(rounds[1])], 2, today);
    var page = await ready(await t.open('games/' + SLUG + '/'));
    t.eq(page.text('.wb-prompt'), 'Photo 3 of 3: where was it taken?');
    var far = antipode(rounds[2]);
    await pinAt(page, far.lat, far.lon, false);
    await confirm(page);
    t.eq(mainBtn(page).textContent, 'See results');
    var done = t.store.get(SLUG + ':done:' + today), want = expected(rounds, t.store.get(SLUG + ':state:' + today).guesses, today + 1);
    t.ok(want.total < 100, 'next to nothing scored (' + want.total + ')');
    t.eq([done.won, done.score], [false, want.total]);
    t.eq(t.store.get(SLUG + ':stats'), { played: 5, won: 3, streak: 0, best: 2, lastWonDay: today - 1 });
    mainBtn(page).click();
    await page.waitFor('.su-modal');
    t.eq(page.modalTitle(), 'Off the map');
    t.eq(page.texts('.su-modal .su-stat b'), ['5', '60%', '0', '2']);
  });

  T.test('fits a phone screen: no sideways scrolling while guessing, on the reveal or on the summary', async function (t) {
    var rounds = (await t.puzzle(SLUG, DAY)).rounds, stage = document.getElementById('stage');
    var was = [stage.style.width, stage.style.height];
    try {
      var widths = [420, 360, 320];
      for (var i = 0; i < widths.length; i++) {
        var w = widths[i];
        t.viewport(w, 700);
        t.store.del(KEY); t.store.del(DONE);
        var page = await ready(await t.open('games/' + SLUG + '/?day=' + DAY));
        t.eq(page.doc.documentElement.clientWidth <= w, true);
        fits(t, page, w + ' px, guessing');
        var v = view(page);
        t.ok(v.W >= 250 && v.H >= 200, w + ' px: the map is a usable size (' + v.W + ' × ' + v.H + ')');
        page.key('ArrowDown', MAP);
        fits(t, page, w + ' px, with a pin');
        page.click('.wb-photo-btn');
        fits(t, page, w + ' px, photo enlarged');
        page.key('Escape');
        seed(t, rounds, [antipode(rounds[0])], 0);
        page = await ready(await t.open('games/' + SLUG + '/?day=' + DAY));
        await page.waitFor('.wb-result');
        fits(t, page, w + ' px, reveal');
        seed(t, rounds, [antipode(rounds[0]), spot(rounds[1]), spot(rounds[2])]);
        page = await ready(await t.open('games/' + SLUG + '/?day=' + DAY));
        fits(t, page, w + ' px, summary');
        page.clickText('Results', '.wb-summary');
        fits(t, page, w + ' px, end card');
        page.closeModal();
        page.clickText('Photo credits', '.wb-summary');
        await page.waitFor(function () { return page.$$('.whereabouts-credits ul').length === 2; }, 5000, 'the full list to load');
        fits(t, page, w + ' px, photo credits');
        var box = page.$('.whereabouts-credits');
        t.ok(box.scrollWidth <= box.clientWidth + 1, w + ' px: long photo titles wrap inside the credits list');
      }
    } finally {
      stage.style.width = was[0];
      stage.style.height = was[1];
    }
  });
});
