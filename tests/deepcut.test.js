/* Deep Cut: seven prompts a day; any accepted answer scores, and the rarer it is the more it scores. */
T.suite('deepcut', function () {
  'use strict';
  var SLUG = 'deepcut';
  var DAY = 3;                       // an archive day: results are recorded but leave the streak alone
  var TRACKS = 7, LIMIT = 25, WIN = 350;

  /* ----- the rules, worked out independently of the game ----- */

  var SPECIAL = { 'ß': 'ss', 'æ': 'ae', 'œ': 'oe', 'ø': 'o', 'đ': 'd', 'ł': 'l', 'þ': 'th', 'ð': 'd', 'ı': 'i' };
  // The words of a phrase the way answers are compared: lower case, no accents or punctuation, no leading article.
  function words(text) {
    var s = String(text).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    s = s.replace(/[ßæœøđłþðı]/g, function (c) { return SPECIAL[c]; }).replace(/&/g, ' and ').replace(/['’‘`´]/g, '');
    var w = s.split(/[^a-z0-9]+/).filter(Boolean);
    if (w.length > 1 && /^(the|a|an)$/.test(w[0])) w.shift();
    return w;
  }
  function norm(text) { return words(text).join(''); }
  // Equal, or one typo apart: a letter added, dropped or changed, or two neighbours swapped.
  function within1(a, b) {
    if (a === b) return true;
    if (Math.abs(a.length - b.length) > 1) return false;
    var i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    var ra = a.slice(i), rb = b.slice(i);
    if (ra.length === rb.length) return ra.slice(1) === rb.slice(1) || (ra[0] === rb[1] && ra[1] === rb[0] && ra.slice(2) === rb.slice(2));
    return ra.length < rb.length ? ra === rb.slice(1) : ra.slice(1) === rb;
  }
  function pluralForms(key) {
    var f = [key + 's', key + 'es'];
    if (/s$/.test(key)) f.push(key.slice(0, -1));
    if (/es$/.test(key)) f.push(key.slice(0, -2));
    return f;
  }
  // Could `key` be taken for an answer other than number `except` (exactly, as a plural, or as a typo), or is it banned?
  function clashes(key, prompt, except) {
    if ((prompt.x || []).indexOf(key) !== -1) return true;
    var forms = pluralForms(key);
    return prompt.a.some(function (row, i) {
      return i !== except && row[2].some(function (k) { return k === key || forms.indexOf(k) !== -1 || within1(key, k); });
    });
  }
  function isKey(key, prompt) { return prompt.a.some(function (row) { return row[2].indexOf(key) !== -1; }); }
  function tier(p) { return p <= 0 ? 'Dead air' : p <= 20 ? 'Radio hit' : p <= 45 ? 'Album track' : p <= 70 ? 'B-side' : p <= 89 ? 'Rarity' : 'Deep cut'; }
  function glyph(p) { return p <= 0 ? '·' : '▁▂▃▄▅▆▇█'.charAt(Math.min(7, Math.floor((p - 1) / 12.5))); }
  function verdict(total) {
    return total >= 600 ? 'Crate-digger supreme' : total >= 450 ? 'Serious collector' : total >= 350 ? 'Well off the beaten track' :
      total >= 200 ? 'Mostly the singles' : 'Greatest hits only';
  }
  function shareText(day, points) {
    var total = points.reduce(function (a, b) { return a + b; }, 0);
    return 'Deep Cut #' + (day + 1) + ' — ' + total + '/700\n' + points.map(glyph).join('') + '\n' + verdict(total);
  }
  // The row with the fewest (sign −1) or most (sign +1) points; the first one listed wins a tie.
  function extreme(prompt, sign) {
    return prompt.a.reduce(function (best, row) { return (row[1] - best[1]) * sign > 0 ? row : best; }, prompt.a[0]);
  }
  function rarerThan(prompt, p) { return prompt.a.filter(function (row) { return row[1] < p; }).length; }
  function saidLine(prompt, row) {
    return 'You said ' + squash(row[0]) + ' — rarer than ' + rarerThan(prompt, row[1]) + ' of the ' + (prompt.a.length - 1) + ' other answers.';
  }
  function sum(list) { return list.reduce(function (a, b) { return a + b; }, 0); }
  // An answer nobody could mean: not an answer, not a plural of one, not a typo away from one.
  function nonsense(prompt, n) {
    return ['zzqxjv', 'qqvvkx', 'xkcdwq', 'jjqqzz'].filter(function (w) { return !clashes(w, prompt, -1); })[n || 0];
  }

  /* ----- the page ----- */

  function squash(s) { return String(s).replace(/\s+/g, ' ').trim(); }
  function saved(t, day) { return t.store.get(SLUG + ':state:' + (day === undefined ? DAY : day)); }
  function result(t, day) { return t.store.get(SLUG + ':done:' + (day === undefined ? DAY : day)); }
  function url(day) { return 'games/' + SLUG + '/' + (day === null ? '' : '?day=' + (day === undefined ? DAY : day)); }
  var SCREEN = '.deepcut-intro, .deepcut-play, .deepcut-reveal, .deepcut-summary';
  async function open(t, day) {
    var d = day === null ? t.realDay() : (day === undefined ? DAY : day);
    var puzzle = await t.puzzle(SLUG, d);
    var page = await t.open(url(day), { wait: SCREEN });
    return { page: page, prompts: puzzle.prompts, day: d };
  }
  async function begin(page) {
    page.clickText('Drop the needle');
    await page.waitFor('#deepcut-answer');
  }
  // Type an answer and send it: with Enter (the form's submit) or with the Lock in button.
  function lockIn(page, text, how) {
    page.fill('#deepcut-answer', text);
    if (how === 'button') page.clickText('Lock in', '.deepcut-form'); else page.submit('.deepcut-form');
  }
  // The reveal card's button is dead for a moment so that a held Enter cannot skip the card.
  async function next(page) {
    var btn = await page.waitFor(function () {
      var b = page.doc.querySelector('.deepcut-reveal .deepcut-big');
      return b && !b.disabled ? b : null;
    }, 4000, 'the Next button to wake up');
    btn.click();
  }
  // Answer the current prompt with one of its rows and check the reveal card for it.
  async function play(t, page, prompt, row, how) {
    await page.waitFor('#deepcut-answer');
    lockIn(page, row[0], how);
    await page.waitFor('.deepcut-reveal');
    t.eq(page.text('.deepcut-score b'), '+' + row[1]);
  }
  // Start a page part-way through: `given` is one entry per prompt already played (a row index, or null for a pass).
  function seed(t, day, prompts, given, extra) {
    var res = given.map(function (a, i) {
      return a == null ? { a: -1, p: 0, t: '', why: 'pass' } : { a: a, p: prompts[i].a[a][1], t: prompts[i].a[a][0], why: 'ok' };
    });
    var st = { v: 1, phase: 'play', i: given.length, t0: Date.now(), last: '', res: res };
    Object.keys(extra || {}).forEach(function (k) { st[k] = extra[k]; });
    t.store.set(SLUG + ':state:' + day, st);
    return st;
  }
  function passes(n) { var out = []; for (var i = 0; i < n; i++) out.push(null); return out; }
  // Move the page's clock forward (the game times each prompt from the wall clock, not from a counter).
  function advance(page, ms) {
    var D = page.win.Date, now = D.now;
    D.now = function () { return now.call(D) + ms; };
  }
  function seconds(page) { return Number(page.text('.deepcut-turntable .deepcut-center b')); }
  // Look through the archive, from DAY on, for a prompt with a property a test needs.
  async function find(t, want) {
    var count = (await t.json('resources/' + SLUG + '/meta.json')).count;
    for (var d = DAY; d < DAY + count; d++) {
      var prompts = (await t.json('resources/' + SLUG + '/' + (d % count) + '.json')).prompts;
      for (var i = 0; i < prompts.length; i++) {
        var hit = want(prompts[i]);
        if (hit) return { day: d, i: i, prompts: prompts, prompt: prompts[i], hit: hit };
      }
    }
    return null;
  }
  // Open the page already on prompt f.i of day f.day (the ones before it passed).
  async function openAt(t, f) {
    seed(t, f.day, f.prompts, passes(f.i));
    var page = await t.open(url(f.day), { wait: '#deepcut-answer' });
    t.eq(page.text('.deepcut-prompt'), squash(f.prompt.q));
    return page;
  }
  // Send an answer the game should refuse, and wait for the message it shows for it (a new one, not an older toast).
  var NOT_LISTED = /^Not on the list — try another$/;
  function freshToasts(page) { return page.$$('.su-toast:not([data-seen])').map(function (el) { return el.textContent; }); }
  function markToasts(page) { page.$$('.su-toast').forEach(function (el) { el.setAttribute('data-seen', '1'); }); }
  async function rejected(t, page, typed, toast, how) {
    markToasts(page);
    lockIn(page, typed, how);
    await page.waitFor(function () { return freshToasts(page).some(function (s) { return (toast || NOT_LISTED).test(s); }); }, 2000,
      'the message ' + (toast || NOT_LISTED) + ' for ' + JSON.stringify(typed));
    t.ok(page.has('#deepcut-answer') && !page.has('.deepcut-reveal'), JSON.stringify(typed) + ' is not accepted');
  }
  async function accepted(t, page, f, typed, row) {
    lockIn(page, typed);
    await page.waitFor('.deepcut-reveal', 3000, JSON.stringify(typed) + ' to be accepted');
    t.eq(page.text('.deepcut-said'), saidLine(f.prompt, row), 'typed ' + JSON.stringify(typed));
    t.eq(page.text('.deepcut-score b'), '+' + row[1]);
    var res = saved(t, f.day).res[f.i];
    t.eq(res, { a: f.prompt.a.indexOf(row), p: row[1], t: row[0], why: 'ok' });
  }

  /* ----- help and intro ----- */

  T.test('first visit shows the help, with the "Inspired by" credit', async function (t) {
    t.store.del(SLUG + ':seenHelp');
    var page = await t.open(url(), { wait: '.su-modal' });
    t.match(page.modalTitle(), /How to play Deep Cut/);
    var help = page.text('.su-modal');
    t.includes(help, 'Inspired by Krillion');
    t.includes(help, 'Seven prompts, one answer each, 25 seconds per prompt.');
    t.includes(help, 'One attempt per day.');
    t.includes(help, WIN + ' of 700 counts as a win');
    page.clickText('Got it');
    t.ok(!page.modal(), 'help closes');
    await page.waitFor('.deepcut-intro');
    t.eq(saved(t), null, 'reading the help does not start the clock');
    await page.reload();
    await page.waitFor('.deepcut-intro');
    t.ok(!page.modal(), 'help is not shown a second time');
    page.clickText('How to play');
    t.match(page.modalTitle(), /How to play Deep Cut/, 'the ? button reopens it');
  });

  T.test('intro: nothing starts until the needle drops', async function (t) {
    var s = await open(t), page = s.page;
    t.eq(page.text('.su-title h1'), 'Deep Cut');
    t.eq(page.text('.su-sub'), '#' + (DAY + 1) + ' · ' + Sunup.dateLabel(DAY) + ' · archive');
    t.eq(page.text('.deepcut-intro h2'), 'Skip the hits. Find the deep cuts.');
    t.includes(page.text('.deepcut-warn'), 'One attempt per day.');
    t.eq(page.text('.deepcut-intro .deepcut-center'), '7tracks');
    t.ok(!page.has('#deepcut-answer') && !page.has('.deepcut-prompt'), 'no prompt is visible before the start');
    t.eq(s.prompts.length, TRACKS);
    t.eq(saved(t), null, 'nothing is saved yet');
    await page.reload();
    await page.waitFor('.deepcut-intro');
    t.eq(saved(t), null, 'looking at the intro twice costs nothing');

    var before = Date.now();
    await begin(page);
    t.eq(page.text('.deepcut-kicker'), 'Track 1 of 7');
    t.eq(page.text('.deepcut-prompt'), squash(s.prompts[0].q));
    t.eq(page.$('#deepcut-answer').getAttribute('aria-label'), s.prompts[0].q);
    t.eq(page.$('#deepcut-answer').getAttribute('maxlength'), '60');
    t.eq(page.$$('.deepcut-pip').length, TRACKS);
    t.eq(page.$$('.deepcut-pip').map(function (p) { return p.classList.contains('is-now'); }).indexOf(true), 0, 'the first bar is the current one');
    t.eq(page.$$('.deepcut-pip.is-done').length, 0);
    t.ok(seconds(page) === LIMIT || seconds(page) === LIMIT - 1, 'the clock starts at 25 seconds');
    t.eq(page.text('.deepcut-pass'), 'Pass on this one (0 points)');
    var st = saved(t);
    t.eq([st.v, st.phase, st.i, st.last, st.res], [1, 'play', 0, '', []]);
    t.ok(st.t0 >= before && st.t0 <= Date.now(), 'the start time is saved');
    t.eq(result(t), null);
  });

  /* ----- right answers and scoring ----- */

  T.test('a correct answer scores its rarity and shows where it sits (Lock in button)', async function (t) {
    var s = await open(t), page = s.page, prompt = s.prompts[0];
    var row = prompt.a.slice().sort(function (x, y) { return x[1] - y[1]; })[Math.floor(prompt.a.length / 2)];
    await begin(page);
    lockIn(page, row[0], 'button');
    await page.waitFor('.deepcut-reveal');
    t.eq(page.text('.deepcut-reveal .deepcut-kicker'), 'Track 1 of 7');
    t.eq(page.text('.deepcut-prompt-small'), squash(prompt.q));
    t.eq(page.text('.deepcut-score b'), '+' + row[1]);
    t.eq(page.text('.deepcut-score span'), tier(row[1]));
    t.eq(page.text('.deepcut-said'), saidLine(prompt, row));
    t.eq(page.text('.deepcut-marker b'), String(row[1]), 'the marker on the scale carries the points');
    t.eq(page.$('.deepcut-marker').style.left, row[1] + '%');
    t.eq(page.$$('.deepcut-tick').length, prompt.a.length, 'one tick per accepted answer');
    t.eq(page.texts('.deepcut-meter-ends span'), ['Radio hit', 'Deep cut']);
    var lo = extreme(prompt, -1), hi = extreme(prompt, 1);
    t.eq(page.texts('.deepcut-ends dt'), ['Most obvious', 'Deepest cut']);
    t.eq(page.texts('.deepcut-ends dd'), [squash(lo[0]) + ' ' + lo[1], squash(hi[0]) + ' ' + hi[1]]);
    t.eq(page.text('.deepcut-running'), 'Running total ' + row[1] + ' / 100');
    t.eq(page.$$('.deepcut-pip.is-done').length, 1);
    var st = saved(t);
    t.eq([st.phase, st.i, st.res], ['reveal', 0, [{ a: prompt.a.indexOf(row), p: row[1], t: row[0], why: 'ok' }]]);
    t.eq(result(t), null, 'one track does not finish the day');
  });

  T.test('rarer answers score more: the obvious one, then the deepest cut (Enter)', async function (t) {
    var s = await open(t), page = s.page;
    var lo = extreme(s.prompts[0], -1), hi = extreme(s.prompts[1], 1);
    t.ok(lo[1] <= 20 && hi[1] >= 80, 'every prompt spans the scale');
    await begin(page);
    lockIn(page, lo[0]);
    await page.waitFor('.deepcut-reveal');
    t.eq(page.text('.deepcut-score b'), '+' + lo[1]);
    t.eq(page.text('.deepcut-score span'), 'Radio hit');
    t.eq(page.text('.deepcut-said'), 'You said ' + squash(lo[0]) + ' — rarer than 0 of the ' + (s.prompts[0].a.length - 1) + ' other answers.');
    await next(page);
    await page.waitFor('#deepcut-answer');
    t.eq(page.text('.deepcut-kicker'), 'Track 2 of 7');
    lockIn(page, hi[0]);
    await page.waitFor('.deepcut-reveal');
    t.eq(page.text('.deepcut-score b'), '+' + hi[1]);
    t.eq(page.text('.deepcut-score span'), tier(hi[1]));
    t.eq(page.text('.deepcut-said'), saidLine(s.prompts[1], hi));
    t.ok(rarerThan(s.prompts[1], hi[1]) > 0 && hi[1] > lo[1], 'the deepest cut is rarer than other answers and worth more than a radio hit');
    t.eq(page.text('.deepcut-running'), 'Running total ' + (lo[1] + hi[1]) + ' / 200');
    t.eq(saved(t).res.map(function (r) { return r.p; }), [lo[1], hi[1]]);
    // The scoring bands and share glyphs.
    t.eq([0, 1, 20, 21, 45, 46, 70, 71, 89, 90, 100].map(tier),
      ['Dead air', 'Radio hit', 'Radio hit', 'Album track', 'Album track', 'B-side', 'B-side', 'Rarity', 'Rarity', 'Deep cut', 'Deep cut']);
    t.eq([0, 1, 13, 14, 25, 26, 50, 51, 88, 89, 100].map(glyph).join(''), '·▁▁▂▂▃▄▅▇██');
  });

  T.test('the reveal card holds its button for a moment, then moves on to a fresh prompt', async function (t) {
    var s = await open(t), page = s.page;
    await begin(page);
    lockIn(page, s.prompts[0].a[0][0]);
    await page.waitFor('.deepcut-reveal');
    var btn = page.$('.deepcut-reveal .deepcut-big');
    t.eq(btn.textContent, 'Next track');
    t.ok(btn.disabled, 'a held-down Enter cannot skip the card');
    btn.click();
    t.ok(page.has('.deepcut-reveal'), 'clicking it early does nothing');
    await next(page);
    await page.waitFor('#deepcut-answer');
    t.eq(page.text('.deepcut-kicker'), 'Track 2 of 7');
    t.eq(page.text('.deepcut-prompt'), squash(s.prompts[1].q));
    t.eq(page.$('#deepcut-answer').value, '');
    t.ok(seconds(page) >= LIMIT - 1, 'the clock starts again for each prompt');
    t.eq(page.$$('.deepcut-pip.is-done').length, 1);
    t.eq(page.$$('.deepcut-pip').map(function (p) { return p.classList.contains('is-now'); }).indexOf(true), 1);
    var st = saved(t);
    t.eq([st.phase, st.i, st.res.length], ['play', 1, 1]);
  });

  /* ----- what counts as the same answer ----- */

  T.test('capitals, accents, punctuation, spaces and a leading "the" do not matter', async function (t) {
    var accents = { a: 'á', e: 'é', i: 'î', o: 'ö', u: 'ù', n: 'ñ', c: 'ç', A: 'Å', E: 'È', O: 'Õ' };
    function plain(row) { return /^[A-Za-z]+( [A-Za-z]+)*$/.test(row[0]) && !/^(the|an|a) /i.test(row[0]) && row[2].indexOf(norm(row[0])) !== -1; }
    var f = await find(t, function (p) { return p.a.filter(plain).length >= 3 ? p.a.filter(plain) : null; });
    t.ok(f, 'a prompt with three plainly spelled answers');
    var rows = f.hit, typed = [
      '   ' + rows[0][0].toUpperCase().split(' ').join('   ') + '  ',
      rows[1][0].split('').map(function (ch) { return accents[ch] || ch; }).join('') + '!?',
      'the ' + rows[2][0].toLowerCase().replace(/ /g, '-') + '.'
    ];
    for (var i = 0; i < 3; i++) {
      t.store.del(SLUG + ':state:' + f.day);
      var page = await openAt(t, f);
      await accepted(t, page, f, typed[i], rows[i]);
    }
    t.eq(norm('  Crème Brûlée! '), 'cremebrulee');
    t.eq(norm('The Beatles'), 'beatles');
    t.eq(norm('Rock & Roll'), 'rockandroll');
    t.eq(norm("Rock 'n' Roll"), 'rocknroll');
    t.eq(norm('Straße'), 'strasse');
  });

  T.test('accepted aliases count as the listed answer', async function (t) {
    var f = await find(t, function (p) {
      for (var i = 0; i < p.a.length; i++) {
        var alias = p.a[i][2].filter(function (k) { return k !== norm(p.a[i][0]); })[0];
        if (alias) return { row: p.a[i], alias: alias };
      }
      return null;
    });
    t.ok(f, 'a prompt with an alias');
    var page = await openAt(t, f);
    await accepted(t, page, f, f.hit.alias.toUpperCase(), f.hit.row);
    t.log('day ' + f.day + ': "' + f.hit.alias + '" accepted for "' + f.hit.row[0] + '"');
    // Every form of one answer leads to the same row, never to two different ones.
    var owners = Object.create(null);   // no prototype: an answer key such as "constructor" must not look taken
    f.prompt.a.forEach(function (row, i) { row[2].forEach(function (k) { t.ok(owners[k] === undefined, 'key "' + k + '" belongs to one answer'); owners[k] = i; }); });
  });

  T.test('a plural or singular slip is forgiven', async function (t) {
    var f = await find(t, function (p) {
      for (var i = 0; i < p.a.length; i++) {
        var k = p.a[i][2][0];
        if (/^[a-z]{4,}$/.test(k) && !/s$/.test(k) && !isKey(k + 's', p) && !clashes(k + 's', p, i)) return { row: p.a[i], typed: k + 's' };
      }
      return null;
    });
    t.ok(f, 'an answer whose plural is not an answer of its own');
    var page = await openAt(t, f);
    await accepted(t, page, f, f.hit.typed, f.hit.row);
    t.log('day ' + f.day + ': "' + f.hit.typed + '" accepted for "' + f.hit.row[0] + '"');
  });

  T.test('one typo is forgiven in a longer answer; two typos, or one in a short answer, are not', async function (t) {
    function swap(k, i) { return k.slice(0, i) + k[i + 1] + k[i] + k.slice(i + 2); }
    var f = await find(t, function (p) {
      var long = null, short = null;
      p.a.forEach(function (row, i) {
        row[2].forEach(function (k) {
          if (!long && /^[a-z]{8,}$/.test(k) && k[1] !== k[2] && k[k.length - 3] !== k[k.length - 2]) {
            var one = swap(k, 1), two = swap(one, k.length - 3), drop = k.slice(0, 3) + k.slice(4);
            if (!isKey(one, p) && !clashes(one, p, i) && !isKey(drop, p) && !clashes(drop, p, i) && !clashes(two, p, -1)) long = { row: row, one: one, drop: drop, two: two };
          }
          if (!short && /^[a-z]{5}$/.test(k)) {
            var slip = k.slice(0, 2) + (k[2] === 'q' ? 'x' : 'q') + k.slice(3);
            // no exact or plural match at all, and no long answer it could be a typo of
            var nearLong = p.a.some(function (r) { return r[2].some(function (o) { return o.length >= 6 && within1(slip, o); }); });
            var formHit = p.a.some(function (r) { return r[2].some(function (o) { return o === slip || pluralForms(slip).indexOf(o) !== -1; }); });
            if (!nearLong && !formHit && (p.x || []).indexOf(slip) === -1) short = { row: row, slip: slip };
          }
        });
      });
      return long && short ? { long: long, short: short } : null;
    });
    t.ok(f, 'a prompt with a long answer and a five-letter answer');
    var page = await openAt(t, f), h = f.hit;
    await rejected(t, page, h.long.two);                                   // two swaps: too far
    await rejected(t, page, h.short.slip);                                 // "grqen" is not "green"
    t.eq(saved(t, f.day).res.length, f.i, 'nothing scored so far');
    await accepted(t, page, f, h.long.one, h.long.row);                    // two neighbours swapped
    t.store.del(SLUG + ':state:' + f.day);
    page = await openAt(t, f);
    await accepted(t, page, f, h.long.drop, h.long.row);                   // a letter dropped
    t.log('day ' + f.day + ': "' + h.long.one + '" and "' + h.long.drop + '" accepted for "' + h.long.row[0] + '"; "' + h.long.two + '" and "' + h.short.slip + '" (for "' + h.short.row[0] + '") refused');
    // The independent idea of "one typo" used above.
    t.ok(within1('kangchenjunga', 'kagnchenjunga') && within1('zambia', 'zambi') && within1('zambia', 'zambiia') && within1('zambia', 'gambia'));
    t.ok(!within1('zambia', 'gambai') && !within1('zambia', 'zam'));
  });

  T.test('numbers get no typo forgiveness: 122 is not 12', async function (t) {
    var f = await find(t, function (p) {
      for (var i = 0; i < p.a.length; i++) {
        var k = p.a[i][2].filter(function (key) { return /^\d{2,}$/.test(key); })[0];
        if (k && !isKey(k + k.slice(-1), p) && (p.x || []).indexOf(k + k.slice(-1)) === -1) return { row: p.a[i], key: k, typed: k + k.slice(-1) };
      }
      return null;
    });
    if (!f) { t.log('no prompt in the archive has a number of two or more digits as an answer: nothing to check'); return; }
    var page = await openAt(t, f);
    await rejected(t, page, f.hit.typed);                // one digit too many
    await rejected(t, page, f.hit.key + 's');            // no plurals of numbers either
    await accepted(t, page, f, ' ' + f.hit.key + '. ', f.hit.row);
    t.log('day ' + f.day + ': "' + f.hit.typed + '" refused, "' + f.hit.key + '" accepted for "' + f.hit.row[0] + '"');
  });

  T.test('the reject list stops a wrong answer that is one typo from a right one', async function (t) {
    var f = await find(t, function (p) { return p.x && p.x.length ? p.x : null; });
    if (!f) { t.log('no prompt in the archive carries a reject list ("x"): nothing to check'); return; }
    var bad = f.hit[0];
    var nearTo = f.prompt.a.filter(function (row) { return row[2].some(function (k) { return k.length >= 6 && within1(bad, k); }); })[0];
    t.ok(nearTo, '"' + bad + '" is one typo from an accepted answer, so only the reject list keeps it out');
    f.prompt.x.forEach(function (x) { t.ok(!isKey(x, f.prompt), 'reject "' + x + '" is not also an answer'); });
    var page = await openAt(t, f);
    await rejected(t, page, bad.charAt(0).toUpperCase() + bad.slice(1));
    await rejected(t, page, 'The ' + bad + '!');
    var st = saved(t, f.day);
    t.eq([st.phase, st.i, st.res.length], ['play', f.i, f.i]);
    // The neighbouring right answer itself is still fine.
    await accepted(t, page, f, nearTo[0], nearTo);
    t.log('day ' + f.day + ': "' + bad + '" refused, "' + nearTo[0] + '" accepted');
  });

  T.test('a spelling that is one typo from two different answers is not guessed at', async function (t) {
    var f = await find(t, function (p) {
      var keys = [];
      p.a.forEach(function (row, i) { row[2].forEach(function (k) { if (/^[a-z]{6,}$/.test(k)) keys.push([k, i]); }); });
      for (var a = 0; a < keys.length; a++) {
        for (var b = a + 1; b < keys.length; b++) {
          var k1 = keys[a][0], k2 = keys[b][0];
          if (keys[a][1] === keys[b][1] || k1.length !== k2.length) continue;
          var diff = [];
          for (var c = 0; c < k1.length; c++) if (k1[c] !== k2[c]) diff.push(c);
          if (diff.length !== 2) continue;
          var mid = k1.slice(0, diff[0]) + k2[diff[0]] + k1.slice(diff[0] + 1);          // one letter from each
          var formHit = p.a.some(function (r) { return r[2].some(function (o) { return o === mid || pluralForms(mid).indexOf(o) !== -1; }); });
          if (!formHit && (p.x || []).indexOf(mid) === -1) return { mid: mid, k1: k1, k2: k2, row: p.a[keys[a][1]] };
        }
      }
      return null;
    });
    if (!f) { t.log('no prompt in the archive has two answers two letters apart: nothing to check'); return; }
    var page = await openAt(t, f);
    await rejected(t, page, f.hit.mid, /^Close to two answers — check the spelling$/);
    t.eq(saved(t, f.day).res.length, f.i, 'nothing scored');
    t.eq(saved(t, f.day).last, f.hit.mid);
    await accepted(t, page, f, f.hit.k1, f.hit.row);
    t.log('day ' + f.day + ': "' + f.hit.mid + '" sits between "' + f.hit.k1 + '" and "' + f.hit.k2 + '"');
  });

  /* ----- wrong answers, passing, the clock ----- */

  T.test('a wrong answer costs nothing: try again until one lands', async function (t) {
    var s = await open(t), page = s.page, prompt = s.prompts[0], bad = nonsense(prompt, 0), bad2 = nonsense(prompt, 1);
    await begin(page);
    var t0 = saved(t).t0;
    await rejected(t, page, bad);
    t.ok(page.$('.deepcut-form').classList.contains('is-shaking'), 'the answer box shakes');
    t.eq(page.$('#deepcut-answer').value, bad, 'the wrong answer stays in the box, ready to be typed over');
    t.ok(!page.has('.deepcut-reveal'), 'still on the prompt');
    var st = saved(t);
    t.eq([st.phase, st.i, st.last, st.res, st.t0], ['play', 0, bad, [], t0], 'the last try is remembered; the clock is not reset');

    await rejected(t, page, bad);                        // the same wrong answer again: the same message again
    t.eq(saved(t).last, bad);
    await rejected(t, page, '  ' + bad2 + '  ', null, 'button');
    t.eq(saved(t).last, bad2, 'saved without the spaces around it');
    t.eq(saved(t).res, []);

    // Nothing typed: nothing happens at all.
    markToasts(page);
    lockIn(page, '');
    lockIn(page, '   ');
    lockIn(page, '?!', 'button');
    t.eq(freshToasts(page), [], 'no message for an empty answer');
    t.eq(saved(t).last, bad2);
    t.ok(page.has('#deepcut-answer'));

    // A right answer after all that scores in full.
    var hi = extreme(prompt, 1);
    lockIn(page, hi[0]);
    await page.waitFor('.deepcut-reveal');
    t.eq(page.text('.deepcut-score b'), '+' + hi[1]);
    t.eq(saved(t).res, [{ a: prompt.a.indexOf(hi), p: hi[1], t: hi[0], why: 'ok' }]);
    t.eq(saved(t).last, '');
    t.ok(!page.has('#deepcut-answer'), 'one answer per prompt: the box is gone');
  });

  T.test('passing scores 0 and shows what was missed', async function (t) {
    var s = await open(t), page = s.page, prompt = s.prompts[0], bad = nonsense(prompt);
    await begin(page);
    page.click('.deepcut-pass');
    await page.waitFor('.deepcut-reveal');
    t.eq(page.text('.deepcut-score b'), '0');
    t.eq(page.text('.deepcut-score span'), 'Dead air');
    t.ok(page.$('.deepcut-score').classList.contains('is-zero'));
    t.eq(page.text('.deepcut-said'), 'You passed.');
    t.ok(!page.has('.deepcut-marker'), 'no marker on the scale');
    t.eq(page.$$('.deepcut-tick').length, prompt.a.length, 'the scale still shows every answer');
    t.eq(page.texts('.deepcut-ends dd'), [extreme(prompt, -1), extreme(prompt, 1)].map(function (r) { return squash(r[0]) + ' ' + r[1]; }));
    t.eq(page.text('.deepcut-running'), 'Running total 0 / 100');
    t.eq(saved(t).res, [{ a: -1, p: 0, t: '', why: 'pass' }]);

    // Passing after a wrong try quotes the try.
    await next(page);
    await page.waitFor('#deepcut-answer');
    bad = nonsense(s.prompts[1]);
    await rejected(t, page, bad);
    page.click('.deepcut-pass');
    await page.waitFor('.deepcut-reveal');
    t.eq(page.text('.deepcut-said'), 'You passed. Last try: “' + bad + '” — not on the list.');
    t.eq(saved(t).res[1], { a: -1, p: 0, t: bad, why: 'pass' });
    t.eq(page.text('.deepcut-running'), 'Running total 0 / 200');
    t.eq(page.$$('.deepcut-pip.is-done').length, 2);
  });

  T.test('the clock counts down from 25 and lifts the needle at zero', async function (t) {
    var s = await open(t), page = s.page, prompt = s.prompts[0], bad = nonsense(prompt);
    await begin(page);
    t.ok(seconds(page) >= LIMIT - 1);
    t.ok(!page.$('.deepcut-disc').classList.contains('is-late'));
    advance(page, 5000);
    await page.waitFor(function () { return seconds(page) <= 20 && seconds(page) >= 18; }, 3000, 'the clock to show about 20');
    advance(page, 16000);                                 // 21 s gone
    await page.waitFor(function () { return seconds(page) <= 4 && page.$('.deepcut-disc').classList.contains('is-late'); }, 3000, 'the last five seconds to be flagged');
    t.ok(page.has('#deepcut-answer'), 'still open with seconds to spare');
    page.fill('#deepcut-answer', bad);                    // typed but never sent
    advance(page, 5000);                                  // 26 s gone
    await page.waitFor('.deepcut-reveal', 3000, 'the needle to lift');
    t.eq(page.text('.deepcut-score b'), '0');
    t.eq(page.text('.deepcut-score span'), 'Dead air');
    t.eq(page.text('.deepcut-said'), 'The needle lifted before you landed an answer. Last try: “' + bad + '” — not on the list.');
    t.eq(saved(t).res, [{ a: -1, p: 0, t: bad, why: 'time' }]);
    t.eq(saved(t).phase, 'reveal');
  });

  T.test('a right answer still in the box when time runs out counts', async function (t) {
    var s = await open(t), page = s.page, prompt = s.prompts[0], hi = extreme(prompt, 1);
    await begin(page);
    page.fill('#deepcut-answer', hi[0].toLowerCase());
    advance(page, 26000);
    await page.waitFor('.deepcut-reveal', 3000, 'the needle to lift');
    t.eq(page.text('.deepcut-score b'), '+' + hi[1]);
    t.eq(page.text('.deepcut-said'), saidLine(prompt, hi));
    t.eq(saved(t).res, [{ a: prompt.a.indexOf(hi), p: hi[1], t: hi[0], why: 'ok' }]);
    // With nothing typed at all there is no "last try" to quote.
    await next(page);
    await page.waitFor('#deepcut-answer');
    advance(page, 26000);
    await page.waitFor('.deepcut-reveal', 3000, 'the needle to lift');
    t.eq(page.text('.deepcut-said'), 'The needle lifted before you landed an answer.');
    t.eq(saved(t).res[1], { a: -1, p: 0, t: '', why: 'time' });
  });

  /* ----- finishing ----- */

  T.test('seven deep cuts: sleeve, track listing, end card and share text', async function (t) {
    var s = await open(t), page = s.page;
    var rows = s.prompts.map(function (p) { return extreme(p, 1); }), points = rows.map(function (r) { return r[1]; }), total = sum(points);
    t.ok(total >= WIN, 'the best answers are worth a win');
    await begin(page);
    for (var i = 0; i < TRACKS; i++) {
      await play(t, page, s.prompts[i], rows[i], i % 2 ? 'button' : 'key');
      t.eq(page.text('.deepcut-running'), 'Running total ' + sum(points.slice(0, i + 1)) + ' / ' + (i + 1) * 100);
      if (i === TRACKS - 1) {
        t.eq(page.text('.deepcut-reveal .deepcut-big'), 'See the full sleeve');
        t.eq(result(t), null, 'not recorded until the last card is turned');
      }
      await next(page);
    }
    await page.waitFor('.deepcut-summary');
    var done = result(t);
    t.eq([done.won, done.score, done.summary], [true, total, total + '/700']);
    t.ok(typeof done.at === 'number' && Math.abs(Date.now() - done.at) < 60000);
    t.eq(saved(t).phase, 'done');

    // The end card comes up straight away.
    t.ok(page.modal(), 'the end card is shown');
    t.eq(page.modalTitle(), verdict(total));
    t.eq(page.text('.su-modal .deepcut-end-total'), total + ' / 700');
    t.eq(page.text('.su-modal .deepcut-end-glyphs'), points.map(glyph).join(' '));
    t.eq(page.texts('.su-modal .su-stat b'), ['0', '0%', '0', '0'], 'an archive day does not count');
    t.match(page.text('.su-modal .su-countdown'), /^Next puzzle in \d\d:\d\d:\d\d$/);
    page.clickText('Share', '.su-modal');
    await page.waitToast(/Copied/);
    t.eq(page.shared, [shareText(DAY, points)]);
    var lines = page.shared[0].split('\n');
    t.eq(lines.length, 3);
    t.eq(lines[0], 'Deep Cut #' + (DAY + 1) + ' — ' + total + '/700');
    t.eq(Array.from(lines[1]).length, TRACKS, 'one bar per track');
    rows.forEach(function (r) {
      if (/[a-z]{3}/i.test(r[0])) t.ok(page.shared[0].toLowerCase().indexOf(r[0].toLowerCase()) === -1, 'the share text does not give "' + r[0] + '" away');
    });
    s.prompts.forEach(function (p) { t.ok(page.shared[0].indexOf(p.q) === -1, 'nor the prompts'); });
    page.closeModal();

    // The sleeve.
    t.eq(page.text('.deepcut-sleeve .deepcut-kicker'), 'Deep Cut #' + (DAY + 1) + ' · final pressing');
    t.eq(page.text('.deepcut-total'), total + ' / 700');
    t.eq(page.text('.deepcut-verdict'), verdict(total));
    t.eq(page.texts('.deepcut-eq-col span'), points.map(String));
    t.eq(page.texts('.deepcut-eq-col em'), ['1', '2', '3', '4', '5', '6', '7']);
    t.eq(page.$('.deepcut-eq').getAttribute('aria-label'), 'Points per track: ' + points.join(', '));
    page.clickText('Share', '.deepcut-actions');
    t.eq(page.shared[1], page.shared[0], 'the Share button on the page copies the same text');
    page.clickText('Stats & next puzzle');
    t.eq(page.modalTitle(), verdict(total));
    page.closeModal();

    // The track listing: every prompt, what you said, and the full answer table.
    t.eq(page.$$('.deepcut-track').length, TRACKS);
    t.eq(page.texts('.deepcut-track-q'), s.prompts.map(function (p) { return squash(p.q); }));
    t.eq(page.texts('.deepcut-track-a'), rows.map(function (r) { return squash(r[0]) + ' · ' + tier(r[1]); }));
    t.eq(page.texts('.deepcut-track-pts'), points.map(String));
    var first = page.$$('.deepcut-track')[0];
    t.ok(!first.open, 'tracks start folded');
    first.querySelector('summary').click();
    await page.waitFor(function () { return first.open; }, 2000, 'the first track to unfold');
    var sorted = s.prompts[0].a.slice().sort(function (x, y) { return x[1] - y[1]; });
    var names = [].map.call(first.querySelectorAll('.deepcut-table-name'), function (el) { return squash(el.textContent); });
    t.eq(names, sorted.map(function (r) { return squash(r[0]) + (r === rows[0] ? ' ← you' : ''); }), 'every accepted answer, most obvious first');
    t.eq([].map.call(first.querySelectorAll('.deepcut-table-pts'), function (el) { return el.textContent; }), sorted.map(function (r) { return String(r[1]); }));
    t.eq(first.querySelectorAll('li.is-mine').length, 1);
    t.eq(first.querySelector('.deepcut-marker b').textContent, String(points[0]));
    // Archive days are recorded but do not count towards the streak.
    t.eq(t.store.get(SLUG + ':stats'), null);
  });

  T.test('seven radio hits: a low score is a loss', async function (t) {
    var s = await open(t), page = s.page;
    var rows = s.prompts.map(function (p) { return extreme(p, -1); }), points = rows.map(function (r) { return r[1]; }), total = sum(points);
    t.ok(total < 200, 'the obvious answers add up to very little (' + total + ')');
    await begin(page);
    for (var i = 0; i < TRACKS; i++) {
      await play(t, page, s.prompts[i], rows[i]);
      await next(page);
    }
    await page.waitFor('.deepcut-summary');
    var done = result(t);
    t.eq([done.won, done.score, done.summary], [false, total, total + '/700']);
    t.eq(page.modalTitle(), 'Greatest hits only');
    t.eq(page.text('.su-modal .deepcut-end-total'), total + ' / 700');
    page.clickText('Share', '.su-modal');
    t.eq(page.shared[0], shareText(DAY, points));
    t.eq(page.shared[0].split('\n')[2], 'Greatest hits only');
    t.eq(page.texts('.deepcut-track-a'), rows.map(function (r) { return squash(r[0]) + ' · Radio hit'; }));
  });

  T.test('passing and timing out all the way: 0/700', async function (t) {
    var s = await open(t), page = s.page;
    await begin(page);
    for (var i = 0; i < TRACKS; i++) {
      await page.waitFor('#deepcut-answer');
      if (i === 2) { advance(page, 26000); } else page.click('.deepcut-pass');
      await page.waitFor('.deepcut-reveal', 3000);
      t.eq(page.text('.deepcut-running'), 'Running total 0 / ' + (i + 1) * 100);
      await next(page);
    }
    await page.waitFor('.deepcut-summary');
    var done = result(t);
    t.eq([done.won, done.score, done.summary], [false, 0, '0/700']);
    t.eq(page.modalTitle(), 'Greatest hits only');
    page.clickText('Share', '.su-modal');
    t.eq(page.shared[0], 'Deep Cut #' + (DAY + 1) + ' — 0/700\n·······\nGreatest hits only');
    page.closeModal();
    t.eq(page.texts('.deepcut-track-a'), ['Passed', 'Passed', 'Out of time', 'Passed', 'Passed', 'Passed', 'Passed']);
    t.eq(page.texts('.deepcut-track-pts'), ['0', '0', '0', '0', '0', '0', '0']);
    t.eq(page.$$('.deepcut-track-pts.is-zero').length, TRACKS);
    t.eq(page.$$('.deepcut-table li.is-mine').length, 0, 'no row is marked as yours');
    t.eq(page.$$('.deepcut-track')[0].querySelectorAll('.deepcut-table li').length, s.prompts[0].a.length, 'the answers you missed are all listed');
    t.eq(page.text('.deepcut-total'), '0 / 700');
  });

  T.test('350 of 700 is a win, 349 is not', async function (t) {
    var prompts = (await t.puzzle(SLUG, DAY)).prompts, last = prompts[TRACKS - 1];
    // Six tracks already played; the last one is answered here. Find six rows that leave exactly the gap wanted.
    function setUp(target, lastRow) {
      // every total the first six prompts can reach (a row each, or a pass), with one way of getting there
      var want = target - lastRow[1], layers = [{ 0: null }];
      if (want < 0) return null;
      for (var i = 0; i < TRACKS - 1; i++) {
        var cur = layers[i], nxt = {};
        Object.keys(cur).forEach(function (key) {
          for (var a = -1; a < prompts[i].a.length; a++) {
            var to = Number(key) + (a < 0 ? 0 : prompts[i].a[a][1]);
            if (to <= want && nxt[to] === undefined) nxt[to] = [Number(key), a < 0 ? null : a];
          }
        });
        layers.push(nxt);
      }
      if (layers[TRACKS - 1][want] === undefined) return null;
      var pick = [], at = want;
      for (var j = TRACKS - 1; j > 0; j--) { pick[j - 1] = layers[j][at][1]; at = layers[j][at][0]; }
      return pick;
    }
    var checked = 0;
    for (var k = 0; k < 2; k++) {
      var target = k ? WIN - 1 : WIN, given = null, row = null;
      for (var a = 0; a < last.a.length && !given; a++) { row = last.a[a]; given = setUp(target, row); }
      if (!given) { t.log('no combination of answers adds up to exactly ' + target + ' on day ' + DAY); continue; }
      t.store.clear(); t.store.set(SLUG + ':seenHelp', true);
      seed(t, DAY, prompts, given);
      var page = await t.open(url(), { wait: '#deepcut-answer' });
      t.eq(page.text('.deepcut-kicker'), 'Track 7 of 7');
      lockIn(page, row[0]);
      await page.waitFor('.deepcut-reveal');
      t.eq(page.text('.deepcut-running'), 'Running total ' + target + ' / 700');
      await next(page);
      await page.waitFor('.deepcut-summary');
      var done = result(t);
      t.eq([done.won, done.score, done.summary], [target >= WIN, target, target + '/700']);
      t.eq(page.modalTitle(), target >= WIN ? 'Well off the beaten track' : 'Mostly the singles');
      checked++;
    }
    t.ok(checked > 0, 'at least one side of the threshold could be reached with real answers');
    t.eq([0, 199, 200, 349, 350, 449, 450, 599, 600, 700].map(verdict), ['Greatest hits only', 'Greatest hits only', 'Mostly the singles', 'Mostly the singles',
      'Well off the beaten track', 'Well off the beaten track', 'Serious collector', 'Serious collector', 'Crate-digger supreme', 'Crate-digger supreme']);
  });

  /* ----- persistence: one attempt per day ----- */

  T.test('reloading mid-prompt does not restart it: same prompt, same clock', async function (t) {
    var s = await open(t), page = s.page, bad = nonsense(s.prompts[1]);
    await begin(page);
    lockIn(page, s.prompts[0].a[0][0]);
    await page.waitFor('.deepcut-reveal');
    await next(page);
    await page.waitFor('#deepcut-answer');
    await rejected(t, page, bad);
    var before = saved(t);
    // Pretend 10 of the 25 seconds went by while the page was closed.
    before.t0 -= 10000;
    t.store.set(SLUG + ':state:' + DAY, before);
    await page.reload();
    await page.waitFor('#deepcut-answer');
    t.ok(!page.has('.deepcut-intro'), 'no second "Drop the needle"');
    t.eq(page.text('.deepcut-kicker'), 'Track 2 of 7');
    t.eq(page.text('.deepcut-prompt'), squash(s.prompts[1].q));
    t.ok(seconds(page) <= 15 && seconds(page) >= 10, 'the clock carried on (' + seconds(page) + ' s left)');
    t.eq(page.$$('.deepcut-pip.is-done').length, 1);
    t.eq(saved(t), before, 'loading does not touch the save');
    // The earlier wrong try is still quoted if the prompt is passed now.
    page.click('.deepcut-pass');
    await page.waitFor('.deepcut-reveal');
    t.eq(page.text('.deepcut-said'), 'You passed. Last try: “' + bad + '” — not on the list.');
  });

  T.test('the clock keeps running while the page is closed', async function (t) {
    var prompts = (await t.puzzle(SLUG, DAY)).prompts;
    seed(t, DAY, prompts, [0], { t0: Date.now() - 60000, last: 'half an answer' });
    var page = await t.open(url(), { wait: SCREEN });
    t.ok(page.has('.deepcut-reveal'), 'back after a minute: that prompt is over');
    t.eq(page.text('.deepcut-reveal .deepcut-kicker'), 'Track 2 of 7');
    t.eq(page.text('.deepcut-said'), 'The needle lifted before you landed an answer. Last try: “half an answer” — not on the list.');
    t.eq(page.text('.deepcut-running'), 'Running total ' + prompts[0].a[0][1] + ' / 200');
    t.eq(saved(t).res[1], { a: -1, p: 0, t: 'half an answer', why: 'time' });
    // Only that one prompt is lost: the next one starts its own 25 seconds.
    await next(page);
    await page.waitFor('#deepcut-answer');
    t.eq(page.text('.deepcut-kicker'), 'Track 3 of 7');
    t.ok(seconds(page) >= LIMIT - 1);
  });

  T.test('reloading on a reveal card shows the card again', async function (t) {
    var s = await open(t), page = s.page, row = extreme(s.prompts[0], 1);
    await begin(page);
    lockIn(page, row[0]);
    await page.waitFor('.deepcut-reveal');
    await page.reload();
    await page.waitFor(SCREEN);
    t.ok(page.has('.deepcut-reveal'));
    t.eq(page.text('.deepcut-score b'), '+' + row[1]);
    t.eq(page.text('.deepcut-said'), saidLine(s.prompts[0], row));
    t.eq(saved(t).res.length, 1);
    await next(page);
    await page.waitFor('#deepcut-answer');
    t.eq(page.text('.deepcut-kicker'), 'Track 2 of 7');
  });

  T.test('a finished day stays finished after a reload, without the end card popping up', async function (t) {
    var prompts = (await t.puzzle(SLUG, DAY)).prompts;
    var given = prompts.slice(0, 6).map(function (p) { return p.a.indexOf(extreme(p, 1)); });
    var rows = prompts.map(function (p) { return extreme(p, 1); }), total = sum(rows.map(function (r) { return r[1]; }));
    seed(t, DAY, prompts, given);
    var page = await t.open(url(), { wait: '#deepcut-answer' });
    lockIn(page, rows[6][0]);
    await page.waitFor('.deepcut-reveal');
    await next(page);
    await page.waitFor('.deepcut-summary');
    t.ok(page.modal(), 'the end card comes up when the game ends');
    var at = result(t).at;

    await page.reload();
    await page.waitFor(SCREEN);
    await page.sleep(300);
    t.ok(page.has('.deepcut-summary'), 'the sleeve is shown');
    t.ok(!page.modal(), 'the end card does not pop up again on a revisit');
    t.ok(!page.has('#deepcut-answer') && !page.has('.deepcut-intro'), 'no second attempt');
    t.eq(page.text('.deepcut-total'), total + ' / 700');
    t.eq(page.texts('.deepcut-track-a'), rows.map(function (r) { return squash(r[0]) + ' · ' + tier(r[1]); }));
    t.eq(result(t).at, at, 'the result is not recorded a second time');
    page.clickText('Stats & next puzzle');
    t.eq(page.modalTitle(), verdict(total));
    page.clickText('Share', '.su-modal');
    t.eq(page.shared[0], shareText(DAY, rows.map(function (r) { return r[1]; })));

    // Result kept but the track-by-track detail lost (storage cleared in part): no replay, just the score.
    t.store.del(SLUG + ':state:' + DAY);
    await page.reload();
    await page.waitFor(SCREEN);
    t.eq(page.text('.deepcut-intro h2'), 'Already played');
    t.includes(page.text('.deepcut-intro'), 'score: ' + total + '/700');
    t.match(page.text('.deepcut-intro .su-countdown'), /^Next puzzle in \d\d:\d\d:\d\d$/);
    t.ok(!page.$$('button').some(function (b) { return /Drop the needle/.test(b.textContent); }), 'no way to start over');
    t.eq(saved(t), null);
  });

  T.test('a save that reached the end without a recorded result is recorded on the next visit', async function (t) {
    var prompts = (await t.puzzle(SLUG, DAY)).prompts;
    var given = prompts.map(function (p) { return p.a.indexOf(extreme(p, 1)); }), total = sum(prompts.map(function (p) { return extreme(p, 1)[1]; }));
    seed(t, DAY, prompts, given, { phase: 'done', i: 6 });
    var page = await t.open(url(), { wait: SCREEN });
    t.ok(page.has('.deepcut-summary'));
    var done = result(t);
    t.eq([done.won, done.score, done.summary], [true, total, total + '/700']);
    // A save that makes no sense starts from the intro.
    t.store.clear(); t.store.set(SLUG + ':seenHelp', true);
    t.store.set(SLUG + ':state:' + DAY, { v: 1, phase: 'play', i: 99, res: 'nope' });
    page = await t.open(url(), { wait: SCREEN });
    t.ok(page.has('.deepcut-intro'));
    t.eq(page.errors, []);
  });

  /* ----- statistics ----- */

  T.test('a win today counts towards the statistics and streak', async function (t) {
    var today = t.realDay(), prompts = (await t.puzzle(SLUG, today)).prompts;
    var rows = prompts.map(function (p) { return extreme(p, 1); }), total = sum(rows.map(function (r) { return r[1]; }));
    t.store.set(SLUG + ':stats', { played: 4, won: 3, streak: 2, best: 2, lastWonDay: today - 1 });
    var page = await t.open(url(null), { wait: '.deepcut-intro' });        // no ?day: today's puzzle
    t.eq(page.text('.su-sub'), '#' + (today + 1) + ' · ' + Sunup.dateLabel(today), 'today is not marked as archive');
    await begin(page);
    for (var i = 0; i < TRACKS; i++) {
      await play(t, page, prompts[i], rows[i]);
      await next(page);
    }
    await page.waitFor('.deepcut-summary');
    var done = result(t, today);
    t.eq([done.won, done.score, done.summary], [true, total, total + '/700']);
    t.eq(t.store.get(SLUG + ':stats'), { played: 5, won: 4, streak: 3, best: 3, lastWonDay: today });
    t.eq(page.texts('.su-modal .su-stat b'), ['5', '80%', '3', '3']);
    page.clickText('Share', '.su-modal');
    t.eq(page.shared[0].split('\n')[0], 'Deep Cut #' + (today + 1) + ' — ' + total + '/700');
    page.closeModal();
    page.clickText('Statistics');
    t.match(page.modalTitle(), /Deep Cut statistics/);
    t.eq(page.text('.su-modal .su-recent-row'), '#' + (today + 1) + ' · ' + Sunup.dateLabel(today) + total + '/700');
    page.closeModal();
    await page.reload();
    await page.waitFor('.deepcut-summary');
    t.eq(t.store.get(SLUG + ':stats'), { played: 5, won: 4, streak: 3, best: 3, lastWonDay: today }, 'a revisit changes nothing');
  });

  T.test('a low score today is a loss and ends the streak; archive days change nothing', async function (t) {
    var today = t.realDay(), prompts = (await t.puzzle(SLUG, today)).prompts, other = today === DAY ? DAY + 1 : DAY;
    var streak = { played: 4, won: 3, streak: 2, best: 2, lastWonDay: today - 1 };
    t.store.set(SLUG + ':stats', streak);

    // An archive day, lost: recorded, not counted.
    seed(t, other, (await t.puzzle(SLUG, other)).prompts, passes(6));
    var page = await t.open(url(other), { wait: '#deepcut-answer' });
    page.click('.deepcut-pass');
    await page.waitFor('.deepcut-reveal');
    await next(page);
    await page.waitFor('.deepcut-summary');
    t.eq(result(t, other).won, false);
    t.eq(t.store.get(SLUG + ':stats'), streak);

    // Today: six passes and one radio hit.
    var lo = extreme(prompts[6], -1);
    seed(t, today, prompts, passes(6));
    page = await t.open(url(null), { wait: '#deepcut-answer' });
    lockIn(page, lo[0]);
    await page.waitFor('.deepcut-reveal');
    await next(page);
    await page.waitFor('.deepcut-summary');
    var done = result(t, today);
    t.eq([done.won, done.score, done.summary], [false, lo[1], lo[1] + '/700']);
    t.eq(t.store.get(SLUG + ':stats'), { played: 5, won: 3, streak: 0, best: 2, lastWonDay: today - 1 });
    t.eq(page.texts('.su-modal .su-stat b'), ['5', '60%', '0', '2']);
  });

  /* ----- layout ----- */

  T.test('fits a phone screen without sideways scrolling', async function (t) {
    var stage = document.getElementById('stage'), w = stage.style.width, h = stage.style.height;
    function fits(page, what) {
      var el = page.doc.documentElement;
      t.ok(el.scrollWidth <= el.clientWidth, what + ': the page is ' + el.scrollWidth + ' px wide in a ' + el.clientWidth + ' px window');
    }
    // The day with the longest prompt text, to give the layout something to chew on.
    var count = (await t.json('resources/' + SLUG + '/meta.json')).count, day = DAY, longest = 0;
    for (var d = DAY; d < DAY + Math.min(count, 40); d++) {
      var len = Math.max.apply(null, (await t.puzzle(SLUG, d)).prompts.map(function (p) { return p.q.length; }));
      if (len > longest) { longest = len; day = d; }
    }
    var prompts = (await t.puzzle(SLUG, day)).prompts;
    var at = prompts.map(function (p) { return p.q.length; }).indexOf(longest);
    try {
      var widths = [360, 320];
      for (var i = 0; i < widths.length; i++) {
        t.viewport(widths[i], 640);
        t.store.clear(); t.store.set(SLUG + ':seenHelp', true);
        var page = await t.open(url(day), { wait: '.deepcut-intro' });
        var cw = page.doc.documentElement.clientWidth;
        t.ok(cw <= widths[i] && cw > widths[i] - 30, 'the stage is ' + widths[i] + ' px wide (page width ' + cw + ')');
        fits(page, 'intro at ' + widths[i]);
        page.clickText('How to play');
        fits(page, 'help at ' + widths[i]);
        page.closeModal();

        seed(t, day, prompts, passes(at));
        page = await t.open(url(day), { wait: '#deepcut-answer' });
        fits(page, 'the longest prompt (' + longest + ' characters) at ' + widths[i]);
        var box = page.$('.deepcut-form').getBoundingClientRect();
        t.ok(box.left >= 0 && box.right <= cw + 0.5, 'the answer box and its button fit side by side');
        var long = prompts[at].a.slice().sort(function (x, y) { return y[0].length - x[0].length; })[0];
        lockIn(page, long[0]);
        await page.waitFor('.deepcut-reveal');
        fits(page, 'reveal card at ' + widths[i]);

        // Finished: the sleeve, an unfolded track with its answer table, and the end card.
        seed(t, day, prompts, prompts.slice(0, 6).map(function (p) { return p.a.indexOf(extreme(p, 1)); }));
        page = await t.open(url(day), { wait: '#deepcut-answer' });
        lockIn(page, extreme(prompts[6], 1)[0]);
        await page.waitFor('.deepcut-reveal');
        await next(page);
        await page.waitFor('.deepcut-summary');
        fits(page, 'end card at ' + widths[i]);
        var m = page.modal().getBoundingClientRect();
        t.ok(m.left >= 0 && m.right <= cw + 0.5, 'the end card fits the screen');
        page.closeModal();
        page.$$('.deepcut-track').forEach(function (el) { el.open = true; });
        fits(page, 'summary with every track unfolded at ' + widths[i]);
        t.store.del(SLUG + ':done:' + day);
      }
    } finally {
      stage.style.width = w; stage.style.height = h;
    }
  });

  /* ----- the puzzle files ----- */

  T.test('data: no prompt gives away one of its own answers, and answer tables are sound', async function (t) {
    function singular(w) { return w.length > 3 && /s$/.test(w) ? w.slice(0, -1) : w; }
    // The first answer form that can be read straight out of the prompt text (same idea as leaked() in tools/builders/deepcut.py).
    function leaked(question, row) {
      var q = words(question).map(singular);
      var f = words(row[0]).map(singular);
      if (f.length && !(f.length === 1 && f[0].length < 2 && !/^\d$/.test(f[0]))) {
        for (var i = 0; i + f.length <= q.length; i++) if (q.slice(i, i + f.length).join(' ') === f.join(' ')) return row[0];
      }
      // The files keep aliases only as keys with the spaces squeezed out: compare those with every run of words in the prompt.
      for (var k = 0; k < row[2].length; k++) {
        var key = row[2][k];
        if (key.length < 2 && !/^\d$/.test(key)) continue;
        for (var a = 0; a < q.length; a++) {
          var run = '';
          for (var b = a; b < q.length && run.length < key.length; b++) {
            run += q[b];
            if (run === key || run === singular(key)) return key;
          }
        }
      }
      return null;
    }
    t.eq(leaked('Name a colour of the rainbow other than red', ['Red', 6, ['red']]), 'Red');
    t.eq(leaked('Name one of the Great Lakes', ['Great Lakes', 6, ['greatlakes']]), 'Great Lakes');
    t.eq(leaked('Name a peak such as Mount Everest', ['Everest', 3, ['everest', 'mounteverest']]), 'Everest');
    t.eq(leaked('Name a US state with Carolinas in it', ['North Carolina', 9, ['northcarolina', 'carolina']]), 'carolina');
    t.eq(leaked('Name a planet in the Solar System', ['Earth', 4, ['earth']]), null);
    t.eq(leaked('Name a card suit', ['A', 4, ['a']]), null);

    var count = (await t.json('resources/' + SLUG + '/meta.json')).count, problems = [], seenPrompts = 0, files = [];
    for (var n = 0; n < count; n++) files.push(n);
    while (files.length) {
      var batch = files.splice(0, 24);
      var loaded = await Promise.all(batch.map(function (n) { return t.json('resources/' + SLUG + '/' + n + '.json'); }));
      loaded.forEach(function (puzzle, bi) {
        var where = 'resources/deepcut/' + batch[bi] + '.json';
        if (!puzzle.prompts || puzzle.prompts.length !== TRACKS) { problems.push(where + ': ' + (puzzle.prompts || []).length + ' prompts'); return; }
        var domains = {};
        puzzle.prompts.forEach(function (p) {
          seenPrompts++;
          var at = where + ' "' + p.q + '"', owner = Object.create(null);   // no prototype: see owners above
          if (domains[p.domain]) problems.push(at + ': second prompt of domain ' + p.domain + ' on one day');
          domains[p.domain] = true;
          if (p.a.length < 5) problems.push(at + ': only ' + p.a.length + ' answers');
          var pts = p.a.map(function (r) { return r[1]; });
          if (Math.min.apply(null, pts) > 20 || Math.max.apply(null, pts) < 80) problems.push(at + ': points do not span the scale');
          p.a.forEach(function (row, i) {
            if (!(row[1] >= 1 && row[1] <= 100 && Math.floor(row[1]) === row[1])) problems.push(at + ': ' + row[0] + ' is worth ' + row[1]);
            if (row[2].indexOf(norm(row[0])) === -1) problems.push(at + ': "' + row[0] + '" cannot be typed as shown');
            row[2].forEach(function (k) {
              if (!k || norm(k) !== k) problems.push(at + ': key "' + k + '" is not in normal form');
              if (owner[k] !== undefined && owner[k] !== i) problems.push(at + ': "' + k + '" stands for two different answers');
              owner[k] = i;
            });
            var hit = leaked(p.q, row);
            if (hit) problems.push(at + ': the prompt contains its own answer "' + hit + '"');
          });
          (p.x || []).forEach(function (x) { if (owner[x] !== undefined) problems.push(at + ': "' + x + '" is both an answer and a reject'); });
        });
      });
    }
    t.ok(seenPrompts === count * TRACKS, 'looked at ' + seenPrompts + ' prompts in ' + count + ' files');
    t.eq(problems.slice(0, 12), [], problems.length + ' problem(s) in the puzzle files');
    t.log(count + ' files, ' + seenPrompts + ' prompts checked');
  });
});
