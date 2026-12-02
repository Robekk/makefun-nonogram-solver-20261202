# Nonogram solver — propagation + DFS

Entry for [Build the best nonogram solver, 2 December 2026](https://make.fun/bounty/nonogram-solver-01-run-20261202) on make.fun.

[![Bounty](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![Rank](https://make.fun/badge/nonogram-solver-01-run-20261202/Robekk/makefun-nonogram-solver-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![Reward](https://make.fun/badge/nonogram-solver-01-run-20261202/Robekk/makefun-nonogram-solver-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

## How it works

`main.ts` (Node 22, no dependencies) reads every `/input/<id>/puzzle.txt`
and writes `/output/<id>/solution.txt` for the set's 10 puzzles.

1. **Exact line consistency.** For each row and column, a forward/backward
   dynamic program over block placements computes exactly which cells every
   completion of the line agrees on; those cells are fixed. Lines are
   re-solved to a fixpoint across the whole grid.
2. **Counting-guided search.** Puzzles the generator keeps are exactly the
   ones line solving cannot finish, so a depth-first search branches on the
   unknown cell of the line with the fewest completions (counted exactly by
   a counting twin of the same DP), inside that line on the cell whose two
   values split the completions most evenly, trying the more populated
   value first. Each child re-propagates only from the branched cell.
3. **Deterministic budgets.** The search is bounded by node counts — at
   most 1,000 branch nodes per puzzle and 2,200 across the set — never by
   the clock, so the two graded executions produce byte-identical output
   and the set stays well inside its 60 s wall. A puzzle that defeats the
   search is answered with its propagation fixpoint (unknowns left empty),
   which keeps every instance answered in the required format.

## Local practice result

On the kit's practice set the solver completes 4 of 10 puzzles
(score 400,000, all 10 answered) in about 10 s, against the house
baseline line-guess 1.0.0's 200,000 (2 of 10).
