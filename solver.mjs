// solver.mjs — a two-phase (Kociemba) solver for the 3x3x3 cube, written for
// rubiks-cube-solver-01-run-20261206.
//
// Design: the cube is held in cubie form (corner/edge permutation + orientation).
// Phase 1 drives it into the subgroup <U, D, R2, F2, L2, B2> with an IDA* search
// over the (corner twist, edge flip, slice) coordinates; phase 2 finishes it
// inside that subgroup over (corner perm, edge perm, slice order, parity).
// The search is counted in nodes, never in wall time, so two runs of the same
// input answer byte for byte. Every cube is also solved from its inverse and the
// shorter of the two solutions is kept: the inverse search walks a different
// tree, so it often finds a shorter route for the same cube.
//
// Coordinates and tables are the standard Kociemba ones; the code below is an
// independent implementation of that public algorithm.

export const FACES = 'URFDLB';

// Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB; edges UR, UF, UL, UB, DR, DF,
// DL, DB, FR, FL, BL, BR.
const [URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB] = [0, 1, 2, 3, 4, 5, 6, 7];
const [UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

/** The six face turns as cubie permutations and orientation changes. */
const BASIC = [
  // U
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // R
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // F
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  // D
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // L
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // B
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// Facelet indices: face f (U=0, R=1, F=2, D=3, L=4, B=5), position n (1..9)
// is 9*f + n - 1. Corner i sits on the three facelets below, in the order the
// corner's colours are named; edge i on the two facelets below.
const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

/** A cube in cubie form: cp, co (8 corners), ep, eo (12 edges). */
export class Cube {
  constructor(o) {
    this.cp = o ? o.cp.slice() : [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = o ? o.co.slice() : [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = o ? o.ep.slice() : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = o ? o.eo.slice() : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }

  clone() {
    return new Cube(this);
  }

  cornerMultiply(m) {
    const cp = new Array(8);
    const co = new Array(8);
    for (let to = 0; to < 8; to++) {
      const from = m.cp[to];
      cp[to] = this.cp[from];
      co[to] = (this.co[from] + m.co[to]) % 3;
    }
    this.cp = cp;
    this.co = co;
    return this;
  }

  edgeMultiply(m) {
    const ep = new Array(12);
    const eo = new Array(12);
    for (let to = 0; to < 12; to++) {
      const from = m.ep[to];
      ep[to] = this.ep[from];
      eo[to] = (this.eo[from] + m.eo[to]) % 2;
    }
    this.ep = ep;
    this.eo = eo;
    return this;
  }

  /** Applies move number m (face*3 + power: 0 quarter, 1 half, 2 counter-quarter). */
  turn(m) {
    const face = BASIC[(m / 3) | 0];
    for (let k = 0; k <= m % 3; k++) this.cornerMultiply(face).edgeMultiply(face);
    return this;
  }

  apply(moves) {
    for (const m of moves) this.turn(m);
    return this;
  }

  isSolved() {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }

  /** The cube that undoes this one. */
  inverse() {
    const inv = new Cube();
    for (let i = 0; i < 8; i++) {
      inv.cp[this.cp[i]] = i;
      inv.co[this.cp[i]] = (3 - this.co[i]) % 3;
    }
    for (let i = 0; i < 12; i++) {
      inv.ep[this.ep[i]] = i;
      inv.eo[this.ep[i]] = this.eo[i];
    }
    return inv;
  }

  toFacelets() {
    const out = new Array(54);
    for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + this.co[i]) % 3]] = CORNER_COLOR[this.cp[i]][n];
    for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + this.eo[i]) % 2]] = EDGE_COLOR[this.ep[i]][n];
    return out.join('');
  }

  static fromFacelets(s) {
    if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
    for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
    const c = new Cube();
    const seenC = new Set();
    for (let i = 0; i < 8; i++) {
      let ori = 0;
      while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
      if (ori === 3) return null;
      const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
      const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
      const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
      if (j < 0 || seenC.has(j)) return null;
      seenC.add(j);
      c.cp[i] = j;
      c.co[i] = ori;
    }
    const seenE = new Set();
    for (let i = 0; i < 12; i++) {
      const a = s[EDGE_FACELET[i][0]];
      const b = s[EDGE_FACELET[i][1]];
      let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
      let o = 0;
      if (j < 0) {
        j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
        o = 1;
      }
      if (j < 0 || seenE.has(j)) return null;
      seenE.add(j);
      c.ep[i] = j;
      c.eo[i] = o;
    }
    if (c.toFacelets() !== s) return null;
    return c;
  }
}

