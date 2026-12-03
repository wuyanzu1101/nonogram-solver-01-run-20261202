// Nonogram solver: exact line propagation (forward/backward placement DP)
// plus deterministic depth-first search branching on whole line placements.
// Written from scratch for the make.fun nonogram-solver-01 bounty.
// No wall clock is read anywhere: every limit is a count of search nodes,
// so two runs on the same input write byte-identical output.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// ---------------------------------------------------------------------------
// Puzzle parsing
// ---------------------------------------------------------------------------

function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  const rows = [];
  const cols = [];
  for (let y = 0; y < height; y++) rows.push(clue(lines[1 + y]));
  for (let x = 0; x < width; x++) cols.push(clue(lines[1 + height + x]));
  return { width, height, rows, cols };
}

// ---------------------------------------------------------------------------
// Line solving: forward/backward DP over block placements.
// A line is an array of UNKNOWN/FILLED/EMPTY of length L with a clue.
// solveLine returns false on contradiction; otherwise it writes into `out`
// every cell forced by all consistent placements and leaves the rest as-is.
// ---------------------------------------------------------------------------

// Scratch buffers, reused across calls (single-threaded, sequential use).
let scratchF = new Uint8Array(0);
let scratchB = new Uint8Array(0);
let scratchCnt = new Float64Array(0);
let scratchEmptyPref = new Int32Array(0);
let scratchFilledPref = new Int32Array(0);
let scratchCanEmpty = new Uint8Array(0);
let scratchFillCount = new Int32Array(0);

function ensureScratch(k, L) {
  const need = (k + 1) * (L + 1);
  if (scratchF.length < need) {
    scratchF = new Uint8Array(need * 2);
    scratchB = new Uint8Array(need * 2);
    scratchCnt = new Float64Array(need * 2);
  }
  if (scratchEmptyPref.length < L + 1) {
    scratchEmptyPref = new Int32Array((L + 1) * 2);
    scratchFilledPref = new Int32Array((L + 1) * 2);
    scratchCanEmpty = new Uint8Array(L * 2);
    scratchFillCount = new Int32Array((L + 1) * 2);
  }
}

// prefix counts of known EMPTY / known FILLED cells, length L+1.
function prefixCounts(line, L, emptyPref, filledPref) {
  emptyPref[0] = 0;
  filledPref[0] = 0;
  for (let i = 0; i < L; i++) {
    emptyPref[i + 1] = emptyPref[i] + (line[i] === EMPTY ? 1 : 0);
    filledPref[i + 1] = filledPref[i] + (line[i] === FILLED ? 1 : 0);
  }
}

