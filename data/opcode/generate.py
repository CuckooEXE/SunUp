#!/usr/bin/env python3
"""Opcode puzzle generator (Python 3.9+, standard library only).

Writes data/opcode/puzzles.json: the hand-written puzzles of handmade.json first, in their order
(tests/opcode.test.js counts on it), then the puzzles defined in this file, shuffled with a fixed
seed so that the kinds are spread across the days.

    python3 data/opcode/generate.py            # rewrite puzzles.json
    python3 data/opcode/generate.py --stats    # how many puzzles of each par

Every puzzle here is a title, a goal, the setter's solution, some start states and a small Python
function that says what the result must be. The function is the puzzle; the solution is checked
against it, not the other way round. That check, and the par, need the real assembler and
emulator, which only run in a browser:

    par     pars.json maps each title to [bytes, cycles] of its solution. A puzzle that is not in
            it yet gets a par of 1 byte, which the test then reports with the right numbers.
    check   python3 tools/build.py opcode && python3 tools/test.py opcode
            runs every solution in the engine and fails on a wrong result or a stale par.

"The setter's best" is exactly that: each solution is the shortest its author found by hand, not
the result of a search. A shorter one may exist; when a player finds it, put it here.

Conventions the solutions lean on, all visible to the player: a register the start does not
mention is 0 (so is the carry flag), the stack starts empty unless the test fills it, and edx,
ecx and so on may be left holding anything unless the target names them.
"""
import argparse
import json
import random
import sys
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
SEED = 20261207
M = 0xFFFFFFFF
MEM = 0x4A7C3000        # where a puzzle's memory lives; tools/builders/opcode.py (MEM_BASE) and games/opcode/engine.js (DATA) agree
REGS = ["eax", "ebx", "ecx", "edx", "esi", "edi"]
JUNK = [
    {"eax": 1234, "ebx": 77, "ecx": 5, "edx": 9, "esi": 3, "edi": 8},
    {"eax": -1, "ebx": 6, "ecx": 2, "edx": 31, "esi": 4, "edi": 15},
    {"eax": 0x50000, "ebx": 300, "ecx": 70000, "edx": 12, "esi": 99, "edi": 1},
]
NUMBER = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split()

PUZZLES = []


def u(x):
    return x & M


def sg(x):
    """A 32-bit value as a signed number (the way the table shows decimals)."""
    x &= M
    return x - (1 << 32) if x >> 31 else x


def number(n):
    return NUMBER[n] if 0 <= n < len(NUMBER) else str(n)


def ptr(n=0):
    return "mem+%d" % n if n else "mem"


def _value(v):
    if isinstance(v, str):          # "mem" or "mem+8"
        return MEM + int(v[4:] or 0)
    return u(v)


class State:
    """A start state as the reference functions read it: unsigned numbers throughout."""

    def __init__(self, start):
        for r in REGS:
            setattr(self, r, _value(start.get(r, 0)))
        self.stack = [_value(v) for v in start.get("stack", [])]
        mem = start.get("mem", [])
        if isinstance(mem, str):
            mem = [ord(ch) for ch in mem]
        self.mem = [_value(v) for v in mem]
        self.a, self.b, self.c, self.d = self.eax, self.ebx, self.ecx, self.edx


def _shown(v, byte=False):
    if v is None or isinstance(v, str):
        return v
    return v & 255 if byte else sg(v)


def P(title, goal, solution, cases, fn, ban=None, cell=None, junk=False):
    """One puzzle. `cases` are start states; fn(state) gives the target: a dict, or just eax."""
    tests = []
    for i, case in enumerate(cases):
        start = dict(case)
        if junk:
            for r, v in JUNK[i % len(JUNK)].items():
                start.setdefault(r, v)
        target = fn(State(start))
        if not isinstance(target, dict):
            target = {"eax": target}
        shown = {}
        for key, value in target.items():
            if key in ("stack", "mem"):
                shown[key] = [_shown(v, key == "mem" and cell == 1) for v in value]
            else:
                shown[key] = _shown(value)
        tests.append({"start": start, "target": shown})
    puzzle = {"title": title, "goal": goal}
    if ban:
        puzzle["ban"] = list(ban)
    if cell:
        puzzle["cell"] = cell
    puzzle["tests"] = tests
    puzzle["solution"] = solution
    PUZZLES.append(puzzle)


def C(names, *rows):
    """Start states from rows of values: C('eax ebx', (7, 3), (9, 9))."""
    names = names.split()
    return [dict(zip(names, row if isinstance(row, tuple) else (row,))) for row in rows]


def S(*stacks):
    return [{"stack": list(s)} for s in stacks]


def tdiv(a, b):
    """Signed division the way idiv rounds: toward zero."""
    a, b = sg(a), sg(b)
    q = abs(a) // abs(b)
    return q if (a < 0) == (b < 0) else -q


def popcount(x):
    return bin(u(x)).count("1")


def rol(x, n):
    x, n = u(x), n % 32
    return u((x << n) | (x >> (32 - n))) if n else x


# ----------------------------------------------------------------------------------------------
# Multiplying by a constant with lea, shifts and adds
# ----------------------------------------------------------------------------------------------

L3, L5, L9 = "lea eax, [eax+eax*2]", "lea eax, [eax+eax*4]", "lea eax, [eax+eax*8]"
TIMES = {
    2: "add eax, eax",
    3: L3,
    4: "shl eax, 2",
    5: L5,
    6: L3 + "\nadd eax, eax",
    7: "lea ebx, [eax+eax*2]\nlea eax, [eax+ebx*2]",
    8: "shl eax, 3",
    9: L9,
    11: "lea ebx, [eax+eax*4]\nlea eax, [eax+ebx*2]",
    12: L3 + "\nshl eax, 2",
    13: "lea ebx, [eax+eax*2]\nlea eax, [eax+ebx*4]",
    14: "lea ebx, [eax+eax*2]\nlea eax, [eax+ebx*2]\nadd eax, eax",
    15: L5 + "\n" + L3,
    16: "shl eax, 4",
    17: "lea ebx, [eax+eax*8]\nlea eax, [ebx+eax*8]",
    18: L9 + "\nadd eax, eax",
    19: "lea ebx, [eax+eax*8]\nlea eax, [eax+ebx*2]",
    20: L5 + "\nshl eax, 2",
    21: "lea ebx, [eax+eax*4]\nlea eax, [eax+ebx*4]",
    22: "lea ebx, [eax+eax*4]\nlea eax, [eax+ebx*2]\nadd eax, eax",
    24: L3 + "\nshl eax, 3",
    25: L5 + "\n" + L5,
    27: L3 + "\n" + L9,
    28: "lea ebx, [eax+eax*2]\nlea eax, [eax+ebx*2]\nshl eax, 2",
    31: "mov ebx, eax\nshl eax, 5\nsub eax, ebx",
    33: "mov ebx, eax\nshl eax, 5\nadd eax, ebx",
    36: L9 + "\nshl eax, 2",
    37: "lea ebx, [eax+eax*8]\nlea eax, [eax+ebx*4]",
    40: L5 + "\nshl eax, 3",
    41: "lea ebx, [eax+eax*4]\nlea eax, [eax+ebx*8]",
    45: L9 + "\n" + L5,
    48: L3 + "\nshl eax, 4",
    50: L5 + "\n" + L5 + "\nadd eax, eax",
    60: L5 + "\n" + L3 + "\nshl eax, 2",
    72: L9 + "\nshl eax, 3",
    73: "lea ebx, [eax+eax*8]\nlea eax, [eax+ebx*8]",
    81: L9 + "\n" + L9,
    96: L3 + "\nshl eax, 5",
    100: L5 + "\n" + L5 + "\nshl eax, 2",
    125: L5 + "\n" + L5 + "\n" + L5,
    255: "mov ebx, eax\nshl eax, 8\nsub eax, ebx",
    1000: L5 + "\n" + L5 + "\n" + L5 + "\nshl eax, 3",
}
for n, sol in TIMES.items():
    P("Times " + number(n), "Multiply eax by %s, without a multiply instruction." % number(n), sol,
      C("eax", 1, 7, -3, 123), lambda r, n=n: r.a * n, ban=["imul", "mul"])

P("Times three, no lea", "Multiply eax by three. No multiply instruction and no lea.",
  "mov ebx, eax\nadd eax, eax\nadd eax, ebx", C("eax", 1, 7, -3, 123), lambda r: r.a * 3, ban=["imul", "mul", "lea"])
P("Times five, no lea", "Multiply eax by five. No multiply instruction and no lea.",
  "mov ebx, eax\nshl eax, 2\nadd eax, ebx", C("eax", 1, 7, -3, 123), lambda r: r.a * 5, ban=["imul", "mul", "lea"])

# ----------------------------------------------------------------------------------------------
# Constants, from registers full of junk
# ----------------------------------------------------------------------------------------------

J = "Every register starts out holding junk."
P("Just the one", "Set eax to 1. " + J, "push 1\npop eax", [{}, {}], lambda r: 1, junk=True)
P("Forty-two", "Set eax to 42. " + J, "push 42\npop eax", [{}, {}], lambda r: 42, junk=True)
P("Minus a hundred", "Set eax to -100. " + J, "push -100\npop eax", [{}, {}], lambda r: -100, junk=True)
P("A full byte", "Set eax to 255. " + J, "xor eax, eax\ndec al", [{}, {}], lambda r: 255, junk=True)
P("One past a byte", "Set eax to 256. " + J, "xor eax, eax\ninc ah", [{}, {}], lambda r: 256, junk=True)
P("A full word", "Set eax to 65535. " + J, "xor eax, eax\ndec ax", [{}, {}], lambda r: 65535, junk=True)
P("One twenty-eight", "Set eax to 128. " + J, "push 127\npop eax\ninc eax", [{}, {}], lambda r: 128, junk=True)
P("Two zeros", "Set eax and edx to zero. " + J, "xor eax, eax\ncdq", [{}, {}], lambda r: {"eax": 0, "edx": 0}, junk=True)
P("Three zeros", "Set eax, ecx and edx to zero. " + J, "xor ecx, ecx\nmul ecx", [{}, {}, {}],
  lambda r: {"eax": 0, "ecx": 0, "edx": 0}, junk=True)
P("Four zeros", "Set eax, ebx, ecx and edx to zero. " + J, "xor ecx, ecx\nmul ecx\nxor ebx, ebx", [{}, {}, {}],
  lambda r: {"eax": 0, "ebx": 0, "ecx": 0, "edx": 0}, junk=True)
P("Two minus ones", "Set eax and edx to -1. " + J, "or eax, -1\ncdq", [{}, {}], lambda r: {"eax": -1, "edx": -1}, junk=True)
P("One and nothing", "Set eax to 1 and edx to 0. " + J, "xor eax, eax\ncdq\ninc eax", [{}, {}],
  lambda r: {"eax": 1, "edx": 0}, junk=True)
P("One, two, three", "Set eax to 1, ebx to 2 and ecx to 3. " + J, "push 1\npop eax\nlea ebx, [eax+1]\nlea ecx, [eax+2]", [{}, {}],
  lambda r: {"eax": 1, "ebx": 2, "ecx": 3}, junk=True)
P("Top bit, no mov", "Set eax to 0x80000000, the top bit alone, without mov. " + J, "push 1\npop eax\nror eax, 1", [{}, {}],
  lambda r: 0x80000000, junk=True, ban=["mov"])
P("Zero, the hard way", "Set eax to zero without xor, sub or mov. " + J, "sbb eax, eax",
  [{}, {}, {}], lambda r: 0, junk=True, ban=["xor", "sub", "mov"])
P("Zero, harder still", "Set eax to zero without xor, sub, sbb, and, mov, push or lea. " + J, "imul eax, eax, 0",
  [{}, {}, {}], lambda r: 0, junk=True, ban=["xor", "sub", "sbb", "and", "mov", "push", "lea"])

# ----------------------------------------------------------------------------------------------
# Moving values between registers
# ----------------------------------------------------------------------------------------------

P("Neighbours", "Swap the values in ecx and edx.", "xchg ecx, edx", C("ecx edx", (7, 3), (100, 4096)),
  lambda r: {"ecx": r.d, "edx": r.c})
P("Round the table", "Move eax into ebx, ebx into ecx and ecx into eax.", "xchg eax, ebx\nxchg eax, ecx",
  C("eax ebx ecx", (1, 2, 3), (10, 20, 30)), lambda r: {"eax": r.c, "ebx": r.a, "ecx": r.b})
P("All four move up", "Move eax into ebx, ebx into ecx, ecx into edx and edx into eax.", "xchg eax, ebx\nxchg eax, ecx\nxchg eax, edx",
  C("eax ebx ecx edx", (1, 2, 3, 4), (10, 20, 30, 40)), lambda r: {"eax": r.d, "ebx": r.a, "ecx": r.b, "edx": r.c})
P("Three without eax", "Move ebx into ecx, ecx into edx and edx into ebx. Leave eax alone.", "xchg ebx, ecx\nxchg ebx, edx",
  C("eax ebx ecx edx", (9, 1, 2, 3), (90, 10, 20, 30)), lambda r: {"eax": r.a, "ebx": r.d, "ecx": r.b, "edx": r.c})
P("About face", "Reverse the order of eax, ebx, ecx and edx: swap eax with edx and ebx with ecx.", "xchg eax, edx\nxchg ebx, ecx",
  C("eax ebx ecx edx", (1, 2, 3, 4), (10, 20, 30, 40)), lambda r: {"eax": r.d, "ebx": r.c, "ecx": r.b, "edx": r.a})
P("Copies all round", "Copy eax into ebx, ecx and edx.", "mov ebx, eax\nmov ecx, eax\nmov edx, eax",
  C("eax ebx ecx edx", (7, 1, 2, 3), (-5, 4, 5, 6)), lambda r: {"eax": r.a, "ebx": r.a, "ecx": r.a, "edx": r.a})
