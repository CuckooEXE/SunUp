#!/usr/bin/env python3
"""Distil the uops.info measurements into the small cost table Opcode charges cycles from.

This is a one-off / refresh step. The site build (tools/build.py) does NOT run it and does NOT
need the download: it only copies the file this script writes,

    data/opcode/cycles.json    { cpu, arch, source, other, cost: { "add r32,m32": 5, ... } }

Input (see SOURCES.md for where it comes from):

    --xml     instructions.xml from https://uops.info/xml.html (about 143 MB)
    --arch    the microarchitecture to take, by its name in that file (default ZEN4)

    python3 -I data/opcode/distill_cycles.py --xml /path/instructions.xml

What one instruction costs
--------------------------
uops.info measures, for every instruction form on every CPU it covers, the latency between each
input and each output and the throughput. The cost used here is

    the largest measured latency from any input to a register or memory result (how long until
    its slowest result is ready), or its throughput in cycles where that is larger or the form
    has no latency at all (nop, jumps), rounded up to whole cycles, and never less than 1.

Latency to the flags counts only for an instruction that writes nothing else (cmp, test, bt).
Latency through an index register (cycles_addr_index) is left out, so an address costs the same
with or without one. Values uops.info marks as upper bounds are used as they are.

Forms that differ only in things a player does not write (which encoding, 8- or 32-bit immediate)
share one entry and take the largest cost. A form tied to one register or to a bare address
(add eax, imm32; mov eax, moffs32) shares the entry of the general form and does not change it;
it sets the cost only where there is no general form (shl r32, cl).

Why Zen 4: of the recent cores in the file it gives the most even numbers. The newest Intel cores
(Alder Lake, Arrow Lake) forward a store to a later load of the same address in about no time,
which makes the measured cost of a write swing between 0 and 12 cycles from one form to the next
(mov [m], eax against mov [m], 5), and a table built from them reads as arbitrary.

Keys are what games/opcode/engine.js builds from a line of source: the mnemonic, a space, and the
operand kinds joined by commas. Kinds: r8 r8h (ah bh ch dh) r16 r32, m8 m16 m32 m64 m80 m128 ...,
i (a number), rel (a jump target), xmm ymm mm st seg. lea has `m` (plain address) and `ms` (an
index times 2, 4 or 8). "<mnemonic> *" is the usual cost of that mnemonic, for a line whose
operands the engine cannot classify. `other` is charged when the mnemonic is not in the table.

uops.info measures in 64-bit mode, so:
  - push, pop, call, jmp and the like exist only with 64-bit operands there; they are entered here
    with 32-bit ones, which is what the same bytes mean in 32-bit code.
  - instructions that exist only in 32-bit code (aam, aad, aaa, daa, pushad, ...) are not measured
    at all. STAND_INS below costs each one as the measured instructions that do the same work.
    They are estimates and the only numbers in the table that are not straight from the data.
  - a repeated string instruction (rep stosb) is charged by the engine once per repeat at the
    plain instruction's cost; the measured rep forms depend on the count and are not used.

Standard library only (Python 3.9+). The download is treated as data: nothing in it is executed.
"""
import argparse
import json
import math
import re
import sys
import xml.etree.ElementTree as ET
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent

CPU_NAMES = {            # how the game names the microarchitecture
    "ZEN4": "AMD Zen 4 (Ryzen 7000)",
    "ZEN5": "AMD Zen 5 (Ryzen 9000)",
    "ARL-P": "Intel Arrow Lake (P-core)",
    "ADL-P": "Intel Alder Lake (P-core)",
    "SKL": "Intel Skylake",
}
SKIP_EXTENSIONS = {"AVX512EVEX", "APXEVEX", "AVX512VEX", "AMX_TILE", "MPX", "LONGMODE"}
LATENCY = ("cycles", "max_cycles", "cycles_addr", "cycles_mem")
OTHER = 1

GPR8 = {"AL", "CL", "DL", "BL", "SPL", "BPL", "SIL", "DIL"}
GPR8H = {"AH", "CH", "DH", "BH"}
GPR16 = {"AX", "CX", "DX", "BX", "SP", "BP", "SI", "DI"}
GPR32 = {"EAX", "ECX", "EDX", "EBX", "ESP", "EBP", "ESI", "EDI"}
GPR64 = {"RAX", "RCX", "RDX", "RBX", "RSP", "RBP", "RSI", "RDI"}
SEG = {"ES", "CS", "SS", "DS", "FS", "GS"}

# 64-bit names for instructions that are spelled differently in 32-bit code.
RENAME = {"pushfq": "pushfd", "popfq": "popfd", "jrcxz": "jecxz"}
# Mnemonics whose memory operand is 64 bits wide only because the measurement ran in 64-bit mode.
STACK_WIDE = {"push", "pop", "call", "jmp"}

# 32-bit-only instructions, each costed as the sum of measured instructions doing the same work.
STAND_INS = {
    "aam i": ["div r8"],                                  # al / imm8
    "aam": ["div r8"],
    "aad i": ["imul r8", "add r8,r8"],                    # ah * imm8 + al
    "aad": ["imul r8", "add r8,r8"],
    "aaa": ["cmp r8,i", "add r16,i", "and r8,i"],
    "aas": ["cmp r8,i", "sub r16,i", "and r8,i"],
    "daa": ["cmp r8,i", "add r8,i", "cmp r8,i", "add r8,i"],
    "das": ["cmp r8,i", "sub r8,i", "cmp r8,i", "sub r8,i"],
    "pushad": ["push r32"] * 8,
    "popad": ["pop r32"] * 8,
    "salc": ["sbb r8,r8"],                                # al = carry ? 0xFF : 0
    "into": ["jo rel"],
    "bound r32,m64": ["cmp r32,m32", "cmp r32,m32"],
    "pop seg": ["pop r32"],                               # push fs is measured, pop fs is not
}


