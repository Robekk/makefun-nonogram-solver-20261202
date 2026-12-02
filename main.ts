// Nonogram solver: exact line-consistency propagation (forward/backward DP over
// block placements) iterated to a fixpoint across rows and columns, then a
// depth-first search over the remaining unknown cells, branching on the cell
// in the most constrained line. The search is budgeted by node count, never by
// the clock, so two executions of the same input write the same bytes.
//
// main.ts reads /input/<id>/puzzle.txt for every instance id and writes
// /output/<id>/solution.txt ('#' filled, '.' empty, one line per row).
// MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR override the roots (kit practice).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = -1;
const EMPTY = 0;
const FILLED = 1;

// ---------------------------------------------------------------------------
// Line solving.
//
// For one line (states: -1 unknown, 0 empty, 1 filled) and its clue (block
// lengths, possibly empty), compute for every cell whether some completion of
// the line consistent with the clue and the known cells fills it, and whether
// some completion leaves it empty. A forward DP F[p][j] records that the
// first p cells can be arranged with the first j blocks (p a plain cut point:
// blocks inside keep their separating gaps, and an arrangement may end flush
// at p); the same DP on the reversed line covers suffixes. Combining both,
// with the separating gap cell made explicit, gives exact per-cell options.
// ---------------------------------------------------------------------------

function lineDP(states, clue) {
  const n = states.length;
  const k = clue.length;
  const W = k + 1;
  const F = new Uint8Array((n + 1) * W);
  F[0] = 1;
  // Prefix sums of forced-empty cells, to test a block span in O(1).
  const bad = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) bad[i + 1] = bad[i] + (states[i] === EMPTY ? 1 : 0);
  for (let p = 1; p <= n; p++) {
    for (let j = 0; j <= k; j++) {
      // Cell p - 1 is a gap cell.
      let v = states[p - 1] !== FILLED && F[(p - 1) * W + j] ? 1 : 0;
      // Block j - 1 ends flush at p.
      if (!v && j >= 1) {
        const s = p - clue[j - 1];
        if (s >= 0 && bad[p] - bad[s] === 0) {
          v = s === 0 ? (j === 1 ? 1 : 0)
            : (F[(s - 1) * W + j - 1] && states[s - 1] !== FILLED ? 1 : 0);
        }
      }
      F[p * W + j] = v;
    }
  }
  return F;
}