function solveLine(line, clue, out) {
  const L = line.length;
  const k = clue.length;
  ensureScratch(k, L);
  const W = L + 1;
  const emptyPref = scratchEmptyPref;
  const filledPref = scratchFilledPref;
  prefixCounts(line, L, emptyPref, filledPref);
  const noEmpty = (a, b) => emptyPref[b] - emptyPref[a] === 0;
  const noFilled = (a, b) => filledPref[b] - filledPref[a] === 0;
  const F = scratchF;
  const B = scratchB;

  // F[j*W + i]: blocks 0..j-1 can be placed inside cells [0, i).
  for (let i = 0; i <= L; i++) F[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W;
    const prev = (j - 1) * W;
    F[base] = 0; // j blocks cannot fit in zero cells (scratch reuse: must set)
    for (let i = 1; i <= L; i++) {
      let ok = 0;
      // cell i-1 left empty (only if it is not forced filled)
      if (F[base + i - 1] === 1 && line[i - 1] !== FILLED) ok = 1;
      // block j-1 ends at i
      const s = i - len;
      if (!ok && s >= 0 && noEmpty(s, i)) {
        if (j === 1) {
          if (F[s] === 1) ok = 1;
        } else if (s >= 1 && line[s - 1] !== FILLED && F[prev + s - 1] === 1) {
          ok = 1;
        }
      }
      F[base + i] = ok;
    }
  }
  if (F[k * W + L] !== 1) return false;

  // B[j*W + i]: blocks j..k-1 can be placed inside cells [i, L).
  for (let i = 0; i <= L; i++) B[k * W + i] = noFilled(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * W;
    const next = (j + 1) * W;
    B[base + L] = 0; // blocks j..k-1 cannot fit in zero cells (scratch reuse)
    for (let i = L - 1; i >= 0; i--) {
      let ok = 0;
      // cell i left empty
      if (line[i] !== FILLED && B[base + i + 1] === 1) ok = 1;
      // block j starts at i
      const e = i + len;
      if (!ok && e <= L && noEmpty(i, e)) {
        if (j === k - 1) {
          if (B[k * W + e] === 1) ok = 1;
        } else if (e < L && line[e] !== FILLED && B[next + e + 1] === 1) {
          ok = 1;
        }
      }
      B[base + i] = ok;
    }
  }

  // For each cell: can it be empty in some placement? can it be filled?
  // canEmpty[c]: some split j with F[j][c] and B[j][c+1], cell not forced filled.
  // canFill[c]: some block j placed at start s covering c, with valid sides.
  const canEmpty = scratchCanEmpty;
  canEmpty.fill(0, 0, L);
  for (let c = 0; c < L; c++) {
    if (line[c] === FILLED) continue;
    for (let j = 0; j <= k; j++) {
      if (F[j * W + c] === 1 && B[j * W + c + 1] === 1) {
        canEmpty[c] = 1;
        break;
      }
    }
  }
  const fillCount = scratchFillCount;
  fillCount.fill(0, 0, L + 1);
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      const leftOk =
        j === 0 ? F[s] === 1 : s >= 1 && line[s - 1] !== FILLED && F[j * W + s - 1] === 1;
      if (!leftOk) continue;
      const e = s + len;
      const rightOk =
        j === k - 1
          ? B[k * W + e] === 1
          : e < L && line[e] !== FILLED && B[(j + 1) * W + e + 1] === 1;
      if (!rightOk) continue;
      fillCount[s]++;
      fillCount[e]--;
    }
  }
  let running = 0;
  for (let c = 0; c < L; c++) {
    running += fillCount[c];
    const mayFill = running > 0;
    const mayEmpty = canEmpty[c] === 1;
    if (line[c] === FILLED) {
      out[c] = FILLED;
      continue;
    }
    if (!mayFill && !mayEmpty) return false;
    out[c] = mayFill && !mayEmpty ? FILLED : !mayFill && mayEmpty ? EMPTY : UNKNOWN;
  }
  return true;
}

// Count consistent placements of a line, capped at cap+1 (exact up to cap).
function countPlacements(line, clue, cap) {
  const L = line.length;
  const k = clue.length;
  ensureScratch(k, L);
  const W = L + 1;
  const emptyPref = scratchEmptyPref;
  const filledPref = scratchFilledPref;
  prefixCounts(line, L, emptyPref, filledPref);
  const noEmpty = (a, b) => emptyPref[b] - emptyPref[a] === 0;
  const noFilled = (a, b) => filledPref[b] - filledPref[a] === 0;
  const C = scratchCnt;
  const LIM = cap + 1;
  for (let i = 0; i <= L; i++) C[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W;
    const prev = (j - 1) * W;
    C[base] = 0; // j blocks cannot fit in zero cells (scratch reuse: must set)
    for (let i = 1; i <= L; i++) {
      let v = 0;
      if (C[base + i - 1] > 0 && line[i - 1] !== FILLED) v = C[base + i - 1];
      const s = i - len;
      if (s >= 0 && noEmpty(s, i)) {
        let add = 0;
        if (j === 1) add = C[s];
        else if (s >= 1 && line[s - 1] !== FILLED) add = C[prev + s - 1];
        v += add;
        if (v > LIM) v = LIM;
      }
      C[base + i] = v;
    }
  }
  return Math.min(C[k * W + L], LIM);
}

