/* Opcode engine — assembles a snippet with Keystone and runs it in Unicorn.
 * Classic script. Exposes one global: `Opcode`.
 *
 *   Opcode.load({ unicorn, keystone, cycles })   → Promise, resolves when everything is ready. The
 *                                 values are the addresses of assets/vendor/unicorn/unicorn_x86.js,
 *                                 assets/vendor/keystone/keystone_x86.js and resources/opcode/cycles.json;
 *                                 they are fetched here, not with <script> tags, so the page can draw
 *                                 before 2.7 MB arrives.
 *   Opcode.assemble(text, opts)   → { ok, bytes: Uint8Array, lines: [{ n, label, code, bytes, cost, error }], errors: [{ line, text }] }
 *   Opcode.judge(puzzle, text)    → Promise of { asm, tests: [{ pass, regs, more, stack, mem, dump, steps, cycles, error }], pass, bytes, cycles }
 *   Opcode.cost(code)             → cycles one instruction costs each time it runs, e.g. cost('add eax, [esi]')
 *   Opcode.cpu()                  → the name of the CPU those cycles were measured on
 *
 * Cycles come from a table of measurements (uops.info) for one real CPU; data/opcode/distill_cycles.py
 * builds it and says exactly what a cost is. Every instruction executed is charged what its line
 * costs. The line is found from the address being executed, and its cost from the source text:
 * mnemonic plus the kind of each operand (`add r32,m32`). No disassembler is needed for that. A
 * repeated string instruction (rep stosb) is charged the plain instruction's cost once per repeat.
 *
 * Memory: a puzzle may put values at address DATA (0x4A7C3000), in cells of 1 or 4 bytes (puzzle.cell).
 * In a program the word `mem` stands for that address, so `mov eax, [mem+4]` works.
 *
 * Things learned about the two libraries that this file works around:
 *   - Keystone reads numbers as decimal only while no syntax option is set (Intel is its default
 *     syntax; setting OPT_SYNTAX_INTEL explicitly switches it to hexadecimal). So no option is set.
 *   - Keystone treats ';' as a statement separator, so comments are stripped here first.
 *   - Unicorn can die with a WebAssembly error when a program runs off into empty memory or after a
 *     CPU exception. Each run gets its own Unicorn, the space after the program is filled with int3,
 *     a code hook stops anything that leaves the program, and after a hard crash the whole module
 *     is created again.
 */