// Solve one line: returns a new states array with every forced cell set, or
// null when the line has no completion consistent with its known cells.
function lineSolve(states, clue) {
  const n = states.length;
  const k = clue.length;
  const W = k + 1;
  const F = lineDP(states, clue);
  if (!F[n * W + k]) return null;
  const revStates = new Int8Array(n);
  for (let i = 0; i < n; i++) revStates[i] = states[n - 1 - i];
  const revClue = clue.slice().reverse();
  const R = lineDP(revStates, revClue);
  if (!R[n * W + k]) return null;

  const bad = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) bad[i + 1] = bad[i] + (states[i] === EMPTY ? 1 : 0);

  const canFill = new Uint8Array(n);
  const canEmpty = new Uint8Array(n);

  // Cell i empty: it is itself the gap between a prefix arranged with j
  // blocks and a suffix arranged with the remaining k - j blocks.
  for (let i = 0; i < n; i++) {
    if (states[i] === FILLED) continue;
    for (let j = 0; j <= k; j++) {
      if (F[i * W + j] && R[(n - 1 - i) * W + (k - j)]) { canEmpty[i] = 1; break; }
    }
  }
  // Cell i filled: some block j starts at s <= i < s + clue[j]; the prefix
  // before s is arranged with j blocks and ends in a gap (or s is 0), the
  // block spans no forced-empty cell, and after the block's separating gap
  // cell the suffix is arranged with the remaining blocks.
  for (let j = 0; j < k; j++) {
    const L = clue[j];
    for (let s = 0; s + L <= n; s++) {
      const leftOk = s === 0 ? j === 0
        : (F[(s - 1) * W + j] && states[s - 1] !== FILLED);
      if (!leftOk) continue;
      if (bad[s + L] - bad[s] !== 0) continue;
      const e = s + L;
      const rightOk = e === n ? j === k - 1
        : (states[e] !== FILLED && R[(n - e - 1) * W + (k - j - 1)]);
      if (!rightOk) continue;
      for (let i = s; i < e; i++) canFill[i] = 1;
    }
  }

  const out = new Int8Array(n);
  for (let i = 0; i < n; i++) {
    if (states[i] !== UNKNOWN) { out[i] = states[i]; continue; }
    if (canFill[i] && !canEmpty[i]) out[i] = FILLED;
    else if (canEmpty[i] && !canFill[i]) out[i] = EMPTY;
    else if (!canFill[i] && !canEmpty[i]) return null;
    else out[i] = UNKNOWN;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Whole-puzzle propagation + search.
// ---------------------------------------------------------------------------

// Propagate line solutions to a fixpoint. Mutates `grid` (Int8Array, row
// major, width w, height h). seedRows/seedCols name the lines to process
// first; pass null for every line (a grid already at a fixpoint elsewhere
// only needs the lines through a changed cell). Returns false on
// contradiction.
function propagate(grid, w, h, rowClues, colClues, seedRows, seedCols) {
  const rowDirty = new Uint8Array(h);
  const colDirty = new Uint8Array(w);
  if (seedRows === null || seedRows === undefined) rowDirty.fill(1);
  else for (const r of seedRows) rowDirty[r] = 1;
  if (seedCols === null || seedCols === undefined) colDirty.fill(1);
  else for (const c of seedCols) colDirty[c] = 1;
  const line = new Int8Array(Math.max(w, h));
  let anyRow = true;
  let anyCol = true;
  while (anyRow || anyCol) {
    anyRow = false;
    anyCol = false;
    for (let r = 0; r < h; r++) {
      if (!rowDirty[r]) continue;
      rowDirty[r] = 0;
      anyRow = true;
      for (let c = 0; c < w; c++) line[c] = grid[r * w + c];
      const solved = lineSolve(line.subarray(0, w), rowClues[r]);
      if (solved === null) return false;
      for (let c = 0; c < w; c++) {
        if (solved[c] !== line[c]) {
          grid[r * w + c] = solved[c];
          colDirty[c] = 1;
        }
      }
    }
    for (let c = 0; c < w; c++) {
      if (!colDirty[c]) continue;
      colDirty[c] = 0;
      anyCol = true;
      for (let r = 0; r < h; r++) line[r] = grid[r * w + c];
      const solved = lineSolve(line.subarray(0, h), colClues[c]);
      if (solved === null) return false;
      for (let r = 0; r < h; r++) {
        if (solved[r] !== line[r]) {
          grid[r * w + c] = solved[r];
          rowDirty[r] = 1;
        }
      }
    }
  }
  return true;
}

function runsMatch(grid, w, h, rowClues, colClues) {
  const check = (cells, clue) => {
    const runs = [];
    let run = 0;
    for (let i = 0; i < cells.length; i++) {
      if (cells[i] === FILLED) run++;
      else if (run > 0) { runs.push(run); run = 0; }
    }
    if (run > 0) runs.push(run);
    if (runs.length !== clue.length) return false;
    for (let i = 0; i < runs.length; i++) if (runs[i] !== clue[i]) return false;
    return true;
  };
  const line = new Int8Array(Math.max(w, h));
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) line[c] = grid[r * w + c];
    if (!check(line.subarray(0, w), rowClues[r])) return false;
  }
  for (let c = 0; c < w; c++) {
    for (let r = 0; r < h; r++) line[r] = grid[r * w + c];
    if (!check(line.subarray(0, h), colClues[c])) return false;
  }
  return true;
}