/** The name of move number m: U, U2, U', R, ... */
export const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

/** Inverts a move list: reverse order, quarter turns swap direction. */
export function invertMoves(moves) {
  return moves.slice().reverse().map((m) => {
    const face = (m / 3) | 0;
    const p = m % 3;
    return face * 3 + (p === 1 ? 1 : 2 - p);
  });
}

/** A move string (moves separated by white space) as move numbers, or null. */
export function parseMoves(text) {
  const out = [];
  for (const tok of text.split(/\s+/)) {
    if (tok === '') continue;
    const m = /^([URFDLB])([2']?)$/.exec(tok);
    if (m === null) return null;
    out.push(FACES.indexOf(m[1]) * 3 + (m[2] === '' ? 0 : m[2] === '2' ? 1 : 2));
  }
  return out;
}

// ------------------------------------------------------------------ combinatorics

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800, 479001600];

function Cnk(n, k) {
  if (k < 0 || k > n || n < 0) return 0;
  if (k === 0 || k === n) return 1;
  if (k > n - k) k = n - k;
  let s = 1;
  for (let i = 0; i < k; i++) s = (s * (n - i)) / (i + 1);
  return s;
}

// Index of a subset of cubies inside a permutation: the combination rank of the
// positions they occupy (colex: the positions {0..k-1} rank 0) times k!, plus the
// Lehmer rank of their order. `perm` may hold -1 in places outside the subset.
function subsetIndex(perm, items) {
  const k = items.length;
  const inSet = new Uint8Array(perm.length);
  for (const it of items) inSet[it] = 1;
  const pos = [];
  const seq = [];
  for (let i = 0; i < perm.length; i++) {
    if (inSet[perm[i]]) {
      pos.push(i);
      seq.push(perm[i]);
    }
  }
  let comb = 0;
  for (let i = 0; i < k; i++) comb += Cnk(pos[i], i + 1);
  let leh = 0;
  const rem = items.slice();
  for (let i = 0; i < k; i++) {
    const j = rem.indexOf(seq[i]);
    leh = leh * (k - i) + j;
    rem.splice(j, 1);
  }
  return comb * FACT[k] + leh;
}

// Inverse of subsetIndex: {pos, seq} for the k items.
function subsetUnindex(index, k, n, items) {
  const comb = Math.floor(index / FACT[k]);
  let leh = index % FACT[k];
  const pos = new Array(k);
  let r = comb;
  for (let i = k - 1; i >= 0; i--) {
    let p = i;
    while (Cnk(p + 1, i + 1) <= r) p++;
    pos[i] = p;
    r -= Cnk(p, i + 1);
  }
  const rem = items.slice();
  const seq = new Array(k);
  for (let i = 0; i < k; i++) {
    const f = FACT[k - 1 - i];
    const j = Math.floor(leh / f);
    leh %= f;
    seq[i] = rem[j];
    rem.splice(j, 1);
  }
  return { pos, seq };
}

// Same as subsetIndex, but the combination is ranked from the END of the
// permutation, so the items sitting in the last k slots rank 0. Used for the
// slice edges, whose home slots are the last four edge positions.
function subsetIndexEnd(perm, items) {
  const k = items.length;
  const n = perm.length;
  const inSet = new Uint8Array(n);
  for (const it of items) inSet[it] = 1;
  const pos = [];
  const seq = [];
  for (let i = 0; i < n; i++) {
    if (inSet[perm[i]]) {
      pos.push(i);
      seq.push(perm[i]);
    }
  }
  let comb = 0;
  for (let i = 0; i < k; i++) comb += Cnk(n - 1 - pos[k - 1 - i], i + 1);
  let leh = 0;
  const rem = items.slice();
  for (let i = 0; i < k; i++) {
    const j = rem.indexOf(seq[i]);
    leh = leh * (k - i) + j;
    rem.splice(j, 1);
  }
  return comb * FACT[k] + leh;
}

// Inverse of subsetIndexEnd.
function subsetUnindexEnd(index, k, n, items) {
  const comb = Math.floor(index / FACT[k]);
  let leh = index % FACT[k];
  const q = new Array(k);
  let r = comb;
  for (let i = k - 1; i >= 0; i--) {
    let p = i;
    while (Cnk(p + 1, i + 1) <= r) p++;
    q[i] = p;
    r -= Cnk(p, i + 1);
  }
  const pos = new Array(k);
  for (let i = 0; i < k; i++) pos[k - 1 - i] = n - 1 - q[i];
  const rem = items.slice();
  const seq = new Array(k);
  for (let i = 0; i < k; i++) {
    const f = FACT[k - 1 - i];
    const j = Math.floor(leh / f);
    leh %= f;
    seq[i] = rem[j];
    rem.splice(j, 1);
  }
  return { pos, seq };
}

// ------------------------------------------------------------------ coordinates

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_FRTOBR = 11880;
const N_SLICE = 495;
const N_URFTODLF = 20160;
const N_URTODF = 20160;
const N_URTOUL = 1320;
const N_UBTODF = 1320;

const twistGet = (c) => {
  let v = 0;
  for (let i = 0; i <= 6; i++) v = 3 * v + c.co[i];
  return v;
};
const twistSet = (c, v) => {
  let parity = 0;
  for (let i = 6; i >= 0; i--) {
    const o = v % 3;
    v = (v / 3) | 0;
    c.co[i] = o;
    parity += o;
  }
  c.co[7] = (3 - (parity % 3)) % 3;
  return c;
};
const flipGet = (c) => {
  let v = 0;
  for (let i = 0; i <= 10; i++) v = 2 * v + c.eo[i];
  return v;
};
const flipSet = (c, v) => {
  let parity = 0;
  for (let i = 10; i >= 0; i--) {
    const o = v % 2;
    v = (v / 2) | 0;
    c.eo[i] = o;
    parity += o;
  }
  c.eo[11] = (2 - (parity % 2)) % 2;
  return c;
};
// The slice edges FR, FL, BL, BR (8..11): index = combination rank * 24 + order,
// the combination ranked from the end so the home slots rank 0. In phase 2 they
// sit in their home slots, combination 0, so the index there is the order alone
// and the order is the phase-2 slice coordinate.
const frtobrGet = (c) => subsetIndexEnd(c.ep, [8, 9, 10, 11]);
const frtobrSet = (c, v) => {
  const { pos, seq } = subsetUnindexEnd(v, 4, 12, [8, 9, 10, 11]);
  for (let i = 0; i < 12; i++) c.ep[i] = -1;
  for (let i = 0; i < 4; i++) c.ep[pos[i]] = seq[i];
  return c;
};
const urftodlfGet = (c) => subsetIndex(c.cp, [0, 1, 2, 3, 4, 5]);
const urftodlfSet = (c, v) => {
  const { pos, seq } = subsetUnindex(v, 6, 8, [0, 1, 2, 3, 4, 5]);
  for (let i = 0; i < 8; i++) c.cp[i] = -1;
  for (let i = 0; i < 6; i++) c.cp[pos[i]] = seq[i];
  return c;
};
const urtodfGet = (c) => subsetIndex(c.ep, [0, 1, 2, 3, 4, 5]);
const urtodfSet = (c, v) => {
  const { pos, seq } = subsetUnindex(v, 6, 12, [0, 1, 2, 3, 4, 5]);
  for (let i = 0; i < 12; i++) c.ep[i] = -1;
  for (let i = 0; i < 6; i++) c.ep[pos[i]] = seq[i];
  return c;
};
const urtoulGet = (c) => subsetIndex(c.ep, [0, 1, 2]);
const urtoulSet = (c, v) => {
  const { pos, seq } = subsetUnindex(v, 3, 12, [0, 1, 2]);
  for (let i = 0; i < 12; i++) c.ep[i] = -1;
  for (let i = 0; i < 3; i++) c.ep[pos[i]] = seq[i];
  return c;
};
const ubtodfGet = (c) => subsetIndex(c.ep, [3, 4, 5]);
const ubtodfSet = (c, v) => {
  const { pos, seq } = subsetUnindex(v, 3, 12, [3, 4, 5]);
  for (let i = 0; i < 12; i++) c.ep[i] = -1;
  for (let i = 0; i < 3; i++) c.ep[pos[i]] = seq[i];
  return c;
};

const cornerParity = (c) => {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++;
  return s % 2;
};

// ------------------------------------------------------------------ tables

/** Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2. */
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const MOVE2IDX = new Int8Array(18).fill(-1);
MOVES2.forEach((m, k) => { MOVE2IDX[m] = k; });
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

/** Moves allowed after a move of face f (no face twice running; opposite faces only in the order U D, R L, F B). */
function buildNext1(faceOrder) {
  return Array.from({ length: 7 }, (_, last) => {
    const out = [];
    for (const face of faceOrder)
      if (last === 6 || (face !== last && face !== last - 3))
        for (let p = 0; p < 3; p++) out.push(face * 3 + p);
    return Int8Array.from(out);
  });
}
function buildNext2(faceOrder) {
  return Array.from({ length: 7 }, (_, last) => {
    const out = [];
    for (const face of faceOrder) {
      if (last !== 6 && (face === last || face === last - 3)) continue;
      for (const m of MOVES2) if (((m / 3) | 0) === face) out.push(m);
    }
    return Int8Array.from(out);
  });
}
const NEXT1 = buildNext1([0, 1, 2, 3, 4, 5]);
const NEXT2 = buildNext2([0, 1, 2, 3, 4, 5]);
// A second, permuted move order: the same search walks a different part of the
// tree, so it finds different solutions within the same node budget.
const NEXT1_ALT = buildNext1([3, 0, 5, 2, 4, 1]);
const NEXT2_ALT = buildNext2([3, 0, 5, 2, 4, 1]);

const T = {};

function moveTable(isCorner, get, set, size) {
  const table = new Int32Array(size * 18);
  const cube = new Cube();
  const apply = isCorner ? 'cornerMultiply' : 'edgeMultiply';
  for (let i = 0; i < size; i++) {
    set(cube, i);
    for (let j = 0; j < 6; j++) {
      for (let k = 0; k < 3; k++) {
        cube[apply](BASIC[j]);
        table[i * 18 + j * 3 + k] = get(cube);
      }
      cube[apply](BASIC[j]);
    }
  }
  return table;
}

// Breadth-first pruning table: table[i] = moves from i to 0, 255 unreached.
function pruningTable(size, moves, next) {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  queue[tail++] = 0;
  let done = 1;
  while (head < tail) {
    const i = queue[head++];
    const d = table[i] + 1;
    for (let k = 0; k < moves.length; k++) {
      const j = next(i, moves[k]);
      if (j < size && table[j] === 255) {
        table[j] = d;
        queue[tail++] = j;
        done++;
      }
    }
  }
  if (done !== size) throw new Error(`pruning table incomplete: ${done}/${size}`);
  return table;
}

export function initTables() {
  if (T.ready) return T;
  T.twist = moveTable(true, twistGet, twistSet, N_TWIST);
  T.flip = moveTable(false, flipGet, flipSet, N_FLIP);
  T.frtobr = moveTable(false, frtobrGet, frtobrSet, N_FRTOBR);
  T.urftodlf = moveTable(true, urftodlfGet, urftodlfSet, N_URFTODLF);
  T.urtodf = moveTable(false, urtodfGet, urtodfSet, N_URTODF);
  T.urtoul = moveTable(false, urtoulGet, urtoulSet, N_URTOUL);
  T.ubtodf = moveTable(false, ubtodfGet, ubtodfSet, N_UBTODF);
  // Slice-combination move table (495 x 18), from the FRtoBR table's order-0 row.
  T.slice = new Int16Array(N_SLICE * 18);
  for (let s = 0; s < N_SLICE; s++)
    for (let m = 0; m < 18; m++) T.slice[s * 18 + m] = (T.frtobr[s * 24 * 18 + m] / 24) | 0;
  // Slice-order move table for phase 2 (24 x 10 over MOVES2), from the home row
  // (combination 0, so the FRtoBR index there is the order itself).
  T.sliceOrd = new Int8Array(24 * 10);
  for (let o = 0; o < 24; o++)
    for (let k = 0; k < 10; k++) T.sliceOrd[o * 10 + k] = T.frtobr[o * 18 + MOVES2[k]] % 24;
  // Merge URtoUL + UBtoDF into URtoDF (both under 336 in phase 2).
  T.merge = new Int32Array(336 * 336);
  const ep = new Array(12);
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      const a = subsetUnindex(x, 3, 12, [0, 1, 2]);
      const b = subsetUnindex(y, 3, 12, [3, 4, 5]);
      for (let i = 0; i < 12; i++) ep[i] = -1;
      let bad = false;
      for (let i = 0; i < 3; i++) {
        if (ep[a.pos[i]] !== -1) bad = true;
        ep[a.pos[i]] = a.seq[i];
      }
      for (let i = 0; i < 3; i++) {
        if (ep[b.pos[i]] !== -1) bad = true;
        ep[b.pos[i]] = b.seq[i];
      }
      T.merge[x * 336 + y] = bad ? -1 : subsetIndex(ep, [0, 1, 2, 3, 4, 5]);
    }
  }
  const all = Array.from({ length: 18 }, (_, m) => m);
  T.sliceTwist = pruningTable(N_SLICE * N_TWIST, all, (i, m) => {
    const slice = i % N_SLICE;
    const twist = (i / N_SLICE) | 0;
    return T.twist[twist * 18 + m] * N_SLICE + T.slice[slice * 18 + m];
  });
  T.sliceFlip = pruningTable(N_SLICE * N_FLIP, all, (i, m) => {
    const slice = i % N_SLICE;
    const flip = (i / N_SLICE) | 0;
    return T.flip[flip * 18 + m] * N_SLICE + T.slice[slice * 18 + m];
  });
  T.sliceURFtoDLFParity = pruningTable(24 * N_URFTODLF * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const ord = ((i / 2) | 0) % 24;
    const c = (i / 48) | 0;
    return (T.urftodlf[c * 18 + m] * 24 + T.sliceOrd[ord * 10 + MOVE2IDX[m]]) * 2 + (parity ^ (m % 3 === 1 ? 0 : 1));
  });
  T.sliceURtoDFParity = pruningTable(24 * N_URTODF * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const ord = ((i / 2) | 0) % 24;
    const c = (i / 48) | 0;
    return (T.urtodf[c * 18 + m] * 24 + T.sliceOrd[ord * 10 + MOVE2IDX[m]]) * 2 + (parity ^ (m % 3 === 1 ? 0 : 1));
  });
  T.ready = true;
  return T;
}

