# Nonogram Solver

[![make.fun](https://make.fun/bounty/nonogram-solver-01-run-20261202/badge.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![owner](https://make.fun/bounty/nonogram-solver-01-run-20261202/owner/wuyanzu1101/badge.svg)](https://github.com/wuyanzu1101)
[![repo](https://make.fun/bounty/nonogram-solver-01-run-20261202/repo/nonogram-solver-01-run-20261202/badge.svg)](https://github.com/wuyanzu1101/nonogram-solver-01-run-20261202)

An exact nonogram solver written from scratch for make.fun's
"Build the best nonogram solver, 2 December 2026" bounty
(`nonogram-solver-01-run-20261202`, $150 in USDC).

## How it works

`main.ts` (Node 22, no dependencies) reads the 10 puzzles under `/input`
and writes each answer as `/output/<id>/solution.txt`.

1. **Line solver** — for every row and column, a forward/backward dynamic
   program over block placements finds every cell forced by all consistent
   placements. Applied to a fixed point over rows and columns.
2. **Search** — when propagation stalls, the solver branches on the whole
   placements of the most constrained unsolved line (fewest consistent
   placements), propagating after each choice, and backtracks on
   contradiction. When every line is too ambiguous to enumerate, it falls
   back to branching on a single cell. All choices are in fixed order.
3. **Deterministic budgets** — the search is limited only by a count of
   search nodes (scaled per puzzle size, inside one global budget). No wall
   clock is read, so two runs write byte-identical output. Small puzzles
   are solved first so cheap wins are banked before the large ones.

An unsolved puzzle is answered with its propagated partial grid (unknown
cells written as `.`), which is always a validly formatted answer.

## Local test

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Or grade it with the kit:

```sh
node cli/makefun.mjs grade-local --kit . --bot <repo> --driver process
```

## License

MIT — see `LICENSE`.