def reg_kind(names, width):
    first = names.split(",")[0].strip().upper() if names else ""
    if first in GPR8:
        return "r8"
    if first in GPR8H:
        return "r8h"
    if first in GPR16:
        return "r16"
    if first in GPR32:
        return "r32"
    if first in GPR64:
        return "r64"
    if first in SEG:
        return "seg"
    if first.startswith("XMM"):
        return "xmm"
    if first.startswith("YMM"):
        return "ymm"
    if first.startswith("MM"):
        return "mm"
    if first.startswith("ST"):
        return "st"
    return None


def key_of(el):
    """The table key for one <instruction>, or None if the game can never ask for it."""
    asm = re.sub(r"\{[a-z0-9]+\}\s*", "", el.get("asm") or "").strip().lower()
    if not asm or asm.startswith(("rex64", "rep ", "repe ", "repne ")):
        return None
    asm = RENAME.get(asm, asm)
    kinds = []
    for op in el.findall("operand"):
        if op.get("suppressed") == "1":
            continue
        kind = op.get("type")
        if kind == "reg":
            k = reg_kind(op.text, op.get("width"))
            if k is None:
                return None
            kinds.append(k)
        elif kind == "mem":
            kinds.append("m" + (op.get("width") or ""))
        elif kind == "agen":
            name = (el.get("string") or "").split(" ")[0]
            kinds.append("ms" if "_IS" in name else "m")
        elif kind == "imm":
            kinds.append("i")
        elif kind == "relbr":
            kinds.append("rel")
        else:
            return None
    return asm + (" " + ",".join(kinds) if kinds else "")


def is_special(el):
    """True for a form tied to one fixed register or to a bare address (the accumulator forms)."""
    if "Moffs" in (el.get("string") or ""):
        return True
    return any(op.get("type") == "reg" and op.get("suppressed") != "1" and "," not in (op.text or "")
               for op in el.findall("operand"))


def cost_of(el, measurement):
    flags = {op.get("idx") for op in el.findall("operand") if op.get("type") == "flags"}
    pairs = measurement.findall("latency")
    results = [l for l in pairs if l.get("target_op") not in flags]
    lat = [float(l.get(k)) for l in (results or pairs) for k in LATENCY if l.get(k)]
    tp = [float(measurement.get(k)) for k in ("TP_unrolled", "TP_loop") if measurement.get(k)]
    worst = max(lat + [min(tp) if tp else 0.0])
    return max(1, math.ceil(worst - 1e-9))


def narrowed(key):
    """A key measured with 64-bit operands, as the same instruction reads in 32-bit code."""
    name, _, ops = key.partition(" ")
    kinds = ops.split(",") if ops else []
    if "r64" not in kinds and not (name in STACK_WIDE and "m64" in kinds):
        return None
    return name + " " + ",".join("r32" if k == "r64" else "m32" if k == "m64" and name in STACK_WIDE else k for k in kinds)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--xml", required=True)
    ap.add_argument("--arch", default="ZEN4")
    args = ap.parse_args()
    if args.arch not in CPU_NAMES:
        raise SystemExit("add a display name for %s to CPU_NAMES first" % args.arch)

    cost, wide, date, seen = {}, {}, "", 0
    general = set()          # keys whose cost comes from a general form
    for event, el in ET.iterparse(args.xml, events=("start", "end")):
        if event == "start":
            if el.tag == "root":
                date = el.get("date") or ""
            continue
        if el.tag != "instruction":
            continue
        if el.get("extension") not in SKIP_EXTENSIONS:
            m = None
            for a in el.findall("architecture"):
                if a.get("name") == args.arch:
                    m = a.find("measurement")
            key = key_of(el) if m is not None else None
            if key:
                seen += 1
                c = cost_of(el, m)
                alt = narrowed(key)
                if alt:
                    wide[alt] = max(wide.get(alt, 0), c)
                elif "r64" in key:
                    pass
                elif not is_special(el):
                    cost[key] = max(cost[key], c) if key in general else c
                    general.add(key)
                elif key not in general:
                    cost[key] = max(cost.get(key, 0), c)
        el.clear()
    if not cost:
        raise SystemExit("no measurements for %s in %s" % (args.arch, args.xml))
    for key, c in wide.items():
        cost.setdefault(key, c)

    for key, parts in STAND_INS.items():
        missing = [p for p in parts if p not in cost]
        if missing:
            raise SystemExit("stand-in for %r needs %s, which the data does not have" % (key, missing))
        if key in cost:
            raise SystemExit("%r is measured after all: take it out of STAND_INS" % key)
        cost[key] = sum(cost[p] for p in parts)

    # "<mnemonic> *": the most common cost among the mnemonic's forms (the smaller one on a tie).
    by_name = {}
    for key, c in cost.items():
        by_name.setdefault(key.partition(" ")[0] if not key.startswith("lock ") else " ".join(key.split(" ")[:2]), []).append(c)
    for name, values in by_name.items():
        top = Counter(values).most_common()
        cost[name + " *"] = min(v for v, n in top if n == top[0][1])

    out = {
        "cpu": CPU_NAMES[args.arch],
        "arch": args.arch,
        "source": "uops.info instructions.xml dated " + date,
        "other": OTHER,
        "cost": dict(sorted(cost.items())),
    }
    path = HERE / "cycles.json"
    path.write_text(json.dumps(out, indent=0, ensure_ascii=False) + "\n", encoding="utf-8")
    print("%s: %d measured forms -> %d entries (%d stand-ins, %d mnemonics) in %s" % (
        args.arch, seen, len(cost), len(STAND_INS), len(by_name), path))


if __name__ == "__main__":
    sys.exit(main())