// Enumerate consistent placements of a line (leftmost first, deterministic),
// at most `cap` of them. Each placement is a Uint8Array mask (1 = filled).
function enumPlacements(line, clue, cap) {
  const L = line.length;
  const k = clue.length;
  const out = [];
  const mask = new Uint8Array(L);
  const rec = (j, pos) => {
    if (out.length >= cap) return;
    if (j === k) {
      // remaining cells must hold no forced filled cell
      for (let i = pos; i < L; i++) if (line[i] === FILLED) return;
      out.push(mask.slice());
      return;
    }
    const len = clue[j];
    // earliest start: after previous block + separator; latest start: leave
    // room for the remaining blocks (each needs its length + 1 separator).
    let minStart = pos;
    let maxStart = L - len;
    for (let t = j + 1; t < k; t++) maxStart -= clue[t] + 1;
    for (let s = minStart; s <= maxStart; s++) {
      if (out.length >= cap) return;
      // cells [pos, s) must hold no forced filled cell
      let ok = true;
      for (let i = pos; i < s; i++) if (line[i] === FILLED) { ok = false; break; }
      if (!ok) break; // any later start only extends the filled-cell gap
      if (s > pos && line[s - 1] === FILLED) continue; // separator cell may not be filled
      for (let i = s; i < s + len; i++) if (line[i] === EMPTY) { ok = false; break; }
      if (!ok) continue;
      // The cell right after a block must be empty: a separator before the
      // next block, or trailing empties after the last block.
      if (s + len < L && line[s + len] === FILLED) continue;
      for (let i = s; i < s + len; i++) mask[i] = 1;
      rec(j + 1, s + len + 1);
      for (let i = s; i < s + len; i++) mask[i] = 0;
      if (line[s] === FILLED) break; // a forced filled cell must be covered
    }
  };
  rec(0, 0);
  return out;
}

// ---------------------------------------------------------------------------
// Propagation to a fixed point over rows then columns, dirty-line driven.
// Returns 'solved' | 'stuck' | 'contradiction'. Counts line solves in work.
// ---------------------------------------------------------------------------

