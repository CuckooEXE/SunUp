"""Opcode: reach a target machine state in the fewest bytes of x86.

Puzzles are written by hand in data/opcode/puzzles.json (the note at the top of that file explains
the format). This builder checks their shape and turns every value into an unsigned 32-bit number.
It cannot check that a solution works or that its par is right: there is no assembler or emulator
in the Python standard library. tests/opcode.test.js does that in the browser, with the same
engine the game uses, so run `python3 tools/test.py opcode` after changing the puzzles.
"""
import json
import re

try:
    from builders.common import write_if_changed
except ImportError:  # run from inside tools/
    from common import write_if_changed

REGS = ["eax", "ebx", "ecx", "edx", "esi", "edi"]
MAX_STACK = 8          # the game shows this many stack rows
MAX_MEM = 12           # ... and this many memory cells
MEM_BASE = 0x4A7C3000      # where a puzzle's memory lives; games/opcode/engine.js (DATA) must agree
POINTER = re.compile(r"^mem(?:\+(\d+))?$")
MAX_TESTS = 6
NAME = re.compile(r"^[a-z][a-z0-9]*$")


def _u32(value, where):
    if isinstance(value, bool):
        raise SystemExit("opcode: %s: %r is not a number" % (where, value))
    if isinstance(value, str) and POINTER.match(value):      # "mem" or "mem+8": an address in the puzzle's memory
        return MEM_BASE + int(POINTER.match(value).group(1) or 0)
    if isinstance(value, str):
        try:
            value = int(value, 0)
        except ValueError:
            raise SystemExit("opcode: %s: %r is not a number" % (where, value))
    if not isinstance(value, int) or not -2 ** 31 <= value < 2 ** 32:
        raise SystemExit("opcode: %s: %r does not fit in 32 bits" % (where, value))
    return value & 0xFFFFFFFF


def _cells(value, where, cell, allow_any):
    """A puzzle's memory: a list of values, or a string (one byte per character, cell size 1 only)."""
    if isinstance(value, str):
        if cell != 1:
            raise SystemExit('opcode: %s: memory given as text needs "cell": 1' % where)
        value = [ord(ch) for ch in value]
    if not isinstance(value, list) or not 1 <= len(value) <= MAX_MEM:
        raise SystemExit("opcode: %s: mem must hold 1 to %d values" % (where, MAX_MEM))
    out = []
    for v in value:
        if v is None and allow_any:
            out.append(None)          # this cell may end as anything
            continue
        n = _u32(v, where + " mem")
        if cell == 1 and not (n < 256 or n >= 0xFFFFFF80):
            raise SystemExit("opcode: %s: %r does not fit in a byte" % (where, v))
        out.append(n & 0xFF if cell == 1 else n)
    return out


def _state(state, where, allow_empty, cell):
    if not isinstance(state, dict):
        raise SystemExit("opcode: %s must be an object" % where)
    out = {}
    for key, value in state.items():
        if key == "mem":
            out["mem"] = _cells(value, where, cell, allow_any=not allow_empty)
        elif key == "stack":
            if not isinstance(value, list) or len(value) > MAX_STACK:
                raise SystemExit("opcode: %s: stack must be a list of at most %d values" % (where, MAX_STACK))
            out["stack"] = [_u32(v, where + " stack") for v in value]
        elif key in REGS:
            out[key] = _u32(value, where + " " + key)
        else:
            raise SystemExit("opcode: %s: unknown register %r (use %s, stack or mem)" % (where, key, ", ".join(REGS)))
    if not allow_empty and all(v is None for v in out.get("mem", [None])) and set(out) <= {"mem"}:
        raise SystemExit("opcode: %s is empty, so every program would pass" % where)
    return out


def _puzzle(raw, n):
    where = "puzzle %d" % n
    for key in ("title", "goal", "solution"):
        if not isinstance(raw.get(key), str) or not raw[key].strip():
            raise SystemExit("opcode: %s needs a %s" % (where, key))
    where = "puzzle %d (%s)" % (n, raw["title"])
    unknown = set(raw) - {"title", "goal", "ban", "cell", "tests", "solution", "par"}
    if unknown:
        raise SystemExit("opcode: %s has unknown fields: %s" % (where, ", ".join(sorted(unknown))))
    tests = raw.get("tests")
    if not isinstance(tests, list) or not 1 <= len(tests) <= MAX_TESTS:
        raise SystemExit("opcode: %s needs 1 to %d tests" % (where, MAX_TESTS))
    cell = raw.get("cell", 4)
    if cell not in (1, 4) or isinstance(cell, bool):
        raise SystemExit("opcode: %s: cell must be 1 or 4 (bytes in one memory cell)" % where)
    out_tests = []
    for i, test in enumerate(tests):
        at = "%s test %d" % (where, i + 1)
        if not isinstance(test, dict) or set(test) != {"start", "target"}:
            raise SystemExit("opcode: %s needs exactly a start and a target" % at)
        out_tests.append({"start": _state(test["start"], at + " start", True, cell),
                          "target": _state(test["target"], at + " target", False, cell)})
        if "mem" in out_tests[-1]["target"] and "mem" not in out_tests[-1]["start"]:
            raise SystemExit("opcode: %s has a memory target but no memory to start from" % at)
    ban = raw.get("ban", [])
    if not isinstance(ban, list) or not all(isinstance(b, str) and NAME.match(b) for b in ban):
        raise SystemExit("opcode: %s: ban must be a list of lowercase instruction names" % where)
    par = raw.get("par")
    if not isinstance(par, dict) or set(par) != {"bytes", "cycles"} or not all(
            isinstance(par[k], int) and not isinstance(par[k], bool) and par[k] > 0 for k in par):
        raise SystemExit("opcode: %s: par needs positive whole numbers for bytes and cycles" % where)
    puzzle = {"arch": "x86", "bits": 32, "title": raw["title"].strip(), "goal": raw["goal"].strip()}
    if ban:
        puzzle["ban"] = ban
    if any("mem" in t["start"] for t in out_tests):
        puzzle["cell"] = cell
    puzzle.update({"tests": out_tests, "par": {"bytes": par["bytes"], "cycles": par["cycles"]},
                   "solution": raw["solution"].strip()})
    return puzzle


def build(data_dir, out_dir):
    raw = json.loads((data_dir / "puzzles.json").read_text(encoding="utf-8"))
    puzzles = [_puzzle(p, i + 1) for i, p in enumerate(raw.get("puzzles", []))]
    titles = [p["title"] for p in puzzles]
    if len(set(titles)) != len(titles):
        raise SystemExit("opcode: two puzzles share a title")
    # The cycle costs (see data/opcode/distill_cycles.py), without the layout that makes them diffable.
    cycles = json.loads((data_dir / "cycles.json").read_text(encoding="utf-8"))
    if not cycles.get("cpu") or not isinstance(cycles.get("cost"), dict) or not cycles["cost"]:
        raise SystemExit("opcode: data/opcode/cycles.json has no costs; run data/opcode/distill_cycles.py")
    write_if_changed(out_dir / "cycles.json", json.dumps(cycles, ensure_ascii=False, separators=(",", ":")))
    return puzzles