// ------------------------------------------------------------------ search

/**
 * The shortest solution of `cube` the search finds within `nodes` search nodes
 * and `maxLength` moves: phase 1 by iterative deepening to the subgroup
 * <U, D, R2, F2, L2, B2>, then for each phase-1 solution phase 2 inside the
 * moves left. With `first` it stops at its first solution. {moves, nodes};
 * moves is null when none fits maxLength within the budget.
 */
export function solve(cube, { maxLength = 22, nodes = 20000000, first = false, order = "std" } = {}) {
  initTables();
  const next1 = order === "alt" ? NEXT1_ALT : NEXT1;
  const next2 = order === "alt" ? NEXT2_ALT : NEXT2;
  const flip0 = flipGet(cube);
  const twist0 = twistGet(cube);
  const frtobr0 = frtobrGet(cube);
  const slice0 = (frtobr0 / 24) | 0;
  const parity0 = cornerParity(cube);
  const urftodlf0 = urftodlfGet(cube);
  const urtoul0 = urtoulGet(cube);
  const ubtodf0 = ubtodfGet(cube);

  const path = new Int8Array(64);
  let best = null;
  let bestLen = maxLength + 1;
  let spent = 0;
  let stop = false;

  const dist1 = (flip, twist, slice) =>
    Math.max(T.sliceFlip[N_SLICE * flip + slice], T.sliceTwist[N_SLICE * twist + slice]);
  const dist2 = (urtodf, urftodlf, ord, parity) =>
    Math.max(
      T.sliceURtoDFParity[(urtodf * 24 + ord) * 2 + parity],
      T.sliceURFtoDLFParity[(urftodlf * 24 + ord) * 2 + parity]
    );

  function phase2(depth, togo, urtodf, urftodlf, ord, parity, last) {
    if (++spent > nodes) {
      stop = true;
      return false;
    }
    if (togo === 0) return dist2(urtodf, urftodlf, ord, parity) === 0;
    if (dist2(urtodf, urftodlf, ord, parity) > togo) return false;
    const next = next2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (
        phase2(
          depth + 1,
          togo - 1,
          T.urtodf[urtodf * 18 + m],
          T.urftodlf[urftodlf * 18 + m],
          T.sliceOrd[ord * 10 + MOVE2IDX[m]],
          parity ^ (m % 3 === 1 ? 0 : 1),
          (m / 3) | 0
        )
      )
        return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1) {
    let urftodlf = urftodlf0;
    let frtobr = frtobr0;
    let parity = parity0;
    let urtoul = urtoul0;
    let ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urftodlf = T.urftodlf[urftodlf * 18 + m];
      frtobr = T.frtobr[frtobr * 18 + m];
      parity ^= m % 3 === 1 ? 0 : 1;
      urtoul = T.urtoul[urtoul * 18 + m];
      ubtodf = T.ubtodf[ubtodf * 18 + m];
    }
    const urtodf = T.merge[urtoul * 336 + ubtodf];
    const ord = frtobr % 24;
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urtodf, urftodlf, ord, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urftodlf, ord, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (first) stop = true;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth, togo, flip, twist, slice, last) {
    if (++spent > nodes) {
      stop = true;
      return;
    }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = next1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, T.flip[flip * 18 + m], T.twist[twist * 18 + m], T.slice[slice * 18 + m], (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: Math.min(spent, nodes) };
}

/**
 * Best of several searches over the same cube: forward, from the inverse cube,
 * and (optionally) with a permuted move order. Each walk covers a different
 * part of the tree, so the extra searches often find a shorter route.
 * Falls back to the first solution found, however long, so no cube is ever left
 * without an answer.
 */
export function solveBest(
  cube,
  nodesPerSearch = 10000000,
  variants = [
    { inv: false, order: "std" },
    { inv: true, order: "std" },
    { inv: false, order: "alt" },
  ]
) {
  let best = null;
  for (const v of variants) {
    const target = v.inv ? cube.inverse() : cube;
    const sol = solve(target, { maxLength: 22, nodes: nodesPerSearch, order: v.order });
    if (!sol.moves) continue;
    const cand = v.inv ? invertMoves(sol.moves) : sol.moves;
    if (!best || cand.length < best.length) best = cand;
  }
  if (!best) {
    const retry = solve(cube, { maxLength: 22, nodes: 20000000, first: true });
    best = retry.moves;
  }
  return best;
}