P("Swap, no xchg", "Swap eax and ebx without xchg.", "push eax\npush ebx\npop eax\npop ebx", C("eax ebx", (7, 3), (100, 4096)),
  lambda r: {"eax": r.b, "ebx": r.a}, ban=["xchg"])
P("Swap, no xchg, no stack", "Swap eax and ebx without xchg, push or pop. The other registers must stay zero.",
  "xor eax, ebx\nxor ebx, eax\nxor eax, ebx", C("eax ebx", (7, 3), (100, 4096)),
  lambda r: {"eax": r.b, "ebx": r.a, "ecx": 0, "edx": 0, "esi": 0, "edi": 0}, ban=["xchg", "push", "pop", "xadd", "cmpxchg"])
P("Copy, no mov", "Copy eax into ebx without mov.", "push eax\npop ebx", C("eax ebx", (7, 3), (-100, 4096)),
  lambda r: {"eax": r.a, "ebx": r.a}, ban=["mov"])
P("Pointers trade", "Swap the values in esi and edi.", "xchg esi, edi", C("esi edi", (7, 3), (100, 4096)),
  lambda r: {"esi": r.edi, "edi": r.esi})

# ----------------------------------------------------------------------------------------------
# Arithmetic on two or three registers
# ----------------------------------------------------------------------------------------------

AB = C("eax ebx", (7, 3), (100, 58), (12, 12), (1000, 999))
P("The other way round", "Leave ebx minus eax in eax.", "xchg eax, ebx\nsub eax, ebx", C("eax ebx", (3, 7), (58, 100), (12, 12), (9, 2)),
  lambda r: r.b - r.a)
P("One more than the sum", "Leave eax + ebx + 1 in eax.", "add eax, ebx\ninc eax", AB, lambda r: r.a + r.b + 1)
P("Three to add", "Leave eax + ebx + ecx in eax.", "add eax, ebx\nadd eax, ecx", C("eax ebx ecx", (1, 2, 3), (100, 20, 3), (-5, 5, 9)),
  lambda r: r.a + r.b + r.c)
P("Twice and once", "Leave 2 × eax + ebx in eax.", "lea eax, [ebx+eax*2]", AB, lambda r: 2 * r.a + r.b)
P("One, four and one", "Leave eax + 4 × ebx + 1 in eax.", "lea eax, [eax+ebx*4+1]", AB, lambda r: r.a + 4 * r.b + 1)
P("Sum and five", "Leave eax + ebx + 5 in eax.", "lea eax, [eax+ebx+5]", AB, lambda r: r.a + r.b + 5)
P("Three and one", "Leave 3 × eax + ebx in eax.", "lea eax, [eax+eax*2]\nadd eax, ebx", AB, lambda r: 3 * r.a + r.b)
P("Two and three", "Leave 2 × eax + 3 × ebx in eax.", "lea ebx, [ebx+ebx*2]\nlea eax, [ebx+eax*2]", AB, lambda r: 2 * r.a + 3 * r.b)
P("Double the sum", "Leave 2 × (eax + ebx) in eax.", "add eax, ebx\nadd eax, eax", AB, lambda r: 2 * (r.a + r.b))
P("Twice the gap", "Leave 2 × (eax − ebx) in eax.", "sub eax, ebx\nadd eax, eax", AB, lambda r: 2 * (r.a - r.b))
P("Below zero", "Leave −(eax + ebx) in eax.", "add eax, ebx\nneg eax", AB, lambda r: -(r.a + r.b))
P("One less than the gap", "Leave eax − ebx − 1 in eax.", "sub eax, ebx\ndec eax", AB, lambda r: r.a - r.b - 1)
P("A weighted sum", "Leave eax + 8 × ebx + 100 in eax.", "lea eax, [eax+ebx*8+100]", AB, lambda r: r.a + 8 * r.b + 100)
P("Product", "Leave eax × ebx in eax.", "mul ebx", C("eax ebx", (7, 3), (1000, 1000), (12, 12), (0, 5)), lambda r: r.a * r.b)
P("Square", "Leave eax squared in eax.", "mul eax", C("eax", 7, 100, 12, 1), lambda r: r.a * r.a)
P("Cube", "Leave eax cubed in eax.", "mov ebx, eax\nmul eax\nmul ebx", C("eax", 3, 10, 1, 7), lambda r: r.a ** 3)
P("Fourth power", "Leave eax to the fourth power in eax.", "mul eax\nmul eax", C("eax", 3, 10, 1, 7), lambda r: r.a ** 4)
P("Multiply, then add", "Leave eax × ebx + ecx in eax.", "mul ebx\nadd eax, ecx", C("eax ebx ecx", (7, 3, 1), (10, 10, 5), (2, 0, 9)),
  lambda r: r.a * r.b + r.c)
P("Squares together", "Leave eax² + ebx² in eax.", "mul eax\nxchg eax, ebx\nmul eax\nadd eax, ebx", C("eax ebx", (3, 4), (5, 12), (1, 0), (10, 10)),
  lambda r: r.a * r.a + r.b * r.b)
P("Squares apart", "Leave eax² − ebx² in eax.", "lea ecx, [eax+ebx]\nsub eax, ebx\nmul ecx", C("eax ebx", (5, 3), (13, 12), (10, 1), (7, 7)),
  lambda r: r.a * r.a - r.b * r.b)
P("Three to multiply", "Leave eax × ebx × ecx in eax.", "mul ebx\nmul ecx", C("eax ebx ecx", (2, 3, 4), (10, 10, 10), (7, 1, 5)),
  lambda r: r.a * r.b * r.c)
P("Square of the sum", "Leave (eax + ebx)² in eax.", "add eax, ebx\nmul eax", C("eax ebx", (3, 4), (5, 12), (1, 0), (10, 10)),
  lambda r: (r.a + r.b) ** 2)
P("Square and one", "Leave eax² + 1 in eax.", "mul eax\ninc eax", C("eax", 3, 10, 0, 7), lambda r: r.a * r.a + 1)
P("One, then square", "Leave (eax + 1)² in eax.", "inc eax\nmul eax", C("eax", 3, 10, 0, 7), lambda r: (r.a + 1) ** 2)
P("Square and twice", "Leave eax² + 2 × eax in eax.", "inc eax\nmul eax\ndec eax", C("eax", 3, 10, 0, 7), lambda r: r.a * r.a + 2 * r.a)
P("Square and once", "Leave eax² + eax in eax.", "lea ebx, [eax+1]\nmul ebx", C("eax", 3, 10, 0, 7), lambda r: r.a * r.a + r.a)
P("One more helping", "Leave eax × ebx + eax in eax.", "inc ebx\nmul ebx", C("eax ebx", (7, 3), (10, 10), (5, 0), (2, 9)),
  lambda r: r.a * r.b + r.a)
P("One helping fewer", "Leave eax × ebx − eax in eax.", "dec ebx\nmul ebx", C("eax ebx", (7, 3), (10, 10), (5, 1), (2, 9)),
  lambda r: r.a * r.b - r.a)
P("Two products", "Leave eax × ebx + ecx × esi in eax.", "mul ebx\nxchg eax, ecx\nmul esi\nadd eax, ecx",
  C("eax ebx ecx esi", (2, 3, 4, 5), (10, 10, 1, 1), (7, 0, 6, 6)), lambda r: r.a * r.b + r.c * r.esi)