(function () {
  'use strict';

  var CODE = 0x10000, CODE_SIZE = 0x1000;           // the program; readable and executable, not writable
  var STACK = 0x20000, STACK_SIZE = 0x1000;         // the stack page
  var STACK_TOP = 0x20800;                          // esp when the stack is empty (room to pop past it)
  var DUMP = 256;                                   // bytes of that memory a run hands back for the hex dump
  var DATA = 0x4A7C3000, DATA_SIZE = 0x1000;           // the puzzle's memory; tools/builders/opcode.py knows this address too
  var LIMIT = 10000;                                // instructions per test before "ran too long"
  var MAX_BYTES = 256, MAX_LINES = 64, MAX_CHARS = 4000;
  var REGS = ['eax', 'ebx', 'ecx', 'edx', 'esi', 'edi'];
  var HIDDEN_REGS = ['ebp'];                        // starts at 0, usable, shown but not judged
  // The bits of eflags a program can see, lowest first: [name, bit, what it means].
  var FLAGS = [['CF', 0, 'carry'], ['PF', 2, 'parity'], ['AF', 4, 'auxiliary carry'], ['ZF', 6, 'zero'], ['SF', 7, 'sign'],
    ['TF', 8, 'trap'], ['IF', 9, 'interrupts on'], ['DF', 10, 'direction'], ['OF', 11, 'overflow']];
  var SYMBOL_MISSING = 144;                         // KS_ERR_ASM_SYMBOL_MISSING

  var uc = null, ks = null, asm = null, broken = false, leaked = 0;
  var table = { cpu: '', other: 1, cost: {} };      // resources/opcode/cycles.json

  function u32(v) { return Number(v) >>> 0; }

  function openAssembler() {
    return MKeystone().then(function (m) { ks = m; asm = new ks.Keystone(ks.ARCH_X86, ks.MODE_32); });
  }
  function openEmulator() {
    return MUnicorn().then(function (m) { uc = m; broken = false; leaked = 0; });
  }
  function script(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = function () { reject(new Error('Could not load ' + src)); };
      document.head.appendChild(s);
    });
  }
  var loading = null;
  function load(urls) {
    if (!loading) {
      loading = Promise.all([
        typeof MUnicorn === 'function' ? null : script(urls.unicorn),
        typeof MKeystone === 'function' ? null : script(urls.keystone),
        fetch(urls.cycles).then(function (r) {
          if (!r.ok) throw new Error('Could not load ' + urls.cycles);
          return r.json();
        }).then(function (t) { table = t; })
      ]).then(function () {
        if (typeof WebAssembly !== 'object' || typeof BigInt !== 'function') throw new Error('This browser is too old to run the emulator.');
        return Promise.all([openAssembler(), openEmulator()]);
      }).then(function () { return true; });
    }
    return loading;
  }

  /* ---------- what an instruction costs ---------- */

  var R8 = ['al', 'bl', 'cl', 'dl'], R8H = ['ah', 'bh', 'ch', 'dh'];
  var R16 = ['ax', 'bx', 'cx', 'dx', 'si', 'di', 'bp', 'sp'];
  var R32 = ['eax', 'ebx', 'ecx', 'edx', 'esi', 'edi', 'ebp', 'esp'];
  var SEG = ['es', 'cs', 'ss', 'ds', 'fs', 'gs'];
  var PTR = { byte: 8, word: 16, dword: 32, fword: 48, qword: 64, tbyte: 80, xword: 80, xmmword: 128, ymmword: 256 };
  var WIDTH = { r8: 8, r8h: 8, r16: 16, r32: 32, mm: 64, xmm: 128, ymm: 256 };
  var REPEATS = ['rep', 'repe', 'repz', 'repne', 'repnz'];
  var STRINGS = /^(movs|cmps|stos|lods|scas)[bwd]$/;
  // The table uses one name per instruction; these are the other spellings an assembler accepts.
  var SAME = {
    sal: 'shl', retn: 'ret', xlatb: 'xlat', pusha: 'pushad', pushal: 'pushad', popa: 'popad', popal: 'popad',
    pushf: 'pushfd', popf: 'popfd', loopz: 'loope', loopnz: 'loopne', cwtl: 'cwde', cltd: 'cdq', jcxz: 'jecxz'
  };
  var CONDITION = { e: 'z', ne: 'nz', c: 'b', nae: 'b', nc: 'nb', ae: 'nb', na: 'be', a: 'nbe', pe: 'p', po: 'np', nge: 'l', ge: 'nl', ng: 'le', g: 'nle' };
  function canonical(name) {
    if (SAME[name]) return SAME[name];
    var m = /^(j|cmov|set)([a-z]+)$/.exec(name);
    return m && CONDITION[m[2]] ? m[1] + CONDITION[m[2]] : name;
  }
  // One operand → the kinds it may be in the table, likeliest first.
  function kinds(text, name, sizes) {
    var t = text.trim();
    if (t.indexOf('[') >= 0) {
      if (name === 'lea') return [/\*\s*[248]/.test(t) ? 'ms' : 'm'];
      var ptr = /\b([a-z]+)\s+ptr\b/.exec(t);
      var widths = ptr && PTR[ptr[1]] ? [PTR[ptr[1]]] : sizes.concat([32, 8, 16, 64, 128, 80]);
      return widths.map(function (w) { return 'm' + w; });
    }
    if (R32.indexOf(t) >= 0) return ['r32'];
    if (R8.indexOf(t) >= 0) return ['r8'];
    if (R8H.indexOf(t) >= 0) return ['r8h', 'r8'];
    if (R16.indexOf(t) >= 0) return ['r16'];
    if (SEG.indexOf(t) >= 0) return ['seg'];
    if (/^xmm\d$/.test(t)) return ['xmm'];
    if (/^ymm\d$/.test(t)) return ['ymm'];
    if (/^mm\d$/.test(t)) return ['mm'];
    if (/^st(\s*\(\s*\d\s*\))?$|^st\d$/.test(t)) return ['st'];
    return /^(j|call|loop)/.test(name) ? ['rel', 'i'] : ['i', 'rel'];
  }
  // Cycles for one line of source (no label), each time it runs.
  function cost(code) {
    var words = String(code || '').trim().toLowerCase().split(/\s+/);
    while (REPEATS.indexOf(words[0]) >= 0) words.shift();
    var name = words[0] === 'lock' ? 'lock ' + canonical(words[1] || '') : canonical(words[0] || '');
    if (!name) return 0;
    var rest = words.slice(words[0] === 'lock' ? 2 : 1).join(' ');
    var ops = rest ? rest.split(',') : [];
    // A string instruction costs the same with its two addresses written out (movsd is the table's
    // name for the SSE instruction too, which is the one with a register in it).
    if (STRINGS.test(name) && ops.every(function (o) { return o.indexOf('[') >= 0; })) ops = [];
    // A memory operand without "dword ptr" is as wide as the register beside it.
    var sizes = [];
    ops.forEach(function (o) { var w = WIDTH[kinds(o, name, [])[0]]; if (w && sizes.indexOf(w) < 0) sizes.push(w); });
    var choices = ops.map(function (o) { return kinds(o, name, sizes); });
    var found = null;
    function walk(list, i, picked) {
      if (found != null) return;
      if (i === list.length) {
        var c = table.cost[name + (picked.length ? ' ' + picked.join(',') : '')];
        if (c != null) found = c;
        return;
      }
      list[i].forEach(function (k) { walk(list, i + 1, picked.concat(k)); });
    }
    walk(choices, 0, []);
    // The table lists each pair of operands one way round: xchg eax, [esi] is its xchg m32,r32.
    if (found == null && choices.length === 2) walk([choices[1], choices[0]], 0, []);
    if (found != null) return found;
    var usual = table.cost[name + ' *'];
    return usual != null ? usual : table.other;
  }

  /* ---------- assembling ---------- */

  function ksAsm(text) {
    try {
      var r = asm.asm(text, CODE);
      if (r.failed) return { ok: false, errno: asm.errno() };
      return { ok: true, bytes: r.mc };
    } catch (e) {
      // A crash inside the assembler: start a new one for the next call (takes a moment).
      asm = null;
      openAssembler();
      return { ok: false, errno: -1 };
    }
  }
  function why(errno) {
    if (errno === 514) return 'unknown instruction';
    if (errno === 512) return 'those operands do not fit this instruction';
    if (errno === SYMBOL_MISSING) return 'it uses a name that is not a register or a label';
    if (errno === 143) return 'a label is defined twice';
    if (errno === -1 || !ks) return 'the assembler could not read this';
    var s = '';
    try { s = ks.strerror(errno); } catch (e) {}
    return (s || 'cannot be assembled').replace(/\s*\(KS_ERR[^)]*\)/, '').toLowerCase();
  }

  // One source line → { n, label, code }. Comments start with ';', '#' or '//'.
  function parseLine(raw, i) {
    var src = raw.replace(/(;|#|\/\/).*$/, '').trim().replace(/\bmem\b/gi, '0x' + DATA.toString(16));
    var m = /^([A-Za-z_$][\w$]*)\s*:\s*(.*)$/.exec(src);
    var code = m ? m[2] : src;
    // The assembler takes a bare movsd for the SSE instruction of that name: spell out the string one.
    code = code.replace(/^((?:rep[a-z]*\s+)*)movsd\s*$/i, '$1movsd dword ptr [edi], dword ptr [esi]');
    return { n: i + 1, label: m ? m[1] : null, code: code, bytes: null, error: null };
  }
  function joined(items, skip) {
    var out = [];
    items.forEach(function (it) {
      if (it.label) out.push(it.label + ':');
      if (it.code && it !== skip) out.push(it.code);
    });
    return out.join('\n');
  }

  // opts.ban: mnemonics the puzzle does not allow, e.g. ['imul', 'mul'].
  function assemble(text, opts) {
    var ban = (opts && opts.ban || []).map(function (b) { return String(b).toLowerCase(); });
    var out = { ok: false, bytes: new Uint8Array(0), lines: [], errors: [] };
    text = String(text == null ? '' : text);
    var raw = text.split('\n');
    out.lines = raw.map(parseLine);
    function bad(item, msg) {
      if (item) item.error = msg;
      out.errors.push({ line: item ? item.n : null, text: msg });
    }
    if (!asm) { bad(null, 'The assembler is restarting. Type again in a moment.'); return out; }
    if (text.length > MAX_CHARS || raw.length > MAX_LINES) { bad(null, 'That is too long: ' + MAX_LINES + ' lines at most.'); return out; }

    var needsSymbols = false;
    out.lines.forEach(function (it) {
      if (!it.code) return;
      if (it.code.charAt(0) === '.') return bad(it, 'directives are not allowed');
      var words = it.code.toLowerCase().split(/[^a-z0-9_]+/);
      for (var i = 0; i < ban.length; i++) if (words.indexOf(ban[i]) >= 0) return bad(it, ban[i] + ' is not allowed in this puzzle');
      var one = ksAsm(it.code);
      if (one.ok) it.alone = one.bytes;
      else if (one.errno === SYMBOL_MISSING) { needsSymbols = true; it.named = true; }
      else bad(it, why(one.errno));
    });
    if (out.errors.length) return out;

    var whole = ksAsm(joined(out.lines, null));
    if (!whole.ok) {
      if (whole.errno === SYMBOL_MISSING) {
        // Find the line with the unknown name: give each one every label the program defines.
        var labels = out.lines.filter(function (it) { return it.label; }).map(function (it) { return it.label + ':'; }).join('\n');
        out.lines.forEach(function (it) {
          if (it.named && !ksAsm(labels + '\n' + it.code).ok) bad(it, why(SYMBOL_MISSING));
        });
      }
      if (!out.errors.length) bad(null, why(whole.errno));
      return out;
    }
    if (whole.bytes.length > MAX_BYTES) { bad(null, 'That is too long: ' + MAX_BYTES + ' bytes at most.'); return out; }
    out.ok = true;
    out.bytes = whole.bytes;

    // Which bytes belong to which line. Without labels every line stands alone; with labels,
    // a line's size is how much shorter the program gets when that line is taken out.
    var sizes = out.lines.map(function (it) {
      if (!it.code) return 0;
      if (!needsSymbols && it.alone) return it.alone.length;
      var without = ksAsm(joined(out.lines, it));
      return without.ok ? whole.bytes.length - without.bytes.length : NaN;
    });
    var total = sizes.reduce(function (a, b) { return a + b; }, 0);
    if (total === whole.bytes.length && sizes.every(function (s) { return s >= 0; })) {
      var at = 0;
      out.lines.forEach(function (it, i) {
        if (it.code) { it.bytes = whole.bytes.slice(at, at + sizes[i]); it.at = at; it.cost = cost(it.code); }
        at += sizes[i];
      });
    }
    out.lines.forEach(function (it) { delete it.alone; delete it.named; });
    return out;
  }

  /* ---------- running ---------- */

  function runError(x) {
    var s = String(x && x.message || x);
    var m = /failed with code (\d+)/.exec(s);
    if (!m) return null;                              // not a Unicorn error: a crash
    switch (parseInt(m[1], 10)) {
      case 6: return 'It read memory that is not there.';
      case 7: return 'It wrote to memory that is not there.';
      case 8: return 'It jumped to memory that is not there.';
      case 10: return 'It reached an invalid instruction.';
      case 12: return 'It tried to write over the program.';
      case 13: return 'It read memory it may not read.';
      case 14: return 'It jumped into memory that is not code.';
      case 21: return 'The CPU raised an exception (a divide by zero or an interrupt).';
      default: return 'The emulator stopped: ' + s.replace(/^[^:]*:[^:]*:\s*/, '').replace(/\s+/g, ' ').trim();
    }
  }

  // Values → little-endian bytes, `size` bytes each (1 or 4), and back.
  function pack(list, size) {
    var b = new Uint8Array(list.length * size), v = new DataView(b.buffer);
    list.forEach(function (x, i) { if (size === 1) v.setUint8(i, u32(x) & 255); else v.setUint32(i * 4, u32(x), true); });
    return b;
  }
  function unpack(bytes, size) {
    var v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), out = [];
    for (var i = 0; i + size <= bytes.length; i += size) out.push(size === 1 ? v.getUint8(i) : v.getUint32(i, true));
    return out;
  }

  // Runs machine code from a test's start state. `cell` is the size of a memory cell and `costs`
  // maps the offset of each instruction to its cycles (see costsOf). Never throws.
  function run(code, test, cell, costs) {
    var res = { regs: {}, more: null, stack: [], stackLost: false, mem: [], steps: 0, cycles: 0, error: null };
    var start = test.start || {}, target = test.target || {}, e = null, hook = null;
    var left = false, steps = 0, cycles = 0, failed = null;
    var end = CODE + code.length, size = cell === 1 ? 1 : 4;
    var cells = Math.max((start.mem || []).length, (target.mem || []).length);
    var data = new Uint8Array(DATA_SIZE);
    if (start.mem && start.mem.length) data.set(pack(start.mem, size));
    res.dump = Array.prototype.slice.call(data.subarray(0, DUMP));   // as memory starts, until the run is over
    try {
      e = new uc.Unicorn(uc.ARCH_X86, uc.MODE_32);
      var page = new Uint8Array(CODE_SIZE).fill(0xCC);
      page.set(code);
      e.mem_map(CODE, CODE_SIZE, uc.PROT_READ | uc.PROT_EXEC);
      e.mem_write(CODE, page);
      e.mem_map(STACK, STACK_SIZE, uc.PROT_READ | uc.PROT_WRITE);
      e.mem_map(DATA, DATA_SIZE, uc.PROT_READ | uc.PROT_WRITE);
      // Freshly mapped memory is not empty: it can hold what the run before left there. Write all of it.
      e.mem_write(DATA, data);
      // Above the top of the stack lies junk, so that popping an empty stack is not a free zero.
      e.mem_write(STACK, new Uint8Array(STACK_SIZE).fill(0xCC, STACK_TOP - STACK));
      REGS.concat(HIDDEN_REGS).forEach(function (r) { e.reg_write_i32(uc['X86_REG_' + r.toUpperCase()], u32(start[r] || 0) | 0); });
      var st = start.stack || [], esp = STACK_TOP - 4 * st.length;
      if (st.length) e.mem_write(esp, pack(st, 4));
      e.reg_write_i32(uc.X86_REG_ESP, esp);
      e.reg_write_i32(uc.X86_REG_EIP, CODE);        // where an empty program is left standing
      // The rest of the machine, as it starts and as it ends: shown beside the registers, not judged.
      var rest = function (eip) {
        return { ebp: u32(e.reg_read_i32(uc.X86_REG_EBP)), esp: u32(e.reg_read_i32(uc.X86_REG_ESP)), eip: eip, eflags: u32(e.reg_read_i32(uc.X86_REG_EFLAGS)) };
      };
      res.more = { start: rest(CODE), end: null };
      hook = e.hook_add(uc.HOOK_CODE, function (u, addr) {
        var a = Number(addr);
        if (a < CODE || a >= end) { left = true; e.emu_stop(); return; }
        // A jump into the middle of a line lands on bytes no line of source stands for.
        var c = costs ? costs[a - CODE] : null;
        steps++;
        cycles += c == null ? table.other : c;
      });
      if (code.length) {
        try { e.emu_start(CODE, end, 0, LIMIT); } catch (x) { failed = x; }
      }
      REGS.forEach(function (r) { res.regs[r] = u32(e.reg_read_i32(uc['X86_REG_' + r.toUpperCase()])); });
      var eip = u32(e.reg_read_i32(uc.X86_REG_EIP)), sp = u32(e.reg_read_i32(uc.X86_REG_ESP));
      res.steps = steps;
      res.cycles = cycles;
      res.more.end = rest(eip);
      if (sp >= STACK && sp <= STACK_TOP && (STACK_TOP - sp) % 4 === 0) {
        if (sp < STACK_TOP) res.stack = unpack(e.mem_read(sp, STACK_TOP - sp), 4);
      } else res.stackLost = true;                    // popped past the start, or esp moved somewhere odd
      if (cells) res.mem = unpack(e.mem_read(DATA, cells * size), size);
      res.dump = Array.prototype.slice.call(e.mem_read(DATA, DUMP));

      if (failed) {
        res.error = runError(failed);
        if (res.error === null) { broken = true; res.error = 'The emulator crashed on this program.'; }
      } else if (left) res.error = 'It jumped outside the program.';
      else if (code.length && eip !== end) {
        res.error = steps >= LIMIT ? 'It ran for ' + LIMIT.toLocaleString('en-US') + ' instructions without finishing.' : 'It stopped before reaching the end.';
      }
      // hook_del after an exception has crashed the emulator before, so only tidy up after clean runs.
      if (!failed) e.hook_del(hook); else leaked += 1;
      e.close();
    } catch (x) {
      broken = true;
      if (!res.error) res.error = 'The emulator crashed on this program.';
      REGS.forEach(function (r) { if (!(r in res.regs)) res.regs[r] = u32(start[r] || 0); });
      if (!res.more) res.more = { start: { ebp: 0, esp: STACK_TOP - 4 * (start.stack || []).length, eip: CODE, eflags: 2 }, end: null };
      if (!res.more.end) res.more.end = res.more.start;
      if (cells && !res.mem.length) for (var i = 0; i < cells; i++) res.mem.push(u32((start.mem || [])[i] || 0));
    }
    return res;
  }

  function sameList(a, b) {
    if (a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) if (u32(a[i]) !== u32(b[i])) return false;
    return true;
  }
  function passes(res, target) {
    if (res.error) return false;
    var ok = true;
    REGS.forEach(function (r) { if (target[r] != null && u32(target[r]) !== res.regs[r]) ok = false; });
    if (target.stack && (res.stackLost || !sameList(res.stack, target.stack))) ok = false;
    (target.mem || []).forEach(function (want, i) { if (want != null && u32(want) !== res.mem[i]) ok = false; });   // null: any value
    return ok;
  }

  function costsOf(a) {
    var costs = {};
    a.lines.forEach(function (it) { if (it.bytes && it.bytes.length) costs[it.at] = it.cost; });
    return costs;
  }

  // Assembles the program and runs it against every test of the puzzle.
  function judge(puzzle, text) {
    var ready = (broken || leaked > 200 || !uc) ? openEmulator() : Promise.resolve();
    return ready.then(function () {
      var a = assemble(text, { ban: puzzle.ban });
      var out = { asm: a, tests: [], pass: false, bytes: a.bytes.length, cycles: 0 };
      var code = a.ok ? a.bytes : new Uint8Array(0), costs = costsOf(a);
      puzzle.tests.forEach(function (test) {
        var r = run(code, test, puzzle.cell, costs);
        r.pass = a.ok && code.length > 0 && passes(r, test.target || {});
        out.cycles += r.cycles;
        out.tests.push(r);
      });
      out.pass = out.tests.every(function (r) { return r.pass; });
      return out;
    });
  }

  window.Opcode = {
    REGS: REGS, FLAGS: FLAGS, LIMIT: LIMIT, STACK_TOP: STACK_TOP, DATA: DATA, DATA_SIZE: DATA_SIZE, DUMP: DUMP,
    load: load, assemble: assemble, run: run, judge: judge, cost: cost, cpu: function () { return table.cpu; }, u32: u32
  };
})();
