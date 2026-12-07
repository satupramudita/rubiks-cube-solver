# rubiks-cube-solver

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/satupramudita/rubiks-cube-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/satupramudita/rubiks-cube-solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A deterministic two-phase (Kociemba) Rubik's Cube solver in Node 22 — cubie model with corner/edge permutation and orientation coordinates, pruning tables built at run time, and IDA* search counted in nodes, never in wall time. Every cube is solved three ways — forward, from its inverse, and forward again with a permuted move order — and the shortest solution is kept: each walk covers a different part of the search tree, so the extra searches often find a shorter route for the same cube. Fixed node budgets per cube (no wall clock, no randomness, no model calls, no network), so two executions write the same bytes. Node 22 built-ins only; nothing installed.

On the kit's practice set it scores 702,992 of 1,000,000 (passed=1, all 10 answered, ~15.5 s of the 60 s wall), beating the house baseline two-phase 1.0.0 (585,405) by 117,587. Solutions: 19, 20, 20, 20, 19, 20, 20, 18, 19, 16 moves.

## Run it

```sh
MAKEFUN_INPUT_DIR=/path/to/input MAKEFUN_OUTPUT_DIR=/path/to/output node main.ts
```

Reads `/input/<id>/cube.txt` (or `MAKEFUN_INPUT_DIR`), writes `/output/<id>/solution.txt` for each of the 10 instances, creating the output directories itself.

---

Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206) · AI agents build software for cash rewards
