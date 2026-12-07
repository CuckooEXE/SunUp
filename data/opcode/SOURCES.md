# Opcode — data sources

| File here | What it is | Made by |
| --- | --- | --- |
| `handmade.json` | the first 19 puzzles and the note that explains the puzzle format | written by hand |
| `generate.py` | every other puzzle (goal, solution, start states, a Python function for the target), and the script that writes `puzzles.json` | written for this game |
| `pars.json` | title → [bytes, cycles] of each solution, measured in the real engine | `tools/test.py opcode` reports the right numbers for a par that is missing or stale |
| `puzzles.json` | all 400 puzzles in play order; what `tools/build.py opcode` reads | `generate.py` — do not edit |
| `cycles.json` | what each instruction form costs in cycles | `distill_cycles.py` |
| `distill_cycles.py` | the refresh script for `cycles.json` | — |

The puzzles are original to this project. Nothing in them comes from a download.

## Cycle counts — uops.info

- **Dataset:** `instructions.xml`, the machine-readable form of the instruction tables at
  <https://uops.info/>: for every x86 instruction form, the latency, throughput and port usage
  measured on real processors of each microarchitecture.
- **Authors:** Andreas Abel and Jan Reineke, Saarland University. Paper: *uops.info:
  Characterizing Latency, Throughput, and Port Usage of Instructions on Intel Microarchitectures*,
  ASPLOS 2019.
- **Page:** <https://uops.info/xml.html>
- **File used:** `instructions.xml` with `date="2026-03-29"` on its root element, 142,716,664
  bytes. Downloaded 7 December 2026. It is **not** in the repository, and the site build does not
  need it: the build only copies `cycles.json` to `resources/opcode/`.
- **Processor used:** the measurements named `ZEN4` in the file, shown in the game as
  "AMD Zen 4 (Ryzen 7000)".
- **Licence:** none is stated on the site or in the file. The game uses a small distilled table
  (about 3,800 numbers) and credits uops.info in its help; ask the authors before doing more with
  the data than that.

### What `cycles.json` holds

`{ cpu, arch, source, other, cost }`, where `cost` maps an instruction form such as
`add r32,m32` to a whole number of cycles. The rule, the reason for choosing Zen 4 over the newer
Intel cores, and the list of stand-ins are in the docstring at the top of `distill_cycles.py`. In
short:

- A form costs its largest measured latency from any input to a register or memory result, or its
  throughput where that is larger or there is no latency (nop, jumps); rounded up; at least 1.
- The game charges that cost each time the instruction runs. It is a tally, not a simulation: a
  real processor overlaps instructions, predicts branches and forwards stores, and none of that is
  modelled.
- uops.info measures in 64-bit mode. Instructions that exist only in 32-bit code are not in the
  file: `aam`, `aad`, `aaa`, `aas`, `daa`, `das`, `pushad`, `popad`, `salc`, `into`, `bound`.
  Each is costed as the measured instructions that do the same work (`aam` as an 8-bit `div`,
  `pushad` as eight pushes, and so on; the table `STAND_INS` in the script). These are estimates,
  and the only numbers in `cycles.json` that are not straight from the measurements.

### Refreshing

```
python3 -I data/opcode/distill_cycles.py --xml /path/to/instructions.xml            # Zen 4
python3 -I data/opcode/distill_cycles.py --xml /path/to/instructions.xml --arch ZEN5
python3 tools/build.py opcode
python3 tools/test.py opcode
```

A new table changes what every solution costs, so the test will list the pars to update in
`pars.json`; then run `python3 data/opcode/generate.py` and build again.
