/* Opcode: turn the start state into the target in the fewest bytes of x86. */
T.suite('opcode', function () {
  'use strict';
  var DAY = 2;                       // "Keep one, triple one": three tests, par 4 bytes
  var BANNED = 3;                    // "Times ten": imul and mul are not allowed
  var STACK = 6;                     // "Stack shuffle": judged on the stack
  var FIVE = 5;                      // "Absolute value": five tests
  var WORDS = 16;                    // "Swap in place": two 32-bit values in memory
  var BYTES = 18;                    // "How long": text in memory, one byte per cell
  var SIXTEEN = 17;                  // "Add them up": sixteen bytes of memory
  var LOAD = 20000;                  // the assembler and emulator are 2.7 MB of WebAssembly

  async function open(t, day) {
    var page = await t.open('games/opcode/?day=' + (day == null ? DAY : day), { wait: '.opcode-src', timeout: LOAD });
    await settled(page);
    return page;
  }
  // Resolves once the table shows the result of what is in the editor now.
  function settled(page) {
    return page.waitFor(function () { return !page.has('.opcode-editor.busy'); }, 8000, 'the program to be assembled and run');
  }
  // Types a program and leaves the editor, which runs it (so does Enter; that has its own test).
  async function write(page, code) {
    page.fill('.opcode-src', code);
    leave(page);
    await settled(page);
  }
  function leave(page) { page.$('.opcode-src').dispatchEvent(new page.win.Event('blur')); }
  function pause(ms) { return new Promise(function (done) { setTimeout(done, ms); }); }
  // The first n bytes of the hex dump in one view ('start', 'result' or 'target'): the address it
  // starts at, the bytes and their characters as one line, with the classes of each byte in .marks.
  function dump(page, view, n) {
    page.click('.opcode-memtab[data-view="' + view + '"]');
    var box = page.$('.opcode-dump');
    if (box.getAttribute('data-view') !== view) throw new Error('the dump shows ' + box.getAttribute('data-view') + ', not ' + view);
    var bytes = Array.prototype.slice.call(box.querySelectorAll('.opcode-dump-hex span'), 0, n);
    var chars = page.texts('.opcode-dump-chars').join('').slice(0, n);
    var out = [page.text('.opcode-dump-addr') + ' ' + bytes.map(function (b) { return b.textContent; }).join(' ') + ' ' + chars];
    out.marks = bytes.map(function (b) { return b.className.trim(); });
    return out;
  }
  function status(page) { return page.text('.opcode-status'); }
  function gutter(page) { return page.texts('.opcode-bytes div'); }
  // The table as { eax: ['7', '21', '21'], ... } (start, result, target) with the row's verdict.
  function table(page) {
    var out = {};
    page.$$('.opcode-table tbody tr[data-name]').forEach(function (tr) {
      var cells = Array.prototype.map.call(tr.querySelectorAll('td'), function (td) { return td.textContent; });
      cells.verdict = tr.classList.contains('good') ? 'good' : tr.classList.contains('bad') ? 'bad' : '';
      out[tr.getAttribute('data-name')] = cells;
    });
    return out;
  }
  function submitButton(page) { return page.$('.opcode-submit'); }
  // One mark per test tab: '✓', '✗' or '' while nothing has run. Only the open tab spells out "Test".
  function tabs(page) {
    return page.$$('.opcode-tab').map(function (b, i) {
      var m = /^(Test )?(\d+)( [✓✗])?$/.exec(b.textContent);
      if (!m || Number(m[2]) !== i + 1 || !!m[1] !== b.classList.contains('on')) throw new Error('odd tab label "' + b.textContent + '"');
      return (m[3] || '').trim();
    });
  }
  function openTab(page, n) { page.$$('.opcode-tab')[n - 1].click(); }

  T.test('every puzzle: the setter’s solution passes every test in exactly par bytes and cycles', async function (t) {
    var page = await open(t), count = (await t.json('resources/opcode/meta.json')).count, titles = {};
    for (var i = 0; i < count; i++) {
      var p = await t.json('resources/opcode/' + i + '.json');
      var res = await page.win.Opcode.judge(p, p.solution);
      var where = 'puzzle ' + i + ' (' + p.title + ')';
      t.eq(res.asm.errors, [], where + ' assembles');
      t.ok(res.pass, where + ' passes: ' + res.tests.map(function (r) { return r.error || (r.pass ? 'ok' : 'wrong'); }).join(', '));
      t.eq({ bytes: res.bytes, cycles: res.cycles }, p.par, where + ' par');
      var empty = await page.win.Opcode.judge(p, '');
      t.ok(!empty.pass, where + ' is not already solved by an empty program');
      t.ok(!titles[p.title], where + ' has its own title');
      titles[p.title] = true;
    }
  }, { timeout: 300000 });   // 400 puzzles, each run twice; slow in a background tab

  T.test('first visit shows the help; the page shows the goal, par and an empty editor', async function (t) {
    t.store.del('opcode:seenHelp');
    var p = await t.puzzle('opcode', DAY);
    var page = await open(t);
    t.eq(page.modalTitle(), 'How to play Opcode');
    t.ok(!page.has('.su-credit'), 'an original game: no "Inspired by" line');
    page.closeModal();
    t.eq(page.text('.opcode-goal h2'), p.title);
    t.eq(page.text('.opcode-goal p'), p.goal);
    t.eq(page.text('.opcode-par'), 'Par ' + p.par.bytes + ' bytes');
    var cpu = (await t.json('resources/opcode/cycles.json')).cpu;
    t.ok(cpu.length > 5, 'the cost table names its CPU');
    t.eq(page.text('.opcode-cpu'), '32-bit x86 on an ' + cpu);
    t.eq(page.$('.opcode-src').value, '');
    t.match(status(page), /^Par is 4 bytes\./);
    t.ok(submitButton(page).disabled, 'nothing to submit yet');
    t.eq(page.texts('.opcode-tab'), ['Test 1', '2', '3']);
    t.eq(tabs(page), ['', '', '']);
    var rows = table(page);
    t.eq(rows.eax, ['7', '7', '21']);
    t.eq(rows.ebx, ['99', '99', '7']);
    t.eq(rows.ecx, ['0', '0', '—'], 'a register with no target');
  });

  T.test('a working program: bytes beside each line, the result in the table, every test ticked', async function (t) {
    var page = await open(t);
    await write(page, 'mov ebx, eax   ; keep a copy\nlea eax, [eax+eax*2]');
    t.eq(gutter(page), ['89 c3', '8d 04 40']);
    t.eq(status(page), '5 bytes · 9 cycles · all 3 tests pass (1 over par)');
    t.eq(tabs(page), ['✓', '✓', '✓']);
    var rows = table(page);
    t.eq(rows.eax, ['7', '21', '21']); t.eq(rows.eax.verdict, 'good');
    t.eq(rows.ebx, ['99', '7', '7']); t.eq(rows.ebx.verdict, 'good');
    t.ok(!submitButton(page).disabled);
    t.eq(submitButton(page).textContent, 'Submit 5 bytes');
    // The third test starts from a negative number.
    openTab(page, 3);
    t.eq(page.texts('.opcode-tab'), ['1 ✓', '2 ✓', 'Test 3 ✓']);
    t.eq(page.$$('.opcode-tab')[2].getAttribute('aria-label'), 'Test 3, passes');
    t.eq(table(page).eax, ['-4', '-12', '-12']);
    await write(page, 'xchg eax, ebx\nlea eax, [ebx+ebx*2]');
    t.eq(status(page), '4 bytes · 9 cycles · all 3 tests pass (par)');
    await write(page, 'xchg eax, ebx\nimul eax, ebx, 3\nnop');
    t.eq(gutter(page), ['93', '6b c3 03', '90']);
  });

  T.test('numbers are decimal, 0x makes them hexadecimal, and labels can be jumped to', async function (t) {
    var page = await open(t);
    await write(page, 'mov eax, 10\nmov ebx, 0x10');
    t.eq(gutter(page), ['b8 0a 00 00 00', 'bb 10 00 00 00']);
    var rows = table(page);
    t.eq([rows.eax[1], rows.ebx[1]], ['10', '16']);
    await write(page, 'jmp over\nmov eax, 99\nover: xchg eax, ebx\nlea eax, [ebx+ebx*2]');
    t.eq(gutter(page), ['eb 05', 'b8 63 00 00 00', '93', '8d 04 5b']);
    t.match(status(page), /^11 bytes · 15 cycles · all 3 tests pass/);
  });

  T.test('a program that misses: wrong values are marked and it cannot be submitted', async function (t) {
    var page = await open(t);
    await write(page, 'mov ebx, eax\nmov eax, 21');
    t.eq(status(page), '7 bytes · 6 cycles · 1 of 3 tests pass');
    t.eq(tabs(page), ['✓', '✗', '✗']);
    t.ok(submitButton(page).disabled, 'hard-coding one test is not enough');
    openTab(page, 2);
    var rows = table(page);
    t.eq(rows.eax, ['10', '21', '30']); t.eq(rows.eax.verdict, 'bad');
    t.eq(rows.ebx.verdict, 'good');
  });

  T.test('a line that does not assemble is pointed out', async function (t) {
    var page = await open(t);
    await write(page, 'xchg eax, ebx\nfrob eax');
    t.eq(status(page), 'Line 2: unknown instruction.');
    t.eq(gutter(page), ['', '✗']);
    t.ok(submitButton(page).disabled);
    t.eq(table(page).eax, ['7', '7', '21'], 'nothing ran');
    await write(page, 'mov eax, ebx, ecx');
    t.match(status(page), /^Line 1: /);
    await write(page, 'again: inc eax\nmov ebx, rbx\njmp again');
    t.eq(status(page), 'Line 2: it uses a name that is not a register or a label.');
    t.eq(gutter(page), ['', '✗', '']);
    await write(page, 'jmp nowhere');
    t.eq(status(page), 'Line 1: it uses a name that is not a register or a label.');
    await write(page, '.byte 0x90');
    t.eq(status(page), 'Line 1: directives are not allowed.');
  });

  T.test('an instruction the puzzle bans is refused', async function (t) {
    var p = await t.puzzle('opcode', BANNED);
    t.eq(p.ban, ['imul', 'mul']);
    var page = await open(t, BANNED);
    t.eq(page.text('.opcode-ban'), 'No imul, mul');
    await write(page, 'imul eax, eax, 10');
    t.eq(status(page), 'Line 1: imul is not allowed in this puzzle.');
    t.ok(submitButton(page).disabled);
    await write(page, p.solution);
    t.match(status(page), /all 4 tests pass \(par\)$/);
  });

  T.test('programs that run away or crash are stopped, and the page keeps working', async function (t) {
    var page = await open(t);
    await write(page, 'again: jmp again');
    t.match(page.text('.opcode-runnote'), /^It ran for 10,000 instructions without finishing\.$/);
    t.ok(submitButton(page).disabled);
    var broken = [
      ['xor ecx, ecx\ndiv ecx', /CPU raised an exception/],
      ['jmp 0x10800', /jumped outside the program/],
      ['ret', /jumped to memory that is not there/],
      ['mov eax, [0x500000]', /read memory that is not there/],
      ['mov byte ptr [0x10000], 0x90', /write over the program/],
      ['hlt\ninc eax', /stopped before reaching the end/]
    ];
    for (var i = 0; i < broken.length; i++) {
      await write(page, broken[i][0]);
      t.match(page.text('.opcode-runnote'), broken[i][1], broken[i][0]);
      t.ok(submitButton(page).disabled, broken[i][0] + ' cannot be submitted');
    }
    await write(page, 'xchg eax, ebx\nlea eax, [ebx+ebx*2]');
    t.eq(status(page), '4 bytes · 9 cycles · all 3 tests pass (par)');
    t.ok(!page.visible('.opcode-runnote'), 'the error is gone');
    t.eq(page.errors, [], 'no script errors');
  });

  T.test('a stack puzzle shows the stack and judges it', async function (t) {
    var page = await open(t, STACK);
    var rows = table(page);
    t.eq(rows['[esp]'], ['1', '1', '2']); t.eq(rows['[esp+4]'], ['2', '2', '1']);
    await write(page, 'pop eax\npop ebx\npush eax');
    rows = table(page);
    t.eq(rows['[esp]'], ['1', '1', '2']); t.eq(rows['[esp]'].verdict, 'bad');
    t.eq(rows['[esp+4]'], ['2', '', '1'], 'one value short');
    t.eq(rows['[esp+4]'].verdict, 'bad');
    t.eq(status(page), '3 bytes · 38 cycles · 0 of 2 tests pass');
    await write(page, 'pop eax\npop ebx\npush eax\npush ebx');
    rows = table(page);
    t.eq(rows['[esp]'], ['1', '2', '2']); t.eq(rows['[esp+4]'], ['2', '1', '1']);
    t.eq(rows['[esp]'].verdict, 'good');
    t.eq(status(page), '4 bytes · 60 cycles · both tests pass (par)');
    await write(page, 'pop eax\npop eax\npop eax');
    t.match(page.text('.opcode-runnote'), /esp ended above where it started/);
  });

  T.test('a line runs when Enter ends it, not while it is being typed', async function (t) {
    var page = await open(t);
    page.fill('.opcode-src', 'xchg eax, ebx');        // typed, Enter not pressed yet
    await pause(400);
    t.ok(page.has('.opcode-editor.stale') && !page.has('.opcode-editor.busy'), 'nothing has run');
    t.eq(status(page), 'Press Enter to run it.');
    t.eq(gutter(page), ['']);
    t.eq(table(page).eax, ['7', '7', '21']);
    page.fill('.opcode-src', 'xchg eax, ebx\n');      // Enter
    await settled(page);
    t.ok(!page.has('.opcode-editor.stale'));
    t.eq(gutter(page), ['93', '']);
    t.eq(status(page), '1 byte · 3 cycles · 0 of 3 tests pass');
    t.eq(table(page).eax, ['7', '99', '21']);
    // Half a line is not complained about, and the last run stays on show.
    page.fill('.opcode-src', 'xchg eax, ebx\nfrob');
    await pause(400);
    t.eq(status(page), 'Press Enter to run it.');
    t.eq(gutter(page), ['93', ''], 'the finished line keeps its bytes');
    t.eq(table(page).eax, ['7', '99', '21']);
    page.fill('.opcode-src', 'xchg eax, ebx\nfrob\n');
    await settled(page);
    t.eq(status(page), 'Line 2: unknown instruction.');
    // A finished program cannot be submitted until it has been run; leaving the editor runs it too.
    page.fill('.opcode-src', 'xchg eax, ebx\nlea eax, [ebx+ebx*2]\n');   // line 2 rewritten in place: no new line yet
    await pause(200);
    t.ok(submitButton(page).disabled, 'not run yet');
    leave(page);
    await settled(page);
    t.ok(!submitButton(page).disabled, 'run on leaving the editor');
    page.fill('.opcode-src', 'xchg eax, ebx\nlea eax, [ebx+ebx*4]\n');
    await pause(200);
    t.ok(submitButton(page).disabled, 'edited since the last run');
    t.eq(gutter(page), ['93', '', '']);
    leave(page);
    await settled(page);
    t.eq(tabs(page), ['✗', '✗', '✗']);
    // Deleting a line runs what is left.
    page.fill('.opcode-src', 'xchg eax, ebx\nlea eax, [ebx+ebx*2]');
    await settled(page);
    t.eq(status(page), '4 bytes · 9 cycles · all 3 tests pass (par)');
  });

  T.test('cycles: each instruction costs what its form costs in the table, every time it runs', async function (t) {
    var page = await open(t), O = page.win.Opcode;    // three tests, so every program below is counted three times
    var table = (await t.json('resources/opcode/cycles.json')).cost;
    function c(key) { t.ok(table[key] >= 1, key + ' is in the table'); return table[key]; }
    await write(page, 'xchg eax, ebx\nlea eax, [ebx+ebx*2]');
    t.match(status(page), new RegExp('^4 bytes · ' + 3 * (c('xchg r32,r32') + c('lea r32,ms')) + ' cycles · '));
    await write(page, 'xchg eax, ebx\nimul eax, ebx, 3');
    t.match(status(page), new RegExp('^4 bytes · ' + 3 * (c('xchg r32,r32') + c('imul r32,r32,i')) + ' cycles · all 3 tests pass'));
    await write(page, 'push eax\npop ebx\nlea eax, [ebx+ebx*2]');
    t.match(status(page), new RegExp('^5 bytes · ' + 3 * (c('push r32') + c('pop r32') + c('lea r32,ms')) + ' cycles · all 3 tests pass'));
    await write(page, 'inc ecx\ndiv ecx');
    t.match(status(page), new RegExp('^3 bytes · ' + 3 * (c('inc r32') + c('div r32')) + ' cycles · '));
    var one = await O.judge({ tests: [{ start: { ecx: 4 }, target: { eax: 4 } }] }, 'again: inc eax\nloop again');
    t.eq([one.pass, one.cycles], [true, 4 * (c('inc r32') + c('loop rel'))], 'a loop is charged every time round');
    // The form is read from the source line: operand kinds, sizes, other spellings, either order.
    t.eq(O.cost('add eax, [esi]'), c('add r32,m32'));
    t.eq(O.cost('add [esi], eax'), c('add m32,r32'));
    t.eq(O.cost('add byte ptr [esi], 1'), c('add m8,i'));
    t.eq(O.cost('mov al, [esi]'), c('mov r8,m8'), 'memory is as wide as the register beside it');
    t.eq(O.cost('movzx eax, byte ptr [esi+ecx*2]'), c('movzx r32,m8'));
    t.eq(O.cost('xchg eax, [esi]'), c('xchg m32,r32'), 'the table has this pair the other way round');
    t.eq(O.cost('shl eax, cl'), c('shl r32,r8'));
    t.eq(O.cost('add ah, 1'), c('add r8h,i'));
    t.eq(O.cost('lea eax, [ebx+4]'), c('lea r32,m'));
    t.eq(O.cost('je somewhere'), c('jz rel'));
    t.eq(O.cost('cmovge eax, ebx'), c('cmovnl r32,r32'));
    t.eq(O.cost('MOV EAX, 0x1000'), c('mov r32,i'));
    t.eq(O.cost('rep stosb'), c('stosb'), 'a repeat is charged per round');
    t.eq(O.cost('lock inc dword ptr [esi]'), c('lock inc m32'));
    t.eq(O.cost('pxor xmm0, xmm1'), c('pxor xmm,xmm'));
    t.eq(O.cost('ret'), c('ret'));
    t.ok(O.cost('div ecx') > O.cost('imul eax, ecx') && O.cost('imul eax, ecx') > O.cost('add eax, ecx'), 'divide > multiply > add');
    t.ok(O.cost('aam') > O.cost('nop'), 'aam costs more than nop');
    t.ok(O.cost('mov eax, [esi]') > O.cost('mov eax, esi'), 'memory costs more than a register');
    t.eq(O.cost('frob eax'), 1, 'an unknown instruction costs the table’s "other"');
    // rep stosb with ecx = 3 is charged for each of its rounds, not once.
    var fill = await O.judge({ cell: 1, tests: [{ start: { edi: O.DATA, ecx: 3, eax: 7, mem: [0, 0, 0] }, target: { mem: [7, 7, 7] } }] }, 'rep stosb');
    t.ok(fill.pass && fill.cycles >= 3 * c('stosb'), 'rep stosb over three bytes costs ' + fill.cycles);
  });

  T.test('a memory puzzle shows the memory as a hex dump, judges it, and knows the word mem', async function (t) {
    var p = await t.puzzle('opcode', WORDS);
    var page = await open(t, WORDS);
    t.eq(p.tests[0].start.esi, page.win.Opcode.DATA, 'the builder and the engine agree on where memory is');
    t.eq(page.text('.opcode-memat'), 'Memory at 0x4A7C3000 (mem)');
    t.eq(page.text('.opcode-mem .opcode-mem-title'), 'Memory at 0x4A7C3000');
    t.eq(table(page).esi, ['mem', 'mem', '—'], 'a pointer into the memory is shown by name');
    t.ok(!table(page).mem, 'memory is not in the register table');
    t.eq(page.$$('.opcode-memtab').filter(function (b) { return !b.hidden; }).map(function (b) { return b.textContent; }), ['Start', 'Result', 'Target']);
    t.eq(page.$('.opcode-dump').getAttribute('data-view'), 'result', 'the dump opens on the result');
    t.eq(page.$$('.opcode-dump-hex span').length, 256, 'the dump is 256 bytes');
    var wide = page.$$('.opcode-dump-row')[0].querySelectorAll('.opcode-dump-hex span').length === 16;
    t.eq(page.$$('.opcode-dump-row').length, wide ? 16 : 32);
    t.eq(page.texts('.opcode-dump-addr').slice(0, 2).join(' '), wide ? '4A7C3000 4A7C3010' : '4A7C3000 4A7C3008');
    t.eq(dump(page, 'start', 8), ['4A7C3000 01 00 00 00 02 00 00 00 ........']);
    t.eq(dump(page, 'result', 8), ['4A7C3000 01 00 00 00 02 00 00 00 ........']);
    t.eq(dump(page, 'target', 8), ['4A7C3000 02 00 00 00 01 00 00 00 ........']);
    await write(page, 'mov eax, [esi]\nmov [esi+4], eax');
    var now = dump(page, 'result', 8);
    t.eq(now, ['4A7C3000 01 00 00 00 01 00 00 00 ........']);
    t.eq(now.marks, ['bad', 'good', 'good', 'good', 'good changed', 'good', 'good', 'good']);
    t.eq(dump(page, 'start', 8), ['4A7C3000 01 00 00 00 02 00 00 00 ........'], 'the start does not move');
    t.match(status(page), /^5 bytes · \d+ cycles · 0 of 2 tests pass$/);
    await write(page, 'lodsd');
    t.eq(table(page).esi, ['mem', 'mem+4', '—']);
    // The same swap by address, without the pointer.
    await write(page, 'mov eax, [mem]\nxchg eax, [mem+4]\nmov [mem], eax');
    t.eq(gutter(page), ['a1 00 30 7c 4a', '87 05 04 30 7c 4a', 'a3 00 30 7c 4a']);
    t.match(status(page), /^16 bytes · \d+ cycles · both tests pass \(10 over par\)$/);
    t.eq(dump(page, 'result', 8).marks, ['good changed', 'good', 'good', 'good', 'good changed', 'good', 'good', 'good']);
    ['mem', '-', 'dword ptr'].forEach(function (label) { t.ok(page.byText(label, '.opcode-chips'), 'a ' + label + ' button'); });
    page.click('.opcode-radixtab[data-radix="hex"]');
    t.eq(table(page).esi, ['4A7C3000', '4A7C3000', '—']);
    t.eq(dump(page, 'start', 8), ['4A7C3000 01 00 00 00 02 00 00 00 ........'], 'the dump is hexadecimal either way');
    await write(page, p.solution);
    t.match(status(page), /both tests pass \(par\)$/);
    await write(page, 'mov eax, [mem+0x1000]');
    t.match(page.text('.opcode-runnote'), /read memory that is not there/);
    // A puzzle with no memory of its own still shows the dump: 256 zero bytes to scribble on.
    page = await open(t);
    t.ok(!page.has('.opcode-memat'), 'the goal does not mention memory');
    t.ok(page.visible('.opcode-mem'), 'the dump is shown all the same');
    t.eq(page.$$('.opcode-memtab').filter(function (b) { return !b.hidden; }).map(function (b) { return b.textContent; }), ['Start', 'Result']);
    t.eq(page.$$('.opcode-dump-hex span').length, 256);
    t.eq(dump(page, 'result', 8), ['4A7C3000 00 00 00 00 00 00 00 00 ........']);
    await write(page, 'mov byte ptr [mem+1], 0x41');
    t.eq(dump(page, 'result', 8), ['4A7C3000 00 41 00 00 00 00 00 00 .A......']);
    t.eq(dump(page, 'start', 8), ['4A7C3000 00 00 00 00 00 00 00 00 ........']);
    t.ok(!page.$$('.opcode-chip').some(function (b) { return b.textContent === 'mem'; }), 'no mem button');
  });

  T.test('the hex dump shows text beside its bytes, and leaves out a target nobody set', async function (t) {
    var page = await open(t, BYTES);
    openTab(page, 2);                                 // "hello"
    t.eq(table(page).edi, ['mem', 'mem', '—']);
    t.eq(dump(page, 'start', 6), ['4A7C3000 68 65 6C 6C 6F 00 hello.']);
    t.ok(page.$('.opcode-memtab[data-view="target"]').hidden, 'this puzzle is judged on ecx, not on memory: no target view');
    await write(page, 'again: scasb\nloopne again');
    var rows = table(page);
    t.eq(rows.edi, ['mem', 'mem+6', '—']);
    t.eq(rows.ecx, ['0', '-6', '5']);
    await write(page, 'again: scasb\nloopne again\nnot ecx');
    t.eq(tabs(page), ['✓', '✓', '✓', '✓']);
    await write(page, 'mov byte ptr [edi], 72');
    var now = dump(page, 'result', 6);
    t.eq(now, ['4A7C3000 48 65 6C 6C 6F 00 Hello.']);
    t.eq(now.marks, ['changed', '', '', '', '', '']);
    // A write past the puzzle's own bytes shows too, and the next run starts from clean memory.
    await write(page, 'mov byte ptr [mem+200], 65');
    t.eq(page.$$('.opcode-dump-hex span')[200].textContent, '41');
    t.eq(page.$$('.opcode-dump-hex span')[200].className, 'changed');
    t.eq(page.texts('.opcode-dump-chars').join('').charAt(200), 'A');
    t.eq(page.$$('.opcode-dump-hex span')[199].className, 'rest', 'untouched bytes outside the puzzle are faint');
    await write(page, 'nop');
    t.eq(page.$$('.opcode-dump-hex span')[200].textContent, '00', 'nothing is left over from the run before');
    t.eq(table(page).edi, ['mem', 'mem', '—']);
    await write(page, 'add edi, 200');
    t.eq(table(page).edi, ['mem', 'mem+200', '—'], 'a pointer anywhere in the memory is shown by name');
    ['mem', 'byte ptr'].forEach(function (label) { t.ok(page.byText(label, '.opcode-chips'), 'a ' + label + ' button'); });
  });

  T.test('the table shows the whole machine: ebp, esp, eip, eflags and each flag by name', async function (t) {
    var page = await open(t), O = page.win.Opcode;
    function flags() {
      var out = { on: [], off: [] };
      page.$$('.opcode-flags span').forEach(function (s) { out[s.classList.contains('on') ? 'on' : 'off'].push(s.textContent); });
      return out;
    }
    var rows = table(page);
    t.eq(Object.keys(rows), ['eax', 'ebx', 'ecx', 'edx', 'esi', 'edi', 'ebp', 'esp', 'eip', 'eflags', 'flags']);
    t.eq(rows.ebp, ['00000000', '00000000', '—']);
    t.eq(rows.esp, ['00020800', '00020800', '—'], 'the empty stack');
    t.eq(rows.eip, ['00010000', '00010000', '—'], 'nothing has run');
    t.eq(rows.eflags, ['00000002', '00000002', '—']);
    t.eq(flags(), { on: [], off: ['CF', 'PF', 'AF', 'ZF', 'SF', 'TF', 'IF', 'DF', 'OF'] });
    // 7 - 7 = 0: zero and parity are set; the carry is not. eip has moved past the two bytes.
    await write(page, 'sub eax, eax');
    rows = table(page);
    t.eq(rows.eip, ['00010000', '00010002', '—']);
    t.eq(rows.eflags, ['00000002', '00000046', '—']);
    t.eq(flags().on, ['PF', 'ZF']);
    t.ok(page.$('.opcode-table tr[data-name="eip"] td.changed'), 'a value that moved is bold');
    await write(page, 'xor eax, eax\ndec eax\nstd\npush eax\nmov ebp, esp');
    rows = table(page);
    t.eq(flags().on, ['PF', 'AF', 'SF', 'DF'], 'dec leaves the carry alone; std sets the direction flag');
    t.eq(rows.esp, ['00020800', '000207FC', '—']);
    t.eq(rows.ebp, ['00000000', '000207FC', '—']);
    t.eq(rows['[esp]'].slice(0, 2), ['', '-1'], 'the value on the stack has its own row');
    await write(page, 'stc');
    t.eq(flags().on, ['CF']);
    // The engine hands back the same numbers, and they are not part of any target.
    var res = await O.judge({ tests: [{ start: { eax: 1 }, target: { eax: 1 } }] }, 'cmp eax, 2\nmov ebp, 5');
    t.ok(res.pass);
    t.eq(res.tests[0].more.start, { ebp: 0, esp: O.STACK_TOP, eip: 0x10000, eflags: 2 });
    t.eq(res.tests[0].more.end, { ebp: 5, esp: O.STACK_TOP, eip: 0x10008, eflags: 0x97 }, '1 - 2: carry, parity, auxiliary carry and sign');
    t.eq(O.FLAGS.map(function (f) { return f[0] + f[1]; }).join(' '), 'CF0 PF2 AF4 ZF6 SF7 TF8 IF9 DF10 OF11');
  });

  T.test('every run starts from the same machine, and a bare movsd is the string instruction', async function (t) {
    var page = await open(t), O = page.win.Opcode;
    var P = { tests: [{ start: { esi: O.DATA, edi: O.DATA + 8, ecx: 2, mem: [5, 6, 0, 0] }, target: { mem: [5, 6, 5, 6] } }] };
    var res = await O.judge(P, 'rep movsd');
    t.eq(res.asm.errors, []);
    t.ok(res.pass, 'rep movsd copies the two values');
    t.eq(Array.prototype.slice.call(res.asm.bytes), [0xF3, 0xA5]);
    t.eq(O.cost('rep movsd'), O.cost('movsb'), 'and costs what the other string moves cost');
    t.ok(O.cost('movsd xmm0, xmm1') !== undefined && (await O.judge(P, 'movsd xmm0, xmm1')).asm.ok, 'the SSE instruction of that name still assembles');
    // Memory the run before wrote to is clean again, far past the puzzle's own cells.
    var marked = await O.judge(P, 'mov dword ptr [mem+240], -1\nmov dword ptr [mem+2000], -1\npush -1\npop eax');
    t.eq(marked.tests[0].dump.length, O.DUMP);
    t.eq(marked.tests[0].dump.slice(240, 244), [255, 255, 255, 255]);
    var after = await O.judge(P, 'mov eax, [mem+240]\nmov ebx, [mem+2000]\nmov ecx, [esp-4]');
    t.eq([after.tests[0].regs.eax, after.tests[0].regs.ebx, after.tests[0].regs.ecx], [0, 0, 0]);
    t.eq(after.tests[0].dump.slice(0, 20), [5, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    // Popping an empty stack is not a way to get a zero.
    var popped = await O.judge(P, 'pop eax');
    t.eq(popped.tests[0].regs.eax, 0xCCCCCCCC);
  });

  T.test('numbers switch between decimal and hexadecimal, and the choice is remembered', async function (t) {
    var page = await open(t);
    await write(page, 'xchg eax, ebx\nlea eax, [ebx+ebx*2]');
    openTab(page, 3);
    t.eq(page.texts('.opcode-reg-head .opcode-radixtab'), ['Dec', 'Hex'], 'the switch sits at the top of the registers');
    t.eq(page.text('.opcode-reg-head .opcode-reg-title'), 'Registers');
    t.eq(page.text('.opcode-radixtab.on'), 'Dec');
    t.eq(table(page).eax, ['-4', '-12', '-12']);
    page.click('.opcode-radixtab[data-radix="hex"]');
    t.eq(page.text('.opcode-radixtab.on'), 'Hex');
    t.eq(table(page).eax, ['FFFFFFFC', 'FFFFFFF4', 'FFFFFFF4'], 'eight digits, padded');
    t.eq(t.store.get('opcode:radix'), 'hex');
    page = await open(t);
    t.eq(page.text('.opcode-radixtab.on'), 'Hex');
    t.eq(table(page).eax, ['00000007', '00000015', '00000015']);
    page.click('.opcode-radixtab[data-radix="dec"]');
    t.eq(page.text('.opcode-radixtab.on'), 'Dec');
    t.eq(table(page).eax, ['7', '21', '21']);
    t.eq(t.store.get('opcode:radix'), 'dec');
  });

  T.test('the quick-insert buttons type at the caret', async function (t) {
    var page = await open(t);
    ['xchg', 'eax', ',', 'ebx', '↵', 'lea', 'eax', ','].forEach(function (label) { page.clickText(label, '.opcode-chips'); });
    t.eq(page.$('.opcode-src').value, 'xchg eax, ebx\nlea eax, ');
    var ta = page.$('.opcode-src');
    ta.setSelectionRange(5, 8);                       // select the first "eax"
    page.clickText('ecx', '.opcode-chips');
    t.eq(ta.value, 'xchg ecx, ebx\nlea eax, ');
    await settled(page);
    t.eq(status(page), 'Press Enter to run it.', 'the unfinished second line has not been run');
    leave(page);
    await settled(page);
    t.match(status(page), /^Line 2:/);
  });

  T.test('work in progress survives a reload', async function (t) {
    var page = await open(t);
    await write(page, 'xchg eax, ebx');
    t.eq(t.store.get('opcode:state:' + DAY), { code: 'xchg eax, ebx' });
    page = await open(t);
    t.eq(page.$('.opcode-src').value, 'xchg eax, ebx');
    t.eq(gutter(page), ['93']);
    t.eq(status(page), '1 byte · 3 cycles · 0 of 3 tests pass');
    t.ok(!page.$('.opcode-src').readOnly);
  });

  T.test('submitting: asks first, records the score, locks the editor and shows the setter’s solution', async function (t) {
    var p = await t.puzzle('opcode', DAY);
    var page = await open(t);
    await write(page, 'mov ebx, eax\nlea eax, [eax+eax*2]');
    page.click('.opcode-submit');
    t.eq(page.modalTitle(), 'Submit this program?');
    t.includes(page.modal().textContent, '5 bytes, 9 cycles: 1 over par.');
    page.clickText('Keep golfing', '.su-modal');
    t.eq(t.store.get('opcode:done:' + DAY), null, 'not submitted yet');
    t.ok(!page.$('.opcode-src').readOnly);

    page.click('.opcode-submit');
    page.clickText('Submit', '.su-modal-foot');
    var done = t.store.get('opcode:done:' + DAY);
    t.eq([done.won, done.score, done.summary], [true, 5, '5 B (+1)']);
    t.eq(t.store.get('opcode:state:' + DAY).final, { gaveUp: false, bytes: 5, cycles: 9 });
    await page.waitFor(function () { return page.modalTitle() === 'Bogey'; }, 3000, 'the results dialog');
    t.includes(page.modal().textContent, '5 bytes, 9 cycles — 1 over par.');
    t.eq(page.modal().querySelector('.opcode-solution pre').textContent, p.solution);
    page.clickText('Share', '.su-modal');
    t.eq(page.shared, ['Opcode #' + (DAY + 1) + '\n⛳ Bogey: 5 bytes (1 over par) · 9 cycles']);
    page.closeModal();

    t.ok(page.$('.opcode-src').readOnly, 'the editor is locked');
    t.ok(!page.visible('.opcode-actions') && !page.visible('.opcode-chips'));
    t.eq(status(page), 'Submitted: 5 bytes, 9 cycles.');
    t.eq(page.text('.opcode-done-head b'), 'Bogey · 5 bytes');
    t.eq(page.text('.opcode-done .opcode-solution pre'), p.solution.replace(/\s+/g, ' '));

    // A finished day stays finished.
    page = await open(t);
    t.ok(!page.modal(), 'no dialog on coming back');
    t.eq(page.$('.opcode-src').value, 'mov ebx, eax\nlea eax, [eax+eax*2]');
    t.ok(page.$('.opcode-src').readOnly);
    t.eq(gutter(page), ['89 c3', '8d 04 40']);
    t.eq(tabs(page), ['✓', '✓', '✓']);
    page.clickText('Results', '.opcode-done');
    t.eq(page.modalTitle(), 'Bogey');
  });

  T.test('matching par is called Par, and beating it Birdie', async function (t) {
    var page = await open(t);
    await write(page, 'xchg eax, ebx\nlea eax, [ebx+ebx*2]');
    page.click('.opcode-submit');
    page.clickText('Submit', '.su-modal-foot');
    await page.waitFor(function () { return page.modalTitle() === 'Par'; }, 3000, 'the results dialog');
    t.eq(t.store.get('opcode:done:' + DAY).summary, '4 B (par)');
    page.clickText('Share', '.su-modal');
    t.eq(page.shared, ['Opcode #' + (DAY + 1) + '\n⛳ Par: 4 bytes (par) · 9 cycles']);
    // A result one byte under par, as an earlier visit would have saved it.
    t.store.set('opcode:state:' + DAY, { code: 'nop', final: { gaveUp: false, bytes: 3, cycles: 6 } });
    t.store.set('opcode:done:' + DAY, { won: true, score: 3, summary: '3 B (−1)', at: 1 });
    page = await open(t);
    t.eq(page.text('.opcode-done-head b'), 'Birdie · 3 bytes');
  });

  T.test('giving up: asks first, records a loss and shows the setter’s solution', async function (t) {
    var p = await t.puzzle('opcode', DAY);
    var page = await open(t);
    await write(page, 'inc eax');
    page.click('.opcode-giveup');
    t.eq(page.modalTitle(), 'Give up?');
    page.clickText('Keep trying', '.su-modal');
    t.eq(t.store.get('opcode:done:' + DAY), null);
    page.click('.opcode-giveup');
    page.clickText('Give up', '.su-modal-foot');
    var done = t.store.get('opcode:done:' + DAY);
    t.eq([done.won, done.score, done.summary], [false, 'X', 'Gave up']);
    await page.waitFor(function () { return page.modalTitle() === 'Next time'; }, 3000, 'the results dialog');
    t.eq(page.modal().querySelector('.opcode-solution pre').textContent, p.solution);
    page.clickText('Share', '.su-modal');
    t.eq(page.shared, ['Opcode #' + (DAY + 1) + '\n🏳️ gave up (par 4 bytes)']);
    page.closeModal();
    t.eq(status(page), 'You gave up on this one.');
    t.eq(page.$('.opcode-src').value, 'inc eax', 'what was typed is kept');
    page = await open(t);
    t.eq(page.text('.opcode-done-head b'), 'Gave up');
    t.ok(page.$('.opcode-src').readOnly);
  });

  T.test('fits a small phone without scrolling sideways', async function (t) {
    var stage = document.getElementById('stage'), w = stage.style.width, h = stage.style.height;
    t.viewport(320 + stage.offsetWidth - stage.clientWidth, 568);   // the stage's border is part of its width
    try {
      var page = await open(t, STACK);
      await write(page, 'pop eax\npop ebx\npush eax\npush ebx');
      page.click('.opcode-radixtab[data-radix="hex"]');
      var doc = page.doc.documentElement;
      t.ok(doc.scrollWidth <= doc.clientWidth, 'page is ' + doc.scrollWidth + 'px wide in a ' + doc.clientWidth + 'px window');
      page.$$('.opcode-table td, .opcode-table th').forEach(function (c) {
        t.ok(c.scrollWidth <= c.clientWidth + 1, '"' + c.textContent + '" is cut off');
      });
      var box = page.$('.opcode-submit').getBoundingClientRect();
      t.ok(box.left >= 0 && box.right <= doc.clientWidth, 'the Submit button is on screen');
      // Five test tabs stay on one line, and a memory puzzle fits too.
      page = await open(t, FIVE);
      await write(page, 'cdq\nxor eax, edx');
      var tops = page.$$('.opcode-tab').map(function (b) { return b.offsetTop; });
      t.eq(tops.length, 5);
      t.ok(tops.every(function (y) { return y === tops[0]; }), 'the tabs sit on one line: ' + tops.join(', '));
      t.ok(page.doc.documentElement.scrollWidth <= page.doc.documentElement.clientWidth, 'five tabs do not widen the page');
      // A memory puzzle fits too: the dump breaks its sixteen bytes into rows of eight.
      page = await open(t, SIXTEEN);
      page.click('.opcode-radixtab[data-radix="dec"]');    // back to decimal: "mem+16" is the widest value
      await write(page, 'again: add eax, [esi+ecx*4-4]\nloop again');
      t.ok(page.doc.documentElement.scrollWidth <= page.doc.documentElement.clientWidth, 'a memory puzzle does not widen the page');
      page.$$('.opcode-table td, .opcode-table tbody th').forEach(function (c) {
        t.ok(c.scrollWidth <= c.clientWidth + 1, '"' + c.textContent + '" is cut off');
      });
      t.eq(dump(page, 'start', 16), ['4A7C3000 01 00 00 00 02 00 00 00 03 00 00 00 04 00 00 00 ................']);
      t.eq(page.$$('.opcode-dump-row')[0].querySelectorAll('.opcode-dump-hex span').length, 8, 'eight bytes to a row on a phone');
      t.eq(page.texts('.opcode-dump-addr').slice(0, 2), ['4A7C3000', '4A7C3008']);
      var box = page.$('.opcode-dump');
      t.ok(box.scrollWidth <= box.clientWidth + 1, 'a dump row is cut off: ' + box.scrollWidth + 'px in ' + box.clientWidth + 'px');
      t.ok(box.scrollHeight > box.clientHeight, 'the 32 rows scroll inside their box');
    } finally { stage.style.width = w; stage.style.height = h; }
  });
});
