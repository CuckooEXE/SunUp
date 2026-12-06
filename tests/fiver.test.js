/* Fiver: guess the five-letter word in six tries. */
T.suite('fiver', function () {
  'use strict';
  var DAY = 5;                       // an archive day: results are recorded but leave the streak alone
  var URL = 'games/fiver/?day=' + DAY;
  var REVEAL = 4000;                 // generous wait for the tile flip after a guess

  // What Fiver should show for a guess: 'good' | 'near' | 'miss' per letter (duplicates counted once).
  function judge(guess, answer) {
    var marks = [], left = {};
    for (var i = 0; i < 5; i++) {
      if (guess[i] === answer[i]) marks[i] = 'good';
      else left[answer[i]] = (left[answer[i]] || 0) + 1;
    }
    for (var j = 0; j < 5; j++) {
      if (marks[j]) continue;
      if (left[guess[j]]) { marks[j] = 'near'; left[guess[j]]--; } else marks[j] = 'miss';
    }
    return marks;
  }
  function rowMarks(page, r) {
    return Array.prototype.map.call(page.$$('.fiver-row')[r].querySelectorAll('.fiver-tile'), function (tile) {
      return ['good', 'near', 'miss'].filter(function (m) { return tile.classList.contains(m); })[0] || '';
    });
  }
  function rowText(page, r) { return page.$$('.fiver-row')[r].textContent; }
  async function guess(page, word, r) {
    page.type(word);
    page.key('Enter');
    await page.waitFor(function () { return rowMarks(page, r).join('') !== '' && rowMarks(page, r).every(Boolean); }, REVEAL, 'row ' + r + ' to be marked');
    await page.sleep(350);          // the game ignores keys until the reveal has finished
  }
  async function start(t, day) {
    var d = day === undefined ? DAY : day;
    var answer = (await t.puzzle('fiver', d)).answer;
    var page = await t.open('games/fiver/' + (day === null ? '' : '?day=' + d), { wait: '.fiver-key' });
    return { page: page, answer: answer };
  }
  // Five real words that are not the answer, all different.
  function wrongWords(answer, n) {
    return ['water', 'mogul', 'cheat', 'opens', 'lucky', 'drive', 'sound', 'blimp'].filter(function (w) { return w !== answer; }).slice(0, n);
  }

  T.test('first visit shows the help, with the "Inspired by" credit', async function (t) {
    t.store.del('fiver:seenHelp');
    var page = await t.open(URL, { wait: '.su-modal' });
    t.match(page.modalTitle(), /How to play Fiver/);
    t.includes(page.text('.su-modal'), 'Inspired by Wordle');
    page.clickText('Got it');
    t.ok(!page.modal(), 'help closes');
    await page.reload();
    await page.waitFor('.fiver-key');
    t.ok(!page.modal(), 'help is not shown a second time');
    page.clickText('How to play');
    t.match(page.modalTitle(), /How to play Fiver/, 'the ? button reopens it');
  });

  T.test('header shows the puzzle number, date and archive marker', async function (t) {
    var s = await start(t);
    t.eq(page_h1(s.page), 'Fiver');
    t.match(s.page.text('.su-sub'), /^#6 · Jan 6, 2026 · archive$/);
    function page_h1(p) { return p.text('.su-title h1'); }
  });

  T.test('typing, backspace and the on-screen keyboard fill the row', async function (t) {
    var page = (await start(t)).page;
    page.type('wat');
    t.eq(rowText(page, 0), 'wat');
    page.key('Backspace');
    t.eq(rowText(page, 0), 'wa');
    page.clickText('t', '.fiver-keys');
    page.clickText('e', '.fiver-keys');
    page.clickText('r', '.fiver-keys');
    page.clickText('s', '.fiver-keys');          // a sixth letter is ignored
    t.eq(rowText(page, 0), 'water');
    page.click('.fiver-key[aria-label="Delete"]');
    t.eq(rowText(page, 0), 'wate');
  });

  T.test('rejects short guesses and words that are not in the list', async function (t) {
    var page = (await start(t)).page;
    page.type('wat'); page.key('Enter');
    await page.waitToast(/Not enough letters/);
    page.type('zq'); page.key('Enter');          // "watzq"
    await page.waitToast(/Not in the word list/);
    t.eq(rowMarks(page, 0).join(''), '', 'nothing was marked');
    t.eq(t.store.get('fiver:state:' + DAY), null, 'nothing was saved');
  });

  T.test('accepts newer everyday words such as "cyber"', async function (t) {
    var s = await start(t);
    await guess(s.page, 'cyber', 0);
    t.eq(rowMarks(s.page, 0), judge('cyber', s.answer));
    t.eq(t.store.get('fiver:state:' + DAY).guesses, ['cyber']);
  });

  T.test('the same word cannot be guessed twice', async function (t) {
    var s = await start(t), word = wrongWords(s.answer, 1)[0];
    await guess(s.page, word, 0);
    s.page.type(word); s.page.key('Enter');
    await s.page.waitToast(/Already guessed/);
    t.eq(t.store.get('fiver:state:' + DAY).guesses, [word], 'the repeat was not recorded');
  });

  T.test('marks letters correctly, including repeated letters', async function (t) {
    // Day by day the answer changes, so check the marks against an independent implementation…
    var s = await start(t), words = wrongWords(s.answer, 3);
    for (var i = 0; i < words.length; i++) {
      await guess(s.page, words[i], i);
      t.eq(rowMarks(s.page, i), judge(words[i], s.answer), 'marks for "' + words[i] + '" against "' + s.answer + '"');
    }
    // …and check that implementation on the case from play-testing: GEODE against ERROR has one yellow E.
    t.eq(judge('geode', 'error'), ['miss', 'near', 'near', 'miss', 'miss']);
    t.eq(judge('water', 'error'), ['miss', 'miss', 'miss', 'near', 'good']);
    // Keyboard colours follow the best mark seen for each letter.
    var w = words[0], marks = judge(w, s.answer);
    var key = s.page.$$('.fiver-key').filter(function (k) { return k.textContent === w[0]; })[0];
    t.ok(key.classList.contains(marks[0]) || key.classList.contains('good') || key.classList.contains('near'), 'the key for "' + w[0] + '" is coloured');
  });

  T.test('a correct guess wins: result, end card, share text', async function (t) {
    var s = await start(t), page = s.page, wrong = wrongWords(s.answer, 1)[0];
    await guess(page, wrong, 0);
    await guess(page, s.answer, 1);
    t.eq(rowMarks(page, 1), ['good', 'good', 'good', 'good', 'good']);
    await page.waitFor('.su-modal', 4000, 'the end card');
    t.includes(page.text('.su-modal'), 'solved in 2 tries');
    var done = t.store.get('fiver:done:' + DAY);
    t.eq([done.won, done.score, done.summary], [true, '2/6', '2/6']);
    page.clickText('Share', '.su-modal');
    await page.waitToast(/Copied/);
    t.eq(page.shared.length, 1);
    var lines = page.shared[0].split('\n');
    t.eq(lines[0], 'Fiver #6 2/6');
    t.eq(lines.length, 3, 'one line of squares per guess');
    t.eq(lines[2], '🟢🟢🟢🟢🟢');
    t.ok(page.shared[0].indexOf(s.answer) === -1, 'the share text does not give the word away');
    // Archive days are recorded but do not count towards the streak.
    t.eq(t.store.get('fiver:stats'), null);
  });

  T.test('six wrong guesses lose and reveal the word', async function (t) {
    var s = await start(t), page = s.page, words = wrongWords(s.answer, 6);
    for (var i = 0; i < 6; i++) await guess(page, words[i], i);
    await page.waitFor('.su-modal', 4000, 'the end card');
    t.eq(page.modalTitle(), 'So close');
    t.includes(page.text('.su-modal').toLowerCase(), s.answer);
    var done = t.store.get('fiver:done:' + DAY);
    t.eq([done.won, done.score], [false, 'X/6']);
    page.clickText('Share', '.su-modal');
    t.eq(page.shared[0].split('\n')[0], 'Fiver #6 X/6');
    page.closeModal();
    page.type('lucky');
    t.eq(page.$$('.fiver-tile.filled').length, 0, 'no more typing once the game is over');
  }, { timeout: 60000 });

  T.test('progress survives a reload, and so does a finished game', async function (t) {
    var s = await start(t), page = s.page, wrong = wrongWords(s.answer, 2);
    await guess(page, wrong[0], 0);
    await guess(page, wrong[1], 1);
    await page.reload();
    await page.waitFor('.fiver-key');
    t.eq(rowText(page, 0) + ' ' + rowText(page, 1), wrong[0] + ' ' + wrong[1]);
    t.eq(rowMarks(page, 1), judge(wrong[1], s.answer));
    await guess(page, s.answer, 2);
    await page.waitFor('.su-modal');
    await page.reload();
    await page.waitFor('.fiver-key');
    t.ok(!page.modal(), 'the end card does not pop up again on a revisit');
    t.includes(page.text('.fiver-note'), 'Solved in 3');
    page.clickText('Results');
    t.includes(page.text('.su-modal'), 'solved in 3 tries');
  });

  T.test('winning today counts towards the statistics and streak', async function (t) {
    var today = t.realDay();
    var s = await start(t, null);        // no ?day: today's puzzle
    s.answer = (await t.puzzle('fiver', today)).answer;
    t.ok(!/archive/.test(s.page.text('.su-sub')), 'today is not marked as archive');
    await guess(s.page, s.answer, 0);
    await s.page.waitFor('.su-modal');
    t.eq(s.page.modalTitle(), 'Flawless!');
    t.eq(t.store.get('fiver:stats'), { played: 1, won: 1, streak: 1, best: 1, lastWonDay: today });
    t.eq(s.page.texts('.su-modal .su-stat b'), ['1', '100%', '1', '1']);
    s.page.closeModal();
    s.page.clickText('Statistics');
    t.match(s.page.modalTitle(), /Fiver statistics/);
    t.includes(s.page.text('.su-modal'), '1/6');
  });

  T.test('a streak carries on from yesterday and resets after a loss', async function (t) {
    var today = t.realDay();
    t.store.set('fiver:stats', { played: 4, won: 3, streak: 2, best: 2, lastWonDay: today - 1 });
    var s = await start(t, null);
    s.answer = (await t.puzzle('fiver', today)).answer;
    var words = wrongWords(s.answer, 6);
    for (var i = 0; i < 6; i++) await guess(s.page, words[i], i);
    await s.page.waitFor('.su-modal');
    t.eq(t.store.get('fiver:stats'), { played: 5, won: 3, streak: 0, best: 2, lastWonDay: today - 1 });
  }, { timeout: 60000 });
});
