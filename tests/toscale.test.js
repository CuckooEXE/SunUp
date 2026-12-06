/* To Scale: five rounds a day. Resize the green silhouette until it is true to scale beside the reference. */
T.suite('toscale', function () {
  'use strict';
  var SLUG = 'toscale';
  var DAY = 5;                       // an archive day: results are recorded but leave the streak alone
  var KEY = SLUG + ':state:' + DAY, DONE = SLUG + ':done:' + DAY;
  var RANGE = Math.log(10);          // the slider runs from a tenth of the reference to ten times it
  var STEP = Math.log(1.02);         // one press of + or − is 2%
  var SLIDER_MAX = 400, FLOOR = 22;  // slider steps; height of the ground strip in px
  var STAGE = '.toscale-stage', TGT = '.toscale-tgt', REF = '.toscale-ref', GHOST = '.toscale-ghost', GRIP = '.toscale-grip';
  var SLIDER = '.toscale-slider', ACTION = '.toscale-action';
  var BIGGER = '.toscale-step[aria-label="Bigger"]', SMALLER = '.toscale-step[aria-label="Smaller"]';

  /* ----- the scoring rules and wording, written out again so the game is checked against them ----- */

  // 100 within 3%, nothing at four times out, a straight line between on a log scale.
  function score(guess, truth) {
    var off = Math.abs(Math.log(guess / truth)) / Math.LN2, free = Math.log(1.03) / Math.LN2;
    return Math.round(100 * Math.min(1, Math.max(0, 1 - Math.max(0, off - free) / (2 - free))));
  }
  function tier(s) { return s >= 90 ? 'good' : s >= 70 ? 'near' : s >= 40 ? 'far' : 'miss'; }
  var SQUARE = { good: '🟩', near: '🟨', far: '🟧', miss: '🟥' };
  function verdict(s) {
    return s === 100 ? 'Dead on' : s >= 90 ? 'Sharp eye' : s >= 70 ? 'Close' : s >= 40 ? 'In the neighbourhood' : s > 0 ? 'Way off' : 'Not even close';
  }
  function cardHeading(total) { return total >= 450 ? 'Eagle-eyed' : total >= 350 ? 'Well judged' : total >= 200 ? 'Rough sketch' : 'Out of proportion'; }
  function size(m, sig) {
    var unit = m < 0.01 ? 'mm' : m < 1 ? 'cm' : m >= 1000 ? 'km' : 'm';
    var v = unit === 'mm' ? m * 1000 : unit === 'cm' ? m * 100 : unit === 'km' ? m / 1000 : m;
    return Number(v.toPrecision(sig || 3)) + ' ' + unit;
  }
  function phrase(obj) {
    var k = obj.measure || obj.dimension;
    return size(obj.size, 5) + (k === 'length' ? ' long' : k === 'width' ? ' wide' : k === 'diameter' ? ' across' : k === 'wingspan' ? ' wingspan' : ' tall');
  }
  function arrowFor(obj) { return (obj.dimension === 'height' ? '\u2195\uFE0E' : '\u2194\uFE0E') + ' ' + (obj.measure || obj.dimension); }
  function miss(guess, truth) {
    var r = guess / truth;
    if (Math.abs(Math.log(r)) <= Math.log(1.03) + 1e-9) return 'spot on';
    var way = r > 1 ? 'big' : 'small', f = r > 1 ? r : 1 / r;
    if (f >= 2) return (f >= 10 ? Math.round(f) : Number(f.toFixed(1))) + '× too ' + way;
    return Math.max(1, Math.round(Math.abs(r - 1) * 100)) + '% too ' + way;
  }
  function marks(rounds, done) {
    return done.map(function (d, k) { return SQUARE[tier(d.s)] + (d.s === 100 ? '' : d.g > rounds[k].target.size ? '↑' : '↓'); }).join(' ');
  }
  function shareText(number, rounds, done, total) {
    return 'To Scale #' + number + ' · ' + total + '/500' + (done.length ? '\n' + marks(rounds, done) : '');
  }
  function sum(done) { return done.reduce(function (a, d) { return a + d.s; }, 0); }

  /* ----- reading and working the page ----- */

  function near(a, b, tol) { return Math.abs(a - b) <= (tol === undefined ? 1e-6 : tol); }
  function norm(s) { return String(s).replace(/\s+/g, ' ').trim(); }
  function ratioOf(r) { return r.target.size / r.reference.size; }
  function sliderT(v) { return v / SLIDER_MAX * 2 * RANGE - RANGE; }
  // The slider position closest to making the target `ratio` times the reference.
  function sliderFor(ratio) { return Math.max(0, Math.min(SLIDER_MAX, Math.round((Math.log(ratio) + RANGE) / (2 * RANGE) * SLIDER_MAX))); }
  // A slider position about `factor` times out: too big if that fits on the slider, else too small.
  function wrongBy(ratio, factor) { return sliderFor(ratio * factor <= 10 ? ratio * factor : ratio / factor); }
  function setSlider(page, v) { page.fill(SLIDER, String(v)); }
  function state(t) { return t.store.get(KEY); }
  function live(t) { var st = state(t); return st && st.live; }
  // Where a figure has been drawn: px from the left of the stage, px above its bottom edge, and its size.
  function fig(page, sel) {
    var s = page.$(sel).style;
    return { left: parseFloat(s.left), bottom: parseFloat(s.bottom), w: parseFloat(s.width), h: parseFloat(s.height) };
  }
  function sameBox(a, b, tol) {
    return near(a.left, b.left, tol || 0.01) && near(a.bottom, b.bottom, tol || 0.01) && near(a.w, b.w, tol || 0.01) && near(a.h, b.h, tol || 0.01);
  }
  // The on-screen length of the dimension that is being compared (the bracketed one).
  function measured(obj, box) { return obj.dimension === 'height' ? box.h : box.w; }
  // How many times the reference a figure is drawn, by the measured dimension of each.
  function drawnRatio(page, round, sel) { return measured(round.target, fig(page, sel || TGT)) / measured(round.reference, fig(page, REF)); }
  function centre(page, sel) {
    var r = page.$(sel).getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }
  function has(page, cls) { return page.$(STAGE).classList.contains(cls); }
  function doubleClick(page, sel) { page.$(sel).dispatchEvent(new page.win.MouseEvent('dblclick', { bubbles: true, cancelable: true })); }
  function caps(page) {
    return page.$$('.toscale-cap').map(function (c) { return Array.prototype.map.call(c.children, function (x) { return norm(x.textContent); }); });
  }
  function pips(page) { return page.$$('.toscale-pip').map(function (p) { return p.className.replace('toscale-pip', '').trim(); }); }
  // The reveal cannot be skipped for 0.6 s after locking in (so that a double tap does not), then the button moves on.
  async function next(page) {
    await page.sleep(640);
    page.click(ACTION);
  }

  /* ----- starting a page ----- */

  async function ready(page) {
    await page.waitFor(function () {
      return page.has('.toscale-summary') || (page.has(TGT) && parseFloat(page.$(TGT).style.width) > 0);
    }, 8000, 'the game to draw itself');
    return page;
  }
  // day: a number, or null for today's puzzle (no ?day in the address).
  async function open(t, day) {
    return ready(await t.open('games/' + SLUG + '/' + (day === null ? '' : '?day=' + (day === undefined ? DAY : day))));
  }
  async function start(t, day) {
    var rounds = (await t.puzzle(SLUG, day === null ? t.realDay() : day === undefined ? DAY : day)).rounds;
    return { page: await open(t, day), rounds: rounds };
  }
  // Saved progress with the first n rounds answered `factor` times too big (1 = exactly right).
  function seed(t, rounds, n, factor, day) {
    var done = rounds.slice(0, n).map(function (r) {
      var g = r.target.size * (factor || 1);
      return { g: g, s: score(g, r.target.size) };
    });
    t.store.set(SLUG + ':state:' + (day === undefined ? DAY : day), { done: done, live: null });
    return done;
  }
  function fits(t, page, label) {
    var de = page.doc.documentElement;
    t.ok(de.scrollWidth <= de.clientWidth, label + ': the page is ' + de.scrollWidth + ' px wide in a ' + de.clientWidth + ' px window');
    ['.su-bar', '.toscale-top', STAGE, '.toscale-cap', '.toscale-controls', SLIDER, '.toscale-step', ACTION, '.toscale-reveal', '.toscale-facts',
      '.toscale-summary', '.toscale-row', '.toscale-pill', '.su-modal'].forEach(function (sel) {
      page.$$(sel).forEach(function (el) {
        var r = el.getBoundingClientRect();
        if (!r.width) return;
        t.ok(r.left >= -0.5 && r.right <= de.clientWidth + 0.5, label + ': ' + sel + ' stays on screen (' + r.left.toFixed(1) + ' to ' + r.right.toFixed(1) + ')');
      });
    });
  }

  /* ================= the tests ================= */

  T.test('the scoring rules and wording used by these tests are the published ones', async function (t) {
    t.eq([score(1, 1), score(1.03, 1), score(1 / 1.03, 1), score(1.1, 1), score(1.5, 1), score(2, 1), score(0.5, 1), score(3, 1), score(4, 1), score(0.2, 1)],
      [100, 100, 100, 95, 72, 51, 51, 21, 0, 0]);
    t.eq([tier(100), tier(90), tier(89), tier(70), tier(69), tier(40), tier(39), tier(0)], ['good', 'good', 'near', 'near', 'far', 'far', 'miss', 'miss']);
    t.eq([size(2.74, 5), size(0.074, 5), size(0.0085, 5), size(8849, 5), size(115.9, 5), size(2.912345, 3), size(0.297, 3)],
      ['2.74 m', '7.4 cm', '8.5 mm', '8.849 km', '115.9 m', '2.91 m', '29.7 cm']);
    t.eq([miss(1.02, 1), miss(1.5, 1), miss(0.8, 1), miss(2.94, 1), miss(1, 12.4), miss(1.04, 1)],
      ['spot on', '50% too big', '20% too small', '2.9× too big', '12× too small', '4% too big']);
    t.eq(phrase({ dimension: 'length', measure: 'diameter', size: 0.074 }), '7.4 cm across');
    t.eq(phrase({ dimension: 'height', size: 115.9 }), '115.9 m tall');
    t.eq([sliderFor(1), sliderFor(0.1), sliderFor(10), sliderFor(2)], [200, 0, 400, 260]);
  });

  T.test('first visit shows the help, with the "Inspired by" credit', async function (t) {
    t.store.del(SLUG + ':seenHelp');
    var page = await t.open('games/' + SLUG + '/?day=' + DAY, { wait: '.su-modal' });
    t.match(page.modalTitle(), /How to play To Scale/);
    var help = page.text('.su-modal');
    t.includes(help, 'Inspired by Size It Up');
    t.includes(help, 'Resize it with the round handle on its corner, the slider, or + and −.');
    t.includes(help, 'Drag the green shape itself to move it');
    t.includes(help, 'Double-tap it to send it back.');
    t.includes(help, '350 or more counts as a win');
    page.clickText('Got it');
    t.ok(!page.modal(), 'help closes');
    await page.reload();
    await ready(page);
    t.ok(!page.modal(), 'help is not shown a second time');
    page.clickText('How to play');
    t.match(page.modalTitle(), /How to play To Scale/, 'the ? button reopens it');
  });

  T.test('a new day starts on round 1: two silhouettes on one ground, and no sizes given away', async function (t) {
    var s = await start(t), page = s.page, r = s.rounds[0];
    t.eq(page.text('.su-title h1'), 'To Scale');
    t.match(page.text('.su-sub'), /^#6 · Jan 6, 2026 · archive$/);
    t.eq(s.rounds.length, 5);
    t.eq(page.text('.toscale-round'), 'Round 1 of 5');
    t.eq(page.text('.toscale-score'), 'Score 0');
    t.eq(pips(page), ['is-now', '', '', '', '']);
    t.eq(caps(page), [['Reference', r.reference.name, arrowFor(r.reference)], ['Resize this', r.target.name, arrowFor(r.target)]]);
    t.eq(page.$(STAGE).getAttribute('aria-label'), 'Reference: ' + r.reference.name + '. To resize: ' + r.target.name + '.');
    t.eq(page.$(SLIDER).getAttribute('aria-label'), 'Size of ' + r.target.name);
    t.eq(page.text(ACTION), 'Lock in');
    t.ok(page.visible(SLIDER) && page.visible(BIGGER) && page.visible(SMALLER) && page.visible(GRIP), 'slider, +, − and the round handle are there');
    t.ok(!page.visible('.toscale-reveal') && !page.visible(GHOST), 'nothing is revealed yet');
    var ref = fig(page, REF), tgt = fig(page, TGT), W = page.$(STAGE).clientWidth, H = page.$(STAGE).clientHeight;
    t.eq([ref.bottom, tgt.bottom], [FLOOR, FLOOR], 'both stand on the ground');
    t.ok(ref.left >= 0 && tgt.left > ref.left + ref.w && tgt.left + tgt.w <= W, 'side by side, inside the stage, reference on the left');
    t.ok(ref.h <= H - FLOOR && tgt.h <= H - FLOOR, 'neither pokes out of the top');
    t.ok(!has(page, 'is-moved') && !has(page, 'is-locked'), 'the shape is at home and the round is open');
    var grip = page.$(GRIP).style;
    t.ok(near(parseFloat(grip.left), tgt.left + tgt.w, 0.01) && near(parseFloat(grip.bottom), tgt.bottom + tgt.h, 0.01), 'the round handle sits on the shape\'s top corner');
    t.ok(near(parseFloat(page.$('.toscale-grid:not(.toscale-grid-fine)').style.backgroundSize), measured(r.reference, ref), 0.01),
      'one grid square is the reference\'s own size');
    // A bracket marks the dimension that counts: upright beside a height, lying under a length.
    t.eq([page.$('.toscale-rule-ref').classList.contains('is-tall'), page.$('.toscale-rule-tgt').classList.contains('is-tall')],
      [r.reference.dimension === 'height', r.target.dimension === 'height']);
    var rule = page.$('.toscale-rule-tgt').style, tall = r.target.dimension === 'height';
    t.ok(measured(r.target, tgt) <= 3 || near(parseFloat(tall ? rule.height : rule.width), measured(r.target, tgt), 0.01), 'and is as long as the shape');
    // Before locking in, neither real size nor the facts about the objects are anywhere in the page.
    var html = page.doc.documentElement.outerHTML;
    [phrase(r.target), phrase(r.reference), r.target.note, r.reference.note].forEach(function (secret) {
      t.ok(html.indexOf(secret) === -1, '"' + secret + '" is not in the page before the round is locked in');
    });
    t.eq(state(t), null, 'nothing is saved until the player does something');
  });

  T.test('every round starts at a clearly wrong size, the same one on every visit', async function (t) {
    var s = await start(t), page = s.page, r0 = s.rounds[0];
    var first = { slider: page.$(SLIDER).value, tgt: fig(page, TGT) };
    await page.reload();
    await ready(page);
    t.eq(page.$(SLIDER).value, first.slider, 'the same starting size after a reload');
    t.ok(sameBox(fig(page, TGT), first.tgt), 'and it is drawn in the same place at the same size');
    t.ok(near(Math.log(drawnRatio(page, r0)), sliderT(Number(first.slider)), 0.02) || measured(r0.target, first.tgt) <= 3, 'the slider shows the size that is drawn');
    for (var i = 0; i < 5; i++) {
      var r = s.rounds[i];
      t.eq(page.text('.toscale-round'), 'Round ' + (i + 1) + ' of 5');
      page.click(ACTION);                    // lock in the starting size untouched
      var d = state(t).done[i], out = Math.abs(Math.log(d.g / r.target.size)), startRatio = d.g / r.reference.size;
      t.ok(out >= Math.log(1.4) - 1e-9, 'round ' + (i + 1) + ' starts at least 40% out (' + miss(d.g, r.target.size) + ')');
      t.ok(startRatio >= 1 / 7 - 1e-9 && startRatio <= 7 + 1e-9, 'and between a seventh of the reference and seven times it (' + startRatio.toFixed(2) + ')');
      t.ok(d.s < 100 && d.s === score(d.g, r.target.size), 'so an untouched round never scores full marks (' + d.s + ')');
      await next(page);
    }
    await page.waitFor('.toscale-summary');
    t.eq(t.store.get(DONE).score, sum(state(t).done));
  });

  T.test('the slider sets the size: the two shapes share one scale', async function (t) {
    var s = await start(t), page = s.page, r = s.rounds[0], W = page.$(STAGE).clientWidth;
    setSlider(page, 200);
    t.eq(live(t), { r: 0, t: 0, x: 0, y: 0 }, 'the size is saved as it is set');
    t.ok(near(drawnRatio(page, r), 1, 1e-3), 'slider in the middle: the same size as the reference');
    t.eq(page.$(SLIDER).getAttribute('aria-valuetext'), '1 times the reference');
    var refMid = fig(page, REF);
    setSlider(page, 260);
    t.ok(near(live(t).t, sliderT(260), 1e-12), 'the saved size is the slider\'s');
    t.ok(near(drawnRatio(page, r), Math.exp(sliderT(260)), 2e-3), 'slider at 260 of 400: twice the reference');
    t.eq(page.$(SLIDER).getAttribute('aria-valuetext'), '2 times the reference');
    t.eq(page.$(SLIDER).value, '260');
    setSlider(page, 400);
    t.ok(near(live(t).t, RANGE, 1e-12), 'the saved size is the top of the range');
    t.eq(page.$(SLIDER).getAttribute('aria-valuetext'), '10 times the reference');
    t.ok(near(drawnRatio(page, r), 10, 0.02), 'slider at the top: ten times the reference');
    var ref = fig(page, REF), tgt = fig(page, TGT);
    t.ok(measured(r.reference, ref) < measured(r.reference, refMid) / 2, 'the scene zooms out to make room: the reference shrinks');
    t.ok(ref.left >= 0 && tgt.left + tgt.w <= W + 0.01 && tgt.h <= page.$(STAGE).clientHeight - FLOOR + 0.01, 'and both still fit on the stage');
    t.eq([ref.bottom, tgt.bottom], [FLOOR, FLOOR]);
    setSlider(page, 0);
    t.ok(near(live(t).t, -RANGE, 1e-12), 'the saved size is the bottom of the range');
    t.eq(page.$(SLIDER).getAttribute('aria-valuetext'), '0.1 times the reference');
    t.ok(sameBox(fig(page, REF), refMid, 0.05) || measured(r.reference, fig(page, REF)) >= measured(r.reference, refMid) - 0.05,
      'small targets leave the reference at its full size');
    t.ok(!has(page, 'is-moved'), 'the slider resizes; it does not move the shape');
    t.eq(state(t).done, [], 'and nothing is locked in');
  });

  T.test('+ and − buttons step by 2%, once per press, and repeat while held down', async function (t) {
    var s = await start(t), page = s.page, r = s.rounds[0];
    setSlider(page, 200);
    page.click(BIGGER);                           // a click with no press before it: keyboard or assistive technology
    t.ok(near(live(t).t, STEP, 1e-12), 'a keyboard click on + is one step of 2%');
    t.ok(near(drawnRatio(page, r), 1.02, 1e-3), 'the shape is drawn 2% bigger than the reference');
    t.ok(has(page, 'is-smooth'), 'steps glide rather than jump');
    page.tap(BIGGER);                             // a real press: pointer down, up, then the click it causes
    t.ok(near(live(t).t, 2 * STEP, 1e-12), 'a press on + is one step, not two');
    page.tap(SMALLER); page.tap(SMALLER); page.tap(SMALLER);
    t.ok(near(live(t).t, -STEP, 1e-12), 'three presses on − are three steps down');
    t.eq(page.$(SLIDER).value, String(Math.round((RANGE - STEP) / (2 * RANGE) * SLIDER_MAX)), 'the slider follows');
    // Hold + down: one step at once, then a stream of them until it is let go.
    var t0 = live(t).t, c = centre(page, BIGGER);
    page.pointer(BIGGER, 'pointerdown', c.x, c.y);
    t.ok(near(Math.log(drawnRatio(page, r)), t0 + STEP, 1e-3), 'the first step is immediate');
    await page.waitFor(function () { return Math.log(drawnRatio(page, r)) >= t0 + 5 * STEP - 1e-3; }, 8000, 'the held + button to repeat');
    page.pointer(BIGGER, 'pointerup', c.x, c.y);
    var held = live(t).t, steps = (held - t0) / STEP;
    t.ok(steps >= 5 && near(steps, Math.round(steps), 1e-6), 'a whole number of steps was taken while holding (' + steps.toFixed(3) + ')');
    await page.sleep(220);
    t.ok(near(Math.log(drawnRatio(page, r)), held, 1e-3), 'letting go stops it');
    t.eq(live(t).t, held);
    // Sliding off the button while holding stops it too.
    c = centre(page, SMALLER);
    page.pointer(SMALLER, 'pointerdown', c.x, c.y);
    await page.waitFor(function () { return Math.log(drawnRatio(page, r)) <= held - 3 * STEP + 1e-3; }, 8000, 'the held − button to repeat');
    page.pointer(SMALLER, 'pointerleave', c.x + 60, c.y);
    var left = live(t).t;
    t.ok(left <= held - 3 * STEP + 1e-9, 'the size was saved when the finger left');
    await page.sleep(220);
    t.ok(near(Math.log(drawnRatio(page, r)), left, 1e-3), 'and it no longer changes');
    // The ends of the range.
    setSlider(page, 400);
    page.tap(BIGGER);
    t.ok(near(live(t).t, RANGE, 1e-12), '+ stops at ten times the reference');
    setSlider(page, 0);
    page.tap(SMALLER);
    t.ok(near(live(t).t, -RANGE, 1e-12), '− stops at a tenth of it');
  });

  T.test('keyboard: + and − (also = and _) resize, except behind a dialog', async function (t) {
    var s = await start(t), page = s.page, r = s.rounds[0];
    setSlider(page, 200);
    page.$(SLIDER).blur();
    page.key('+');
    t.ok(near(live(t).t, STEP, 1e-12), '+ is one step up');
    t.ok(near(drawnRatio(page, r), 1.02, 1e-3), 'the shape is drawn 2% bigger than the reference');
    page.key('=');
    t.ok(near(live(t).t, 2 * STEP, 1e-12), '= (the unshifted + key) too');
    page.key('-');
    page.key('_');
    page.key('-');
    t.ok(near(live(t).t, -STEP, 1e-12), '− and _ step down');
    page.key('+', SLIDER);
    t.ok(near(live(t).t, 0, 1e-12), 'the keys work with the slider focused');
    page.key('+', null, { ctrlKey: true });
    page.key('-', null, { metaKey: true });
    t.ok(near(live(t).t, 0, 1e-12), 'browser zoom shortcuts are left alone');
    page.key('a'); page.key('ArrowUp'); page.key('Enter');
    t.ok(near(live(t).t, 0, 1e-12) && state(t).done.length === 0, 'other keys do nothing');
    page.clickText('How to play');
    page.key('+');
    t.ok(near(live(t).t, 0, 1e-12), 'keys do not resize the shape behind an open dialog');
    page.closeModal();
    page.key('+');
    t.ok(near(live(t).t, STEP, 1e-12), 'one step up from the reference\'s size');
    t.ok(!has(page, 'is-moved'), 'the shape is not marked as moved');
  });

  T.test('the round handle resizes: out and up is bigger, in and down is smaller', async function (t) {
    var s = await start(t), page = s.page, r = s.rounds[0];
    setSlider(page, 200);
    var box0 = fig(page, TGT), c = centre(page, GRIP);
    page.pointer(GRIP, 'pointerdown', c.x, c.y);
    t.ok(has(page, 'is-dragging'), 'the stage shows a drag is under way');
    t.eq(live(t).t, 0, 'nothing is saved until the handle is let go');
    page.pointer(GRIP, 'pointermove', c.x + 20, c.y - 20);
    var mid = fig(page, TGT);
    t.ok(mid.w > box0.w && mid.h > box0.h, 'the shape grows as the handle is pulled out');
    page.pointer(GRIP, 'pointermove', c.x + 40, c.y - 40);
    page.pointer(GRIP, 'pointerup', c.x + 40, c.y - 40);
    t.ok(!has(page, 'is-dragging'), 'the drag mark is gone on release');
    var box1 = fig(page, TGT), t1 = live(t).t;
    t.ok(t1 > 0.1, 'pulling the handle out and up made it bigger (ln ratio ' + t1.toFixed(3) + ')');
    t.ok(box1.w > mid.w && box1.h > mid.h, 'and it kept growing as the handle went further');
    t.ok(near(box1.w / box1.h, box0.w / box0.h, 1e-3), 'the shape keeps its proportions');
    t.ok(near(Math.log(drawnRatio(page, r)), t1, 1e-3), 'what is drawn is what is saved');
    t.eq([live(t).x, live(t).y], [0, 0]);
    t.ok(!has(page, 'is-moved') && box1.bottom === FLOOR, 'resizing does not move it: it stays on the ground at its home spot');
    var grip = page.$(GRIP).style;
    t.ok(near(parseFloat(grip.left), box1.left + box1.w, 0.01) && near(parseFloat(grip.bottom), box1.bottom + box1.h, 0.01), 'the handle stays on the corner');
    t.eq(page.$(SLIDER).value, String(sliderFor(Math.exp(t1))), 'the slider follows the handle');
    page.drag(GRIP, null, { dx: -90, dy: 90 }, 6);
    var t2 = live(t).t;
    t.ok(t2 < t1 - 0.2, 'pushing it in and down made it smaller (ln ratio ' + t2.toFixed(3) + ')');
    page.drag(GRIP, null, { dx: 30, dy: 0 }, 3);
    t.ok(live(t).t > t2 + 0.02, 'a sideways pull alone still resizes');
    var t3 = live(t).t;
    page.drag(GRIP, null, { dx: 0, dy: -30 }, 3);
    t.ok(live(t).t > t3 + 0.02, 'and so does a straight pull upwards');
    page.drag(GRIP, null, { dx: 4000, dy: -4000 }, 8);
    t.ok(near(live(t).t, RANGE, 1e-12), 'the handle cannot go past ten times the reference');
    // A right-click on the handle does nothing.
    c = centre(page, GRIP);
    page.pointer(GRIP, 'pointerdown', c.x, c.y, { button: 2, buttons: 2 });
    page.pointer(GRIP, 'pointermove', c.x - 50, c.y + 50, { button: 2, buttons: 2 });
    page.pointer(GRIP, 'pointerup', c.x - 50, c.y + 50, { button: 2 });
    t.ok(near(live(t).t, RANGE, 1e-12), 'the saved size is the top of the range');
  });

  T.test('dragging the green shape carries it: it moves, keeps its size, and never sinks below the ground', async function (t) {
    var s = await start(t), page = s.page, r = s.rounds[0], stage = page.$(STAGE), W = stage.clientWidth, H = stage.clientHeight;
    setSlider(page, 200);
    var home = fig(page, TGT), ref = fig(page, REF), c = centre(page, TGT);
    t.ok(!has(page, 'is-moved'), 'the shape is not marked as moved');
    page.pointer(TGT, 'pointerdown', c.x, c.y);
    t.ok(has(page, 'is-dragging'), 'the stage shows a drag is under way');
    page.pointer(TGT, 'pointermove', c.x - 25, c.y - 30);
    page.pointer(TGT, 'pointermove', c.x - 40, c.y - 50);
    var mid = fig(page, TGT);
    t.ok(near(mid.left, home.left - 40, 0.01) && near(mid.bottom, FLOOR + 50, 0.01), 'the shape follows the pointer: 40 px left, 50 px up');
    t.ok(near(mid.w, home.w, 0.01) && near(mid.h, home.h, 0.01), 'at the same size');
    t.ok(has(page, 'is-moved'), 'the stage is marked while the shape is away from home');
    t.eq([live(t).x, live(t).y], [0, 0], 'the position is saved on release, not before');
    page.pointer(TGT, 'pointerup', c.x - 40, c.y - 50);
    t.ok(!has(page, 'is-dragging'), 'the drag mark is gone on release');
    t.eq(live(t), { r: 0, t: 0, x: -40, y: 50 }, 'saved with the round: size unchanged, offset recorded');
    t.eq(page.$(SLIDER).value, '200', 'the slider has not moved');
    t.ok(sameBox(fig(page, REF), ref), 'the reference stays where it was');
    // The handle and the bracket travel with the shape.
    var now = fig(page, TGT), grip = page.$(GRIP).style, rule = page.$('.toscale-rule-tgt').style, tall = r.target.dimension === 'height';
    t.ok(near(parseFloat(grip.left), now.left + now.w, 0.01) && near(parseFloat(grip.bottom), now.bottom + now.h, 0.01), 'the handle comes along');
    t.ok(near(parseFloat(rule.left), tall ? now.left - 9 : now.left, 0.01) && near(parseFloat(rule.bottom), tall ? now.bottom : now.bottom - 11, 0.01), 'so does the bracket');
    // Down: it stops at the ground.
    c = centre(page, TGT);
    page.pointer(TGT, 'pointerdown', c.x, c.y);
    page.pointer(TGT, 'pointermove', c.x, c.y + 120);
    page.pointer(TGT, 'pointermove', c.x, c.y + 300);
    t.eq(fig(page, TGT).bottom, FLOOR, 'it cannot be pushed below the ground, even while it is held');
    page.pointer(TGT, 'pointerup', c.x, c.y + 300);
    t.eq(fig(page, TGT).bottom, FLOOR, 'and it rests on the ground when let go');
    t.eq(live(t), { r: 0, t: 0, x: -40, y: 0 });
    t.ok(has(page, 'is-moved'), 'still away from home sideways');
    // Sideways and up: a strip of it always stays on the stage.
    var keepW = Math.min(home.w, 28), keepH = Math.min(home.h, 28);
    page.drag(TGT, { dx: -3000, dy: 0 });
    t.ok(near(fig(page, TGT).left + home.w, keepW, 0.01), 'dragged far left, ' + keepW.toFixed(0) + ' px of it stay in view');
    page.drag(TGT, { dx: 6000, dy: 0 });
    t.ok(near(fig(page, TGT).left, W - keepW, 0.01), 'dragged far right, the same');
    page.drag(TGT, { dx: 0, dy: -3000 });
    t.ok(near(fig(page, TGT).bottom, H - keepH, 0.01), 'dragged far up, it stops with ' + keepH.toFixed(0) + ' px showing');
    t.ok(near(fig(page, TGT).w, home.w, 0.01) && live(t).t === 0, 'none of which resized it');
    // Double-click: back home.
    doubleClick(page, TGT);
    t.ok(sameBox(fig(page, TGT), home), 'a double-click sends it home');
    t.ok(!has(page, 'is-moved'), 'the shape is not marked as moved');
    t.eq(live(t), { r: 0, t: 0, x: 0, y: 0 });
    // Let go just above the ground and it settles onto it; from 10 px up it stays in the air.
    c = centre(page, TGT);
    page.pointer(TGT, 'pointerdown', c.x, c.y);
    page.pointer(TGT, 'pointermove', c.x, c.y - 9);
    t.eq(fig(page, TGT).bottom, FLOOR + 9, 'held 9 px up');
    page.pointer(TGT, 'pointerup', c.x, c.y - 9);
    t.eq(fig(page, TGT).bottom, FLOOR, 'released within 10 px of the ground: it drops onto it');
    t.eq([live(t).x, live(t).y], [0, 0]);
    t.ok(!has(page, 'is-moved'), 'the shape is not marked as moved');
    page.drag(TGT, { dx: 0, dy: -10 });
    t.eq(fig(page, TGT).bottom, FLOOR + 10, 'released 10 px up: it stays there');
    t.eq(live(t).y, 10);
    page.drag(TGT, { dx: -30, dy: 4 });
    t.eq([fig(page, TGT).bottom, live(t).x, live(t).y], [FLOOR, -30, 0], 'the snap is to the ground only; the sideways move is kept');
    // Resizing afterwards keeps the shape where it was carried to.
    page.drag(TGT, { dx: 0, dy: -60 });
    page.tap(BIGGER);
    t.ok(near(live(t).t, STEP, 1e-12) && live(t).x === -30 && live(t).y === 60, 'a step on + resizes it in place');
    t.eq(fig(page, TGT).bottom, FLOOR + 60);
    page.key('-');
    setSlider(page, 230);
    t.eq([live(t).x, live(t).y], [-30, 60], 'so do the keys and the slider');
    t.ok(has(page, 'is-moved'), 'the shape is marked as moved');
  });

  T.test('a reload mid-round restores the size, the carried position and the rounds already scored', async function (t) {
    var rounds = (await t.puzzle(SLUG, DAY)).rounds, done = seed(t, rounds.slice(0, 2), 2, 1.5);
    var page = await open(t), r = rounds[2];
    t.eq(page.text('.toscale-round'), 'Round 3 of 5');
    t.eq(page.text('.toscale-score'), 'Score ' + sum(done));
    t.eq(pips(page), ['is-near', 'is-near', 'is-now', '', '']);
    t.eq(caps(page)[1], ['Resize this', r.target.name, arrowFor(r.target)]);
    setSlider(page, 230);
    page.tap(BIGGER);
    page.drag(TGT, { dx: -36, dy: -44 });
    var saved = live(t), before = { tgt: fig(page, TGT), ref: fig(page, REF), slider: page.$(SLIDER).value };
    t.eq(saved, { r: 2, t: sliderT(230) + STEP, x: -36, y: 44 });
    await page.reload();
    await ready(page);
    t.eq(page.text('.toscale-round'), 'Round 3 of 5');
    t.ok(sameBox(fig(page, TGT), before.tgt), 'the shape is back at the same size, in the same place');
    t.ok(sameBox(fig(page, REF), before.ref), 'the reference is where it was too');
    t.ok(has(page, 'is-moved'), 'and is still marked as moved');
    t.eq(page.$(SLIDER).value, before.slider);
    t.eq(live(t), saved);
    t.eq(state(t).done, done);
    doubleClick(page, TGT);
    t.eq([live(t).t, live(t).x, live(t).y], [saved.t, 0, 0], 'it can still be sent home after the reload');
    page.drag(TGT, { dx: -36, dy: -44 });
    // Locking in sends it home for the reveal and scores the size that was set.
    page.click(ACTION);
    t.ok(!has(page, 'is-moved'), 'locked in: the shape goes home for the comparison');
    t.eq([fig(page, TGT).bottom, fig(page, GHOST).bottom], [FLOOR, FLOOR]);
    var st = state(t), g = r.reference.size * Math.exp(saved.t);
    t.eq(st.live, null);
    t.eq(st.done.length, 3);
    t.ok(near(st.done[2].g / g, 1, 1e-9), 'the guess is the size set before the reload');
    t.eq(st.done[2].s, score(st.done[2].g, r.target.size));
    // Reloading on the reveal goes on to the next round with the score kept.
    await page.reload();
    await ready(page);
    t.eq(page.text('.toscale-round'), 'Round 4 of 5');
    t.eq(page.text('.toscale-score'), 'Score ' + sum(st.done));
    t.ok(!has(page, 'is-moved') && !has(page, 'is-locked'), 'the shape is at home and the round is open');
    // A saved size from another round is not applied to this one.
    t.store.set(KEY, { done: st.done, live: { r: 1, t: 2.2, x: 50, y: 50 } });
    await page.reload();
    await ready(page);
    t.ok(!has(page, 'is-moved') && Math.abs(Math.log(drawnRatio(page, rounds[3])) - 2.2) > 0.05, 'a leftover from another round is ignored');
  });

  T.test('Lock in reveals the true size beside the guess; a double tap cannot skip it; Next round moves on', async function (t) {
    var s = await start(t), page = s.page, r = s.rounds[0], truth = r.target.size;
    setSlider(page, wrongBy(ratioOf(r), 2));
    var tt = live(t).t, g = r.reference.size * Math.exp(tt), pts = score(g, truth);
    t.ok(pts >= 49 && pts <= 53, 'twice out is worth about half marks (' + pts + ')');
    page.drag(TGT, { dx: -30, dy: -40 });
    page.click(ACTION);
    page.click(ACTION);                              // the second tap of a double tap
    t.eq(page.text('.toscale-round'), 'Round 1 of 5', 'a double tap on Lock in does not skip the reveal');
    t.ok(page.visible('.toscale-reveal'), 'the reveal is on screen');
    t.eq(page.text(ACTION), 'Next round');
    var st = state(t);
    t.eq(st.done.length, 1);
    t.ok(near(st.done[0].g / g, 1, 1e-9) && st.done[0].s === pts, 'the guess and its score are saved');
    t.eq(st.live, null);
    t.eq(t.store.get(DONE), null, 'the day is not finished after one round');
    // The stage: true size in green, the guess as a ghost, both at home on the ground, nothing left to drag.
    t.ok(has(page, 'is-locked') && !has(page, 'is-moved'), 'locked, and back at its home spot for the comparison');
    t.ok(page.visible(GHOST) && !page.visible(GRIP), 'the guess stays as a ghost and the handle goes');
    t.ok(near(drawnRatio(page, r), ratioOf(r), ratioOf(r) * 2e-3), 'the green shape is now true to scale (' + ratioOf(r).toFixed(3) + ' × the reference)');
    t.ok(near(drawnRatio(page, r, GHOST), Math.exp(tt), Math.exp(tt) * 2e-3), 'the ghost is the size that was guessed');
    t.eq([fig(page, TGT).bottom, fig(page, GHOST).bottom, fig(page, REF).bottom], [FLOOR, FLOOR, FLOOR]);
    var tb = fig(page, TGT), gb = fig(page, GHOST);
    t.ok(near(tb.left + tb.w / 2, gb.left + gb.w / 2, 0.01), 'ghost and true size share one spot');
    t.ok(!page.visible(SLIDER) && !page.visible(BIGGER) && !page.visible(SMALLER), 'the controls are put away');
    // The wording.
    t.eq(caps(page), [['Reference', r.reference.name, phrase(r.reference)], ['Actual size', r.target.name, phrase(r.target)]]);
    t.eq(page.text('.toscale-points b'), String(pts));
    t.eq(page.$('.toscale-points').className, 'toscale-points is-' + tier(pts));
    t.eq(page.texts('.toscale-facts p'), [
      verdict(pts),
      norm(r.target.name + ': ' + phrase(r.target) + ' · You guessed ' + size(g, 3) + ' (' + miss(g, truth) + ')'),
      norm(r.reference.name + ': ' + phrase(r.reference)),
      norm(r.target.note + ' ' + r.reference.note)
    ]);
    // Twice out, give or take the slider's last step: just under 2 is worded as a percentage.
    t.match(page.texts('.toscale-facts p')[1], /\((2(\.\d)?× too (big|small)|100% too big|50% too small)\)$/);
    t.eq(page.text('.toscale-score'), 'Score ' + pts);
    t.eq(pips(page), ['is-' + tier(pts), '', '', '', '']);
    // Nothing can be changed any more.
    page.key('+');
    page.drag(TGT, { dx: -40, dy: -40 });
    doubleClick(page, TGT);
    t.ok(!has(page, 'is-moved') && fig(page, TGT).bottom === FLOOR, 'the shape cannot be carried after locking in');
    t.eq(state(t).done.length, 1);
    t.eq(state(t).live, null);
    // Too soon: still the reveal. After a moment: round 2, a fresh pair.
    page.click(ACTION);
    t.eq(page.text('.toscale-round'), 'Round 1 of 5');
    await next(page);
    var r2 = s.rounds[1];
    t.eq(page.text('.toscale-round'), 'Round 2 of 5');
    t.eq(page.text(ACTION), 'Lock in');
    t.eq(pips(page), ['is-' + tier(pts), 'is-now', '', '', '']);
    t.eq(caps(page), [['Reference', r2.reference.name, arrowFor(r2.reference)], ['Resize this', r2.target.name, arrowFor(r2.target)]]);
    t.ok(!page.visible('.toscale-reveal') && !page.visible(GHOST) && page.visible(GRIP) && page.visible(SLIDER), 'the controls are back and the reveal is gone');
    t.ok(!has(page, 'is-locked') && !page.$(SLIDER).disabled && !page.$(BIGGER).disabled, 'the new round is open and its controls are enabled');
    t.eq(page.text('.toscale-score'), 'Score ' + pts);
    t.eq(state(t).done.length, 1, 'moving on does not lock anything in');
  });

  T.test('a game played well: full marks or close, a win, the result, end card, share text and summary', async function (t) {
    var s = await start(t), page = s.page, rounds = s.rounds, want = [];
    for (var i = 0; i < 5; i++) {
      var r = rounds[i], v = sliderFor(ratioOf(r)), tt = sliderT(v);
      t.eq(page.text('.toscale-round'), 'Round ' + (i + 1) + ' of 5');
      setSlider(page, v);                              // as close as the slider goes: within 0.6%
      if (i === 1) { page.key('+'); page.key('+'); page.key('+'); tt += 3 * STEP; }                       // then about 6% too big
      if (i === 2) { for (var k = 0; k < 5; k++) page.tap(SMALLER); tt -= 5 * STEP; }                      // or about 10% too small
      var g = r.reference.size * Math.exp(tt);
      want.push({ g: g, s: score(g, r.target.size) });
      page.click(ACTION);
      var d = state(t).done[i];
      t.ok(near(d.g / g, 1, 1e-9), 'round ' + (i + 1) + ': the guess saved is the size that was set (' + size(d.g, 4) + ')');
      t.eq(d.s, want[i].s, 'round ' + (i + 1) + ': score for ' + miss(g, r.target.size));
      t.eq(page.text('.toscale-points b'), String(want[i].s));
      t.eq(page.text('.toscale-verdict'), verdict(want[i].s));
      t.eq(page.text('.toscale-score'), 'Score ' + sum(want));
      t.eq(page.text(ACTION), i < 4 ? 'Next round' : 'See results');
      t.eq(!!t.store.get(DONE), i === 4, 'the result is recorded with the fifth lock-in, not before');
      await next(page);
    }
    t.eq([want[0].s, want[3].s, want[4].s], [100, 100, 100], 'the slider alone gets within 3%: full marks');
    t.ok(want[1].s >= 96 && want[1].s <= 99 && want[1].g > rounds[1].target.size, 'three steps too big costs a point or two (' + want[1].s + ')');
    t.ok(want[2].s >= 93 && want[2].s <= 96 && want[2].g < rounds[2].target.size, 'five steps too small a few more (' + want[2].s + ')');
    await page.waitFor('.su-modal', 3000, 'the end card');
    var total = sum(want), done = t.store.get(DONE), share = shareText(6, rounds, want, total);
    t.ok(total >= 489 && total <= 495, 'a near-perfect total (' + total + ')');
    t.eq([done.won, done.score, done.summary], [true, total, total + '/500']);
    t.eq(page.modalTitle(), 'Eagle-eyed');
    t.eq(page.text('.toscale-end-total'), total + ' / 500');
    t.eq(page.text('.toscale-end-marks'), '🟩 🟩↑ 🟩↓ 🟩 🟩');
    t.match(page.text('.su-modal .su-countdown'), /^Next puzzle in \d\d:\d\d:\d\d$/);
    page.clickText('Share', '.su-modal');
    await page.waitToast(/Copied/);
    t.eq(page.shared, [share]);
    t.eq(page.shared[0], 'To Scale #6 · ' + total + '/500\n🟩 🟩↑ 🟩↓ 🟩 🟩');
    t.ok(page.modal(), 'sharing keeps the card open');
    page.closeModal();
    // Behind the card: the summary, round by round.
    t.ok(!page.has(STAGE), 'the stage is gone');
    t.eq(page.text('.toscale-summary h2'), 'To Scale #6');
    t.eq(page.text('.toscale-total'), total + ' / 500');
    t.includes(page.text('.toscale-summary'), 'That counts as a win (350 or more).');
    t.eq(page.texts('.toscale-row-n'), ['1', '2', '3', '4', '5']);
    t.eq(page.texts('.toscale-row-main b'), rounds.map(function (r) { return norm(r.target.name); }));
    var lines = page.texts('.toscale-row-main span');
    rounds.forEach(function (r, n) {
      t.eq(lines[2 * n], norm('beside ' + r.reference.name + ' (' + size(r.reference.size, 5) + ')'));
      t.eq(lines[2 * n + 1], norm(phrase(r.target) + ' · you said ' + size(want[n].g, 3) + ' (' + miss(want[n].g, r.target.size) + ')'));
    });
    t.eq(lines[1].split('(').pop(), 'spot on)');
    t.match(lines[3], /\((5|6|7)% too big\)$/);
    t.match(lines[5], /\((9|10|11)% too small\)$/);
    t.eq(page.texts('.toscale-pill'), want.map(function (w) { return String(w.s); }));
    t.eq(page.$$('.toscale-pill').map(function (p) { return p.className; }), want.map(function () { return 'toscale-pill is-good'; }));
    t.match(page.text('.toscale-summary .su-countdown'), /^Next puzzle in \d\d:\d\d:\d\d$/);
    page.clickText('Share', '.toscale-summary');
    t.eq(page.shared, [share, share], 'the summary\'s own Share button copies the same text');
    // Archive days are recorded but do not count towards the statistics.
    t.eq(t.store.get(SLUG + ':stats'), null);
    page.clickText('Statistics', '.toscale-summary');
    t.eq(page.modalTitle(), 'Eagle-eyed', 'the summary\'s Statistics button reopens the end card');
    t.eq(page.texts('.su-modal .su-stat b'), ['0', '0%', '0', '0']);
  });

  T.test('a game played badly: wrong sizes score little, no win, and the feedback says which way and by how much', async function (t) {
    var s = await start(t), page = s.page, rounds = s.rounds, got = [];
    // Round 1 and 5: the far end of the slider. Rounds 2 to 4: about 1.5, 2 and 3 times out.
    var plan = [null, 1.5, 2, 3, null];
    for (var i = 0; i < 5; i++) {
      var r = rounds[i], ratio = ratioOf(r), v = plan[i] ? wrongBy(ratio, plan[i]) : (ratio >= 1 ? 0 : SLIDER_MAX);
      setSlider(page, v);
      page.click(ACTION);
      var d = state(t).done[i], big = d.g > r.target.size, factor = big ? d.g / r.target.size : r.target.size / d.g;
      got.push(d);
      t.ok(near(d.g / (r.reference.size * Math.exp(sliderT(v))), 1, 1e-9), 'the guess saved is the size the slider was set to');
      t.eq(d.s, score(d.g, r.target.size), 'round ' + (i + 1) + ': score for ' + miss(d.g, r.target.size));
      if (plan[i]) t.ok(near(factor, plan[i], plan[i] * 0.01), 'round ' + (i + 1) + ' is about ' + plan[i] + ' times out');
      else t.ok(factor >= 10 && d.s === 0, 'round ' + (i + 1) + ': the far end of the slider is at least ten times out and scores nothing');
      t.eq(page.text('.toscale-points b'), String(d.s));
      t.eq(page.$('.toscale-points').className, 'toscale-points is-' + tier(d.s));
      t.eq(page.text('.toscale-verdict'), verdict(d.s));
      var said = page.texts('.toscale-facts p')[1];
      t.eq(said, norm(r.target.name + ': ' + phrase(r.target) + ' · You guessed ' + size(d.g, 3) + ' (' + miss(d.g, r.target.size) + ')'));
      t.ok(said.slice(-(big ? 9 : 11)) === (big ? ' too big)' : ' too small)'), 'round ' + (i + 1) + ' says it was too ' + (big ? 'big' : 'small'));
      await next(page);
    }
    t.eq(got.map(function (d) { return tier(d.s); }), ['miss', 'near', 'far', 'miss', 'miss']);
    t.eq([got[0].s, got[4].s], [0, 0]);
    t.ok(near(got[1].s, 72, 2) && near(got[2].s, 51, 2) && near(got[3].s, 21, 2), 'scores fall as the error grows: ' + got.map(function (d) { return d.s; }).join(', '));
    await page.waitFor('.su-modal', 3000, 'the end card');
    var total = sum(got), done = t.store.get(DONE), share = shareText(6, rounds, got, total);
    t.ok(total < 200, 'a poor total (' + total + ')');
    t.eq([done.won, done.score, done.summary], [false, total, total + '/500']);
    t.eq(page.modalTitle(), 'Out of proportion');
    t.eq(page.text('.toscale-end-total'), total + ' / 500');
    page.clickText('Share', '.su-modal');
    t.eq(page.shared, [share]);
    var lines = page.shared[0].split('\n');
    t.eq(lines[0], 'To Scale #6 · ' + total + '/500');
    t.match(lines[1], /^🟥[↑↓] 🟨[↑↓] 🟧[↑↓] 🟥[↑↓] 🟥[↑↓]$/);
    t.eq(lines[1].split(' ').map(function (m) { return m.slice(-1); }), got.map(function (d, k) { return d.g > rounds[k].target.size ? '↑' : '↓'; }), 'the arrows say which way each guess was out');
    t.eq(page.text('.toscale-end-marks'), lines[1]);
    page.closeModal();
    t.eq(page.text('.toscale-total'), total + ' / 500');
    t.includes(page.text('.toscale-summary'), '350 or more counts as a win.');
    t.eq(page.texts('.toscale-pill'), got.map(function (d) { return String(d.s); }));
    t.eq(page.$$('.toscale-pill').map(function (p) { return p.className.replace('toscale-pill is-', ''); }), ['miss', 'near', 'far', 'miss', 'miss']);
    var said2 = page.texts('.toscale-row-main span');
    rounds.forEach(function (r, n) {
      t.eq(said2[2 * n + 1], norm(phrase(r.target) + ' · you said ' + size(got[n].g, 3) + ' (' + miss(got[n].g, r.target.size) + ')'));
    });
    t.eq(t.store.get(SLUG + ':stats'), null);
  });

  T.test('a reload after the last round shows the summary, not a new game', async function (t) {
    var rounds = (await t.puzzle(SLUG, DAY)).rounds, done = seed(t, rounds, 4, 1);
    var page = await open(t), r = rounds[4];
    t.eq(page.text('.toscale-round'), 'Round 5 of 5');
    t.eq(page.text('.toscale-score'), 'Score 400');
    t.eq(pips(page), ['is-good', 'is-good', 'is-good', 'is-good', 'is-now']);
    setSlider(page, wrongBy(ratioOf(r), 1.5));
    page.click(ACTION);
    t.eq(page.text(ACTION), 'See results');
    var all = state(t).done, total = sum(all), rec = t.store.get(DONE);
    t.eq(all.slice(0, 4), done);
    t.eq([rec.won, rec.score, rec.summary], [true, total, total + '/500']);
    // Reloading on the last reveal: the day is over, so the summary comes up, without the end card.
    await page.reload();
    await ready(page);
    t.ok(page.has('.toscale-summary') && !page.has(STAGE), 'the summary has replaced the stage');
    t.ok(!page.modal(), 'the end card does not pop up again on a revisit');
    t.eq(page.text('.toscale-total'), total + ' / 500');
    t.eq(page.texts('.toscale-pill'), all.map(function (d) { return String(d.s); }));
    t.eq(t.store.get(DONE), rec, 'the recorded result is untouched');
    page.clickText('Statistics', '.toscale-summary');
    t.eq(page.modalTitle(), cardHeading(total));
    t.eq(page.text('.toscale-end-marks'), marks(rounds, all));
    page.clickText('Share', '.su-modal');
    t.eq(page.shared, [shareText(6, rounds, all, total)]);
    page.closeModal();
    page.key('+');
    page.key('Enter');
    t.eq(state(t).done, all, 'keys do nothing once the day is over');
  });

  T.test('five saved rounds without a result are scored on the next visit; a result without rounds still shows its score', async function (t) {
    var rounds = (await t.puzzle(SLUG, DAY)).rounds, done = seed(t, rounds, 5, 2), total = sum(done);
    var page = await open(t);
    t.ok(page.has('.toscale-summary'), 'the summary is shown');
    var rec = t.store.get(DONE);
    t.eq([rec.won, rec.score, rec.summary], [total >= 350, total, total + '/500']);
    t.eq(page.text('.toscale-total'), total + ' / 500');
    t.eq(page.$$('.toscale-row').length, 5);
    // The other way round: the result is there but the rounds are gone (storage partly cleared).
    t.store.del(KEY);
    t.store.set(DONE, { won: true, score: 432, summary: '432/500', at: 1767700000000 });
    page = await open(t);
    t.eq(page.text('.toscale-total'), '432 / 500');
    t.includes(page.text('.toscale-summary'), 'That counts as a win (350 or more).');
    t.eq(page.$$('.toscale-row').length, 0, 'no round-by-round list without the rounds');
    page.clickText('Share', '.toscale-summary');
    t.eq(page.shared, ['To Scale #6 · 432/500']);
    page.clickText('Statistics', '.toscale-summary');
    t.eq(page.modalTitle(), 'Well judged');
    t.eq(t.store.get(DONE).score, 432, 'the recorded result is left alone');
    // Rounds that are not real scores are dropped rather than trusted.
    t.store.del(DONE);
    t.store.set(KEY, { done: [{ g: rounds[0].target.size, s: 100 }, { g: -1, s: 100 }, { g: 1, s: 250 }, 'junk'], live: null });
    page = await open(t);
    t.eq(page.text('.toscale-round'), 'Round 2 of 5');
    t.eq(page.text('.toscale-score'), 'Score 100');
  });

  T.test('finishing today\'s puzzle counts towards the statistics and streak', async function (t) {
    var today = t.realDay(), rounds = (await t.puzzle(SLUG, today)).rounds;
    seed(t, rounds, 4, 1, today);
    var page = await open(t, null), r = rounds[4];
    t.ok(!/archive/.test(page.text('.su-sub')), 'today is not marked as archive');
    t.match(page.text('.su-sub'), new RegExp('^#' + (today + 1) + ' · '));
    t.eq(page.text('.toscale-round'), 'Round 5 of 5');
    setSlider(page, sliderFor(ratioOf(r)));
    page.click(ACTION);
    var done = t.store.get(SLUG + ':done:' + today);
    t.eq([done.won, done.score, done.summary], [true, 500, '500/500']);
    t.eq(t.store.get(SLUG + ':stats'), { played: 1, won: 1, streak: 1, best: 1, lastWonDay: today });
    await next(page);
    await page.waitFor('.su-modal');
    t.eq(page.modalTitle(), 'Eagle-eyed');
    t.eq(page.texts('.su-modal .su-stat b'), ['1', '100%', '1', '1']);
    page.clickText('Share', '.su-modal');
    t.eq(page.shared, ['To Scale #' + (today + 1) + ' · 500/500\n🟩 🟩 🟩 🟩 🟩']);
    page.closeModal();
    page.click('.su-bar button[aria-label="Statistics"]');      // the bar-chart button in the header
    t.match(page.modalTitle(), /To Scale statistics/);
    t.includes(page.text('.su-modal'), '500/500');
  });

  T.test('a poor score today is a loss and ends the streak', async function (t) {
    var today = t.realDay(), rounds = (await t.puzzle(SLUG, today)).rounds;
    t.store.set(SLUG + ':stats', { played: 4, won: 3, streak: 2, best: 2, lastWonDay: today - 1 });
    seed(t, rounds, 4, 5, today);                 // four rounds five times too big: nothing scored
    var page = await open(t, null), r = rounds[4];
    t.eq(page.text('.toscale-score'), 'Score 0');
    setSlider(page, sliderFor(ratioOf(r)));
    page.click(ACTION);
    var done = t.store.get(SLUG + ':done:' + today);
    t.eq([done.won, done.score, done.summary], [false, 100, '100/500']);
    t.eq(t.store.get(SLUG + ':stats'), { played: 5, won: 3, streak: 0, best: 2, lastWonDay: today - 1 });
    await next(page);
    await page.waitFor('.su-modal');
    t.eq(page.modalTitle(), 'Out of proportion');
    t.eq(page.texts('.su-modal .su-stat b'), ['5', '60%', '0', '2']);
    t.eq(page.text('.toscale-end-marks'), '🟥↑ 🟥↑ 🟥↑ 🟥↑ 🟩');
  });

  T.test('fits a phone screen: no sideways scrolling while playing, on the reveal or on the summary', async function (t) {
    var rounds = (await t.puzzle(SLUG, DAY)).rounds, frame = document.getElementById('stage');
    var was = [frame.style.width, frame.style.height];
    try {
      var widths = [420, 360, 320];
      for (var i = 0; i < widths.length; i++) {
        var w = widths[i];
        t.viewport(w, 700);
        t.store.del(KEY); t.store.del(DONE);
        var page = await open(t), stage = page.$(STAGE);
        fits(t, page, w + ' px, playing');
        t.ok(stage.clientWidth >= 270 && stage.clientHeight >= 200, w + ' px: the stage is a usable size (' + stage.clientWidth + ' × ' + stage.clientHeight + ')');
        setSlider(page, 400);                      // as big as it goes
        var tgt = fig(page, TGT);
        t.ok(tgt.left + tgt.w <= stage.clientWidth + 0.01 && fig(page, REF).left >= 0, w + ' px: the biggest target still fits on the stage');
        page.drag(TGT, { dx: 3000, dy: -3000 });   // carried as far as it will go
        fits(t, page, w + ' px, target carried to the corner');
        t.eq(page.win.getComputedStyle(stage).overflow, 'hidden', 'whatever leaves the stage is clipped');
        if (i === 0) {
          // Turning the phone, or resizing the window, mid-round: the scene is redrawn to fit and the
          // carried shape is kept on the stage.
          t.viewport(300, 620);
          page.win.dispatchEvent(new page.win.Event('resize'));
          var sw = stage.clientWidth, sh = stage.clientHeight, moved = fig(page, TGT), still = fig(page, REF);
          t.ok(sw < 300, 'the stage narrowed with the window (' + sw + ' px)');
          t.ok(still.left >= 0 && still.left + still.w <= sw, 'after a resize the reference is redrawn inside the narrower stage');
          t.ok(near(moved.left, sw - Math.min(moved.w, 28), 0.01) && near(moved.bottom, sh - Math.min(moved.h, 28), 0.01),
            'and the carried shape is pulled back so that a strip of it is still in view');
          fits(t, page, '300 px after a resize');
          t.viewport(w, 700);
          page.win.dispatchEvent(new page.win.Event('resize'));
        }
        page.click(ACTION);
        fits(t, page, w + ' px, reveal');
        seed(t, rounds, 5, 1.5);
        page = await open(t);
        fits(t, page, w + ' px, summary');
        page.clickText('Statistics', '.toscale-summary');
        fits(t, page, w + ' px, end card');
      }
    } finally {
      frame.style.width = was[0];
      frame.style.height = was[1];
    }
  });
});