P("Half a rectangle", "Leave eax × ebx ÷ 2 in eax, rounded down.", "mul ebx\nshr eax, 1", C("eax ebx", (7, 3), (10, 10), (5, 1), (2, 9)),
  lambda r: r.a * r.b // 2)
P("Halfway", "Leave the average of eax and ebx in eax, rounded down. Both are small.", "add eax, ebx\nshr eax, 1",
  C("eax ebx", (7, 3), (100, 58), (12, 13), (0, 1)), lambda r: (r.a + r.b) // 2)
P("Halfway, big numbers", "Leave the average of eax and ebx in eax, rounded down. They are unsigned and their sum may not fit in 32 bits.",
  "add eax, ebx\nrcr eax, 1", C("eax ebx", (7, 3), (0xF0000000, 0x30000000), (0xFFFFFFFF, 0xFFFFFFFF), (0x80000000, 0x80000001)),
  lambda r: (r.a + r.b) // 2)
P("Halfway, rounded up", "Leave the average of eax and ebx in eax, rounded up. They are unsigned and their sum may not fit in 32 bits.",
  "stc\nadc eax, ebx\nrcr eax, 1", C("eax ebx", (7, 4), (0xF0000000, 0x30000001), (0xFFFFFFFF, 0xFFFFFFFE), (6, 6)),
  lambda r: (r.a + r.b + 1) // 2)
P("What is left over", "Leave the remainder of eax ÷ ebx in eax. Both are unsigned.", "div ebx\nxchg eax, edx",
  C("eax ebx", (17, 5), (100, 7), (12, 12), (3, 10)), lambda r: r.a % r.b)
P("Both answers", "Divide eax by ebx: leave the quotient in eax and the remainder in edx. Both are unsigned.", "div ebx",
  C("eax ebx", (17, 5), (100, 7), (12, 12), (3, 10)), lambda r: {"eax": r.a // r.b, "edx": r.a % r.b})
P("Shared out fairly", "Leave eax ÷ ebx in eax, rounded up. Both are unsigned.", "add eax, ebx\ndec eax\ndiv ebx",
  C("eax ebx", (17, 5), (100, 7), (12, 12), (3, 10), (20, 5)), lambda r: -(-r.a // r.b))
P("To the nearest", "Leave eax ÷ ebx in eax, rounded to the nearest whole number (a half rounds up). Both are unsigned.",
  "mov ecx, ebx\nshr ecx, 1\nadd eax, ecx\ndiv ebx", C("eax ebx", (17, 5), (100, 8), (12, 12), (3, 10), (18, 5)),
  lambda r: (r.a + r.b // 2) // r.b)
P("How far apart", "Leave the distance between eax and ebx in eax: the larger minus the smaller. The values are signed.",
  "sub eax, ebx\nagain: neg eax\njs again", C("eax ebx", (7, 3), (3, 7), (12, 12), (-5, 5), (100, -100)), lambda r: abs(sg(r.a) - sg(r.b)))
P("Append a digit", "eax holds a number and ebx a digit. Leave 10 × eax + ebx in eax.", "imul eax, eax, 10\nadd eax, ebx",
  C("eax ebx", (7, 3), (123, 4), (0, 9), (99, 0)), lambda r: 10 * r.a + r.b)
P("Seconds since midnight", "eax holds hours, ebx minutes and ecx seconds. Leave the number of seconds in eax.",
  "imul eax, eax, 60\nadd eax, ebx\nimul eax, eax, 60\nadd eax, ecx", C("eax ebx ecx", (1, 1, 1), (23, 59, 59), (0, 5, 0), (12, 0, 30)),
  lambda r: r.a * 3600 + r.b * 60 + r.c)
P("Mean of three", "Leave the average of eax, ebx and ecx in eax, rounded down.", "add eax, ebx\nadd eax, ecx\nlea ebx, [edx+3]\ndiv ebx",
  C("eax ebx ecx", (1, 2, 6), (10, 2000, 3300), (7, 7, 7), (0, 0, 2), (1000, 1, 1)), lambda r: (r.a + r.b + r.c) // 3)
P("Sum and difference", "Leave eax + ebx in eax and eax − ebx in ebx.", "sub eax, ebx\nxchg eax, ebx\nlea eax, [ebx+eax*2]",
  AB, lambda r: {"eax": r.a + r.b, "ebx": r.a - r.b})
P("The high half", "Leave the top 32 bits of the 64-bit product eax × ebx in eax. Both are unsigned.", "mul ebx\nxchg eax, edx",
  C("eax ebx", (0x10000, 0x10000), (0xFFFFFFFF, 0xFFFFFFFF), (0x12345678, 0x1000), (7, 3)), lambda r: (r.a * r.b) >> 32)
P("Shift by a register", "Shift eax left by the number of bits in ebx.", "xchg ebx, ecx\nshl eax, cl",
  C("eax ebx", (1, 4), (3, 10), (0x1234, 16), (5, 0)), lambda r: r.a << r.b)
P("Half as much again", "Leave eax × 3 ÷ 2 in eax, rounded down.", "lea eax, [eax+eax*2]\nshr eax, 1", C("eax", 10, 7, 1, 1000),
  lambda r: r.a * 3 // 2)
P("Mask it out", "Clear in eax every bit that is set in ebx.", "not ebx\nand eax, ebx",
  C("eax ebx", (0xFF, 0x0F), (0x12345678, 0xFFFF0000), (7, 7), (0xF0F0, 0x00FF)), lambda r: r.a & ~r.b)
P("Percentage", "Leave eax × ebx ÷ 100 in eax, rounded down.", "mul ebx\nmov cl, 100\ndiv ecx",
  C("eax ebx", (200, 15), (50, 50), (999, 1), (80, 125)), lambda r: r.a * r.b // 100)
P("To scale", "Leave eax × ebx ÷ ecx in eax, rounded down.", "mul ebx\ndiv ecx", C("eax ebx ecx", (200, 15, 7), (50, 50, 50), (999, 3, 4), (1, 1, 2)),
  lambda r: r.a * r.b // r.c)
P("Area and perimeter", "eax and ebx are the sides of a rectangle. Leave its area in eax and its perimeter in ebx.",
  "lea ecx, [eax+ebx]\nmul ebx\nlea ebx, [ecx+ecx]", C("eax ebx", (7, 3), (10, 10), (1, 50)), lambda r: {"eax": r.a * r.b, "ebx": 2 * (r.a + r.b)})
P("Celsius to Fahrenheit", "eax holds a temperature in Celsius, zero or above. Leave eax × 9 ÷ 5 + 32 in eax, rounding the division down.",
  "lea eax, [eax+eax*8]\nmov cl, 5\ndiv ecx\nadd eax, 32", C("eax", 0, 100, 37, 21), lambda r: r.a * 9 // 5 + 32)
P("Fahrenheit to Celsius", "eax holds a temperature in Fahrenheit, 32 or above. Leave (eax − 32) × 5 ÷ 9 in eax, rounding the division down.",
  "sub eax, 32\nlea eax, [eax+eax*4]\nmov cl, 9\ndiv ecx", C("eax", 32, 212, 100, 70), lambda r: (r.a - 32) * 5 // 9)
P("Triangle number", "Leave eax × (eax + 1) ÷ 2 in eax.", "lea ebx, [eax+1]\nmul ebx\nshr eax, 1", C("eax", 1, 4, 10, 100),
  lambda r: r.a * (r.a + 1) // 2)
P("Handshakes", "eax people each shake hands with every other one once. Leave the number of handshakes, eax × (eax − 1) ÷ 2, in eax.",
  "lea ebx, [eax-1]\nmul ebx\nshr eax, 1", C("eax", 2, 4, 10, 100), lambda r: r.a * (r.a - 1) // 2)
P("Sum of cubes", "Leave 1³ + 2³ + … + eax³ in eax. (It is the square of the triangle number.)",
  "lea ebx, [eax+1]\nmul ebx\nshr eax, 1\nmul eax", C("eax", 1, 2, 4, 10), lambda r: sum(k ** 3 for k in range(1, r.a + 1)))
P("The odd number", "Leave 2 × eax + 1 in eax.", "stc\nadc eax, eax", C("eax", 0, 1, 7, 100), lambda r: 2 * r.a + 1)
P("One twenty-eight more", "Add 128 to eax.", "sub eax, -128", C("eax", 0, 1, -128, 1000), lambda r: r.a + 128)
P("The other one", "eax holds the same value as ebx or as ecx. Leave the other of the two in eax.", "xor eax, ebx\nxor eax, ecx",
  C("eax ebx ecx", (3, 3, 9), (9, 3, 9), (100, 100, 7), (0, 5, 0)), lambda r: r.c if r.a == r.b else r.b)
P("Bits that differ", "Leave in eax the number of bit positions where eax and ebx differ.", "xor eax, ebx\npopcnt eax, eax",
  C("eax ebx", (7, 3), (0xFF, 0), (0x12345678, 0x12345678), (0xFFFFFFFF, 0x0F0F0F0F)), lambda r: popcount(r.a ^ r.b))

# ----------------------------------------------------------------------------------------------
# Dividing by a constant
# ----------------------------------------------------------------------------------------------

P("A tenth", "Leave eax ÷ 10 in eax, rounded down. eax is unsigned.", "mov cl, 10\ndiv ecx", C("eax", 7, 100, 1234, 99), lambda r: r.a // 10)
P("The last digit", "Leave the last decimal digit of eax in eax.", "mov cl, 10\ndiv ecx\nxchg eax, edx", C("eax", 7, 100, 1234, 99), lambda r: r.a % 10)
P("A thousandth", "Leave eax ÷ 1000 in eax, rounded down. eax is unsigned.", "mov cx, 1000\ndiv ecx", C("eax", 7, 1000, 123456, 99999),
  lambda r: r.a // 1000)
P("A signed tenth", "Leave eax ÷ 10 in eax, rounded toward zero. eax is signed.", "cdq\nmov cl, 10\nidiv ecx", C("eax", 77, -77, -5, 1230),
  lambda r: tdiv(r.a, 10))
P("On the clock", "eax holds a number of seconds. Leave the hours in eax, the minutes in edx and the seconds in ebx.",
  "mov cl, 60\ndiv ecx\nmov ebx, edx\ncdq\ndiv ecx", C("eax", 3661, 86399, 59, 7200), lambda r: {"eax": r.a // 3600, "edx": r.a // 60 % 60, "ebx": r.a % 60})
P("Multiple of three?", "Leave 1 in eax if it is a multiple of three, and 0 if not.", "mov cl, 3\ndiv ecx\ndec edx\nshr edx, 31\nxchg eax, edx",
  C("eax", 9, 10, 0, 300, 301), lambda r: int(r.a % 3 == 0))
P("Half, signed", "Leave eax ÷ 2 in eax, rounded toward zero. eax is signed. No divide instruction.", "cdq\nsub eax, edx\nsar eax, 1",
  C("eax", 7, -7, -8, 100, -1), lambda r: tdiv(r.a, 2), ban=["idiv", "div"])
P("A quarter, signed", "Leave eax ÷ 4 in eax, rounded toward zero. eax is signed. No divide instruction.", "cdq\nand edx, 3\nadd eax, edx\nsar eax, 2",
  C("eax", 7, -7, -8, 100, -1), lambda r: tdiv(r.a, 4), ban=["idiv", "div"])
P("Next on the dial", "eax is less than ebx. Leave eax + 1 in eax, or 0 if that would reach ebx.", "inc eax\ncdq\ndiv ebx\nxchg eax, edx",
  C("eax ebx", (3, 10), (9, 10), (0, 1), (58, 60), (59, 60)), lambda r: (r.a + 1) % r.b)

# ----------------------------------------------------------------------------------------------
# Choosing between values
# ----------------------------------------------------------------------------------------------

BIG = C("eax ebx", (3, 9), (0xF0000000, 5), (5, 5), (0x7FFFFFFF, 0x80000000))
P("The smaller one", "Leave the smaller of eax and ebx in eax. The values are signed.", "cmp eax, ebx\ncmovg eax, ebx",
  C("eax ebx", (3, 9), (9, 3), (5, 5), (-2, -7)), lambda r: min(sg(r.a), sg(r.b)))
P("The bigger one, unsigned", "Leave the larger of eax and ebx in eax. The values are unsigned.", "cmp eax, ebx\ncmovb eax, ebx", BIG,
  lambda r: max(r.a, r.b))
P("The smaller one, unsigned", "Leave the smaller of eax and ebx in eax. The values are unsigned.", "cmp eax, ebx\ncmova eax, ebx", BIG,
  lambda r: min(r.a, r.b))
P("Biggest of three", "Leave the largest of eax, ebx and ecx in eax. The values are signed.",
  "cmp eax, ebx\ncmovl eax, ebx\ncmp eax, ecx\ncmovl eax, ecx", C("eax ebx ecx", (1, 2, 3), (3, 2, 1), (2, 9, 4), (-5, -2, -9), (7, 7, 7)),
  lambda r: max(sg(r.a), sg(r.b), sg(r.c)))
P("The middle one", "Leave the middle value of eax, ebx and ecx in eax. The values are signed.",
  "cmp eax, ebx\njle sorted\nxchg eax, ebx\nsorted: cmp ebx, ecx\ncmovg ebx, ecx\ncmp eax, ebx\ncmovl eax, ebx",
  C("eax ebx ecx", (1, 2, 3), (3, 2, 1), (2, 9, 4), (-5, -2, -9), (7, 7, 1), (5, 1, 9)), lambda r: sorted([sg(r.a), sg(r.b), sg(r.c)])[1])
P("Within bounds", "Clamp eax to the range from ebx to ecx: values below ebx become ebx, values above ecx become ecx. All are signed.",
  "cmp eax, ebx\ncmovl eax, ebx\ncmp eax, ecx\ncmovg eax, ecx", C("eax ebx ecx", (5, 0, 10), (-3, 0, 10), (99, 0, 10), (10, 10, 20), (-50, -40, -30)),
  lambda r: min(max(sg(r.a), sg(r.b)), sg(r.c)))
P("In order", "Put the smaller of eax and ebx in eax and the larger in ebx. The values are unsigned.", "cmp eax, ebx\njbe done\nxchg eax, ebx\ndone:",
  BIG + C("eax ebx", (9, 3)), lambda r: {"eax": min(r.a, r.b), "ebx": max(r.a, r.b)})
P("Three in order", "Sort eax, ebx and ecx so that eax is the smallest and ecx the largest. The values are unsigned.",
  "cmp eax, ebx\njbe one\nxchg eax, ebx\none: cmp ebx, ecx\njbe two\nxchg ebx, ecx\ntwo: cmp eax, ebx\njbe three\nxchg eax, ebx\nthree:",
  C("eax ebx ecx", (1, 2, 3), (3, 2, 1), (2, 9, 4), (9, 1, 5), (7, 7, 1)),
  lambda r: dict(zip(("eax", "ebx", "ecx"), sorted([r.a, r.b, r.c]))))
P("Is it zero", "Leave 1 in eax if it holds zero, and 0 if it holds anything else.", "neg eax\nsbb eax, eax\ninc eax",
  C("eax", 0, 1, 5, 0x90000000, -1), lambda r: int(r.a == 0))
P("Anything there", "Leave 0 in eax if it holds zero, and 1 if it holds anything else.", "neg eax\nsbb eax, eax\nneg eax",
  C("eax", 0, 1, 5, 0x90000000, -1), lambda r: int(r.a != 0))
P("All or nothing", "Leave 0 in eax if it holds zero, and -1 (every bit set) if it holds anything else.", "neg eax\nsbb eax, eax",
  C("eax", 0, 1, 5, 0x90000000, -1), lambda r: -int(r.a != 0))
P("Same or not", "Leave 1 in eax if eax and ebx are equal, and 0 if not.", "sub eax, ebx\nneg eax\nsbb eax, eax\ninc eax",
  C("eax ebx", (7, 7), (7, 8), (0, 0), (0x90000000, 5), (5, 0x90000005)), lambda r: int(r.a == r.b))
P("Below", "Leave 1 in eax if eax is below ebx, and 0 if not. The values are unsigned.", "cmp eax, ebx\nsbb eax, eax\nneg eax",
  C("eax ebx", (3, 9), (9, 3), (5, 5), (5, 0xF0000000), (0x80000000, 0x7FFFFFFF)), lambda r: int(r.a < r.b))
P("Is it negative", "Leave 1 in eax if it holds a negative number, and 0 if not.", "shr eax, 31", C("eax", 5, -5, 0, -1, 0x7FFFFFFF),
  lambda r: r.a >> 31)
P("Sign mask", "Leave -1 (every bit set) in eax if it holds a negative number, and 0 if not.", "cdq\nxchg eax, edx", C("eax", 5, -5, 0, -1, 0x7FFFFFFF),
  lambda r: -(r.a >> 31))
P("No negatives", "Leave eax as it is if it is positive, and set it to 0 if it is negative.", "cmp eax, ebx\ncmovl eax, ebx",
  C("eax", 5, -5, 0, -1, 0x7FFFFFFF), lambda r: max(sg(r.a), 0))
P("Cap at 255", "Leave eax as it is if it is at most 255, and set it to 255 if it is more. eax is unsigned.", "mov bl, 255\ncmp eax, ebx\ncmova eax, ebx",
  C("eax", 5, 255, 256, 100000, 0xFFFFFFFF), lambda r: min(r.a, 255))
P("Three-way compare", "Leave -1 in eax if eax is less than ebx, 0 if they are equal and 1 if it is greater. The values are small and signed.",
  "sub eax, ebx\ncdq\nneg eax\nadc edx, edx\nxchg eax, edx", C("eax ebx", (3, 9), (9, 3), (5, 5), (-2, -7), (-7, 2)),
  lambda r: (sg(r.a) > sg(r.b)) - (sg(r.a) < sg(r.b)))
P("One Collatz step", "If eax is even, halve it. If it is odd, leave 3 × eax + 1.", "lea ebx, [eax+eax*2+1]\nshr eax, 1\ncmovc eax, ebx",
  C("eax", 6, 7, 1, 27, 1000), lambda r: r.a // 2 if r.a % 2 == 0 else 3 * r.a + 1)
P("Next even", "Round eax up to an even number.", "inc eax\nand al, -2", C("eax", 6, 7, 0, 255, 1001), lambda r: (r.a + 1) & ~1)
P("Up to a multiple of four", "Round eax up to a multiple of four.", "add eax, 3\nand al, -4", C("eax", 6, 8, 0, 253, 1001), lambda r: (r.a + 3) & ~3)
P("Up to a page", "Round eax up to a multiple of 4096.", "add eax, 4095\nand ax, 0xF000", C("eax", 1, 4096, 4097, 0x12345, 0),
  lambda r: (r.a + 4095) & ~4095)
P("Down to a multiple of eight", "Round eax down to a multiple of eight.", "and al, -8", C("eax", 6, 8, 15, 255, 1001), lambda r: r.a & ~7)
P("Power of two?", "eax is not zero. Leave 1 in eax if it is a power of two, and 0 if not.",
  "popcnt eax, eax\ndec eax\nsetz al", C("eax", 1, 2, 3, 0x300, 7, 0x80000000), lambda r: int(r.a & (r.a - 1) == 0))
P("Is it odd", "Leave 1 in eax if it holds an odd number, and 0 if it holds an even one.", "and eax, 1", C("eax", 4, 7, 0, 1001, 123456),
  lambda r: r.a & 1)
P("Multiple of four?", "Leave 1 in eax if it is a multiple of four, and 0 if not.", "and eax, 3\ndec eax\nshr eax, 31",
  C("eax", 4, 7, 0, 1002, 123456), lambda r: int(r.a % 4 == 0))
P("Full is full", "Add ebx to eax, but stop at 0xFFFFFFFF instead of wrapping round. The values are unsigned.", "add eax, ebx\nsbb ebx, ebx\nor eax, ebx",
  C("eax ebx", (7, 3), (0xF0000000, 0x20000000), (0xFFFFFFFF, 1), (0x80000000, 0x7FFFFFFF)), lambda r: min(r.a + r.b, M))
P("Empty is empty", "Subtract ebx from eax, but stop at 0 instead of wrapping round. The values are unsigned.", "sub eax, ebx\ncmovb eax, edx",
  C("eax ebx", (10, 3), (3, 10), (5, 5), (0, 0xFFFFFFFF), (0xF0000000, 0x10000000)), lambda r: max(r.a - r.b, 0))
P("Countdown with a reset", "If eax is zero, set it to ebx. Otherwise take one off it.", "dec eax\njns done\nmov eax, ebx\ndone:",
  C("eax ebx", (3, 10), (0, 10), (1, 10), (0, 59)), lambda r: r.b if r.a == 0 else r.a - 1)
P("Either, or", "If ecx is not zero, copy ebx into eax. Otherwise leave eax alone.", "jecxz done\nxchg eax, ebx\ndone:",
  C("eax ebx ecx", (3, 10, 1), (3, 10, 0), (7, 8, 100), (7, 8, 0)), lambda r: r.b if r.c else r.a)
P("Odd picks one", "If eax is even, leave ebx in eax. If it is odd, leave ecx.", "shr eax, 1\nmov eax, ebx\ncmovc eax, ecx",
  C("eax ebx ecx", (4, 10, 20), (7, 10, 20), (0, 1, 2), (1, 1, 2)), lambda r: r.c if r.a & 1 else r.b)
P("One step toward zero", "Move eax one step closer to zero: positive numbers lose 1, negative numbers gain 1, zero stays.",
  "test eax, eax\njz done\njs up\ndec eax\ndec eax\nup: inc eax\ndone:", C("eax", 5, -5, 0, 1, -1), lambda r: sg(r.a) - (sg(r.a) > 0) + (sg(r.a) < 0))
P("Yes becomes no", "eax holds 0 or 1. Leave the other one.", "xor al, 1", C("eax", 0, 1), lambda r: r.a ^ 1)

# ----------------------------------------------------------------------------------------------
# Bits and bytes of one register
# ----------------------------------------------------------------------------------------------

HEX = C("eax", 0x12345678, 0xDEADBEEF, 0x000000FF, 0x80000001)
P("Second byte", "Leave the second-lowest byte of eax in eax and clear the rest.", "movzx eax, ah", HEX, lambda r: (r.a >> 8) & 255)
P("Third byte", "Leave the third-lowest byte of eax in eax and clear the rest.", "bswap eax\nmovzx eax, ah", HEX, lambda r: (r.a >> 16) & 255)
P("Top byte", "Leave the highest byte of eax in eax and clear the rest.", "shr eax, 24", HEX, lambda r: r.a >> 24)
P("Low half", "Keep the lower 16 bits of eax and clear the rest.", "movzx eax, ax", HEX, lambda r: r.a & 0xFFFF)
P("High half", "Leave the upper 16 bits of eax in its lower 16 bits and clear the rest.", "shr eax, 16", HEX, lambda r: r.a >> 16)
P("Middle bytes", "Leave the two middle bytes of eax in its lower 16 bits and clear the rest.", "shr eax, 8\nmovzx eax, ax", HEX,
  lambda r: (r.a >> 8) & 0xFFFF)
P("Low bytes trade", "Swap the two lowest bytes of eax and leave the rest alone.", "xchg al, ah", HEX, lambda r: (r.a & 0xFFFF0000) | ((r.a & 255) << 8) | ((r.a >> 8) & 255))
P("Halves trade", "Swap the upper and lower 16 bits of eax.", "rol eax, 16", HEX, lambda r: rol(r.a, 16))
P("Ends trade", "Swap the highest and lowest bytes of eax and leave the two in the middle alone.", "rol eax, 8\nxchg al, ah\nror eax, 8", HEX,
  lambda r: (r.a & 0x00FFFF00) | ((r.a & 255) << 24) | (r.a >> 24))
P("Nibbles trade", "Swap the two hex digits of the lowest byte of eax and leave the rest alone.", "ror al, 4", HEX,
  lambda r: (r.a & 0xFFFFFF00) | ((r.a & 15) << 4) | ((r.a >> 4) & 15))
P("Mirror the low word", "Swap the two lowest bytes of eax and clear the upper 16 bits.", "xchg al, ah\nmovzx eax, ax", HEX,
  lambda r: ((r.a & 255) << 8) | ((r.a >> 8) & 255))
P("A signed byte", "Treat the lowest byte of eax as a signed number and widen it to all of eax.", "movsx eax, al",
  C("eax", 0x7F, 0x80, 0x12FF, 0x12345601), lambda r: (r.a & 255) - 256 * ((r.a >> 7) & 1))
P("A signed word", "Treat the lower 16 bits of eax as a signed number and widen it to all of eax.", "cwde",
  C("eax", 0x7FFF, 0x8000, 0x12FFFF, 0x12340001), lambda r: (r.a & 0xFFFF) - 65536 * ((r.a >> 15) & 1))
P("Sign into edx", "Leave eax alone. Set edx to -1 if eax is negative, and to 0 if not.", "cdq", C("eax edx", (5, 9), (-5, 9), (0, 9), (0x80000000, 9)),
  lambda r: {"eax": r.a, "edx": -(r.a >> 31)})
P("Make it odd", "Set the lowest bit of eax.", "or al, 1", C("eax", 6, 7, 0, 0x1000), lambda r: r.a | 1)
P("Make it even", "Clear the lowest bit of eax.", "and al, -2", C("eax", 6, 7, 1, 0x1001), lambda r: r.a & ~1)
P("Set bit 9", "Set bit 9 of eax (the one worth 512).", "or ah, 2", C("eax", 0, 0x200, 0xFF, 0x12345678), lambda r: r.a | (1 << 9))
P("Set bit 31", "Set the top bit of eax.", "bts eax, 31", C("eax", 0, 0x200, 0x80000000, 0x12345678), lambda r: r.a | (1 << 31))
P("Clear bit 7", "Clear bit 7 of eax (the one worth 128).", "and al, 127", C("eax", 0xFF, 0x80, 0x7F, 0x123456F8), lambda r: r.a & ~(1 << 7))
P("Clear bit 12", "Clear bit 12 of eax (the one worth 4096).", "and ah, 0xEF", C("eax", 0xFFFF, 0x1000, 0x0FFF, 0x12345678), lambda r: r.a & ~(1 << 12))
P("Clear bit 16", "Clear bit 16 of eax (the one worth 65536).", "btr eax, 16", C("eax", 0x1FFFF, 0x10000, 0xFFFF, 0x12355678), lambda r: r.a & ~(1 << 16))
P("Toggle bit 3", "Flip bit 3 of eax (the one worth 8).", "xor al, 8", C("eax", 0, 8, 0xFF, 0x12345678), lambda r: r.a ^ (1 << 3))
P("Toggle bit 15", "Flip bit 15 of eax (the one worth 32768).", "xor ah, 0x80", C("eax", 0, 0x8000, 0xFFFF, 0x12345678), lambda r: r.a ^ (1 << 15))
P("Toggle bit 24", "Flip bit 24 of eax.", "btc eax, 24", C("eax", 0, 0x1000000, 0xFFFFFFFF, 0x12345678), lambda r: r.a ^ (1 << 24))
P("Set the chosen bit", "ecx holds a bit number from 0 to 31. Set that bit of eax.", "bts eax, ecx", C("eax ecx", (0, 0), (0, 31), (0xFF, 4), (0x1000, 20)),
  lambda r: r.a | (1 << r.c))
P("Clear the chosen bit", "ecx holds a bit number from 0 to 31. Clear that bit of eax.", "btr eax, ecx",
  C("eax ecx", (1, 0), (0xFFFFFFFF, 31), (0xFF, 4), (0x1000, 20)), lambda r: r.a & ~(1 << r.c))
P("Read a bit", "ecx holds a bit number from 0 to 31. Leave that bit of eax in eax, as 0 or 1.", "shr eax, cl\nand eax, 1",
  C("eax ecx", (1, 0), (0x80000000, 31), (0xEF, 4), (0x12345678, 20)), lambda r: (r.a >> r.c) & 1)
P("Is bit 5 set", "Leave bit 5 of eax in eax, as 0 or 1.", "shr eax, 5\nand eax, 1", C("eax", 32, 31, 0xFF, 0x12345678, 0xFFFFFFDF), lambda r: (r.a >> 5) & 1)
P("Swap two bits", "Swap the two lowest bits of eax and leave the rest alone.", "test al, 3\njpe done\nxor al, 3\ndone:",
  C("eax", 0, 1, 2, 3, 0x12345679), lambda r: (r.a & ~3) | ((r.a & 1) << 1) | ((r.a >> 1) & 1))
P("Lowest set bit", "eax is not zero. Keep only its lowest set bit.", "blsi eax, eax", C("eax", 12, 1, 0x80000000, 0x12345600), lambda r: r.a & -r.a)
P("Lowest set bit, older CPU", "eax is not zero. Keep only its lowest set bit. No blsi.", "mov ebx, eax\nneg ebx\nand eax, ebx",
  C("eax", 12, 1, 0x80000000, 0x12345600), lambda r: r.a & -r.a, ban=["blsi"])
P("Drop the lowest bit", "Clear the lowest set bit of eax.", "blsr eax, eax", C("eax", 12, 1, 0x80000000, 0x12345600),
  lambda r: r.a & (r.a - 1))
P("Fill the lowest gap", "Set the lowest clear bit of eax.", "lea ebx, [eax+1]\nor eax, ebx", C("eax", 0, 7, 0x12345678, 0xFFFF00FF), lambda r: r.a | (r.a + 1))
P("Below the lowest bit", "eax is not zero. Leave a 1 in every position below its lowest set bit, and 0 elsewhere.", "lea ebx, [eax-1]\nnot eax\nand eax, ebx",
  C("eax", 12, 1, 0x80000000, 0x12345600), lambda r: (r.a - 1) & ~r.a)
P("Highest bit only", "eax is not zero. Keep only its highest set bit.", "bsr ecx, eax\nxor eax, eax\nbts eax, ecx",
  C("eax", 12, 1, 0x80000001, 0x12345600), lambda r: 1 << (r.a.bit_length() - 1))
P("Count the ones", "Leave the number of set bits of eax in eax.", "popcnt eax, eax", C("eax", 0, 7, 0xFFFFFFFF, 0x12345678), lambda r: popcount(r.a))
P("Count the ones, the long way", "Leave the number of set bits of eax in eax. No popcnt.",
  "mov cl, 32\nagain: shr eax, 1\nadc ebx, edx\nloop again\nxchg eax, ebx", C("eax", 0, 7, 0xFFFFFFFF, 0x12345678), lambda r: popcount(r.a), ban=["popcnt"])
P("Odd one out", "Leave 1 in eax if it has an odd number of set bits, and 0 if not.", "popcnt eax, eax\nand eax, 1",
  C("eax", 0, 7, 0xFFFFFFFF, 0x12345679, 1), lambda r: popcount(r.a) & 1)
P("Trailing zeros", "eax is not zero. Leave the number of zero bits below its lowest set bit in eax.", "bsf eax, eax",
  C("eax", 12, 1, 0x80000000, 0x12345600), lambda r: (r.a & -r.a).bit_length() - 1)
P("Leading zeros", "eax is not zero. Leave the number of zero bits above its highest set bit in eax.", "lzcnt eax, eax",
  C("eax", 12, 1, 0x80000000, 0x00345600), lambda r: 32 - r.a.bit_length())
P("How many bits", "eax is not zero. Leave the number of bits needed to write it in binary: 1 for 1, 3 for 5, 8 for 255.", "bsr eax, eax\ninc eax",
  C("eax", 1, 5, 255, 256, 0x80000000), lambda r: r.a.bit_length())
P("Three to the left", "Rotate eax left by three bits.", "rol eax, 3", HEX, lambda r: rol(r.a, 3))
P("A byte to the right", "Rotate eax right by eight bits.", "ror eax, 8", HEX, lambda r: rol(r.a, 24))
P("Low nibble", "Keep the lowest four bits of eax and clear the rest.", "and eax, 15", HEX, lambda r: r.a & 15)
P("Second nibble", "Leave bits 4 to 7 of eax in its lowest four bits and clear the rest.", "aam 16\nmovzx eax, ah", HEX, lambda r: (r.a >> 4) & 15)
P("Drop the top bit", "Clear the top bit of eax.", "btr eax, 31", HEX, lambda r: r.a & 0x7FFFFFFF)
P("Top bit only", "Keep the top bit of eax and clear the rest.", "and eax, 0x80000000", HEX + C("eax", 0x7FFFFFFF), lambda r: r.a & 0x80000000)
P("So many ones", "ecx holds a count from 0 to 31. Leave that many set bits at the bottom of eax: 3 gives 7, 8 gives 255.", "inc eax\nshl eax, cl\ndec eax",
  C("ecx", 0, 3, 8, 31), lambda r: (1 << r.c) - 1)
P("Modulo a power of two", "ecx holds a count from 0 to 31. Keep that many of the lowest bits of eax and clear the rest.",
  "inc ebx\nshl ebx, cl\ndec ebx\nand eax, ebx", C("eax ecx", (0x12345678, 8), (0xFFFFFFFF, 31), (0xFF, 0), (1000, 3)), lambda r: r.a & ((1 << r.c) - 1))
P("Gray code", "Leave eax XOR (eax shifted right by one) in eax.", "mov ebx, eax\nshr ebx, 1\nxor eax, ebx", C("eax", 0, 1, 2, 7, 0x12345678),
  lambda r: r.a ^ (r.a >> 1))
P("Two bytes, one word", "eax and ebx each hold a byte. Leave ebx × 256 + eax in eax.", "mov ah, bl", C("eax ebx", (0x34, 0x12), (0xFF, 0), (0, 0xFF), (0xCD, 0xAB)),
  lambda r: r.b * 256 + r.a)
P("Splice", "Replace the lower 16 bits of eax with the lower 16 bits of ebx.", "mov ax, bx",
  C("eax ebx", (0x12345678, 0xAABBCCDD), (0xFFFFFFFF, 0), (0, 0xFFFFFFFF)), lambda r: (r.a & 0xFFFF0000) | (r.b & 0xFFFF))
P("Four of a kind", "eax holds a byte. Copy it into all four bytes of eax: 0xAB becomes 0xABABABAB.", "imul eax, eax, 0x01010101",
  C("eax", 0xAB, 0x01, 0xFF, 0x70), lambda r: r.a * 0x01010101)
P("Bits back to front", "eax holds a byte. Reverse the order of its eight bits.", "mov cl, 8\nagain: shr al, 1\nrcl ah, 1\nloop again\nxchg al, ah",
  C("eax", 0x01, 0xF0, 0xA5, 0x13), lambda r: int("{:08b}".format(r.a)[::-1], 2))
P("Low byte, the long way", "Keep only the lowest byte of eax and clear the rest. No movzx and no and.", "shl eax, 24\nshr eax, 24", HEX,
  lambda r: r.a & 255, ban=["movzx", "and"])
P("Halve until odd", "eax is not zero. Divide it by two until it is odd.", "bsf ecx, eax\nshr eax, cl", C("eax", 12, 1, 80, 0x12345600),
  lambda r: r.a // (r.a & -r.a))
P("Next power of two", "eax is 2 or more. Leave the smallest power of two that is not below it.", "dec eax\nbsr ecx, eax\npush 2\npop eax\nshl eax, cl",
  C("eax", 2, 3, 64, 65, 1000), lambda r: 1 << (r.a - 1).bit_length())

# aam, aad, daa, das: the decimal-adjust family
P("Split the byte", "eax holds a byte. Leave its high hex digit in the second byte of eax and its low hex digit in the lowest: 0xAB becomes 0x0A0B.",
  "aam 16", C("eax", 0xAB, 0x07, 0xF0, 0x39), lambda r: ((r.a >> 4) << 8) | (r.a & 15))
P("Join the digits", "The two lowest bytes of eax each hold a hex digit. Join them into one byte: 0x0A0B becomes 0xAB.", "aad 16",
  C("eax", 0x0A0B, 0x0007, 0x0F00, 0x0309), lambda r: ((r.a >> 8) & 15) * 16 + (r.a & 15))
P("Tens and ones", "eax is less than 100. Leave its tens digit in the second byte of eax and its ones digit in the lowest: 42 becomes 0x0402.",
  "aam", C("eax", 42, 7, 90, 99), lambda r: (r.a // 10) * 256 + r.a % 10)
P("Back together", "The second byte of eax holds a tens digit and the lowest byte a ones digit. Leave the number they make: 0x0402 becomes 42.",
  "aad", C("eax", 0x0402, 0x0007, 0x0900, 0x0909), lambda r: ((r.a >> 8) & 255) * 10 + (r.a & 255))
P("Digit sum, under a hundred", "eax is less than 100. Leave the sum of its two decimal digits in eax.", "aam\naad 1", C("eax", 42, 7, 90, 99),
  lambda r: r.a // 10 + r.a % 10)
P("Sevens", "eax is less than 256. Leave eax ÷ 7 in the second byte of eax and the remainder in the lowest byte.", "aam 7",
  C("eax", 50, 6, 255, 49), lambda r: (r.a // 7) * 256 + r.a % 7)
P("Decimal sum", "eax and ebx each hold a two-digit number written as hex digits: 0x38 means 38. Leave their sum in eax, written the same way. It stays below 100.",
  "add al, bl\ndaa", C("eax ebx", (0x38, 0x47), (0x09, 0x01), (0x25, 0x25), (0x60, 0x39)),
  lambda r: int(str(int("%x" % r.a) + int("%x" % r.b)), 16))
P("Decimal difference", "eax and ebx each hold a two-digit number written as hex digits: 0x38 means 38. Leave eax − ebx in eax, written the same way. eax is the larger.",
  "sub al, bl\ndas", C("eax ebx", (0x47, 0x38), (0x10, 0x01), (0x25, 0x25), (0x99, 0x39)),
  lambda r: int(str(int("%x" % r.a) - int("%x" % r.b)), 16))
P("Hex digit", "eax is from 0 to 15. Leave the character code of its hex digit in eax: 48 to 57 for 0 to 9, 65 to 70 for A to F.",
  "cmp al, 10\nsbb al, 0x69\ndas", C("eax", 0, 9, 10, 15, 12), lambda r: ord("0123456789ABCDEF"[r.a]))
P("Number to digit", "eax is from 0 to 9. Leave the character code of that digit in eax: 48 for 0, 57 for 9.", "or al, 48", C("eax", 0, 9, 5), lambda r: r.a + 48)
P("Flip the case", "eax holds the character code of a letter. Change its case: a becomes A, Q becomes q.", "xor al, 32", C("eax", 97, 81, 122, 65),
  lambda r: r.a ^ 32)
P("Is it a digit", "eax holds a character code below 128. Leave 1 in eax if it is a digit, 48 to 57, and 0 if not.",
  "sub al, 48\ncmp al, 10\nsbb eax, eax\nneg eax", C("eax", 55, 97, 48, 57, 58, 47), lambda r: int(48 <= r.a <= 57))
P("Polite shout", "eax holds a character code. If it is a lowercase letter, 97 to 122, make it uppercase by taking 32 off. Otherwise leave it alone.",
  "cmp al, 97\njb done\ncmp al, 122\nja done\nsub al, 32\ndone:", C("eax", 97, 122, 65, 53, 123, 96), lambda r: r.a - 32 if 97 <= r.a <= 122 else r.a)

# ----------------------------------------------------------------------------------------------
# 64-bit numbers in two registers
# ----------------------------------------------------------------------------------------------


def wide(r):
    return (r.d << 32) | r.a


def halves(v):
    return {"eax": v & M, "edx": (v >> 32) & M}


W = "edx and eax together hold a 64-bit number, edx the upper half. "
WIDE = C("eax edx", (5, 0), (0xFFFFFFFF, 0), (0x80000000, 1), (0, 0x12345678))
P("Wide add", W + "Add to it the 64-bit number in ecx (upper half) and ebx.", "add eax, ebx\nadc edx, ecx",
  C("eax edx ebx ecx", (5, 0, 7, 0), (0xFFFFFFFF, 0, 1, 0), (0x80000000, 1, 0x80000000, 2), (1, 2, 3, 4)),
  lambda r: halves(wide(r) + ((r.c << 32) | r.b)))
P("Wide subtract", W + "Subtract from it the 64-bit number in ecx (upper half) and ebx.", "sub eax, ebx\nsbb edx, ecx",
  C("eax edx ebx ecx", (7, 0, 5, 0), (0, 1, 1, 0), (0x80000000, 3, 0x80000001, 1), (9, 9, 3, 4)),
  lambda r: halves(wide(r) - ((r.c << 32) | r.b)))
P("Wide negate", W + "Negate it.", "neg edx\nneg eax\nsbb edx, 0", WIDE, lambda r: halves(-wide(r)))
P("Wide double", W + "Double it.", "add eax, eax\nadc edx, edx", WIDE, lambda r: halves(wide(r) * 2))
P("Wide halve", W + "Halve it, rounding down. It is unsigned.", "shr edx, 1\nrcr eax, 1", WIDE + C("eax edx", (7, 3)), lambda r: halves(wide(r) // 2))
P("Wide plus one", W + "Add one to it.", "add eax, 1\nadc edx, 0", WIDE + C("eax edx", (0xFFFFFFFF, 0xFFFFFFFF)), lambda r: halves(wide(r) + 1))
P("Wide shift", W + "Shift it left by the number of bits in ecx, which is less than 32.", "shld edx, eax, cl\nshl eax, cl",
  C("eax edx ecx", (5, 0, 4), (0xFFFFFFFF, 0, 1), (0x80000000, 1, 31), (0x12345678, 0x9A, 8)), lambda r: halves(wide(r) << r.c))
P("Wide rotate", W + "Rotate it left by one bit: the top bit of edx comes round into the bottom of eax.", "add eax, eax\nadc edx, edx\nadc eax, 0",
  WIDE + C("eax edx", (1, 0x80000000), (0xFFFFFFFF, 0xFFFFFFFF)), lambda r: halves(((wide(r) << 1) | (wide(r) >> 63)) & 0xFFFFFFFFFFFFFFFF))
P("Wide product", "Multiply eax by ebx as unsigned numbers. Leave the lower half of the 64-bit result in eax and the upper half in edx.", "mul ebx",
  C("eax ebx", (0x10000, 0x10000), (0xFFFFFFFF, 0xFFFFFFFF), (0x12345678, 0x1000), (7, 3)), lambda r: halves(r.a * r.b))
P("Wide signed product", "Multiply eax by ebx as signed numbers. Leave the lower half of the 64-bit result in eax and the upper half in edx.", "imul ebx",
  C("eax ebx", (0x10000, 0x10000), (-1, -1), (-5, 7), (0x12345678, -0x1000)), lambda r: halves(sg(r.a) * sg(r.b)))

# ----------------------------------------------------------------------------------------------
# Doing without
# ----------------------------------------------------------------------------------------------

P("Negate, no neg", "Negate eax without neg.", "not eax\ninc eax", C("eax", 5, -5, 0, 1000), lambda r: -r.a, ban=["neg"])
P("Flip the bits, no not", "Flip every bit of eax without not.", "xor eax, -1", C("eax", 5, -5, 0, 0x12345678), lambda r: ~r.a, ban=["not"])
P("Add, no add", "Leave eax + ebx in eax without add or adc.", "lea eax, [eax+ebx]", AB, lambda r: r.a + r.b, ban=["add", "adc", "xadd"])
P("Add, no add, no lea", "Leave eax + ebx in eax without add, adc or lea.", "neg ebx\nsub eax, ebx", AB, lambda r: r.a + r.b, ban=["add", "adc", "xadd", "lea"])
P("Subtract, no sub", "Leave eax − ebx in eax without sub or sbb.", "neg ebx\nadd eax, ebx", AB, lambda r: r.a - r.b, ban=["sub", "sbb"])
P("Double, no add or shift", "Double eax without add, a shift or a multiply.", "lea eax, [eax+eax]", C("eax", 5, -5, 0, 1000), lambda r: r.a * 2,
  ban=["add", "adc", "shl", "sal", "imul", "mul", "xadd", "rcl", "rol", "shld"])
P("One more, no inc or add", "Add 1 to eax without inc, add or adc.", "lea eax, [eax+1]", C("eax", 5, -1, 0, 1000), lambda r: r.a + 1,
  ban=["inc", "add", "adc", "xadd"])
P("Times, the slow way", "Leave ebx × ecx in eax without a multiply instruction. ecx is at least 1.", "again: add eax, ebx\nloop again",
  C("ebx ecx", (7, 3), (10, 10), (5, 1), (123, 4)), lambda r: r.b * r.c, ban=["imul", "mul"])
P("Divide, the slow way", "Leave eax ÷ ebx, rounded down, in ecx without a divide instruction. Both are unsigned.",
  "again: inc ecx\nsub eax, ebx\njae again\ndec ecx", C("eax ebx", (17, 5), (100, 7), (12, 12), (3, 10)), lambda r: {"ecx": r.a // r.b},
  ban=["div", "idiv", "aam"])

# ----------------------------------------------------------------------------------------------
# The stack
# ----------------------------------------------------------------------------------------------

ST = " Registers can end as anything."
P("Twice over", "Push a copy of the top value of the stack." + ST, "push dword ptr [esp]", S([5], [7, 8]), lambda r: {"stack": r.stack[:1] + r.stack})
P("Let it go", "Remove the top value of the stack." + ST, "pop eax", S([5, 6], [7, 8, 9]), lambda r: {"stack": r.stack[1:]})
P("Let two go", "Remove the top two values of the stack." + ST, "pop eax\npop eax", S([5, 6, 7], [7, 8]), lambda r: {"stack": r.stack[2:]})
P("The one below", "Push a copy of the second value of the stack." + ST, "push dword ptr [esp+4]", S([1, 2], [7, 8, 9]),
  lambda r: {"stack": [r.stack[1]] + r.stack})
P("Three go round", "The stack holds three values. Move the top one to the bottom." + ST, "pop eax\npop ebx\npop ecx\npush eax\npush ecx\npush ebx",
  S([1, 2, 3], [10, 20, 30]), lambda r: {"stack": r.stack[1:] + r.stack[:1]})
P("Bottom to the top", "The stack holds three values. Move the bottom one to the top." + ST, "pop eax\npop ebx\npop ecx\npush ebx\npush eax\npush ecx",
  S([1, 2, 3], [10, 20, 30]), lambda r: {"stack": r.stack[2:] + r.stack[:2]})
P("Upside down", "The stack holds three values. Reverse their order." + ST, "pop eax\npop ebx\npop ecx\npush eax\npush ebx\npush ecx",
  S([1, 2, 3], [10, 20, 30]), lambda r: {"stack": r.stack[::-1]})
P("Four upside down", "The stack holds four values. Reverse their order." + ST, "pop eax\npop ebx\npop ecx\npop edx\npush eax\npush ebx\npush ecx\npush edx",
  S([1, 2, 3, 4], [10, 20, 30, 40]), lambda r: {"stack": r.stack[::-1]})
P("Count them in", "Push 1, then 2, then 3." + ST, "push 1\npush 2\npush 3", S([], [9]), lambda r: {"stack": [3, 2, 1] + r.stack})
P("Two become one", "Replace the top two values of the stack with their sum." + ST, "pop eax\nadd [esp], eax", S([3, 4], [10, 20, 30]),
  lambda r: {"stack": [r.stack[0] + r.stack[1]] + r.stack[2:]})
P("Two become their product", "Replace the top two values of the stack with their product." + ST, "pop eax\npop ebx\nmul ebx\npush eax", S([3, 4], [10, 20, 30]),
  lambda r: {"stack": [r.stack[0] * r.stack[1]] + r.stack[2:]})
P("Flip the top", "Negate the top value of the stack." + ST, "neg dword ptr [esp]", S([5], [-7, 8]), lambda r: {"stack": [-r.stack[0]] + r.stack[1:]})
P("New on top", "Replace the top value of the stack with eax.", "pop ebx\npush eax", [{"eax": 9, "stack": [5]}, {"eax": 1, "stack": [7, 8]}],
  lambda r: {"stack": [r.a] + r.stack[1:]})
P("Trade with the top", "Swap eax with the top value of the stack.", "xchg eax, [esp]", [{"eax": 9, "stack": [5]}, {"eax": 1, "stack": [7, 8]}],
  lambda r: {"eax": r.stack[0], "stack": [r.a] + r.stack[1:]})
P("Add to the top", "Add eax to the top value of the stack.", "add [esp], eax", [{"eax": 9, "stack": [5]}, {"eax": 1, "stack": [7, 8]}],
  lambda r: {"stack": [r.a + r.stack[0]] + r.stack[1:]})
P("Empty it out", "The stack holds three values. Leave their sum in eax and the stack empty.", "pop eax\npop ebx\nadd eax, ebx\npop ebx\nadd eax, ebx",
  S([1, 2, 3], [10, 20, 30]), lambda r: {"eax": sum(r.stack), "stack": []})
P("Look, don't touch", "The stack holds three values. Leave their sum in eax and the stack as it was.",
  "pop eax\npop ebx\nadd eax, ebx\npop ebx\nadd eax, ebx\nsub esp, 12", S([1, 2, 3], [10, 20, 30]), lambda r: {"eax": sum(r.stack), "stack": r.stack})
P("Both again", "Push copies of the top two values of the stack, in the same order." + ST, "pop eax\npop ebx\npush ebx\npush eax\npush ebx\npush eax",
  S([1, 2], [7, 8, 9]), lambda r: {"stack": r.stack[:2] + r.stack})
P("Lose the second", "Remove the second value of the stack and keep the top." + ST, "pop eax\npop ebx\npush eax", S([1, 2, 3], [7, 8]),
  lambda r: {"stack": r.stack[:1] + r.stack[2:]})
P("A copy underneath", "The stack holds two values. Put a copy of the top one underneath them both." + ST, "pop eax\npop ebx\npush eax\npush ebx\npush eax",
  S([1, 2], [7, 8]), lambda r: {"stack": r.stack + r.stack[:1]})
P("Sum on top", "The stack holds two values. Push their sum on top of them." + ST, "pop eax\npop ebx\npush ebx\npush eax\nadd eax, ebx\npush eax",
  S([3, 4], [10, 20]), lambda r: {"stack": [r.stack[0] + r.stack[1]] + r.stack})
P("Save everything", "Push eax, ecx, edx, ebx, the stack pointer as it was, a zero (for ebp), esi and edi, in that order. The stack starts empty at 0x20800.",
  "pushad", C("eax ebx ecx edx esi edi", (1, 2, 3, 4, 5, 6), (10, 20, 30, 40, 50, 60)),
  lambda r: {"stack": [r.edi, r.esi, 0, 0x20800, r.b, r.d, r.c, r.a]})

# ----------------------------------------------------------------------------------------------
# Memory, four bytes at a time
# ----------------------------------------------------------------------------------------------


def mem(regs, values, **more):
    """A start state with memory: mem('esi', [1, 2, 3], ecx=3)."""
    start = {r: (v if isinstance(v, str) else v) for r, v in more.items()}
    for r in regs.split():
        start.setdefault(r, "mem")
    start["mem"] = values
    return start


def changed(r, **cells):
    """The memory with some cells replaced: changed(r, 0=5) is spelled changed(r, **{'0': 5})."""
    out = list(r.mem)
    for i, v in cells.items():
        out[int(i)] = v
    return out


P("Fetch", "esi points at a value in memory. Leave it in eax.", "lodsd", [mem("esi", [7, 8]), mem("esi", [-100, 5])], lambda r: r.mem[0])
P("Fetch the second", "esi points at two values in memory. Leave the second in eax.", "lodsd\nlodsd", [mem("esi", [7, 8]), mem("esi", [-100, 5])], lambda r: r.mem[1])
P("Fetch the fourth", "esi points at four values in memory. Leave the fourth in eax.", "mov eax, [esi+12]", [mem("esi", [7, 8, 9, 10]), mem("esi", [1, 2, 3, -4])],
  lambda r: r.mem[3])
P("Fetch the last", "esi points at some values in memory and ecx holds their count. Leave the last one in eax.", "again: lodsd\nloop again",
  [mem("esi", [7, 8, 9], ecx=3), mem("esi", [1, 2, 3, 4, 5], ecx=5), mem("esi", [6], ecx=1)], lambda r: r.mem[r.c - 1])
P("Put it there", "edi points at a place in memory. Store eax there.", "stosd", [mem("edi", [0, 0], eax=7), mem("edi", [5, 5], eax=-9)],
  lambda r: {"mem": changed(r, **{"0": r.a})})
P("The same all over", "edi points at some places in memory and ecx holds their count. Store eax in every one.", "rep stosd",
  [mem("edi", [0, 0, 0, 9], eax=7, ecx=3), mem("edi", [1, 2, 3, 4], eax=-1, ecx=2)], lambda r: {"mem": [r.a] * r.c + r.mem[r.c:]})
P("Copy across", "esi points at some values, edi at room for them and ecx holds their count. Copy them.", "rep movsd",
  [mem("esi", [1, 2, 3, 0, 0, 0], edi="mem+12", ecx=3), mem("esi", [7, 8, 5, 5], edi="mem+8", ecx=2)],
  lambda r: {"mem": r.mem[:len(r.mem) // 2] + r.mem[:r.c] + r.mem[len(r.mem) // 2 + r.c:]})
P("One more each", "esi points at some values and ecx holds their count. Add 1 to each.", "again: inc dword ptr [esi+ecx*4-4]\nloop again",
  [mem("esi", [1, 2, 3], ecx=3), mem("esi", [10, -1, 99, 0], ecx=4)], lambda r: {"mem": [v + 1 for v in r.mem]})
P("Double each", "esi points at some values and ecx holds their count. Double each.", "again: shl dword ptr [esi+ecx*4-4], 1\nloop again",
  [mem("esi", [1, 2, 3], ecx=3), mem("esi", [10, -1, 99, 0], ecx=4)], lambda r: {"mem": [v * 2 for v in r.mem]})
P("Signs flipped", "esi points at some values and ecx holds their count. Negate each.", "again: neg dword ptr [esi+ecx*4-4]\nloop again",
  [mem("esi", [1, 2, 3], ecx=3), mem("esi", [10, -1, 99, 0], ecx=4)], lambda r: {"mem": [-v for v in r.mem]})
P("Sizes only", "esi and edi both point at some signed values and ecx holds their count. Replace each with its absolute value.",
  "again: lodsd\ncdq\nxor eax, edx\nsub eax, edx\nstosd\nloop again", [mem("esi edi", [1, -2, 3], ecx=3), mem("esi edi", [-10, -1, 99, 0], ecx=4)],
  lambda r: {"mem": [abs(sg(v)) for v in r.mem]})
P("Multiply them out", "esi points at some values and ecx holds their count. Leave their product in eax.",
  "inc eax\nagain: mul dword ptr [esi+ecx*4-4]\nloop again", [mem("esi", [1, 2, 3], ecx=3), mem("esi", [10, 7, 2, 5], ecx=4), mem("esi", [6], ecx=1)],
  lambda r: eval("*".join(map(str, r.mem))))
P("The largest", "esi points at some positive values and ecx holds their count. Leave the largest in eax.",
  "again: lodsd\ncmp ebx, eax\ncmovl ebx, eax\nloop again\nxchg eax, ebx", [mem("esi", [1, 9, 3], ecx=3), mem("esi", [10, 7, 2, 50], ecx=4), mem("esi", [6, 2], ecx=2)],
  lambda r: max(r.mem))
P("The smallest", "esi points at some unsigned values and ecx holds their count. Leave the smallest in eax.",
  "dec ebx\nagain: lodsd\ncmp ebx, eax\ncmova ebx, eax\nloop again\nxchg eax, ebx", [mem("esi", [4, 9, 3], ecx=3), mem("esi", [10, 7, 2, 50], ecx=4), mem("esi", [6, 0x90000000], ecx=2)],
  lambda r: min(r.mem))
P("Seek", "edi points at some values, ecx holds their count and eax holds one of them. Leave edi pointing just past the first one equal to eax.",
  "repne scasd", [mem("edi", [4, 9, 3], ecx=3, eax=9), mem("edi", [10, 7, 2, 7], ecx=4, eax=7), mem("edi", [6, 5], ecx=2, eax=6)],
  lambda r: {"edi": ptr(4 * (r.mem.index(r.a) + 1))})
P("Ends swapped", "esi points at three values. Swap the first and the last.", "mov eax, [esi]\nxchg eax, [esi+8]\nmov [esi], eax",
  [mem("esi", [1, 2, 3]), mem("esi", [0x1111, 0x2222, 0x3333])], lambda r: {"mem": r.mem[::-1]})
P("Three cells go round", "esi points at three values. Move the second to the first place, the third to the second and the first to the third.",
  "lodsd\nxchg eax, [esi+4]\nxchg eax, [esi]\nmov [esi-4], eax", [mem("esi", [1, 2, 3]), mem("esi", [0x1111, 0x2222, 0x3333])], lambda r: {"mem": r.mem[1:] + r.mem[:1]})
P("Back to front", "esi points at some values and ecx holds their count. Reverse their order.",
  "mov edi, esi\nmov ebx, ecx\ndown: lodsd\npush eax\nloop down\nmov ecx, ebx\nup: pop eax\nstosd\nloop up",
  [mem("esi", [1, 2, 3], ecx=3), mem("esi", [10, 20, 30, 40], ecx=4), mem("esi", [5, 6], ecx=2)], lambda r: {"mem": r.mem[::-1]})
P("Running totals", "edi points at some values and ecx holds their count. Replace each with the sum of itself and all those before it.",
  "again: add eax, [edi]\nstosd\nloop again", [mem("edi", [1, 2, 3], ecx=3), mem("edi", [10, 20, 30, 40], ecx=4)],
  lambda r: {"mem": [sum(r.mem[:i + 1]) for i in range(len(r.mem))]})
P("Count up", "edi points at some places in memory and ecx holds their count. Fill them with 1, 2, 3 and so on.", "again: inc eax\nstosd\nloop again",
  [mem("edi", [0, 0, 0], ecx=3), mem("edi", [9, 9, 9, 9, 9], ecx=5)], lambda r: {"mem": list(range(1, r.c + 1))})
P("Count down", "edi points at some places in memory and ecx holds their count. Fill them with the count, then one less, down to 1.",
  "again: mov eax, ecx\nstosd\nloop again", [mem("edi", [0, 0, 0], ecx=3), mem("edi", [9, 9, 9, 9, 9], ecx=5)], lambda r: {"mem": list(range(r.c, 0, -1))})
P("A table of squares", "edi points at some places in memory and ecx holds their count. Fill them with 1, 4, 9, 16 and so on.",
  "again: inc ebx\nmov eax, ebx\nmul ebx\nstosd\nloop again", [mem("edi", [0, 0, 0], ecx=3), mem("edi", [9, 9, 9, 9, 9], ecx=5)],
  lambda r: {"mem": [k * k for k in range(1, r.c + 1)]})
P("A table of powers", "edi points at some places in memory and ecx holds their count. Fill them with 1, 2, 4, 8 and so on.",
  "inc eax\nagain: stosd\nadd eax, eax\nloop again", [mem("edi", [0, 0, 0], ecx=3), mem("edi", [9, 9, 9, 9, 9, 9], ecx=6)],
  lambda r: {"mem": [1 << k for k in range(r.c)]})


def fib(n):
    a, b = 0, 1
    for _ in range(n):
        a, b = b, a + b
    return a


P("A table of Fibonacci", "edi points at some places in memory and ecx holds their count. Fill them with 0, 1, 1, 2, 3, 5 and so on: each is the sum of the two before.",
  "inc ebx\nagain: stosd\nxadd eax, ebx\nloop again", [mem("edi", [9, 9, 9], ecx=3), mem("edi", [9, 9, 9, 9, 9, 9, 9, 9], ecx=8)],
  lambda r: {"mem": [fib(k) for k in range(r.c)]})
P("Dot product", "esi and edi each point at a list of values and ecx holds the length of both. Multiply the lists pair by pair and leave the sum of the products in eax.",
  "again: lodsd\nmul dword ptr [edi]\nscasd\nadd ebx, eax\nloop again\nxchg eax, ebx",
  [mem("esi", [1, 2, 3, 4, 5, 6], edi="mem+12", ecx=3), mem("esi", [10, 7, 2, 0], edi="mem+8", ecx=2)],
  lambda r: sum(r.mem[i] * r.mem[len(r.mem) // 2 + i] for i in range(r.c)))
P("Add the lists", "esi and edi each point at a list of values and ecx holds the length of both. Add each value of the first list to its partner in the second.",
  "again: lodsd\nadd [edi], eax\nscasd\nloop again", [mem("esi", [1, 2, 3, 4, 5, 6], edi="mem+12", ecx=3), mem("esi", [10, 7, 2, 0], edi="mem+8", ecx=2)],
  lambda r: {"mem": r.mem[:r.c] + [r.mem[i] + r.mem[r.c + i] for i in range(r.c)]})
P("Through the pointer", "esi points at a pointer, and that points at a value. Leave the value in eax.", "lodsd\nmov eax, [eax]",
  [mem("esi", ["mem+8", 5, 77]), mem("esi", ["mem+4", -9, 3])], lambda r: r.mem[(r.mem[0] - MEM) // 4])
P("Into memory", "esi points at a value. Add eax to it.", "add [esi], eax", [mem("esi", [5, 1], eax=7), mem("esi", [-9, 1], eax=100)],
  lambda r: {"mem": changed(r, **{"0": r.mem[0] + r.a})})
P("Trade with memory", "esi points at a value. Swap it with eax.", "xchg eax, [esi]", [mem("esi", [5, 1], eax=7), mem("esi", [-9, 1], eax=100)],
  lambda r: {"eax": r.mem[0], "mem": changed(r, **{"0": r.a})})
P("Third is the sum", "esi points at three values. Store the sum of the first two in the third.", "lodsd\nadd eax, [esi]\nmov [esi+4], eax",
  [mem("esi", [5, 1, 0]), mem("esi", [-9, 100, 7])], lambda r: {"mem": r.mem[:2] + [r.mem[0] + r.mem[1]]})
P("Count the zeros", "esi points at some values and ecx holds their count. Leave the number of them that are zero in eax.",
  "again: lodsd\ncmp eax, 1\nadc ebx, edx\nloop again\nxchg eax, ebx", [mem("esi", [0, 2, 0], ecx=3), mem("esi", [10, 0, -1, 0, 0], ecx=5), mem("esi", [6, 2], ecx=2)],
  lambda r: r.mem.count(0))
P("Count the negatives", "esi points at some signed values and ecx holds their count. Leave the number of them that are negative in eax.",
  "again: lodsd\nshl eax, 1\nadc ebx, edx\nloop again\nxchg eax, ebx", [mem("esi", [-1, 2, -3], ecx=3), mem("esi", [10, 0, -1, 5, 5], ecx=5), mem("esi", [6, 2], ecx=2)],
  lambda r: sum(1 for v in r.mem if v >> 31))
P("Only the positives", "esi points at some signed values and ecx holds their count. Leave the sum of the positive ones in eax.",
  "again: lodsd\ntest eax, eax\njs skip\nadd ebx, eax\nskip: loop again\nxchg eax, ebx", [mem("esi", [-1, 2, -3, 9], ecx=4), mem("esi", [10, 0, -1, 5, 5], ecx=5), mem("esi", [-6, -2], ecx=2)],
  lambda r: sum(v for v in r.mem if not v >> 31))
P("The average", "esi points at some values and ecx holds their count. Leave their average in eax, rounded down.",
  "mov ebx, ecx\nagain: add eax, [esi+ecx*4-4]\nloop again\ndiv ebx", [mem("esi", [1, 2, 3], ecx=3), mem("esi", [10, 20, 31, 40], ecx=4), mem("esi", [7], ecx=1)],
  lambda r: sum(r.mem) // r.c)
P("Every other one", "esi points at pairs of values and ecx holds the number of pairs. Leave the sum of the first value of each pair in eax.",
  "again: lodsd\nadd ebx, eax\nlodsd\nloop again\nxchg eax, ebx", [mem("esi", [1, 100, 2, 100], ecx=2), mem("esi", [10, 1, 20, 2, 30, 3], ecx=3)],
  lambda r: sum(r.mem[0::2]))
P("Onto the stack", "esi points at some values and ecx holds their count. Push them in order, so that the last one ends on top.", "again: lodsd\npush eax\nloop again",
  [mem("esi", [1, 2, 3], ecx=3), mem("esi", [10, 20], ecx=2)], lambda r: {"stack": r.mem[::-1]})
P("Off the stack", "edi points at room in memory and ecx holds the number of values on the stack. Pop them into memory, the top one first.", "again: pop eax\nstosd\nloop again",
  [dict(mem("edi", [0, 0, 0], ecx=3), stack=[1, 2, 3]), dict(mem("edi", [9, 9], ecx=2), stack=[10, 20])], lambda r: {"mem": r.stack, "stack": []})
P("Length of the chain", "esi points at the first link of a chain. Each link is two values: a pointer to the next link, or 0 at the end, and a number. Leave the number of links in eax.",
  "again: inc eax\nmov esi, [esi]\ntest esi, esi\njnz again", [mem("esi", ["mem+8", 5, "mem+16", 7, 0, 9]), mem("esi", [0, 4]), mem("esi", ["mem+16", 1, 0, 2, "mem+8", 3])],
  lambda r: len(r.mem) // 2)
P("Sum of the chain", "esi points at the first link of a chain. Each link is two values: a pointer to the next link, or 0 at the end, and a number. Leave the sum of the numbers in eax.",
  "again: add eax, [esi+4]\nmov esi, [esi]\ntest esi, esi\njnz again", [mem("esi", ["mem+8", 5, "mem+16", 7, 0, 9]), mem("esi", [0, 4]), mem("esi", ["mem+16", 1, 0, 2, "mem+8", 3])],
  lambda r: sum(r.mem[1::2]))

# ----------------------------------------------------------------------------------------------
# Memory, one byte at a time
# ----------------------------------------------------------------------------------------------


def text(r):
    return "".join(map(chr, r.mem))


def codes(s):
    return [ord(ch) for ch in s]


B = dict(cell=1)
P("First letter", "esi points at some text. Leave the character code of its first letter in eax.", "lodsb", [mem("esi", "hello"), mem("esi", "Zed")],
  lambda r: r.mem[0], **B)
P("Last letter", "esi points at some text and ecx holds its length. Leave the character code of its last letter in eax.", "again: lodsb\nloop again",
  [mem("esi", "hello", ecx=5), mem("esi", "Zed", ecx=3), mem("esi", "x", ecx=1)], lambda r: r.mem[r.c - 1], **B)
P("Copy the bytes", "esi points at some bytes, edi at room for them and ecx holds their count. Copy them.", "rep movsb",
  [mem("esi", "hello.....", edi="mem+5", ecx=5), mem("esi", "abc###", edi="mem+3", ecx=2)],
  lambda r: {"mem": r.mem[:len(r.mem) // 2] + r.mem[:r.c] + r.mem[len(r.mem) // 2 + r.c:]}, **B)
P("Copy the text", "esi points at text that ends with a zero byte and edi at room for it. Copy the text, zero byte included.", "again: lodsb\nstosb\ntest al, al\njnz again",
  [mem("esi", "hey\0##....##", edi="mem+6"), mem("esi", "a\0####....##", edi="mem+6"), mem("esi", "\0#####....##", edi="mem+6")],
  lambda r: {"mem": r.mem[:6] + r.mem[:r.mem.index(0) + 1] + r.mem[6 + r.mem.index(0) + 1:]}, **B)
P("Shout", "esi points at lowercase letters and ecx holds their count. Make them uppercase: take 32 off each.", "again: sub byte ptr [esi], 32\ninc esi\nloop again",
  [mem("esi", "hello", ecx=5), mem("esi", "opcode", ecx=6)], lambda r: {"mem": codes(text(r).upper())}, **B)
P("Mixed up case", "esi points at letters and ecx holds their count. Change the case of each one.", "again: xor byte ptr [esi], 32\ninc esi\nloop again",
  [mem("esi", "HeLLo", ecx=5), mem("esi", "sunUP", ecx=5)], lambda r: {"mem": codes(text(r).swapcase())}, **B)
P("Count the letter", "edi points at some text, ecx holds its length and eax holds a character code. Leave the number of times that character appears in eax.",
  "again: scasb\njne skip\ninc ebx\nskip: loop again\nxchg eax, ebx", [mem("edi", "hello world", ecx=11, eax=108), mem("edi", "banana", ecx=6, eax=97), mem("edi", "xyz", ecx=3, eax=97)],
  lambda r: r.mem.count(r.a), **B)
P("Add the bytes", "esi points at some bytes and ecx holds their count. Leave their sum in eax.", "again: lodsb\nadd ebx, eax\nloop again\nxchg eax, ebx",
  [mem("esi", [1, 2, 3, 4], ecx=4), mem("esi", [200, 200, 200], ecx=3), mem("esi", [9], ecx=1)], lambda r: sum(r.mem), **B)
P("Checksum", "esi points at some bytes and ecx holds their count. Leave the XOR of them all in eax.", "again: xor al, [esi]\ninc esi\nloop again",
  [mem("esi", [1, 2, 4, 8], ecx=4), mem("esi", [0xFF, 0x0F, 0xF0], ecx=3), mem("esi", [9], ecx=1)], lambda r: eval("^".join(map(str, r.mem))), **B)
P("Turn it around", "esi points at some text and ecx holds its length. Reverse it.",
  "mov edi, esi\nmov ebx, ecx\ndown: lodsb\npush eax\nloop down\nmov ecx, ebx\nup: pop eax\nstosb\nloop up",
  [mem("esi", "hello", ecx=5), mem("esi", "ab", ecx=2), mem("esi", "opcode", ecx=6)], lambda r: {"mem": r.mem[::-1]}, **B)
P("Read a number", "esi points at two digit characters. Leave the number they spell in eax: the text 42 gives 42.", "lodsb\nand al, 15\nmov ah, al\nlodsb\nand al, 15\naad",
  [mem("esi", "42"), mem("esi", "07"), mem("esi", "99"), mem("esi", "10")], lambda r: int(text(r)), **B)
P("Write a number", "eax is less than 100 and edi points at room for two characters. Write eax there as two digits: 7 becomes the text 07.",
  "aam\nxchg al, ah\nor ax, 0x3030\nstosw", [mem("edi", "..", eax=42), mem("edi", "..", eax=7), mem("edi", "..", eax=90)],
  lambda r: {"mem": codes("%02d" % r.a)}, **B)
P("Past the x", "edi points at text with an x in it. Leave edi pointing just past the first x.", "dec ecx\nmov al, 120\nrepne scasb",
  [mem("edi", "abxcd"), mem("edi", "xx"), mem("edi", "opcode x!")], lambda r: {"edi": ptr(text(r).index("x") + 1)}, **B)
P("Count the spaces", "esi points at some text and ecx holds its length. Leave the number of spaces in eax.",
  "again: lodsb\ncmp al, 32\njne skip\ninc ebx\nskip: loop again\nxchg eax, ebx", [mem("esi", "a b c d", ecx=7), mem("esi", "none", ecx=4), mem("esi", "  two", ecx=5)],
  lambda r: text(r).count(" "), **B)
P("Cut it short", "esi points at some text and ecx holds a position in it. Write a zero byte at that position.", "mov [esi+ecx], al",
  [mem("esi", "abcdef", ecx=3), mem("esi", "hello", ecx=0), mem("esi", "xy", ecx=1)], lambda r: {"mem": changed(r, **{str(r.c): 0})}, **B)
P("One letter on", "esi points at some letters and ecx holds their count. Replace each letter with the next one in the alphabet: HAL becomes IBM.",
  "again: inc byte ptr [esi]\ninc esi\nloop again", [mem("esi", "HAL", ecx=3), mem("esi", "rnbncd", ecx=6)], lambda r: {"mem": [v + 1 for v in r.mem]}, **B)
P("Look it up", "ebx points at a table of bytes and eax holds a position in it, counting from 0. Leave the byte at that position in eax.", "xlatb",
  [mem("ebx", [10, 20, 30, 40], eax=2), mem("ebx", [10, 20, 30, 40], eax=0), mem("ebx", [7, 5, 3], eax=1)], lambda r: r.mem[r.a], **B)
P("Translate them all", "ebx points at a table of four bytes. esi and edi both point at four more bytes, each a position in the table, and ecx holds 4. Replace each of those with the table entry at that position.",
  "again: lodsb\nxlatb\nstosb\nloop again", [mem("ebx", [10, 20, 30, 40, 2, 0, 3, 1], esi="mem+4", edi="mem+4", ecx=4), mem("ebx", [65, 67, 71, 84, 0, 0, 3, 2], esi="mem+4", edi="mem+4", ecx=4)],
  lambda r: {"mem": r.mem[:4] + [r.mem[i] for i in r.mem[4:]]}, **B)
P("A row of dashes", "edi points at some text and ecx holds a count. Overwrite that many characters with dashes (character code 45).", "mov al, 45\nrep stosb",
  [mem("edi", "hello!", ecx=5), mem("edi", "ab", ecx=1)], lambda r: {"mem": [45] * r.c + r.mem[r.c:]}, **B)
P("Same text?", "esi and edi each point at some text and ecx holds the length of both. Leave 1 in eax if the two are the same, and 0 if not.", "repe cmpsb\nsete al",
  [mem("esi", "abcdabcd", edi="mem+4", ecx=4), mem("esi", "abcdabce", edi="mem+4", ecx=4), mem("esi", "xbcdabcd", edi="mem+4", ecx=4), mem("esi", "hihi", edi="mem+2", ecx=2)],
  lambda r: int(r.mem[:r.c] == r.mem[r.c:2 * r.c]), **B)
P("Up to the dot", "edi points at text with a full stop in it (character code 46). Leave the number of characters before the first full stop in ecx.",
  "mov al, 46\nagain: scasb\nloopne again\nnot ecx", [mem("edi", "ab.c"), mem("edi", ".x"), mem("edi", "opcode.js")], lambda r: {"ecx": text(r).index(".")}, **B)
P("Round the text", "esi points at some text and ecx holds its length. Move the first character to the end: hello becomes elloh.",
  "lodsb\nlea edi, [esi-1]\ndec ecx\nrep movsb\nstosb", [mem("esi", "hello", ecx=5), mem("esi", "ab", ecx=2), mem("esi", "opcode", ecx=6)],
  lambda r: {"mem": r.mem[1:] + r.mem[:1]}, **B)
P("Add up the digits", "esi points at digit characters and ecx holds their count. Leave the sum of the digits in eax: the text 1234 gives 10.",
  "again: lodsb\nand al, 15\nadd ebx, eax\nloop again\nxchg eax, ebx", [mem("esi", "1234", ecx=4), mem("esi", "99999", ecx=5), mem("esi", "0", ecx=1)],
  lambda r: sum(int(ch) for ch in text(r)), **B)
P("The biggest byte", "esi points at some bytes and ecx holds their count. Leave the largest in eax.", "again: lodsb\ncmp bl, al\ncmovb ebx, eax\nloop again\nxchg eax, ebx",
  [mem("esi", [3, 9, 4], ecx=3), mem("esi", [200, 100, 250, 7], ecx=4), mem("esi", [6], ecx=1)], lambda r: max(r.mem), **B)
P("Read binary", "esi points at characters that are 0 or 1 and ecx holds their count. Leave the binary number they spell in eax: the text 1011 gives 11.",
  "again: lodsb\nshr al, 1\nadc ebx, ebx\nloop again\nxchg eax, ebx", [mem("esi", "1011", ecx=4), mem("esi", "11111111", ecx=8), mem("esi", "0", ecx=1), mem("esi", "100000", ecx=6)],
  lambda r: int(text(r), 2), **B)
P("Write binary", "eax holds a byte and edi points at room for eight characters. Write the byte there in binary, as the characters 0 and 1, highest bit first.",
  "mov cl, 8\nmov bl, al\nagain: mov al, 24\nadd bl, bl\nadc al, al\nstosb\nloop again", [mem("edi", "........", eax=0xA5), mem("edi", "........", eax=1), mem("edi", "........", eax=0xFF)],
  lambda r: {"mem": codes("{:08b}".format(r.a))}, **B)
P("Read decimal", "esi points at digit characters and ecx holds their count. Leave the number they spell in eax: the text 1234 gives 1234.",
  "again: imul ebx, ebx, 10\nlodsb\nand al, 15\nadd ebx, eax\nloop again\nxchg eax, ebx", [mem("esi", "1234", ecx=4), mem("esi", "007", ecx=3), mem("esi", "5", ecx=1), mem("esi", "98765", ecx=5)],
  lambda r: int(text(r)), **B)

# ----------------------------------------------------------------------------------------------
# Loops
# ----------------------------------------------------------------------------------------------


def collatz(n):
    steps = 0
    while n != 1:
        n = n // 2 if n % 2 == 0 else 3 * n + 1
        steps += 1
    return steps


def gcd(a, b):
    while b:
        a, b = b, a % b
    return a


def isqrt(n):
    k = 0
    while (k + 1) * (k + 1) <= n:
        k += 1
    return k


N = C("ecx", 1, 2, 5, 10)
P("Factorial", "ecx holds n, at least 1. Leave n factorial, 1 × 2 × … × n, in eax.", "inc eax\nagain: mul ecx\nloop again", N,
  lambda r: eval("*".join(map(str, range(1, r.c + 1)))))
P("To the power", "ebx holds a number and ecx an exponent, at least 1. Leave ebx to the power ecx in eax.", "inc eax\nagain: mul ebx\nloop again",
  C("ebx ecx", (2, 10), (3, 4), (10, 1), (7, 3)), lambda r: r.b ** r.c)
P("Powers of three", "ecx holds n, at least 1. Leave 3 to the power n in eax. No multiply instruction.", "inc eax\nagain: lea eax, [eax+eax*2]\nloop again",
  N, lambda r: 3 ** r.c, ban=["imul", "mul"])
P("Powers of ten", "ecx holds n, from 1 to 9. Leave 10 to the power n in eax.", "inc eax\nagain: imul eax, eax, 10\nloop again", C("ecx", 1, 2, 5, 9),
  lambda r: 10 ** r.c)
P("Fibonacci", "ecx holds n, at least 1. Leave the nth Fibonacci number in eax: 1, 1, 2, 3, 5, 8 and so on.", "inc ebx\nagain: xadd eax, ebx\nloop again",
  C("ecx", 1, 2, 6, 10, 20), lambda r: fib(r.c))
P("Common ground", "eax and ecx hold two positive numbers. Leave their greatest common divisor in eax.",
  "again: cdq\ndiv ecx\nxchg eax, ecx\nmov ecx, edx\ninc ecx\nloop again", C("eax ecx", (12, 18), (100, 75), (7, 13), (9, 9), (1000, 10)), lambda r: gcd(r.a, r.c))
P("How many digits", "Leave the number of decimal digits of eax in ecx. eax is less than 2,000,000,000.",
  "mov bl, 10\nagain: inc ecx\ncdq\ndiv ebx\ntest eax, eax\njnz again", C("eax", 7, 10, 999, 123456, 0), lambda r: {"ecx": len(str(r.a))})
P("Digit sum", "Leave the sum of the decimal digits of eax in ecx. eax is less than 2,000,000,000.",
  "mov bl, 10\nagain: cdq\ndiv ebx\nadd ecx, edx\ntest eax, eax\njnz again", C("eax", 7, 10, 999, 123456, 0), lambda r: {"ecx": sum(map(int, str(r.a)))})
P("Digits reversed", "Leave eax with its decimal digits in reverse order in ecx: 1234 gives 4321. eax is less than 100,000.",
  "mov bl, 10\nagain: cdq\ndiv ebx\nimul ecx, ecx, 10\nadd ecx, edx\ntest eax, eax\njnz again", C("eax", 7, 10, 999, 12345, 1230),
  lambda r: {"ecx": int(str(r.a)[::-1])})
P("Leading digit", "Leave the first decimal digit of eax in eax. eax is less than 2,000,000,000.",
  "mov bl, 10\nagain: cmp eax, ebx\njb done\ncdq\ndiv ebx\njmp again\ndone:", C("eax", 7, 10, 999, 123456, 80000), lambda r: int(str(r.a)[0]))
P("The long way down", "eax is at least 1. Count the Collatz steps it takes to reach 1 (halve an even number, turn an odd n into 3n + 1) and leave the count in ecx.",
  "again: dec eax\njz done\ninc eax\ninc ecx\nlea ebx, [eax+eax*2+1]\nshr eax, 1\ncmovc eax, ebx\njmp again\ndone:", C("eax", 1, 2, 6, 7, 27),
  lambda r: {"ecx": collatz(r.a)})
P("Square root", "Leave the square root of eax, rounded down, in ecx.", "again: inc edx\nsub eax, edx\njb done\ninc ecx\ninc edx\njmp again\ndone:",
  C("eax", 0, 1, 15, 16, 99, 10000), lambda r: {"ecx": isqrt(r.a)})
P("Squares added up", "ecx holds n, at least 1. Leave 1² + 2² + … + n² in eax.", "again: mov eax, ecx\nmul ecx\nadd ebx, eax\nloop again\nxchg eax, ebx", N,
  lambda r: sum(k * k for k in range(1, r.c + 1)))
P("The evens added up", "ecx holds n. Leave 2 + 4 + … + 2n in eax.", "lea eax, [ecx+1]\nmul ecx", N, lambda r: r.c * (r.c + 1))
P("A run of sevens", "ecx holds a count from 1 to 9. Leave the number written with that many sevens in eax: 3 gives 777.",
  "again: imul eax, eax, 10\nadd eax, 7\nloop again", C("ecx", 1, 3, 5, 9), lambda r: int("7" * r.c))
P("From here to there", "eax and ebx hold two numbers, eax at least 1 and ebx no smaller than eax. Leave the sum of every whole number from eax to ebx in eax.",
  "again: add edx, ebx\ndec ebx\ncmp ebx, eax\njae again\nxchg eax, edx", C("eax ebx", (1, 4), (5, 5), (10, 20), (3, 100)),
  lambda r: sum(range(r.a, r.b + 1)))


# ----------------------------------------------------------------------------------------------
# A few more of each kind
# ----------------------------------------------------------------------------------------------

P("Minutes and seconds", "eax holds a number of seconds. Leave the whole minutes in eax and the seconds left over in edx.", "mov cl, 60\ndiv ecx",
  C("eax", 59, 60, 125, 3600), lambda r: {"eax": r.a // 60, "edx": r.a % 60})
P("Same parity", "Leave 1 in eax if eax and ebx are both even or both odd, and 0 if not.", "xor eax, ebx\nnot eax\nand eax, 1",
  C("eax ebx", (2, 4), (3, 5), (2, 5), (7, 0), (0, 0)), lambda r: int((r.a ^ r.b) & 1 == 0))
P("Opposite signs", "Leave 1 in eax if one of eax and ebx is negative and the other is not, and 0 if not.", "xor eax, ebx\nshr eax, 31",
  C("eax ebx", (5, -5), (5, 5), (-5, -5), (0, -1), (-3, 7)), lambda r: (r.a ^ r.b) >> 31)
P("Three of the same", "Push eax three times.", "push eax\npush eax\npush eax", [{"eax": 7, "stack": []}, {"eax": -2, "stack": [9]}],
  lambda r: {"stack": [r.a] * 3 + r.stack})
P("Two cells, one sum", "esi points at two values in memory. Leave their sum in eax.", "lodsd\nadd eax, [esi]", [mem("esi", [7, 8]), mem("esi", [-100, 5])],
  lambda r: r.mem[0] + r.mem[1])
P("Wipe it clean", "edi points at some values and ecx holds their count. Set them all to zero. eax holds junk.", "xor eax, eax\nrep stosd",
  [mem("edi", [5, 6, 7, 9], eax=1234, ecx=3), mem("edi", [1, 2], eax=-1, ecx=2)], lambda r: {"mem": [0] * r.c + r.mem[r.c:]})
P("The larger cell", "esi points at two signed values in memory. Leave the larger in eax.", "lodsd\ncmp eax, [esi]\ncmovl eax, [esi]",
  [mem("esi", [3, 9]), mem("esi", [9, 3]), mem("esi", [-2, -7]), mem("esi", [5, 5])], lambda r: max(sg(r.mem[0]), sg(r.mem[1])))
P("Low byte gone", "Clear the lowest byte of eax and leave the rest alone.", "salc", HEX, lambda r: r.a & ~255)
P("Low half gone", "Clear the lower 16 bits of eax and leave the rest alone.", "mul bl", HEX, lambda r: r.a & 0xFFFF0000)
P("Top byte stays", "Keep the highest byte of eax where it is and clear the rest.", "and eax, 0xFF000000", HEX, lambda r: r.a & 0xFF000000)
P("Always negative", "Leave eax as it is if it is negative or zero, and negate it if it is positive.", "again: neg eax\njg again",
  C("eax", 5, -5, 0, 1000, -1), lambda r: -abs(sg(r.a)))
P("Hex character to number", "eax holds the character code of a hex digit, 0 to 9 or A to F. Leave its value, 0 to 15, in eax.",
  "sub al, 48\ncmp al, 10\njb done\nsub al, 7\ndone:", C("eax", 48, 57, 65, 70, 67), lambda r: int(chr(r.a), 16))
P("One to n", "ecx holds n, at least 1. Leave 1 + 2 + … + n in eax.", "again: add eax, ecx\nloop again", N, lambda r: r.c * (r.c + 1) // 2)
P("Hand it over", "Move eax into ebx and leave zero in eax.", "xchg eax, ebx\nxchg eax, ecx", C("eax ebx", (7, 3), (-5, 100)),
  lambda r: {"eax": 0, "ebx": r.a})
P("Double the top", "Double the top value of the stack." + ST, "shl dword ptr [esp], 1", S([5], [-7, 8]), lambda r: {"stack": [2 * r.stack[0]] + r.stack[1:]})
P("Bigger one on top", "The top two values of the stack are signed. Put the larger of the two on top and the smaller beneath it." + ST,
  "pop eax\npop ebx\ncmp eax, ebx\njge ok\nxchg eax, ebx\nok: push ebx\npush eax", S([3, 9], [9, 3], [5, 5, 1], [-2, -7]),
  lambda r: {"stack": sorted(r.stack[:2], key=sg, reverse=True) + r.stack[2:]})
P("Big end first", "esi points at four bytes. Read them as one number with the first byte as its highest: 12 34 56 78 gives 0x12345678.", "lodsd\nbswap eax",
  [mem("esi", [0x12, 0x34, 0x56, 0x78]), mem("esi", [0, 0, 1, 0]), mem("esi", [0xFF, 0, 0, 1])], lambda r: int.from_bytes(bytes(r.mem), "big"), **B)
P("Two bytes at once", "esi points at some bytes. Leave the second × 256 + the first in eax.", "lodsw",
  [mem("esi", [0x34, 0x12, 0x56, 0x78]), mem("esi", [0xFF, 0, 1, 1]), mem("esi", [0, 0xFF, 0xFF, 0xFF])], lambda r: r.mem[0] + 256 * r.mem[1], **B)


def build():
    hand = json.loads((HERE / "handmade.json").read_text(encoding="utf-8"))["puzzles"]
    made = list(PUZZLES)
    random.Random(SEED).shuffle(made)
    puzzles = hand + made
    titles = Counter(p["title"] for p in puzzles)
    twice = [t for t, n in titles.items() if n > 1]
    if twice:
        raise SystemExit("two puzzles are called: " + ", ".join(twice))
    pars_path = HERE / "pars.json"
    pars = json.loads(pars_path.read_text(encoding="utf-8")) if pars_path.exists() else {}
    missing = 0
    for p in puzzles:
        par = pars.get(p["title"])
        if not par:
            missing += 1
            par = [1, 1]
        p["par"] = {"bytes": par[0], "cycles": par[1]}
    return puzzles, missing


NOTE = ("Opcode puzzles, one per day, in play order. WRITTEN BY data/opcode/generate.py: do not edit this file. The first puzzles come from handmade.json "
        "(the note there explains the format), the rest are defined in generate.py, and every par comes from pars.json. After a change run: "
        "python3 data/opcode/generate.py && python3 tools/build.py opcode && python3 tools/test.py opcode")


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--stats", action="store_true")
    args = ap.parse_args()
    puzzles, missing = build()
    if args.stats:
        by = Counter(p["par"]["bytes"] for p in puzzles)
        for size in sorted(by):
            print("%3d bytes  %s" % (size, "#" * by[size]))
        print(len(puzzles), "puzzles")
        return 0
    lines = ["{", '  "note": ' + json.dumps(NOTE) + ",", '  "puzzles": [']
    for i, p in enumerate(puzzles):
        lines.append("    " + json.dumps(p, ensure_ascii=False) + ("," if i < len(puzzles) - 1 else ""))
    lines += ["  ]", "}", ""]
    text = "\n".join(lines)
    out = HERE / "puzzles.json"
    if not out.exists() or out.read_text(encoding="utf-8") != text:
        out.write_text(text, encoding="utf-8")
    print("%d puzzles (%d by hand, %d generated)%s" % (
        len(puzzles), len(puzzles) - len(PUZZLES), len(PUZZLES), "; %d have no par in pars.json yet" % missing if missing else ""))
    return 0


if __name__ == "__main__":
    sys.exit(main())