function propagate(puzzle, grid, state) {
  const { width: W, height: H, rows, cols } = puzzle;
  const rowDirty = state.rowDirty;
  const colDirty = state.colDirty;
  const rowBuf = state.rowBuf;
  const rowOut = state.rowOut;
  const colBuf = state.colBuf;
  const colOut = state.colOut;
  for (;;) {
    let moved = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) {
        rowBuf[x] = grid[y * W + x];
        if (rowBuf[x] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      state.work++;
      if (!solveLine(rowBuf, rows[y], rowOut)) return 'contradiction';
      for (let x = 0; x < W; x++) {
        if (rowOut[x] !== rowBuf[x]) {
          grid[y * W + x] = rowOut[x];
          colDirty[x] = 1;
          moved = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) {
        colBuf[y] = grid[y * W + x];
        if (colBuf[y] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      state.work++;
      if (!solveLine(colBuf, cols[x], colOut)) return 'contradiction';
      for (let y = 0; y < H; y++) {
        if (colOut[y] !== colBuf[y]) {
          grid[y * W + x] = colOut[y];
          rowDirty[y] = 1;
          moved = true;
        }
      }
    }
    if (!moved) break;
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
  return verify(puzzle, grid) ? 'solved' : 'contradiction';
}

function verify(puzzle, grid) {
  const { width: W, height: H, rows, cols } = puzzle;
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  for (let y = 0; y < H; y++) {
    if (!same(lineClue(grid, y * W, W), rows[y])) return false;
  }
  for (let x = 0; x < W; x++) {
    const col = [];
    for (let y = 0; y < H; y++) col.push(grid[y * W + x]);
    if (!same(lineClue(col, 0, H), cols[x])) return false;
  }
  return true;
}

function lineClue(cells, start, len) {
  const out = [];
  let run = 0;
  for (let i = 0; i < len; i++) {
    if (cells[start + i] === FILLED) run++;
    else if (run > 0) {
      out.push(run);
      run = 0;
    }
  }
  if (run > 0) out.push(run);
  return out;
}

function freshState(puzzle, dirtyRows, dirtyCols) {
  const { width: W, height: H } = puzzle;
  return {
    work: 0,
    // Copy the caller's dirty flags: propagate consumes them in place,
    // so sharing the arrays would silently skip lines on the next use.
    rowDirty: dirtyRows ? dirtyRows.slice() : new Uint8Array(H).fill(1),
    colDirty: dirtyCols ? dirtyCols.slice() : new Uint8Array(W).fill(1),
    rowBuf: new Int8Array(W),
    rowOut: new Int8Array(W),
    colBuf: new Int8Array(H),
    colOut: new Int8Array(H),
  };
}

// ---------------------------------------------------------------------------
// Search: depth-first, branching on the placements of the most constrained
// unsolved line (fewest consistent placements). Falls back to branching on
// a single cell when every line is too ambiguous to enumerate.
// Deterministic: fixed line scan order, fixed placement order, fixed
// value order (FILLED then EMPTY). The node budget is the only limiter.
// ---------------------------------------------------------------------------

const BRANCH_CAP = 64; // enumerate a line's placements only up to this many

function pickBranchLine(puzzle, grid, state) {
  const { width: W, height: H, rows, cols } = puzzle;
  const rowBuf = state.rowBuf;
  const colBuf = state.colBuf;
  // Candidate lines: those with the fewest unknown cells (counting placements
  // for every unsolved line at every node is far too slow on 70x70 grids),
  // plus any line within 3 unknowns of that minimum, capped at 8 candidates.
  let minUnknown = Infinity;
  const cands = []; // {isRow, index, unknown}
  for (let y = 0; y < H; y++) {
    let unknown = 0;
    for (let x = 0; x < W; x++) {
      rowBuf[x] = grid[y * W + x];
      if (rowBuf[x] === UNKNOWN) unknown++;
    }
    if (unknown === 0) continue;
    if (unknown < minUnknown) minUnknown = unknown;
    cands.push({ isRow: true, index: y, unknown });
  }
  for (let x = 0; x < W; x++) {
    let unknown = 0;
    for (let y = 0; y < H; y++) {
      colBuf[y] = grid[y * W + x];
      if (colBuf[y] === UNKNOWN) unknown++;
    }
    if (unknown === 0) continue;
    if (unknown < minUnknown) minUnknown = unknown;
    cands.push({ isRow: false, index: x, unknown });
  }
  const short = cands.filter((c) => c.unknown <= minUnknown + 3).slice(0, 8);
  let best = null; // {isRow, index, count}
  for (const c of short) {
    let line;
    let clue;
    if (c.isRow) {
      for (let x = 0; x < W; x++) rowBuf[x] = grid[c.index * W + x];
      line = rowBuf.subarray(0, W);
      clue = rows[c.index];
    } else {
      for (let y = 0; y < H; y++) colBuf[y] = grid[y * W + c.index];
      line = colBuf.subarray(0, H);
      clue = cols[c.index];
    }
    const n = countPlacements(line, clue, BRANCH_CAP);
    if (n <= 1) continue; // 0 = contradiction (should not happen), 1 = forced
    if (!best || n < best.count) {
      best = { isRow: c.isRow, index: c.index, count: n };
      if (n === 2) return best;
    }
  }
  if (best) return best;
  // No candidate had a countable branch (all forced or contradictory):
  // fall back to the line with the fewest unknowns for single-cell branching.
  let fb = null;
  for (const c of cands) {
    if (!fb || c.unknown < fb.unknown) fb = c;
  }
  return fb ? { isRow: fb.isRow, index: fb.index, count: Infinity } : null;
}

function dfs(puzzle, grid, budget, dirtyRows, dirtyCols) {
  // budget: {nodes, limit} shared object; returns a solved grid or null.
  // Throws 'budget' when the node limit is hit (unwinds to the caller).
  // dirtyRows/dirtyCols seed the incremental propagation: only lines that
  // could have gained information since the parent's fixed point are
  // re-solved, which makes deep nodes cheap. Null means "everything dirty".
  if (++budget.nodes > budget.limit) throw 'budget';
  const state = freshState(puzzle, dirtyRows, dirtyCols);
  const status = propagate(puzzle, grid, state);
  budget.work += state.work;
  if (status === 'solved') return grid;
  if (status === 'contradiction') return null;

  const branch = pickBranchLine(puzzle, grid, state);
  if (!branch) return null; // stuck with no branchable line (should not happen)

  const { width: W, height: H } = puzzle;
  if (branch.count <= BRANCH_CAP) {
    // Branch on whole placements of the chosen line.
    let line;
    let clue;
    if (branch.isRow) {
      line = grid.slice(branch.index * W, (branch.index + 1) * W);
      clue = puzzle.rows[branch.index];
    } else {
      line = new Int8Array(H);
      for (let y = 0; y < H; y++) line[y] = grid[y * W + branch.index];
      clue = puzzle.cols[branch.index];
    }
    const placements = enumPlacements(line, clue, BRANCH_CAP);
    for (const mask of placements) {
      const g = grid.slice();
      const dRows = new Uint8Array(H);
      const dCols = new Uint8Array(W);
      if (branch.isRow) {
        dRows[branch.index] = 1;
        for (let x = 0; x < W; x++) {
          if (line[x] === UNKNOWN) {
            g[branch.index * W + x] = mask[x] ? FILLED : EMPTY;
            dCols[x] = 1;
          }
        }
      } else {
        dCols[branch.index] = 1;
        for (let y = 0; y < H; y++) {
          if (line[y] === UNKNOWN) {
            g[y * W + branch.index] = mask[y] ? FILLED : EMPTY;
            dRows[y] = 1;
          }
        }
      }
      const solved = dfs(puzzle, g, budget, dRows, dCols);
      if (solved) return solved;
    }
    return null;
  }

  // Too ambiguous to enumerate: branch on one cell of that line.
  let cell = -1;
  if (branch.isRow) {
    for (let x = 0; x < W; x++) {
      if (grid[branch.index * W + x] === UNKNOWN) { cell = branch.index * W + x; break; }
    }
  } else {
    for (let y = 0; y < H; y++) {
      if (grid[y * W + branch.index] === UNKNOWN) { cell = y * W + branch.index; break; }
    }
  }
  const cy = (cell / W) | 0;
  const cx = cell % W;
  for (const v of [FILLED, EMPTY]) {
    const g = grid.slice();
    g[cell] = v;
    const dRows = new Uint8Array(H);
    const dCols = new Uint8Array(W);
    dRows[cy] = 1;
    dCols[cx] = 1;
    const solved = dfs(puzzle, g, budget, dRows, dCols);
    if (solved) return solved;
  }
  return null;
}

// One probing pass over the unknown cells: try each cell both ways with
// incremental propagation on a copy. A value that contradicts is ruled out;
// when both trials agree on cells, those are adopted. Returns 'solved',
// 'contradiction', or 'stuck', plus whether anything changed. The trial
// budget caps the number of trials, so the cost stays deterministic.
function probePass(puzzle, grid, trialBudget) {
  const { width: W, height: H } = puzzle;
  let changed = false;
  let trials = 0;
  for (let cell = 0; cell < grid.length; cell++) {
    if (grid[cell] !== UNKNOWN) continue;
    if (trials >= trialBudget) break;
    const y = (cell / W) | 0;
    const x = cell % W;
    const dRows = new Uint8Array(H);
    const dCols = new Uint8Array(W);
    dRows[y] = 1;
    dCols[x] = 1;
    // Trial: cell filled.
    trials++;
    const tF = grid.slice();
    tF[cell] = FILLED;
    const sF = propagate(puzzle, tF, freshState(puzzle, dRows, dCols));
    if (sF === 'solved') {
      grid.set(tF);
      return { status: 'solved', changed: true };
    }
    if (sF === 'contradiction') {
      grid[cell] = EMPTY;
      const s = propagate(puzzle, grid, freshState(puzzle, dRows, dCols));
      if (s !== 'stuck') return { status: s, changed: true };
      changed = true;
      continue;
    }
    // Trial: cell empty.
    trials++;
    const tE = grid.slice();
    tE[cell] = EMPTY;
    const sE = propagate(puzzle, tE, freshState(puzzle, dRows, dCols));
    if (sE === 'solved') {
      grid.set(tE);
      return { status: 'solved', changed: true };
    }
    if (sE === 'contradiction') {
      grid[cell] = FILLED;
      const s = propagate(puzzle, grid, freshState(puzzle, dRows, dCols));
      if (s !== 'stuck') return { status: s, changed: true };
      changed = true;
      continue;
    }
    // Both trials stuck: adopt the cells they agree on.
    const aRows = new Uint8Array(H);
    const aCols = new Uint8Array(W);
    let any = false;
    for (let i = 0; i < grid.length; i++) {
      if (grid[i] === UNKNOWN && tF[i] !== UNKNOWN && tF[i] === tE[i]) {
        grid[i] = tF[i];
        aRows[(i / W) | 0] = 1;
        aCols[i % W] = 1;
        any = true;
      }
    }
    if (any) {
      changed = true;
      const s = propagate(puzzle, grid, freshState(puzzle, aRows, aCols));
      if (s !== 'stuck') return { status: s, changed: true };
    }
  }
  return { status: changed ? 'moved' : 'stuck', changed };
}

function solveInstance(puzzle, nodeLimit) {
  const grid = new Int8Array(puzzle.width * puzzle.height);
  const budget = { nodes: 0, limit: nodeLimit, work: 0 };
  try {
    // Probe first: on medium puzzles this collapses the search space.
    let status = propagate(puzzle, grid, freshState(puzzle));
    if (status === 'solved') return { grid, solved: true, nodes: 0 };
    if (status === 'stuck') {
      // Probe until a full pass moves nothing: on medium puzzles the
      // passes compound (each fix unlocks more), collapsing the search
      // space. Pass count scales down with size: probing barely moves
      // the 60-70 puzzles, so they get a single pass.
      const cells = puzzle.width * puzzle.height;
      const maxPasses = cells <= 1200 ? 12 : cells <= 2500 ? 8 : 1;
      for (let pass = 0; pass < maxPasses; pass++) {
        const r = probePass(puzzle, grid, 1000000000);
        if (r.status === 'solved') return { grid, solved: true, nodes: 0 };
        if (r.status === 'contradiction') break;
        if (!r.changed) break;
        const s = propagate(puzzle, grid, freshState(puzzle));
        if (s !== 'stuck') return { grid, solved: s === 'solved', nodes: 0 };
      }
    }
    const solved = dfs(puzzle, grid, budget, null, null);
    if (solved) return { grid: solved, solved: true, nodes: budget.nodes };
  } catch (e) {
    if (e !== 'budget') throw e;
  }
  // Budget out or search exhausted: return the propagated partial grid.
  // (Unknown cells are written as '.' by the caller: a valid format answer.)
  propagate(puzzle, grid, freshState(puzzle));
  return { grid, solved: false, nodes: budget.nodes };
}

// ---------------------------------------------------------------------------
// Driver: solve every instance under /input, smallest first, each with a
// node budget scaled to its size, inside one shared global node budget.
// ---------------------------------------------------------------------------

const GLOBAL_NODE_LIMIT = 40000;

function nodeLimitFor(cells) {
  if (cells <= 600) return 10000;
  if (cells <= 1200) return 15000;
  if (cells <= 2500) return 15000;
  return 4000;
}

function main() {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const ids = readdirSync(I).sort();
  const jobs = ids.map((id) => {
    const puzzle = parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
    return { id, puzzle, cells: puzzle.width * puzzle.height };
  });
  jobs.sort((a, b) => a.cells - b.cells);
  let remaining = GLOBAL_NODE_LIMIT;
  for (const job of jobs) {
    const limit = Math.min(nodeLimitFor(job.cells), remaining);
    const { grid, nodes } = solveInstance(job.puzzle, limit);
    remaining = Math.max(0, remaining - nodes);
    const { width: W, height: H } = job.puzzle;
    const lines = [];
    for (let y = 0; y < H; y++) {
      let row = '';
      for (let x = 0; x < W; x++) row += grid[y * W + x] === FILLED ? '#' : '.';
      lines.push(row);
    }
    mkdirSync(join(O, job.id), { recursive: true });
    writeFileSync(join(O, job.id, 'solution.txt'), lines.join('\n') + '\n');
  }
}

main();
