/* Inside Out: one line of text with clues nested inside clues, solved from the innermost outwards. */
T.suite('insideout', function () {
  'use strict';
  var SLUG = 'insideout';
  var DAY = 3;                       // an archive day: results are recorded but leave the streak alone
  var RANKS = [[100, 'Flawless Core'], [90, 'Kernel Cracker'], [75, 'Shell Shucker'], [50, 'Layer Peeler'], [25, 'Husk Wrangler'], [0, 'Made It to the Middle']];

  /* ----- the puzzle, worked out independently of the game ----- */

  // Case, accents, spaces and punctuation never matter.
  function fold(s) {
    return String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '');
  }
  // Every clue in reading order, each knowing its parent, the clues directly inside it and its depth.
  function flat(puzzle) {
    var list = [];
    (function walk(items, parent, depth) {
      items.forEach(function (n) {
        if (typeof n === 'string') return;
        var e = { id: n.id, answer: n.answer, alts: n.alts || [], clue: n.clue, parent: parent, kids: [], depth: depth };
        if (parent) parent.kids.push(e);
        list.push(e);
        walk(n.clue, e, depth + 1);
      });
    })(puzzle.nodes, null, 0);
    return list;
  }
  // A legal solving order: everything inside a clue comes before the clue itself.
  function inside(n) {
    var out = [];
    n.kids.forEach(function (k) { out = out.concat(inside(k), [k]); });
    return out;
  }
  function solveOrder(list) {
    var out = [];
    list.filter(function (n) { return !n.parent; }).forEach(function (n) { out = out.concat(inside(n), [n]); });
    return out;
  }
  function leaves(list) { return list.filter(function (n) { return !n.kids.length; }); }
  function ids(nodes) { return nodes.map(function (n) { return n.id; }).sort(function (a, b) { return a - b; }); }
  // How the line (or one clue) reads with these clue ids solved.
  function reads(items, solved) {
    return items.map(function (c) {
      return typeof c === 'string' ? c : (solved[c.id] ? c.answer : reads(c.clue, solved));
    }).join('');
  }
  function set(nodes) { var o = {}; nodes.forEach(function (n) { o[n.id] = true; }); return o; }
  // "jumping flea" -> "j______ ____"
  function pattern(answer) {
    var first = true;
    return answer.split('').map(function (ch) {
      if (/[\s'’-]/.test(ch)) return ch;
      if (first) { first = false; return ch; }
      return '_';
    }).join('');
  }
  function rank(score) { return RANKS.filter(function (r) { return score >= r[0]; })[0][1]; }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function tally(m, p, r) { return plural(m, 'miss', 'misses') + ' · ' + plural(p, 'first letter', 'first letters') + ' · ' + plural(r, 'reveal', 'reveals'); }
  function shareText(day, score, marks, misses) {
    return 'Inside Out #' + (day + 1) + ' · ' + score + ' pts\n' + marks + '\n' + rank(score) + ' · ' + plural(misses, 'miss', 'misses');
  }
  // A guess that fits no clue of the puzzle at all.
  function nonsense(list, n) {
    var taken = {};
    list.forEach(function (c) { [c.answer].concat(c.alts).forEach(function (a) { taken[fold(a)] = true; }); });
    return ['zzqxj', 'qqvvk', 'xkcdw', 'jjqqz', 'vwxzq'].filter(function (w) { return !taken[w]; })[n || 0];
  }
  // The first answer that can be read, as a whole word, in a text that is supposed to give nothing away.
  function leak(text, list) {
    var fixed = {};
    ('inside out pts miss misses ' + RANKS.map(function (r) { return r[1]; }).join(' ')).toLowerCase().split(/\s+/).forEach(function (w) { fixed[w] = true; });
    var words = text.toLowerCase().split(/[^a-z0-9]+/);
    return list.map(function (n) { return n.answer; }).filter(function (a) {
      return a.toLowerCase().split(/[^a-z0-9]+/).some(function (w) { return w.length > 1 && !fixed[w] && words.indexOf(w) !== -1; });
    })[0] || null;
  }

  /* ----- the page ----- */

  function squash(s) { return String(s).replace(/\s+/g, ' ').trim(); }
  function stats(page) { return page.texts('.insideout-stat b'); }           // [score, misses, clues left]
  function clue(page, id) { return page.doc.querySelector('.insideout-clue[data-id="' + id + '"]'); }
  function openIds(page) {
    return page.$$('.insideout-clue.is-open').map(function (el) { return Number(el.getAttribute('data-id')); }).sort(function (a, b) { return a - b; });
  }
  function lineText(page) { return page.$('.insideout-line').textContent; }
  function status(page) { return page.text('.insideout-status'); }
  function saved(t, day) { return t.store.get(SLUG + ':state:' + (day === undefined ? DAY : day)); }
  // Type an answer and send it: with the Enter key (the form's submit) or with the on-screen button.
  function guess(page, text, how) {
    page.fill('.insideout-input', text);
    if (how === 'button') page.clickText('Enter', '.insideout-form'); else page.submit('.insideout-form');
  }
  // After a clue is solved it shrinks for a moment before its answer takes its place.
  function folded(page, id) { return page.waitFor(function () { return !clue(page, id); }, 3000, 'clue ' + id + ' to fold into its answer'); }
  function answers(page) { return page.texts('.insideout-ans'); }
  // Tap an open clue (once the line has caught up with what is solved) to bring up its hint buttons.
  async function pick(page, id) {
    var el = await page.waitFor(function () { var c = clue(page, id); return c && c.classList.contains('is-open') ? c : null; }, 3000, 'clue ' + id + ' to be open');
    el.click();
    await page.waitFor('.insideout-clue.is-selected[data-id="' + id + '"]', 2000);
  }
  async function start(t, day) {
    var d = day === undefined ? DAY : day;
    var puzzle = await t.puzzle(SLUG, day === null ? t.realDay() : d);
    var page = await t.open('games/' + SLUG + '/' + (day === null ? '' : '?day=' + d), { wait: '.insideout-line .insideout-clue, .insideout-line .insideout-ans' });
    var list = flat(puzzle);
    return { page: page, puzzle: puzzle, list: list, order: solveOrder(list), day: d };
  }
  // The first archive day (from DAY on) whose puzzle has what a test needs.
  async function findDay(t, want) {
    var count = (await t.json('resources/' + SLUG + '/meta.json')).count;
    for (var d = DAY; d < DAY + count; d++) {
      var hit = want(flat(await t.puzzle(SLUG, d)));
      if (hit) return { day: d, hit: hit };
    }
    return null;
  }

  /* ----- help and first view ----- */

  T.test('first visit shows the help, with the "Inspired by" credit', async function (t) {
    t.store.del(SLUG + ':seenHelp');
    var page = await t.open('games/' + SLUG + '/?day=' + DAY, { wait: '.su-modal' });
    t.match(page.modalTitle(), /How to play Inside Out/);
    var help = page.text('.su-modal');
    t.includes(help, 'Inspired by Bracket City');
    t.includes(help, 'Only an innermost clue');
    t.includes(help, 'first letter (−5)');
    t.includes(help, 'reveal it (−15)');
    t.includes(help, 'You start on 100 points. A wrong guess costs 2.');
    t.eq(page.$$('.su-modal .insideout-demo').length, 2, 'the worked example is shown');
    page.clickText('Got it');
    t.ok(!page.modal(), 'help closes');
    await page.reload();
    await page.waitFor('.insideout-line .insideout-clue');
    t.ok(!page.modal(), 'help is not shown a second time');
    page.clickText('How to play');
    t.match(page.modalTitle(), /How to play Inside Out/, 'the ? button reopens it');
  });

  T.test('opening view: header, score line, and only the innermost clues are open', async function (t) {
    var s = await start(t), page = s.page;
    t.eq(page.text('.su-title h1'), 'Inside Out');
    t.eq(page.text('.su-sub'), '#' + (DAY + 1) + ' · ' + Sunup.dateLabel(DAY) + ' · archive');
    t.eq(stats(page), ['100', '0', String(s.list.length)]);
    t.eq(page.texts('.insideout-stat').map(function (x) { return x.replace(/\s*\d+$/, ''); }), ['Score', 'Misses', 'Clues left']);
    t.eq(s.puzzle.count, s.list.length, 'the puzzle file counts its own clues correctly');
    t.eq(page.$$('.insideout-clue').length, s.list.length, 'every clue is on the line');
    t.eq(openIds(page), ids(leaves(s.list)), 'exactly the clues with nothing inside them are open');
    t.ok(leaves(s.list).length < s.list.length, 'the puzzle really has nested clues');
    page.$$('.insideout-clue').forEach(function (el) {
      var open = el.classList.contains('is-open');
      t.eq(el.getAttribute('role'), open ? 'button' : null);
      t.eq(el.getAttribute('tabindex'), open ? '0' : null);
    });
    t.eq(lineText(page), reads(s.puzzle.nodes, {}), 'the line reads as clue text only');
    t.eq(answers(page), [], 'no answer is shown yet');
    t.includes(page.text('.insideout-help'), 'Answer any outlined clue. Tap one if you need a hint.');
    t.eq(page.$('.insideout-input').getAttribute('placeholder'), 'Type an answer');
    t.eq(saved(t), null, 'nothing is saved before the first move');
    t.eq(t.store.get(SLUG + ':done:' + DAY), null);
  });

  /* ----- right answers ----- */

  T.test('a right answer folds the clue into its answer (Enter button)', async function (t) {
    var s = await start(t), page = s.page, leaf = leaves(s.list)[0];
    guess(page, leaf.answer, 'button');
    t.eq(status(page), 'Correct: ' + leaf.answer);
    t.eq(page.$('.insideout-input').value, '', 'the box is cleared for the next answer');
    t.eq(stats(page), ['100', '0', String(s.list.length - 1)]);
    t.eq(saved(t), { solved: [leaf.id], peeks: [], reveals: [], misses: 0 });
    await folded(page, leaf.id);
    t.eq(answers(page), [leaf.answer]);
    t.ok(!page.has('.insideout-ans.is-revealed'), 'an answer you typed is not marked as revealed');
    t.eq(lineText(page), reads(s.puzzle.nodes, set([leaf])), 'the answer now reads as part of the clue around it');
    t.eq(t.store.get(SLUG + ':done:' + DAY), null, 'one answer does not finish the puzzle');
  });

  T.test('a clue opens only when everything inside it is solved', async function (t) {
    var s = await start(t), page = s.page;
    // A clue whose inner clues are all innermost ones.
    var outer = s.list.filter(function (n) { return n.kids.length && n.kids.every(function (k) { return !k.kids.length; }); })[0];
    t.ok(outer, 'the puzzle has a clue with clues inside it');
    t.ok(!clue(page, outer.id).classList.contains('is-open'), 'locked at first');
    t.eq(clue(page, outer.id).style.getPropertyValue('--h'), '1', 'drawn one level thick');

    // Its answer is right, but it is not its turn yet: no penalty, nothing solved, nothing saved.
    guess(page, outer.answer);
    await page.waitToast(/Good guess, but that clue is still locked/);
    t.eq(stats(page), ['100', '0', String(s.list.length)]);
    t.eq(saved(t), null);
    t.eq(page.$('.insideout-input').value, outer.answer, 'the guess stays in the box');
    t.ok(clue(page, outer.id), 'the locked clue is still a clue');

    for (var i = 0; i < outer.kids.length; i++) {
      t.ok(!clue(page, outer.id).classList.contains('is-open'), 'still locked with ' + (outer.kids.length - i) + ' inside');
      guess(page, outer.kids[i].answer);
      await folded(page, outer.kids[i].id);
    }
    var el = clue(page, outer.id);
    t.ok(el.classList.contains('is-open'), 'open once its inner clues are solved');
    t.eq(el.getAttribute('role'), 'button');
    t.eq(el.style.getPropertyValue('--h'), '0');
    t.eq(el.textContent, reads(outer.clue, set(outer.kids)), 'it reads with the inner answers filled in');

    guess(page, outer.answer);
    t.eq(status(page), 'Correct: ' + outer.answer);
    await folded(page, outer.id);
    t.eq(stats(page), ['100', '0', String(s.list.length - outer.kids.length - 1)]);
    t.eq(saved(t).solved, outer.kids.map(function (k) { return k.id; }).concat([outer.id]));
  });

  T.test('matching ignores capitals, accents, punctuation, spaces and a leading article (Enter key)', async function (t) {
    var s = await start(t), page = s.page;
    var pool = leaves(s.list).filter(function (n) { return /^[a-z ]+$/i.test(n.answer) && !/^(the|an|a)\s/i.test(n.answer); });
    t.ok(pool.length >= 3, 'three plain innermost answers to try');
    var accents = { a: 'á', e: 'é', i: 'î', o: 'ö', u: 'ù', n: 'ñ', c: 'ç' };
    var typed = [
      '  ' + pool[0].answer.toUpperCase() + '  ',
      pool[1].answer.split('').map(function (ch) { return accents[ch] || ch; }).join('-') + '!?',
      'The ' + pool[2].answer + '.'
    ];
    for (var i = 0; i < 3; i++) {
      guess(page, typed[i]);
      t.eq(status(page), 'Correct: ' + pool[i].answer, 'typed ' + JSON.stringify(typed[i]));
      await folded(page, pool[i].id);
    }
    t.eq(stats(page), ['100', '0', String(s.list.length - 3)]);
    t.eq(saved(t).misses, 0);
  });

  T.test('alternative answers are accepted and shown as the listed answer', async function (t) {
    var found = await findDay(t, function (list) {
      // a clue with an alternative that could not be mistaken for any other clue's answer
      for (var i = 0; i < list.length; i++) {
        var alt = list[i].alts.filter(function (a) {
          return list.every(function (o) { return o === list[i] || [o.answer].concat(o.alts).every(function (x) { return fold(x) !== fold(a); }); });
        })[0];
        if (alt && fold(alt) !== fold(list[i].answer)) return { id: list[i].id, alt: alt };
      }
      return null;
    });
    t.ok(found, 'some puzzle has a clue with an alternative answer');
    var s = await start(t, found.day), page = s.page;
    var node = s.list.filter(function (n) { return n.id === found.hit.id; })[0];
    inside(node).forEach(function (n) { guess(page, n.answer); });        // open it up first
    t.eq(stats(page)[2], String(s.list.length - inside(node).length));
    guess(page, found.hit.alt);
    t.eq(status(page), 'Correct: ' + node.answer);
    await folded(page, node.id);
    t.includes(answers(page), node.answer, 'the line shows the listed answer, not what was typed');
    t.eq(saved(t, found.day).misses, 0);
    t.log('day ' + found.day + ': "' + found.hit.alt + '" accepted for "' + node.answer + '"');
  });

  /* ----- wrong answers ----- */

  T.test('a wrong guess costs 2 points; empty input costs nothing', async function (t) {
    var s = await start(t), page = s.page, bad = nonsense(s.list, 0), bad2 = nonsense(s.list, 1);
    guess(page, bad);
    t.eq(status(page), 'Not quite. Misses: 1');
    t.eq(stats(page), ['98', '1', String(s.list.length)]);
    t.ok(page.$('.insideout-form').classList.contains('is-shake'), 'the answer box shakes');
    t.eq(page.$('.insideout-input').value, bad, 'the wrong guess stays in the box, ready to be typed over');
    t.eq(saved(t), { solved: [], peeks: [], reveals: [], misses: 1 });
    guess(page, bad2, 'button');
    t.eq(status(page), 'Not quite. Misses: 2');
    t.eq(stats(page), ['96', '2', String(s.list.length)]);
    t.eq(saved(t).misses, 2);
    // Nothing to check: no miss.
    guess(page, '');
    guess(page, '   ');
    guess(page, '?! …');
    t.eq(stats(page), ['96', '2', String(s.list.length)]);
    t.eq(saved(t).misses, 2);
    t.eq(answers(page), [], 'nothing was solved');
    t.eq(t.store.get(SLUG + ':done:' + DAY), null);
  });

  T.test('an answer that is already filled in is not counted as a miss', async function (t) {
    var s = await start(t), page = s.page, leaf = leaves(s.list)[0];
    guess(page, leaf.answer);
    await folded(page, leaf.id);
    guess(page, leaf.answer.toUpperCase());
    await page.waitToast(/Already filled in/);
    t.eq(page.$('.insideout-input').value, '');
    t.eq(stats(page), ['100', '0', String(s.list.length - 1)]);
    t.eq(saved(t), { solved: [leaf.id], peeks: [], reveals: [], misses: 0 });
  });

  /* ----- hints ----- */

  T.test('tapping an open clue brings up its hints; tap again, ✕ or Escape puts them away', async function (t) {
    var s = await start(t), page = s.page, open = leaves(s.list), a = open[0], b = open[1];
    clue(page, a.id).click();
    t.ok(clue(page, a.id).classList.contains('is-selected'));
    t.eq(clue(page, a.id).getAttribute('aria-pressed'), 'true');
    t.eq(page.text('.insideout-picked-clue'), squash(reads(a.clue, {})));
    t.eq(page.texts('.insideout-help-btns button'), ['First letter −5', 'Reveal −15', '✕']);
    t.eq(page.$('.insideout-close').getAttribute('aria-label'), 'Close hint');
    t.ok(!page.has('.insideout-tip'));

    clue(page, b.id).click();                         // another clue takes over
    t.eq(page.$$('.insideout-clue.is-selected').length, 1);
    t.eq(page.text('.insideout-picked-clue'), squash(reads(b.clue, {})));
    t.eq(clue(page, a.id).getAttribute('aria-pressed'), 'false');

    clue(page, b.id).click();                         // tapping it again closes it
    t.ok(!page.has('.insideout-clue.is-selected'));
    t.ok(page.has('.insideout-tip'), 'the tip is back');

    clue(page, a.id).click();
    page.click('.insideout-close');
    t.ok(!page.has('.insideout-clue.is-selected'), '✕ closes the hint');

    clue(page, a.id).click();
    page.key('Escape', '.insideout-input');
    t.ok(!page.has('.insideout-clue.is-selected'), 'Escape closes the hint');

    // Keyboard: an open clue is a button.
    page.key('Enter', clue(page, a.id));
    t.ok(clue(page, a.id).classList.contains('is-selected'), 'Enter on a clue picks it');
    page.key(' ', clue(page, a.id));
    t.ok(!page.has('.insideout-clue.is-selected'), 'Space on it lets go again');

    // A locked clue offers no hints.
    var locked = s.list.filter(function (n) { return n.kids.length; })[0];
    var el = clue(page, locked.id);
    el.click();
    page.key('Enter', el);
    t.ok(!page.has('.insideout-clue.is-selected'), 'a locked clue cannot be picked');
    t.ok(!page.has('.insideout-picked'));
    t.eq(stats(page), ['100', '0', String(s.list.length)], 'looking at hints is free');
    t.eq(saved(t), null);
  });

  T.test('"First letter" costs 5 and shows the shape of the answer', async function (t) {
    var s = await start(t), page = s.page, leaf = leaves(s.list)[0];
    await pick(page, leaf.id);
    page.clickText('First letter', '.insideout-help');
    t.eq(status(page), 'It starts with ' + leaf.answer.charAt(0).toUpperCase());
    t.eq(stats(page), ['95', '0', String(s.list.length)]);
    t.eq(saved(t), { solved: [], peeks: [leaf.id], reveals: [], misses: 0 });
    t.eq(clue(page, leaf.id).querySelector('.insideout-peek').textContent, pattern(leaf.answer), 'the pattern sits on the clue');
    t.eq(page.text('.insideout-picked .insideout-peek'), squash(pattern(leaf.answer)), 'and next to the hint buttons');
    t.eq(pattern('jumping flea'), 'j______ ____');
    t.eq(pattern("don't"), "d__'_");
    var btn = page.byText('First letter', '.insideout-help');
    t.ok(btn.disabled, 'it cannot be bought twice');
    btn.click();
    t.eq(stats(page)[0], '95');
    t.eq(saved(t).peeks, [leaf.id]);
    t.ok(clue(page, leaf.id).classList.contains('is-open'), 'the clue is still to be solved');
    // The pattern is still there after the hint box is closed, and the answer still works.
    page.click('.insideout-close');
    t.ok(clue(page, leaf.id).querySelector('.insideout-peek'));
    guess(page, leaf.answer);
    t.eq(status(page), 'Correct: ' + leaf.answer);
    t.eq(stats(page), ['95', '0', String(s.list.length - 1)]);
  });

  T.test('"Reveal" costs 15 and fills the clue in', async function (t) {
    var s = await start(t), page = s.page, leaf = leaves(s.list)[1];
    await pick(page, leaf.id);
    page.clickText('Reveal', '.insideout-help');
    t.eq(status(page), 'Revealed: ' + leaf.answer);
    t.eq(stats(page), ['85', '0', String(s.list.length - 1)]);
    t.eq(saved(t), { solved: [leaf.id], peeks: [], reveals: [leaf.id], misses: 0 });
    t.ok(page.has('.insideout-tip'), 'the hint box goes back to the tip');
    await folded(page, leaf.id);
    t.eq(page.texts('.insideout-ans.is-revealed'), [leaf.answer], 'a revealed answer is marked as such');
    // A first letter and then a reveal on the same clue cost both.
    var other = leaves(s.list)[0];
    await pick(page, other.id);
    page.clickText('First letter', '.insideout-help');
    page.clickText('Reveal', '.insideout-help');
    t.eq(stats(page), ['65', '0', String(s.list.length - 2)]);
    t.eq(saved(t), { solved: [leaf.id, other.id], peeks: [other.id], reveals: [leaf.id, other.id], misses: 0 });
  });

  T.test('a clue that is folding away can no longer be picked for a hint', async function (t) {
    var s = await start(t), page = s.page, leaf = leaves(s.list)[0];
    guess(page, leaf.answer);
    var el = clue(page, leaf.id);
    t.ok(el && el.classList.contains('is-closing'), 'the solved clue is still on the line, shrinking');
    el.click();                       // a quick tap while it is still shrinking
    t.ok(!page.has('.insideout-picked'), 'no hint buttons for it');
    page.key('Enter', el);            // nor from the keyboard
    t.ok(!page.has('.insideout-clue.is-selected'));
    await folded(page, leaf.id);
    t.ok(!page.has('.insideout-picked'), 'no hint buttons for a clue that is already solved');
    t.ok(page.has('.insideout-tip'));
    t.eq(stats(page), ['100', '0', String(s.list.length - 1)]);
  });

  /* ----- finishing ----- */

  T.test('solving everything unaided: 100 points, final line, end card and share text', async function (t) {
    var s = await start(t), page = s.page, n = s.list.length;
    s.order.forEach(function (c, i) { guess(page, c.answer, i % 2 ? 'button' : 'key'); });
    t.eq(stats(page), ['100', '0', '0']);
    t.ok(!page.has('.insideout-input'), 'the answer box goes away');
    t.ok(!page.has('.insideout-dock'));
    var done = t.store.get(SLUG + ':done:' + DAY);
    t.eq([done.won, done.score, done.summary], [true, 100, '100 pts']);
    t.ok(typeof done.at === 'number' && Math.abs(Date.now() - done.at) < 60000, 'the time of finishing is recorded');
    t.eq(saved(t).solved, s.order.map(function (c) { return c.id; }), 'solved innermost first');

    await page.waitFor(function () { return !page.has('.insideout-clue'); }, 3000, 'the last clue to fold');
    t.eq(lineText(page), s.puzzle.text, 'the line reads as the finished sentence');
    t.eq(answers(page), s.list.filter(function (c) { return !c.parent; }).map(function (c) { return c.answer; }), 'only the outermost answers are left standing');
    t.eq(page.text('.insideout-after .insideout-rank'), 'Flawless Core');
    t.eq(page.text('.insideout-after .insideout-tally'), '100 pts · ' + tally(0, 0, 0));
    if (s.puzzle.note) t.eq(page.text('.insideout-after .insideout-note'), squash(s.puzzle.note));

    await page.waitFor('.su-modal', 4000, 'the end card');
    t.eq(page.modalTitle(), 'Flawless Core');
    t.eq(page.text('.su-modal .insideout-end-score'), '100 points');
    t.eq(page.text('.su-modal .su-end-custom .su-muted'), tally(0, 0, 0));
    t.eq(page.text('.su-modal .insideout-end-line'), squash(s.puzzle.text));
    if (s.puzzle.note) t.eq(page.text('.su-modal .insideout-end-note'), squash(s.puzzle.note));
    t.eq(page.texts('.su-modal .su-stat span'), ['Played', 'Won', 'Streak', 'Best']);
    t.match(page.text('.su-modal .su-countdown'), /^Next puzzle in \d\d:\d\d:\d\d$/);

    page.clickText('Share', '.su-modal');
    await page.waitToast(/Copied/);
    t.eq(page.shared.length, 1);
    t.eq(page.shared[0], shareText(DAY, 100, new Array(n + 1).join('●'), 0));
    t.eq(page.shared[0].split('\n')[1].length, n, 'one mark per clue');
    t.eq(leak(page.shared[0], s.list), null, 'the share text gives no answer away');
    t.ok(page.shared[0].indexOf(s.puzzle.text) === -1);
    // Archive days are recorded but do not count towards the streak.
    t.eq(t.store.get(SLUG + ':stats'), null);
    t.eq(page.texts('.su-modal .su-stat b'), ['0', '0%', '0', '0']);
  });

  T.test('misses, a first letter and a reveal add up: score, rank, marks', async function (t) {
    var s = await start(t), page = s.page, open = leaves(s.list), peeked = open[0], shown = open[1];
    guess(page, nonsense(s.list));                              // −2
    await pick(page, peeked.id);
    page.clickText('First letter', '.insideout-help');          // −5
    await pick(page, shown.id);
    page.clickText('Reveal', '.insideout-help');                // −15
    t.eq(stats(page)[0], '78');
    s.order.forEach(function (c) { if (c !== shown) guess(page, c.answer); });
    t.eq(stats(page), ['78', '1', '0']);
    var done = t.store.get(SLUG + ':done:' + DAY);
    t.eq([done.won, done.score, done.summary], [true, 78, '78 pts']);
    t.eq(page.text('.insideout-after .insideout-rank'), 'Shell Shucker');
    t.eq(page.text('.insideout-after .insideout-tally'), '78 pts · 1 miss · 1 first letter · 1 reveal');
    await page.waitFor('.su-modal', 4000, 'the end card');
    t.eq(page.modalTitle(), 'Shell Shucker');
    t.eq(page.text('.su-modal .insideout-end-score'), '78 points');
    t.eq(page.text('.su-modal .su-end-custom .su-muted'), '1 miss · 1 first letter · 1 reveal');
    // One mark per clue in reading order: ● unaided, ◐ after a first letter, ○ revealed.
    var marks = s.list.map(function (c) { return c === shown ? '○' : c === peeked ? '◐' : '●'; }).join('');
    page.clickText('Share', '.su-modal');
    t.eq(page.shared[0], shareText(DAY, 78, marks, 1));
    t.eq(page.shared[0].split('\n')[2], 'Shell Shucker · 1 miss');
    t.eq(saved(t).reveals, [shown.id]);
    t.eq(saved(t).peeks, [peeked.id]);
    // The ranks, by score.
    t.eq([100, 99, 90, 89, 75, 74, 50, 49, 25, 24, 0].map(rank),
      ['Flawless Core', 'Kernel Cracker', 'Kernel Cracker', 'Shell Shucker', 'Shell Shucker', 'Layer Peeler', 'Layer Peeler', 'Husk Wrangler', 'Husk Wrangler', 'Made It to the Middle', 'Made It to the Middle']);
  });

  T.test('revealing every clue still finishes, on 0 points (the score never goes negative)', async function (t) {
    var s = await start(t), page = s.page, n = s.list.length;
    t.ok(n * 15 > 100, 'enough clues to run the score out');
    for (var i = 0; i < n; i++) {
      var c = s.order[i];
      await pick(page, c.id);
      t.eq(page.text('.insideout-picked-clue'), squash(reads(c.clue, set(s.list))), 'the hint box shows the clue with its inner answers');
      page.clickText('Reveal', '.insideout-help');
      t.eq(stats(page), [String(Math.max(0, 100 - 15 * (i + 1))), '0', String(n - i - 1)]);
    }
    var done = t.store.get(SLUG + ':done:' + DAY);
    t.eq([done.won, done.score, done.summary], [true, 0, '0 pts'], 'there is no losing: a finished line is a win, however low the score');
    t.eq(page.text('.insideout-after .insideout-rank'), 'Made It to the Middle');
    t.eq(page.text('.insideout-after .insideout-tally'), '0 pts · ' + tally(0, 0, n));
    await page.waitFor('.su-modal', 4000, 'the end card');
    t.eq(page.modalTitle(), 'Made It to the Middle');
    t.eq(page.text('.su-modal .insideout-end-score'), '0 points');
    page.clickText('Share', '.su-modal');
    t.eq(page.shared[0], shareText(DAY, 0, new Array(n + 1).join('○'), 0));
    await page.waitFor(function () { return !page.has('.insideout-clue'); }, 3000);
    t.eq(lineText(page), s.puzzle.text);
    t.eq(page.$$('.insideout-ans.is-revealed').length, s.list.filter(function (c) { return !c.parent; }).length, 'every answer left on the line is marked as revealed');
  });

  T.test('a low score from wrong guesses alone', async function (t) {
    // 38 misses already on the clock, then two more at the keyboard: 100 − 2 × 40 = 20.
    t.store.set(SLUG + ':state:' + DAY, { solved: [], peeks: [], reveals: [], misses: 38 });
    var s = await start(t), page = s.page;
    t.eq(stats(page), ['24', '38', String(s.list.length)]);
    guess(page, nonsense(s.list, 0));
    guess(page, nonsense(s.list, 1));
    t.eq(stats(page)[0], '20');
    s.order.forEach(function (c) { guess(page, c.answer); });
    var done = t.store.get(SLUG + ':done:' + DAY);
    t.eq([done.won, done.score, done.summary], [true, 20, '20 pts']);
    t.eq(page.text('.insideout-after .insideout-rank'), 'Made It to the Middle');
    t.eq(page.text('.insideout-after .insideout-tally'), '20 pts · ' + tally(40, 0, 0));
    await page.waitFor('.su-modal', 4000, 'the end card');
    page.clickText('Share', '.su-modal');
    t.eq(page.shared[0].split('\n')[0], 'Inside Out #' + (DAY + 1) + ' · 20 pts');
    t.eq(page.shared[0].split('\n')[2], 'Made It to the Middle · 40 misses');
  });

  /* ----- persistence ----- */

  T.test('progress survives a reload: answers, misses, first letters, score', async function (t) {
    var s = await start(t), page = s.page, open = leaves(s.list);
    guess(page, open[0].answer);
    guess(page, nonsense(s.list));
    await pick(page, open[1].id);
    page.clickText('First letter', '.insideout-help');
    await pick(page, open[2].id);
    page.clickText('Reveal', '.insideout-help');
    var before = { solved: [open[0].id, open[2].id], peeks: [open[1].id], reveals: [open[2].id], misses: 1 };
    t.eq(saved(t), before);
    t.eq(stats(page), ['78', '1', String(s.list.length - 2)]);

    await page.reload();
    await page.waitFor('.insideout-line .insideout-clue');
    t.ok(!page.modal(), 'no dialog on the way back in');
    t.eq(stats(page), ['78', '1', String(s.list.length - 2)]);
    t.eq(answers(page).sort(), [open[0].answer, open[2].answer].sort());
    t.eq(page.texts('.insideout-ans.is-revealed'), [open[2].answer]);
    t.eq(clue(page, open[1].id).querySelector('.insideout-peek').textContent, pattern(open[1].answer), 'the first letter is still shown');
    t.ok(!page.has('.insideout-clue.is-selected'), 'the hint box is not reopened');
    t.eq(saved(t), before, 'loading does not rewrite the save');

    // Carry on to the end from the restored position.
    s.order.forEach(function (c) { if (c !== open[0] && c !== open[2]) guess(page, c.answer); });
    var done = t.store.get(SLUG + ':done:' + DAY);
    t.eq([done.won, done.score, done.summary], [true, 78, '78 pts']);
  });

  T.test('a finished game stays finished after a reload, without the end card popping up', async function (t) {
    var s = await start(t), page = s.page;
    guess(page, nonsense(s.list));
    s.order.forEach(function (c) { guess(page, c.answer); });
    await page.waitFor('.su-modal', 4000, 'the end card');
    var at = t.store.get(SLUG + ':done:' + DAY).at;

    await page.reload();
    await page.waitFor('.insideout-after .insideout-rank');
    await page.sleep(1500);            // the end card comes 1.2 s after a fresh finish; not on a revisit
    t.ok(!page.modal(), 'the end card does not pop up again on a revisit');
    t.ok(!page.has('.insideout-input'), 'nothing more to type');
    t.ok(!page.has('.insideout-clue'), 'no clue is left');
    t.eq(lineText(page), s.puzzle.text);
    t.eq(stats(page), ['98', '1', '0']);
    t.eq(page.text('.insideout-after .insideout-rank'), 'Kernel Cracker');
    t.eq(page.text('.insideout-after .insideout-tally'), '98 pts · ' + tally(1, 0, 0));
    t.eq(t.store.get(SLUG + ':done:' + DAY).at, at, 'the result is not recorded a second time');
    page.clickText('Results');
    t.eq(page.modalTitle(), 'Kernel Cracker');
    t.eq(page.text('.su-modal .insideout-end-score'), '98 points');
    page.clickText('Share', '.su-modal');
    t.eq(page.shared[0], shareText(DAY, 98, new Array(s.list.length + 1).join('●'), 1));
    page.closeModal();
    page.key('a', page.doc.body);
    t.ok(!page.has('.insideout-input'), 'typing does nothing once the game is over');

    // Result kept but the saved progress lost (storage cleared in part): still shown as finished, with the recorded score.
    t.store.del(SLUG + ':state:' + DAY);
    await page.reload();
    await page.waitFor('.insideout-after .insideout-rank');
    t.eq(lineText(page), s.puzzle.text);
    t.eq(stats(page), ['98', '0', '0']);
    t.eq(page.text('.insideout-after .insideout-rank'), 'Kernel Cracker');
    t.ok(!page.has('.insideout-input'));
  });

  T.test('a damaged save is repaired instead of breaking the page', async function (t) {
    var puzzle = await t.puzzle(SLUG, DAY), list = flat(puzzle);
    var outer = list.filter(function (n) { return n.kids.length; })[0], leaf = leaves(list).filter(function (n) { return inside(outer).indexOf(n) === -1; })[0];
    // Unknown ids, repeats, junk types, a negative count, and a clue marked solved "over" unsolved ones.
    t.store.set(SLUG + ':state:' + DAY, { solved: [999, 'x', null, leaf.id, leaf.id, outer.id], peeks: 'no', reveals: [{}, 12345], misses: -3 });
    var s = await start(t), page = s.page;
    var solvedCount = 2 + inside(outer).length;
    t.eq(stats(page), ['100', '0', String(s.list.length - solvedCount)]);
    t.eq(answers(page).length, 2, 'the clues inside a solved clue are folded away with it');
    t.eq(lineText(page), reads(s.puzzle.nodes, set([leaf, outer])));
    t.eq(page.errors, []);
    // And the game is still playable from there.
    s.order.forEach(function (c) { if (c !== leaf && c !== outer && inside(outer).indexOf(c) === -1) guess(page, c.answer); });
    t.eq(stats(page), ['100', '0', '0']);
    t.eq(t.store.get(SLUG + ':done:' + DAY).score, 100);

    t.store.clear(); t.store.set(SLUG + ':seenHelp', true);
    t.store.set(SLUG + ':state:' + DAY, 'garbage');
    page = (await start(t)).page;
    t.eq(stats(page), ['100', '0', String(s.list.length)]);
  });

  /* ----- focus ----- */

  T.test('typing anywhere goes to the answer box', async function (t) {
    var s = await start(t), page = s.page, input = page.$('.insideout-input');
    input.blur();
    page.key('g', page.doc.body);
    t.ok(page.doc.activeElement === input, 'a letter typed on the page focuses the answer box');
    input.blur();
    page.key('Shift', page.doc.body);
    page.key('g', page.doc.body, { ctrlKey: true });
    t.ok(page.doc.activeElement !== input, 'shortcuts and modifier keys are left alone');
    // While a dialog is up the answer box is left alone; closing the dialog hands the focus back.
    page.clickText('How to play');
    page.key('g', page.doc.body);
    t.ok(page.doc.activeElement !== input, 'not while the help is open');
    page.closeModal();
    await page.waitFor(function () { return page.doc.activeElement === input; }, 2000, 'focus to return to the answer box');
  });

  /* ----- statistics ----- */

  T.test('finishing today counts towards the statistics and streak', async function (t) {
    var today = t.realDay();
    t.store.set(SLUG + ':stats', { played: 4, won: 3, streak: 2, best: 2, lastWonDay: today - 1 });
    var s = await start(t, null), page = s.page;        // no ?day: today's puzzle
    t.eq(page.text('.su-sub'), '#' + (today + 1) + ' · ' + Sunup.dateLabel(today), 'today is not marked as archive');
    s.order.forEach(function (c) { guess(page, c.answer); });
    var done = t.store.get(SLUG + ':done:' + today);
    t.eq([done.won, done.score, done.summary], [true, 100, '100 pts']);
    t.eq(t.store.get(SLUG + ':stats'), { played: 5, won: 4, streak: 3, best: 3, lastWonDay: today });
    await page.waitFor('.su-modal', 4000, 'the end card');
    t.eq(page.texts('.su-modal .su-stat b'), ['5', '80%', '3', '3']);
    page.clickText('Share', '.su-modal');
    t.eq(page.shared[0].split('\n')[0], 'Inside Out #' + (today + 1) + ' · 100 pts');
    page.closeModal();
    page.clickText('Statistics');
    t.match(page.modalTitle(), /Inside Out statistics/);
    t.eq(page.texts('.su-modal .su-stat b'), ['5', '80%', '3', '3']);
    t.eq(page.text('.su-modal .su-recent-row'), '#' + (today + 1) + ' · ' + Sunup.dateLabel(today) + '100 pts');
    // Coming back later the same day changes nothing.
    await page.reload();
    await page.waitFor('.insideout-after .insideout-rank');
    t.eq(t.store.get(SLUG + ':stats'), { played: 5, won: 4, streak: 3, best: 3, lastWonDay: today });
  });

  T.test('a first finish today starts the statistics; an archive day leaves them alone', async function (t) {
    var today = t.realDay();
    var s = await start(t, today === DAY ? DAY + 1 : DAY), page = s.page;
    s.order.forEach(function (c) { guess(page, c.answer); });
    t.ok(t.store.get(SLUG + ':done:' + s.day), 'the archive day is recorded');
    t.eq(t.store.get(SLUG + ':stats'), null, 'but not counted');

    s = await start(t, null); page = s.page;
    guess(page, nonsense(s.list));
    s.order.forEach(function (c) { guess(page, c.answer); });
    t.eq(t.store.get(SLUG + ':stats'), { played: 1, won: 1, streak: 1, best: 1, lastWonDay: today }, 'any finished line is a win, misses or not');
    t.eq(t.store.get(SLUG + ':done:' + today).score, 98);
  });

  /* ----- layout ----- */

  T.test('fits a phone screen without sideways scrolling', async function (t) {
    var stage = document.getElementById('stage'), w = stage.style.width, h = stage.style.height;
    function fits(page, what) {
      var el = page.doc.documentElement;
      t.ok(el.scrollWidth <= el.clientWidth, what + ': the page is ' + el.scrollWidth + ' px wide in a ' + el.clientWidth + ' px window');
    }
    try {
      var widths = [360, 320];
      for (var i = 0; i < widths.length; i++) {
        t.viewport(widths[i], 640);
        t.store.clear(); t.store.set(SLUG + ':seenHelp', true);
        var s = await start(t), page = s.page, open = leaves(s.list);
        var cw = page.doc.documentElement.clientWidth;
        t.ok(cw <= widths[i] && cw > widths[i] - 30, 'the stage is ' + widths[i] + ' px wide (page width ' + cw + ')');
        fits(page, 'opening view at ' + widths[i]);
        await pick(page, open[0].id);
        page.clickText('First letter', '.insideout-help');
        fits(page, 'with the hint buttons at ' + widths[i]);
        t.ok(page.visible('.insideout-input'), 'the answer box is on screen');
        var box = page.$('.insideout-form').getBoundingClientRect();
        t.ok(box.left >= 0 && box.right <= cw + 0.5, 'the answer box and its button fit side by side');
        page.clickText('How to play');
        fits(page, 'with the help open at ' + widths[i]);
        page.closeModal();
        s.order.forEach(function (c) { guess(page, c.answer); });
        fits(page, 'finished at ' + widths[i]);
        await page.waitFor('.su-modal', 4000, 'the end card');
        fits(page, 'with the end card at ' + widths[i]);
        var m = page.modal().getBoundingClientRect();
        t.ok(m.left >= 0 && m.right <= cw + 0.5, 'the end card fits the screen');
      }
    } finally {
      stage.style.width = w; stage.style.height = h;
    }
  });
});