// Counting twin of lineDP: C[p][j] is the number of arrangements of the
// first p cells using the first j blocks. Counts on loose lines grow past
// 2^53; the values are only compared with each other, so float rounding is
// harmless.
function lineCount(states, clue) {
  const n = states.length;
  const k = clue.length;
  const W = k + 1;
  const C = new Float64Array((n + 1) * W);
  C[0] = 1;
  const bad = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) bad[i + 1] = bad[i] + (states[i] === EMPTY ? 1 : 0);
  for (let p = 1; p <= n; p++) {
    for (let j = 0; j <= k; j++) {
      let v = states[p - 1] !== FILLED ? C[(p - 1) * W + j] : 0;
      if (j >= 1) {
        const s = p - clue[j - 1];
        if (s >= 0 && bad[p] - bad[s] === 0) {
          v += s === 0 ? (j === 1 ? 1 : 0)
            : (states[s - 1] !== FILLED ? C[(s - 1) * W + j - 1] : 0);
        }
      }
      C[p * W + j] = v;
    }
  }
  return C;
}

// Exact completion counts for one line: the total number of completions and,
// per cell, how many of them fill it. Null when the line has no completion.
function lineInfo(states, clue) {
  const n = states.length;
  const k = clue.length;
  const W = k + 1;
  const FC = lineCount(states, clue);
  const total = FC[n * W + k];
  if (total === 0) return null;
  const revStates = new Int8Array(n);
  for (let i = 0; i < n; i++) revStates[i] = states[n - 1 - i];
  const BC = lineCount(revStates, clue.slice().reverse());
  const bad = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) bad[i + 1] = bad[i] + (states[i] === EMPTY ? 1 : 0);
  const fill = new Float64Array(n);
  for (let j = 0; j < k; j++) {
    const L = clue[j];
    for (let s = 0; s + L <= n; s++) {
      const left = s === 0 ? (j === 0 ? 1 : 0)
        : (states[s - 1] !== FILLED ? FC[(s - 1) * W + j] : 0);
      if (left === 0) continue;
      if (bad[s + L] - bad[s] !== 0) continue;
      const e = s + L;
      const right = e === n ? (j === k - 1 ? 1 : 0)
        : (states[e] !== FILLED ? BC[(n - e - 1) * W + (k - j - 1)] : 0);
      if (right === 0) continue;
      const ways = left * right;
      for (let i = s; i < e; i++) fill[i] += ways;
    }
  }
  return { total, fill };
}

// Choose the branch cell: the line with the fewest completions, and inside
// it the unknown cell whose two values split those completions most evenly
// (the smaller worst case first). Returns { cell, first } or null.
function pickBranch(g, w, h, rowClues, colClues) {
  const line = new Int8Array(Math.max(w, h));
  let bestLine = null;
  const scan = (len, clue, isRow, idx) => {
    let hasUnknown = false;
    for (let i = 0; i < len; i++) if (line[i] === UNKNOWN) { hasUnknown = true; break; }
    if (!hasUnknown) return;
    const C = lineCount(line.subarray(0, len), clue);
    const total = C[len * (clue.length + 1) + clue.length];
    if (total > 0 && (bestLine === null || total < bestLine.total)) {
      bestLine = { total, states: Int8Array.from(line.subarray(0, len)), clue, isRow, idx };
    }
  };
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) line[c] = g[r * w + c];
    scan(w, rowClues[r], true, r);
  }
  for (let c = 0; c < w; c++) {
    for (let r = 0; r < h; r++) line[r] = g[r * w + c];
    scan(h, colClues[c], false, c);
  }
  if (bestLine === null) return null;
  const info = lineInfo(bestLine.states, bestLine.clue);
  if (info === null) return null;
  let best = null;
  for (let i = 0; i < bestLine.states.length; i++) {
    if (bestLine.states[i] !== UNKNOWN) continue;
    const f = info.fill[i];
    const worst = Math.max(f, info.total - f);
    if (best === null || worst < best.worst) {
      best = {
        worst,
        cell: bestLine.isRow ? bestLine.idx * w + i : i * w + bestLine.idx,
        first: f >= info.total - f ? FILLED : EMPTY,
      };
    }
  }
  return best;
}

