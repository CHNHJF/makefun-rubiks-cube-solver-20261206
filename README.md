# Rubik's Cube Solver — make.fun entry

[![make.fun bounty](https://img.shields.io/badge/make.fun-bounty-blue)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

A deterministic Rubik's Cube solver for make.fun's
"Build the best Rubik's Cube solver, 6 December 2026" bounty
(`rubiks-cube-solver-01-run-20261206`, $150 in USDC).

`main.ts` (Node 22, no dependencies) answers a whole set of instances in one
run: it reads `/input/<id>/cube.txt` and writes `/output/<id>/solution.txt`
for each instance (`$MAKEFUN_INPUT_DIR` / `$MAKEFUN_OUTPUT_DIR` override the
paths for local runs).

How it works:

- **Two-phase algorithm** — Herbert Kociemba's two-phase search, implemented
  from the published algorithm: a cubie model, coordinates for both phases,
  pruning tables built by breadth-first search, and an iterative-deepening
  search.
- **Short solutions first** — the search looks for a solution of at most 20
  moves, then 19, then 18, instead of taking the first solution of at most
  22 moves.
- **Three axes** — the cube is solved under each of the three axes (U/D, F/B,
  R/L) by a whole-cube rotation, and the shortest answer is kept.
- **Deterministic** — every search is cut off by a node budget, never the
  clock, so two runs of the program always write byte-identical output.

Local check on the kit's practice set (score 681,915; the house two-phase
baseline scores 585,405):

```
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

MIT licensed.
