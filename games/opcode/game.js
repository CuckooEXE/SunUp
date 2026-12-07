/* Opcode — turn the start state into the target in the fewest bytes of x86.
 * The assembling and running lives in engine.js (global `Opcode`); this file is the page.
 */
(function () {
  'use strict';
  var h = Sunup.h, SLUG = 'opcode', STACK_ROWS = 8;
  var MNEMONICS = ['mov', 'xchg', 'lea', 'add', 'sub', 'xor', 'and', 'or', 'inc', 'dec', 'neg', 'not', 'shl', 'shr', 'push', 'pop', 'cmp', 'jmp'];
  var OPERANDS = ['eax', 'ebx', 'ecx', 'edx', 'esi', 'edi', ', ', '[', ']', '+', '*', ':'];

  Sunup.shell({
    slug: SLUG,
    help:
      '<p>Write a short x86 program that turns the <b>Start</b> state into the <b>Target</b>. The fewer bytes of machine code, the better.</p>' +
      '<ul>' +
      '<li>Press <b>Enter</b> at the end of a line to assemble and run what you have. The table shows the result. Every test has to pass.</li>' +
      '<li>A register with no target (—) can end up holding anything.</li>' +
      '<li>Bytes come first; cycles break ties. Each instruction costs the cycles measured for it on a real CPU, every time it runs: 1 for most work between registers, more for memory, multiplies and divides.</li>' +
      '<li>Par is the setter’s best. You can keep trimming until you submit, and you submit once.</li>' +
      '</ul>' +
      '<p class="su-muted">32-bit x86 in Intel syntax, one instruction per line: <code>mov eax, ebx</code>. ' +
      'Numbers are decimal unless written like <code>0x1F</code>. Labels end in a colon, comments start with <code>;</code>. ' +
      'When a puzzle has memory, <code>mem</code> is its address: <code>mov eax, [mem+4]</code>.</p>' +
      '<p class="su-muted">Cycle counts are measurements from <a href="https://uops.info" target="_blank" rel="noopener">uops.info</a> ' +
      '(Abel and Reineke) for the CPU named under the puzzle’s title.</p>' +
      '<p class="su-muted">A new puzzle appears every day at midnight Eastern.</p>'
  });

  var root = document.getElementById('game');
  var loadingNote = h('p', { class: 'opcode-loading su-muted su-center', text: 'Loading the assembler and emulator…' });
  root.appendChild(loadingNote);
  Promise.all([
    Sunup.loadDaily(SLUG),
    Opcode.load({
      unicorn: Sunup.url('assets/vendor/unicorn/unicorn_x86.js'), keystone: Sunup.url('assets/vendor/keystone/keystone_x86.js'),
      cycles: Sunup.url('resources/opcode/cycles.json')
    })
  ]).then(function (r) { loadingNote.remove(); start(r[0]); }).catch(function (e) { loadingNote.remove(); Sunup.fail(root, e); });

  function plural(n, word) { return n.toLocaleString('en-US') + ' ' + word + (n === 1 ? '' : 's'); }
  function hexBytes(bytes) {
    return Array.prototype.map.call(bytes, function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join(' ');
  }
  // Golf names for a score against par.
  function rank(bytes, par) {
    var d = bytes - par;
    if (d <= -3) return 'Albatross';
    return { '-2': 'Eagle', '-1': 'Birdie', '0': 'Par', '1': 'Bogey', '2': 'Double bogey' }[d] || 'Over par';
  }
  function versus(bytes, par) {
    var d = bytes - par;
    return d === 0 ? 'par' : Math.abs(d) + (d < 0 ? ' under par' : ' over par');
  }

  function start(daily) {
    var P = daily.puzzle, tests = P.tests, par = P.par;
    var store = Sunup.state(SLUG, daily.day);
    var saved = store.get({ code: '' }) || { code: '' };
    var done = Sunup.result(SLUG, daily.day);
    var final = saved.final || (done ? { gaveUp: !done.won, bytes: parseInt(done.score, 10) || 0, cycles: null } : null);
    var radix = Sunup.get(SLUG + ':radix', 'dec') === 'hex' ? 'hex' : 'dec';
    var active = 0, last = null, seq = 0, timer = null;
    var ran = null;                                  // the text of the last run, or null before the first
    var asked = null;                                // the text of the last run asked for (it may still be on its way)
    var stale = false;                               // the editor has changed since that run
    var usesStack = tests.some(function (t) { return (t.start.stack && t.start.stack.length) || t.target.stack; });
    var usesMem = tests.some(function (t) { return t.start.mem && t.start.mem.length; });
    var cell = P.cell === 1 ? 1 : 4;                 // bytes in one memory cell
    var memName = '0x' + Opcode.DATA.toString(16).toUpperCase();

    function memCells(t) { return Math.max((t.start.mem || []).length, (t.target.mem || []).length); }
    // A value as the table shows it.
    function fmt(v, t) {
      v = v >>> 0;
      if (radix === 'hex') return ('0000000' + v.toString(16).toUpperCase()).slice(-8);
      // In decimal a pointer into the puzzle's memory reads better as "mem+8" than as 1249652744.
      if (t && usesMem && v >= Opcode.DATA && v < Opcode.DATA + Opcode.DATA_SIZE) return 'mem' + (v > Opcode.DATA ? '+' + (v - Opcode.DATA) : '');
      return String(v | 0);
    }
    function hex8(v) { return ('0000000' + (v >>> 0).toString(16).toUpperCase()).slice(-8); }
    function other(v) {            // the same value in the other notation, for the tooltip
      v = v >>> 0;
      return radix === 'hex' ? String(v | 0) : '0x' + v.toString(16).toUpperCase();
    }

    /* ----- goal ----- */
    var meta = h('div', { class: 'opcode-meta' },
      h('span', { class: 'opcode-par' }, 'Par ', h('b', { text: plural(par.bytes, 'byte') })),
      usesMem ? h('span', { class: 'opcode-memat', text: 'Memory at ' + memName + ' (mem)' }) : null,
      P.ban && P.ban.length ? h('span', { class: 'opcode-ban', text: 'No ' + P.ban.join(', ') }) : null);
    var goal = h('section', { class: 'opcode-goal su-card' },
      h('h2', { text: P.title }),
      h('div', { class: 'opcode-cpu', text: '32-bit x86 on an ' + Opcode.cpu() }),
      h('p', { text: P.goal }), meta);

    /* ----- editor ----- */
    var gutter = h('div', { class: 'opcode-bytes', 'aria-hidden': 'true' });
    var ta = h('textarea', {
      class: 'opcode-src', rows: '4', wrap: 'off', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off',
      'aria-label': 'Your program', placeholder: 'mov eax, ebx'
    });
    ta.value = typeof saved.code === 'string' ? saved.code : '';
    var status = h('div', { class: 'opcode-status', 'aria-live': 'polite' });
    function chip(text, insert) {
      return h('button', {
        class: 'opcode-chip', type: 'button', text: text,
        onmousedown: function (e) { e.preventDefault(); },           // keep the caret in the editor
        onclick: function () { insertText(insert); }
      });
    }
    var chips = h('div', { class: 'opcode-chips', role: 'group', 'aria-label': 'Quick insert' },
      h('div', { class: 'opcode-chiprow' }, MNEMONICS.map(function (m) { return chip(m, m + ' '); })),
      h('div', { class: 'opcode-chiprow' }, OPERANDS.map(function (o) { return chip(o.trim(), o); }),
        usesMem ? [chip('mem', 'mem'), chip('-', '-'), chip(cell === 1 ? 'byte ptr' : 'dword ptr', cell === 1 ? 'byte ptr ' : 'dword ptr ')] : null,
        chip('↵', '\n')));
    var editor = h('section', { class: 'opcode-editor su-card' },
      h('div', { class: 'opcode-code' }, gutter, ta), status, chips);

    /* ----- state table ----- */
    var tabs = h('div', { class: 'opcode-tabs', role: 'tablist', 'aria-label': 'Tests' });
    var tabButtons = tests.map(function (t, i) {
      var b = h('button', { class: 'opcode-tab', type: 'button', role: 'tab', onclick: function () { active = i; paint(); } });
      tabs.appendChild(b);
      return b;
    });
    // Decimal or hexadecimal: a two-way switch at the top of the registers, like the one over the memory.
    var radixTabs = [['dec', 'Dec'], ['hex', 'Hex']].map(function (v) {
      return h('button', { class: 'opcode-memtab opcode-radixtab', type: 'button', 'data-radix': v[0], text: v[1], onclick: function () {
        radix = v[0];
        Sunup.set(SLUG + ':radix', radix);
        paint();
      } });
    });
    var regHead = h('div', { class: 'opcode-mem-head opcode-reg-head' },
      h('div', { class: 'opcode-mem-title', text: 'Registers' }),
      h('div', { class: 'opcode-memtabs opcode-radix', role: 'group', 'aria-label': 'Show numbers in decimal or hexadecimal' }, radixTabs));
    var tbody = h('tbody');
    var table = h('table', { class: 'opcode-table' },
      h('thead', null, h('tr', null, h('th', { scope: 'col' }), h('th', { scope: 'col', text: 'Start' }), h('th', { scope: 'col', text: 'Result' }), h('th', { scope: 'col', text: 'Target' }))),
      tbody);
    // Memory is one hex dump of its first 256 bytes, as the last run left them. Two more views of
    // the same dump show how it started and what the puzzle wants.
    var memView = 'result';
    var memTabs = [['start', 'Start'], ['result', 'Result'], ['target', 'Target']].map(function (v) {
      return h('button', { class: 'opcode-memtab', type: 'button', 'data-view': v[0], text: v[1], onclick: function () { memView = v[0]; paintTable(); } });
    });
    var memRows = h('div', { class: 'opcode-dump' });
    // Always shown: a puzzle about registers may still use the memory as scratch space.
    var memBox = h('div', { class: 'opcode-mem' },
      h('div', { class: 'opcode-mem-head' },
        h('div', { class: 'opcode-mem-title' }, 'Memory at ', h('span', { text: memName })),
        h('div', { class: 'opcode-memtabs', role: 'group', 'aria-label': 'Which memory to show' }, memTabs)),
      memRows);
    var runNote = h('div', { class: 'opcode-runnote', 'aria-live': 'polite' });
    var state = h('section', { class: 'opcode-state su-card' }, tabs, regHead, table, memBox, runNote);

    /* ----- actions ----- */
    var submitBtn = h('button', { class: 'su-btn su-btn-primary opcode-submit', type: 'button', text: 'Submit', disabled: true, onclick: askSubmit });
    var giveUpBtn = h('button', { class: 'su-btn opcode-giveup', type: 'button', text: 'Give up', onclick: askGiveUp });
    var actions = h('div', { class: 'opcode-actions su-row' }, submitBtn, giveUpBtn);
    var doneBox = h('section', { class: 'opcode-done su-card', hidden: true });

    root.appendChild(goal); root.appendChild(editor); root.appendChild(state); root.appendChild(actions); root.appendChild(doneBox);

    /* ----- editing ----- */
    function insertText(text) {
      if (final) return;
      ta.focus();
      ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end');
      changed();
    }
    // The program is assembled and run when a line is finished, not on every key: when the number
    // of lines changes (Enter, a deleted line, a paste) and when the editor is left. Until then the
    // table keeps the last run and the editor carries the class "stale".
    function lineCount(text) { return text.split('\n').length; }
    function changed() {
      if (final) return;
      store.set({ code: ta.value });
      fitEditor();
      if (asked == null || lineCount(ta.value) !== lineCount(asked)) return schedule();
      stale = ta.value !== asked;
      paint();
    }
    // Runs the program as it is now; keys typed while the run is on its way are not part of it.
    function schedule() {
      var text = asked = ta.value;
      editor.classList.add('busy');
      clearTimeout(timer);
      timer = setTimeout(function () { evaluate(text); }, 60);
    }
    function fitEditor() { ta.rows = Math.max(4, ta.value.split('\n').length + 1); }
    ta.addEventListener('input', changed);
    ta.addEventListener('blur', function () { if (stale && !final) schedule(); });

    // The editor carries the class "busy" from the moment a run is due until the table shows it.
    function evaluate(text) {
      var mine = ++seq;
      if (text == null) text = ta.value;
      asked = text;
      editor.classList.add('busy');
      return Opcode.judge(P, text).then(function (res) {
        if (mine !== seq) return;          // a newer run was asked for while this one ran
        last = res;
        ran = text;
        stale = ta.value !== ran;
        paint();
        editor.classList.remove('busy');
      });
    }

    /* ----- painting ----- */
    function td(value, cls) {
      if (value == null) return h('td', { class: 'any' + (cls ? ' ' + cls : ''), text: '—' });
      return h('td', { class: cls || '', text: fmt(value, tests[active]), title: other(value) });
    }
    function row(name, startV, nowV, targetV) {
      var verdict = targetV == null ? '' : (nowV != null && (nowV >>> 0) === (targetV >>> 0) ? 'good' : 'bad');
      var idle = targetV == null && (startV >>> 0) === (nowV >>> 0) && !(startV >>> 0);
      return h('tr', { class: verdict || (idle ? 'idle' : ''), 'data-name': name },
        h('th', { scope: 'row' }, name, verdict ? h('span', { class: 'opcode-mark', text: verdict === 'good' ? ' ✓' : ' ✗' }) : null),
        td(startV), td(nowV, startV != null && nowV != null && (startV >>> 0) !== (nowV >>> 0) ? 'changed' : ''), td(targetV));
    }
    function paintTable() {
      var t = tests[active], res = last ? last.tests[active] : null;
      tbody.textContent = '';
      Opcode.REGS.forEach(function (r) {
        var s = (t.start[r] || 0) >>> 0;
        tbody.appendChild(row(r, s, res ? res.regs[r] : s, t.target[r] == null ? null : t.target[r]));
      });
      // The rest of the machine: not part of any target, always in hexadecimal.
      if (res && res.more) {
        var was = res.more.start, now = res.more.end;
        ['ebp', 'esp', 'eip', 'eflags'].forEach(function (r) {
          var moved = was[r] !== now[r];
          tbody.appendChild(h('tr', { class: 'opcode-more' + (moved ? '' : ' idle'), 'data-name': r }, h('th', { scope: 'row', text: r }),
            h('td', { text: hex8(was[r]) }), h('td', { class: moved ? 'changed' : '', text: hex8(now[r]) }), h('td', { class: 'any', text: '—' })));
        });
        // Each flag by name: bold when it is set after the run, faint when it is clear.
        tbody.appendChild(h('tr', { class: 'opcode-flags', 'data-name': 'flags' }, h('th', { scope: 'row', text: 'flags' }),
          h('td', { colspan: '3' }, Opcode.FLAGS.map(function (f) {
            var on = (now.eflags >>> f[1]) & 1;
            return [h('span', { class: on ? 'on' : '', title: f[2] + (on ? ': set' : ': clear'), text: f[0] }), ' '];
          }))));
      }
      var S = t.start.stack || [], N = res ? res.stack : S, T = t.target.stack || null;
      if (usesStack || N.length || (res && res.stackLost)) {
        tbody.appendChild(h('tr', { class: 'opcode-sep' }, h('td', { colspan: '4', text: 'Stack, top first' })));
        var depth = Math.min(STACK_ROWS, Math.max(S.length, N.length, T ? T.length : 0));
        for (var i = 0; i < depth; i++) {
          var name = i ? '[esp+' + (4 * i) + ']' : '[esp]';     // esp itself is a row further up
          if (T) {
            // With a target the whole stack must match, so a missing or extra value is wrong too.
            var ok = i < N.length && i < T.length && (N[i] >>> 0) === (T[i] >>> 0);
            var tr = h('tr', { class: ok ? 'good' : 'bad', 'data-name': name },
              h('th', { scope: 'row' }, name, h('span', { class: 'opcode-mark', text: ok ? ' ✓' : ' ✗' })),
              i < S.length ? td(S[i]) : h('td', { class: 'any', text: '' }),
              i < N.length ? td(N[i]) : h('td', { class: 'any', text: '' }),
              i < T.length ? td(T[i]) : h('td', { class: 'any', text: '' }));
            tbody.appendChild(tr);
          } else {
            tbody.appendChild(h('tr', { 'data-name': name }, h('th', { scope: 'row', text: name }),
              i < S.length ? td(S[i]) : h('td', { class: 'any', text: '' }),
              i < N.length ? td(N[i]) : h('td', { class: 'any', text: '' }),
              h('td', { class: 'any', text: '—' })));
          }
        }
        if (!depth) tbody.appendChild(h('tr', { class: 'idle' }, h('td', { colspan: '4', class: 'opcode-empty', text: 'empty' })));
      }
      paintMemory(t, res);
      var note = '';
      if (res && res.error) note = res.error;
      else if (res && res.stackLost) note = 'esp ended above where it started, so the stack cannot be shown.';
      runNote.textContent = note;
      runNote.hidden = !note;
    }
    // The hex dump: an address, the bytes and their characters on each row, 16 bytes to a row
    // where there is room and 8 on a phone. A byte the target does not care about reads "--".
    function bytesOf(list) {
      var out = [];
      list.forEach(function (v) {
        for (var b = 0; b < cell; b++) out.push(v == null ? null : ((v >>> 0) >>> (8 * b)) & 255);
      });
      return out;
    }
    function hex2(v) { return (v < 16 ? '0' : '') + v.toString(16).toUpperCase(); }
    function paintMemory(t, res) {
      var size = Opcode.DUMP, own = Math.min(memCells(t) * cell, size);      // own: the bytes the puzzle is about
      var S = bytesOf(t.start.mem || []), T = bytesOf(t.target.mem || []), N = res && res.dump ? res.dump : S;
      function at(list, i, none) { return i < list.length ? list[i] : none; }
      var judged = T.some(function (v) { return v != null; });
      if (memView === 'target' && !judged) memView = 'result';
      memTabs.forEach(function (b) {
        var view = b.getAttribute('data-view');
        b.hidden = view === 'target' && !judged;
        b.className = 'opcode-memtab' + (view === memView ? ' on' : '');
        b.setAttribute('aria-pressed', view === memView ? 'true' : 'false');
      });
      var perRow = state.clientWidth >= 600 ? 16 : 8;
      memRows.setAttribute('data-view', memView);
      memRows.textContent = '';
      for (var row = 0; row < size; row += perRow) {
        var hexes = h('span', { class: 'opcode-dump-hex' }), chars = '';
        for (var i = row; i < row + perRow; i++) {
          var s = at(S, i, 0), want = at(T, i, null);
          var v = memView === 'start' ? s : memView === 'target' ? want : at(N, i, 0);
          var cls = i >= own && (v === 0 || v == null) ? 'rest' : '';
          if (v == null) cls = 'any';
          else if (memView === 'result') cls = ((want == null ? cls : v === want ? 'good' : 'bad') + (v !== s ? ' changed' : '')).trim();
          if (i > row) hexes.appendChild(document.createTextNode(i % 8 ? ' ' : '  '));
          hexes.appendChild(h('span', { class: cls, text: v == null ? '--' : hex2(v) }));
          chars += v == null ? ' ' : v >= 32 && v < 127 ? String.fromCharCode(v) : '.';
        }
        memRows.appendChild(h('div', { class: 'opcode-dump-row' },
          h('span', { class: 'opcode-dump-addr', text: (Opcode.DATA + row).toString(16).toUpperCase() }), ' ', hexes, ' ',
          h('span', { class: 'opcode-dump-chars', text: chars })));
      }
    }
    function paintTabs() {
      tabs.hidden = tests.length < 2;
      tabButtons.forEach(function (b, i) {
        var res = last ? last.tests[i] : null, mark = !res || !last.bytes ? '' : res.pass ? ' ✓' : ' ✗';
        // Only the open tab spells out "Test", so five or six of them fit across a phone.
        b.textContent = (i === active ? 'Test ' : '') + (i + 1) + mark;
        b.className = 'opcode-tab' + (i === active ? ' on' : '') + (mark ? (res.pass ? ' pass' : ' fail') : '');
        b.setAttribute('aria-selected', i === active ? 'true' : 'false');
        b.setAttribute('aria-label', 'Test ' + (i + 1) + (mark ? (res.pass ? ', passes' : ', fails') : ''));
      });
      radixTabs.forEach(function (b) {
        var on = b.getAttribute('data-radix') === radix;
        b.className = 'opcode-memtab opcode-radixtab' + (on ? ' on' : '');
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
    function paintGutter() {
      var lines = last ? last.asm.lines : [], was = (ran || '').split('\n');
      gutter.textContent = '';
      ta.value.split('\n').forEach(function (raw, i) {
        var it = lines[i], text = '', cls = '';
        if (stale && raw !== was[i]) it = null;      // this line has changed since the last run
        if (it && it.error) { text = '✗'; cls = 'bad'; }
        else if (it && it.bytes) text = hexBytes(it.bytes);
        gutter.appendChild(h('div', { class: cls, text: text, title: text.length > 8 ? text : null }));
      });
    }
    function paintStatus() {
      status.className = 'opcode-status';
      status.textContent = '';
      submitBtn.disabled = true;
      submitBtn.textContent = 'Submit';
      if (final) {
        status.appendChild(document.createTextNode(final.gaveUp ? 'You gave up on this one.' :
          'Submitted: ' + plural(final.bytes, 'byte') + (final.cycles == null ? '' : ', ' + plural(final.cycles, 'cycle')) + '.'));
        return;
      }
      if (!last) return;
      editor.classList.toggle('stale', stale);
      if (stale) { status.classList.add('stale'); status.textContent = 'Press Enter to run it.'; return; }
      var a = last.asm;
      if (!a.ok) {
        var e = a.errors[0];
        status.classList.add('bad');
        status.textContent = e.line ? 'Line ' + e.line + ': ' + e.text + '.' : 'This does not assemble: ' + e.text.replace(/\.$/, '') + '.';
        return;
      }
      if (!last.bytes) { status.textContent = 'Par is ' + plural(par.bytes, 'byte') + '. Type a program above.'; return; }
      var passed = last.tests.filter(function (r) { return r.pass; }).length;
      status.appendChild(h('b', { text: plural(last.bytes, 'byte') }));
      status.appendChild(document.createTextNode(' · ' + plural(last.cycles, 'cycle') + ' · '));
      if (last.pass) {
        status.classList.add('good');
        status.appendChild(h('span', { class: 'opcode-verdict', text: (tests.length > 2 ? 'all ' + tests.length + ' tests pass' : tests.length === 2 ? 'both tests pass' : 'the test passes') + ' (' + versus(last.bytes, par.bytes) + ')' }));
        submitBtn.disabled = false;
        submitBtn.textContent = 'Submit ' + plural(last.bytes, 'byte');
      } else {
        status.appendChild(h('span', { class: 'opcode-verdict', text: tests.length > 1 ? passed + ' of ' + tests.length + ' tests pass' : 'not there yet' }));
      }
    }
    function paint() { paintGutter(); paintStatus(); paintTabs(); paintTable(); }

    /* ----- finishing ----- */
    function askSubmit() {
      if (final || stale || !last || !last.pass) return;
      var bytes = last.bytes, cycles = last.cycles, code = ran;
      Sunup.modal({
        title: 'Submit this program?',
        body: '<p><b>' + plural(bytes, 'byte') + '</b>, ' + plural(cycles, 'cycle') + ': ' + Sunup.esc(versus(bytes, par.bytes)) + '.</p>' +
          '<p class="su-muted">You submit once per puzzle. After that the setter’s solution is shown.</p>',
        actions: [
          { label: 'Keep golfing' },
          { label: 'Submit', primary: true, onClick: function () { finish({ gaveUp: false, bytes: bytes, cycles: cycles }, code); } }
        ]
      });
    }
    function askGiveUp() {
      if (final) return;
      Sunup.modal({
        title: 'Give up?',
        body: '<p>This ends today’s puzzle and shows the setter’s solution.</p>',
        actions: [
          { label: 'Keep trying' },
          { label: 'Give up', primary: true, onClick: function () { finish({ gaveUp: true, bytes: 0, cycles: 0 }, ta.value); } }
        ]
      });
    }
    function summary() {
      if (final.gaveUp) return 'Gave up';
      var d = final.bytes - par.bytes;
      return final.bytes + ' B (' + (d === 0 ? 'par' : (d > 0 ? '+' : '−') + Math.abs(d)) + ')';
    }
    function finish(f, code) {
      if (final) return;
      final = f;
      stale = false;
      editor.classList.remove('stale');
      clearTimeout(timer);
      store.set({ code: code, final: f });
      Sunup.finish(SLUG, daily.day, { won: !f.gaveUp, score: f.gaveUp ? 'X' : f.bytes, summary: summary() });
      conclude(true);
    }
    function shareText() {
      var head = 'Opcode #' + daily.number;
      if (final.gaveUp) return head + '\n🏳️ gave up (par ' + plural(par.bytes, 'byte') + ')';
      return head + '\n⛳ ' + rank(final.bytes, par.bytes) + ': ' + plural(final.bytes, 'byte') + ' (' + versus(final.bytes, par.bytes) + ')' +
        (final.cycles == null ? '' : ' · ' + plural(final.cycles, 'cycle'));
    }
    function solutionNode() {
      return h('div', { class: 'opcode-solution' },
        h('h3', { class: 'su-h3', text: 'The setter’s solution · ' + plural(par.bytes, 'byte') + ', ' + plural(par.cycles, 'cycle') }),
        h('pre', { text: P.solution }));
    }
    function showEnd() {
      var body = h('div', null,
        final.gaveUp ? h('p', { text: 'Par was ' + plural(par.bytes, 'byte') + '.' }) :
          h('p', null, h('b', { text: plural(final.bytes, 'byte') }), final.cycles == null ? '' : ', ' + plural(final.cycles, 'cycle'), ' — ' + versus(final.bytes, par.bytes) + '.'),
        solutionNode());
      Sunup.endCard({ heading: final.gaveUp ? 'Next time' : rank(final.bytes, par.bytes), body: body, shareText: shareText() });
    }
    function conclude(fresh) {
      ta.readOnly = true;
      editor.classList.add('locked');
      chips.hidden = true;
      actions.hidden = true;
      doneBox.hidden = false;
      doneBox.textContent = '';
      doneBox.appendChild(h('div', { class: 'opcode-done-head' },
        h('b', { text: final.gaveUp ? 'Gave up' : rank(final.bytes, par.bytes) + ' · ' + plural(final.bytes, 'byte') }),
        h('button', { class: 'su-btn', type: 'button', text: 'Results', onclick: showEnd })));
      doneBox.appendChild(solutionNode());
      evaluate();
      if (fresh) setTimeout(showEnd, 500);
    }

    /* ----- go ----- */
    fitEditor();
    paint();
    if (final) conclude(false); else evaluate();
    // The dump is 16 bytes to a row where there is room and 8 on a phone.
    window.addEventListener('resize', function () { paintTable(); });
  }
})();