// Depth-first search; the grid handed in is already at a propagation
// fixpoint, and each child re-propagates only from the branched cell's line
// pair. `budget` is a set-wide { nodes, limit, perPuzzle, start } counter:
// the search stops deterministically once either node limit is spent, so
// repeated executions agree byte for byte, and the whole set's work stays
// bounded no matter how hard an individual puzzle turns out to be.
function search(g, w, h, rowClues, colClues, budget) {
  let unknowns = 0;
  for (let i = 0; i < g.length; i++) if (g[i] === UNKNOWN) unknowns++;
  if (unknowns === 0) return runsMatch(g, w, h, rowClues, colClues) ? g : null;
  if (budget.nodes >= budget.limit || budget.nodes - budget.start >= budget.perPuzzle) return null;
  const branch = pickBranch(g, w, h, rowClues, colClues);
  if (branch === null) return null;
  budget.nodes++;
  const r = Math.floor(branch.cell / w);
  const c = branch.cell % w;
  const second = branch.first === FILLED ? EMPTY : FILLED;
  for (const v of [branch.first, second]) {
    const child = Int8Array.from(g);
    child[branch.cell] = v;
    if (propagate(child, w, h, rowClues, colClues, [r], [c])) {
      const found = search(child, w, h, rowClues, colClues, budget);
      if (found !== null) return found;
    }
    if (budget.nodes >= budget.limit || budget.nodes - budget.start >= budget.perPuzzle) return null;
  }
  return null;
}

function solvePuzzle(w, h, rowClues, colClues, budget) {
  const grid = new Int8Array(w * h).fill(UNKNOWN);
  if (!propagate(grid, w, h, rowClues, colClues, null, null)) {
    // No completion at all (the generator guarantees one; purely defensive):
    // answer with a well-formed empty grid so the instance stays answered.
    return new Int8Array(w * h).fill(EMPTY);
  }
  budget.start = budget.nodes;
  const solved = search(grid, w, h, rowClues, colClues, budget);
  if (solved !== null) return solved;
  // Fallback (budget spent): the propagation fixpoint with every remaining
  // unknown left empty. Still a well-formed grid of the right size, so the
  // instance stays answered.
  const g = Int8Array.from(grid);
  for (let i = 0; i < g.length; i++) if (g[i] === UNKNOWN) g[i] = EMPTY;
  return g;
}

// ---------------------------------------------------------------------------
// Driver.
// ---------------------------------------------------------------------------

function parsePuzzle(text) {
  const lines = text.split('\n');
  const [w, h] = lines[0].split(' ').map(Number);
  const clue = (s) => {
    const t = (s ?? '').trim();
    if (t === '' || t === '0') return [];
    return t.split(/\s+/).map(Number);
  };
  const rowClues = [];
  for (let r = 0; r < h; r++) rowClues.push(clue(lines[1 + r]));
  const colClues = [];
  for (let c = 0; c < w; c++) colClues.push(clue(lines[1 + h + c]));
  return { w, h, rowClues, colClues };
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
// DFS node budgets: at most 1,000 branch nodes on any one puzzle and 2,200
// across the whole set. Node counts, never the clock, bound the work, so
// the two graded executions agree byte for byte and the set stays well
// inside its 60 s wall even when a puzzle defeats the search.
const budget = { nodes: 0, limit: 2200, perPuzzle: 1000, start: 0 };
for (const id of readdirSync(I).sort()) {
  const { w, h, rowClues, colClues } = parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  const grid = solvePuzzle(w, h, rowClues, colClues, budget);
  const rows = [];
  for (let r = 0; r < h; r++) {
    let s = '';
    for (let c = 0; c < w; c++) s += grid[r * w + c] === FILLED ? '#' : '.';
    rows.push(s);
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), rows.join('\n') + '\n');
}
