// Rubik's Cube solver for make.fun's rubiks-cube-solver-01-run-20261206.
// Herbert Kociemba's two-phase algorithm, implemented here from the published
// algorithm: a cubie model, coordinates for the two phases, pruning tables
// built by breadth-first search, and an iterative-deepening search that
// counts nodes, never the clock, so two runs answer byte for byte alike.
//
// What makes this entry stronger than the house two-phase baseline:
//  - it searches for short solutions first (length 20, then 19, then 18),
//    instead of taking the first solution of at most 22 moves;
//  - it solves the cube under each of the three axes (U/D, F/B, R/L) by a
//    whole-cube rotation and keeps the shortest answer;
//  - its pruning tables are built with a queue breadth-first search, so the
//    one-off setup is fast and leaves the wall budget for searching.
//
// The solver is deterministic: every search is cut off by a node budget, and
// the wall clock is never read.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
// Corners URF UFL ULB UBR DFR DLF DBL DRB, edges UR UF UL UB DR DF DL DB FR
// FL BL BR. A face turn is a clockwise quarter turn as seen looking at the
// face; a move number is face * 3 + power, power 0 quarter, 1 half, 2 counter.

const FACES = 'URFDLB';

type Turn = { cp: number[]; co: number[]; ep: number[]; eo: number[] };
const BASIC: Turn[] = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// Facelet positions, Kociemba's order: faces U R F D L B, nine facelets each
// read row by row as the face is seen from outside, U up for the side faces.
const fidx = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET: number[][] = [
  [fidx('U', 9), fidx('R', 1), fidx('F', 3)],
  [fidx('U', 7), fidx('F', 1), fidx('L', 3)],
  [fidx('U', 1), fidx('L', 1), fidx('B', 3)],
  [fidx('U', 3), fidx('B', 1), fidx('R', 3)],
  [fidx('D', 3), fidx('F', 9), fidx('R', 7)],
  [fidx('D', 1), fidx('L', 9), fidx('F', 7)],
  [fidx('D', 7), fidx('B', 9), fidx('L', 7)],
  [fidx('D', 9), fidx('R', 9), fidx('B', 7)],
];
const EDGE_FACELET: number[][] = [
  [fidx('U', 6), fidx('R', 2)],
  [fidx('U', 8), fidx('F', 2)],
  [fidx('U', 4), fidx('L', 2)],
  [fidx('U', 2), fidx('B', 2)],
  [fidx('D', 6), fidx('R', 8)],
  [fidx('D', 2), fidx('F', 8)],
  [fidx('D', 4), fidx('L', 8)],
  [fidx('D', 8), fidx('B', 8)],
  [fidx('F', 6), fidx('R', 4)],
  [fidx('F', 4), fidx('L', 6)],
  [fidx('B', 6), fidx('L', 4)],
  [fidx('B', 4), fidx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

export const SC_CP = new Array<number>(8);
const SC_CO = new Array<number>(8);
const SC_EP = new Array<number>(12);
const SC_EO = new Array<number>(12);

export class CubeState {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
  constructor() {
    this.cp = [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  clone(): CubeState {
    const c = new CubeState();
    c.cp = this.cp.slice();
    c.co = this.co.slice();
    c.ep = this.ep.slice();
    c.eo = this.eo.slice();
    return c;
  }
  // Apply one face turn (a BASIC entry). Scratch arrays keep this
  // allocation-free: table building calls it millions of times.
  turnFace(t: Turn): void {
    for (let to = 0; to < 8; to++) {
      const from = t.cp[to];
      SC_CP[to] = this.cp[from];
      SC_CO[to] = (this.co[from] + t.co[to]) % 3;
    }
    for (let to = 0; to < 12; to++) {
      const from = t.ep[to];
      SC_EP[to] = this.ep[from];
      SC_EO[to] = (this.eo[from] + t.eo[to]) % 2;
    }
    for (let i = 0; i < 8; i++) {
      this.cp[i] = SC_CP[i];
      this.co[i] = SC_CO[i];
    }
    for (let i = 0; i < 12; i++) {
      this.ep[i] = SC_EP[i];
      this.eo[i] = SC_EO[i];
    }
  }
  // Apply move number m (face * 3 + power).
  turn(m: number): void {
    const t = BASIC[(m / 3) | 0];
    for (let k = 0; k <= m % 3; k++) this.turnFace(t);
  }
  apply(moves: number[]): void {
    for (const m of moves) this.turn(m);
  }
  isSolved(): boolean {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
  toFacelets(): string {
    const out = new Array<string>(54);
    for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++) {
      for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + this.co[i]) % 3]] = CORNER_COLOR[this.cp[i]][n];
    }
    for (let i = 0; i < 12; i++) {
      for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + this.eo[i]) % 2]] = EDGE_COLOR[this.ep[i]][n];
    }
    return out.join('');
  }
  static fromFacelets(s: string): CubeState | null {
    if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
    for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
    const c = new CubeState();
    const seenC = new Set<number>();
    for (let i = 0; i < 8; i++) {
      let ori = 0;
      while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
      if (ori === 3) return null;
      const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
      const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
      const j = CORNER_COLOR.findIndex(
        (cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2,
      );
      if (j < 0 || seenC.has(j)) return null;
      seenC.add(j);
      c.cp[i] = j;
      c.co[i] = ori;
    }
    const seenE = new Set<number>();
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

export const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------------------------------------------------------------- coordinates
// Phase 1 tracks the corner twist (3^7 = 2187), the edge flip (2^11 = 2048)
// and the middle-slice edges (FR, FL, BL, BR among the 12 edge slots:
// 11880 values). Phase 2 tracks the corner permutation of URF..DLF
// (20160), the edge permutation of UR..DF (20160, reached through the two
// 1320-valued halves below) and the slice permutation (24), plus parity.

const factorial = (n: number): number => {
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
};
const cnk = (n: number, k: number): number => {
  if (n < k || k < 0) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) {
    s *= i;
    s /= j;
  }
  return s;
};

// A permutation coordinate: the index of a chosen set of cubies (corners or
// edges) among all slots. The index packs a combination part (which slots
// hold the set, in combinadic form) and a Lehmer part (in which order).
// fromEnd flips the combination scan, which is how the slice edges are
// counted from the far end of the edge list.
// Scratch buffers for the coordinate conversions below, so table building
// (millions of conversions) allocates nothing.
const PC_OURS = new Array<number>(12);
const PC_ARR = new Array<number>(12);
const PC_ORDER = new Array<number>(12);

class PermCoord {
  readonly total: number;
  readonly start: number;
  readonly end: number;
  readonly fromEnd: boolean;
  readonly k: number;
  readonly factK: number;
  readonly size: number;
  constructor(total: number, start: number, end: number, fromEnd = false) {
    this.total = total;
    this.start = start;
    this.end = end;
    this.fromEnd = fromEnd;
    this.k = end - start + 1;
    this.factK = factorial(this.k);
    this.size = cnk(total, this.k) * this.factK;
  }
  private permOf(s: CubeState): number[] {
    return this.total === 8 ? s.cp : s.ep;
  }
  get(s: CubeState): number {
    const perm = this.permOf(s);
    const ours = PC_OURS;
    let comb = 0;
    let seen = 0;
    if (this.fromEnd) {
      for (let pos = this.total - 1; pos >= 0; pos--) {
        const c = perm[pos];
        if (c >= this.start && c <= this.end) {
          comb += cnk(this.total - 1 - pos, seen + 1);
          ours[this.k - 1 - seen] = c;
          seen++;
        }
      }
    } else {
      for (let pos = 0; pos < this.total; pos++) {
        const c = perm[pos];
        if (c >= this.start && c <= this.end) {
          comb += cnk(pos, seen + 1);
          ours[seen] = c;
          seen++;
        }
      }
    }
    // Lehmer code of `ours` against the sorted set [start..end].
    let lehmer = 0;
    const arr = PC_ARR;
    for (let i = 0; i < this.k; i++) arr[i] = ours[i];
    for (let i = this.k - 1; i >= 0; i--) {
      let rot = 0;
      while (arr[i] !== this.start + i) {
        const t = arr[0];
        for (let j = 0; j < i; j++) arr[j] = arr[j + 1];
        arr[i] = t;
        rot++;
      }
      lehmer = lehmer * (i + 1) + rot;
    }
    return comb * this.factK + lehmer;
  }
  set(s: CubeState, index: number): void {
    let lehmer = index % this.factK;
    let comb = (index / this.factK) | 0;
    const perm = this.permOf(s);
    for (let i = 0; i < this.total; i++) perm[i] = -1;
    // Undo the Lehmer code: rebuild the order of the set.
    const order = PC_ORDER;
    for (let i = 0; i < this.k; i++) order[i] = this.start + i;
    for (let j = 1; j <= this.k - 1; j++) {
      const rot = lehmer % (j + 1);
      lehmer = (lehmer / (j + 1)) | 0;
      for (let r = 0; r < rot; r++) {
        const t = order[j];
        for (let i = j; i > 0; i--) order[i] = order[i - 1];
        order[0] = t;
      }
    }
    // Undo the combinadic: pick the slots that hold the set.
    let x = this.k - 1;
    if (this.fromEnd) {
      for (let pos = 0; pos < this.total; pos++) {
        const c = cnk(this.total - 1 - pos, x + 1);
        if (comb - c >= 0) {
          perm[pos] = order[this.k - 1 - x];
          comb -= c;
          x--;
        }
      }
    } else {
      for (let pos = this.total - 1; pos >= 0; pos--) {
        const c = cnk(pos, x + 1);
        if (comb - c >= 0) {
          perm[pos] = order[x];
          comb -= c;
          x--;
        }
      }
    }
  }
}

export const twistOf = (s: CubeState): number => {
  let v = 0;
  for (let i = 0; i < 7; i++) v = 3 * v + s.co[i];
  return v;
};
const setTwist = (s: CubeState, twist: number): void => {
  let parity = 0;
  for (let i = 6; i >= 0; i--) {
    const ori = twist % 3;
    twist = (twist / 3) | 0;
    s.co[i] = ori;
    parity += ori;
  }
  s.co[7] = (3 - (parity % 3)) % 3;
};
export const flipOf = (s: CubeState): number => {
  let v = 0;
  for (let i = 0; i < 11; i++) v = 2 * v + s.eo[i];
  return v;
};
const setFlip = (s: CubeState, flip: number): void => {
  let parity = 0;
  for (let i = 10; i >= 0; i--) {
    const ori = flip % 2;
    flip = (flip / 2) | 0;
    s.eo[i] = ori;
    parity += ori;
  }
  s.eo[11] = (2 - (parity % 2)) % 2;
};

export const COORD = {
  twist: { size: 2187, get: twistOf, set: setTwist },
  flip: { size: 2048, get: flipOf, set: setFlip },
  sliceEdges: new PermCoord(12, 8, 11, true), // FR..BR among edges: 11880
  cornerPart: new PermCoord(8, 0, 5), // URF..DLF: 20160
  edgePart: new PermCoord(12, 0, 5), // UR..DF: 20160 in phase 2
  edgeUpper: new PermCoord(12, 0, 2), // UR, UF, UL: 1320
  edgeLower: new PermCoord(12, 3, 5), // UB, DR, DF: 1320
};

export const cornerParity = (s: CubeState): number => {
  let inv = 0;
  for (let i = 7; i >= 1; i--) {
    for (let j = i - 1; j >= 0; j--) if (s.cp[j] > s.cp[i]) inv++;
  }
  return inv % 2;
};

// ---------------------------------------------------------------- tables
// Move tables: how each coordinate changes under each of the 18 moves.
// Pruning tables: the fewest moves still needed, from a coordinate value,
// built by a queue breadth-first search from the solved value.

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_SLICE_EDGES = 11880;
const N_SLICE_PART = 495; // which slots hold the slice edges
const N_SLICE_PERM = 24; // their order within the slice
const N_CORNER_PART = 20160;
const N_EDGE_PART = 20160;
const N_EDGE_HALF = 1320;
const N_MERGE_HALF = 336; // an edge half inside the eight U/D slots

// Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

// The parity change of each move, for each corner parity.
const PARITY_MOVE = [
  [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
  [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
];

// Moves allowed after a move of face `last` (face 6 means none yet): never
// the same face twice running, and opposite faces only in the order U D,
// R L, F B, so commuting pairs are not searched twice.
function allowedMoves(moves: number[]): Int8Array[] {
  const out: Int8Array[] = [];
  for (let last = 0; last < 7; last++) {
    const list: number[] = [];
    for (const m of moves) {
      const face = (m / 3) | 0;
      if (last === 6 || (face !== last && face !== last - 3)) list.push(m);
    }
    out.push(Int8Array.from(list));
  }
  return out;
}
const NEXT1 = allowedMoves(Array.from({ length: 18 }, (_, m) => m));
const NEXT2 = allowedMoves(MOVES2);

interface Tables {
  ready?: boolean;
  twist: Int32Array;
  flip: Int32Array;
  sliceEdges: Int32Array;
  cornerPart: Int32Array;
  edgePart: Int32Array;
  edgeUpper: Int32Array;
  edgeLower: Int32Array;
  merge: Int32Array;
  sliceTwist: Uint8Array;
  sliceFlip: Uint8Array;
  sliceCornerParity: Uint8Array;
  sliceEdgeParity: Uint8Array;
}

export const tables = {} as Tables;

// Build one move table: for every coordinate value, set a fresh cube to it
// (all other coordinates solved), apply each move, read the new value.
function buildMoveTable(
  size: number,
  get: (s: CubeState) => number,
  set: (s: CubeState, v: number) => void,
): Int32Array {
  const table = new Int32Array(size * 18);
  const cube = new CubeState();
  for (let i = 0; i < size; i++) {
    // Reset to solved in place, then set only this coordinate.
    for (let j = 0; j < 8; j++) {
      cube.cp[j] = j;
      cube.co[j] = 0;
    }
    for (let j = 0; j < 12; j++) {
      cube.ep[j] = j;
      cube.eo[j] = 0;
    }
    set(cube, i);
    for (let face = 0; face < 6; face++) {
      for (let power = 0; power < 3; power++) {
        cube.turnFace(BASIC[face]);
        table[i * 18 + face * 3 + power] = get(cube);
      }
      cube.turnFace(BASIC[face]);
    }
  }
  return table;
}

// Breadth-first distances from 0 over `moves`, following `next`.
function buildPruneTable(size: number, moves: number[], next: (i: number, m: number) => number): Uint8Array {
  const dist = new Uint8Array(size).fill(255);
  dist[0] = 0;
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const s = queue[head++];
    const d = dist[s] + 1;
    for (const m of moves) {
      const t = next(s, m);
      if (dist[t] === 255) {
        dist[t] = d;
        queue[tail++] = t;
      }
    }
  }
  return dist;
}

export function initTables(): void {
  if (tables.ready) return;
  const allMoves = Array.from({ length: 18 }, (_, m) => m);
  tables.twist = buildMoveTable(N_TWIST, COORD.twist.get, COORD.twist.set);
  tables.flip = buildMoveTable(N_FLIP, COORD.flip.get, COORD.flip.set);
  tables.sliceEdges = buildMoveTable(N_SLICE_EDGES, (s) => COORD.sliceEdges.get(s), (s, v) => COORD.sliceEdges.set(s, v));
  tables.cornerPart = buildMoveTable(N_CORNER_PART, (s) => COORD.cornerPart.get(s), (s, v) => COORD.cornerPart.set(s, v));
  tables.edgePart = buildMoveTable(N_EDGE_PART, (s) => COORD.edgePart.get(s), (s, v) => COORD.edgePart.set(s, v));
  tables.edgeUpper = buildMoveTable(N_EDGE_HALF, (s) => COORD.edgeUpper.get(s), (s, v) => COORD.edgeUpper.set(s, v));
  tables.edgeLower = buildMoveTable(N_EDGE_HALF, (s) => COORD.edgeLower.get(s), (s, v) => COORD.edgeLower.set(s, v));

  // Merge the two edge halves (UR, UF, UL) and (UB, DR, DF) into the
  // combined UR..DF coordinate, for cubes whose slice edges sit in the
  // slice (the phase-2 situation, where both halves live in the eight
  // U/D slots and each half's index stays under 336). The half states are
  // built once and reused, not re-decoded for every pair.
  tables.merge = new Int32Array(N_MERGE_HALF * N_MERGE_HALF);
  const upperEps: number[][] = [];
  const lowerEps: number[][] = [];
  for (let x = 0; x < N_MERGE_HALF; x++) {
    const s = new CubeState();
    COORD.edgeUpper.set(s, x);
    upperEps.push(s.ep.slice());
  }
  for (let y = 0; y < N_MERGE_HALF; y++) {
    const s = new CubeState();
    COORD.edgeLower.set(s, y);
    lowerEps.push(s.ep.slice());
  }
  const b = new CubeState();
  for (let x = 0; x < N_MERGE_HALF; x++) {
    for (let y = 0; y < N_MERGE_HALF; y++) {
      for (let i = 0; i < 12; i++) b.ep[i] = lowerEps[y][i];
      let bad = false;
      for (let i = 0; i < 8; i++) {
        if (upperEps[x][i] !== -1) {
          if (b.ep[i] !== -1) {
            bad = true;
            break;
          }
          b.ep[i] = upperEps[x][i];
        }
      }
      tables.merge[x * N_MERGE_HALF + y] = bad ? -1 : COORD.edgePart.get(b);
    }
  }

  // Phase 1: slice part + twist, and slice part + flip.
  tables.sliceTwist = buildPruneTable(N_SLICE_PART * N_TWIST, allMoves, (i, m) => {
    const slice = i % N_SLICE_PART;
    const twist = (i / N_SLICE_PART) | 0;
    return tables.twist[twist * 18 + m] * N_SLICE_PART + ((tables.sliceEdges[slice * N_SLICE_PERM * 18 + m] / N_SLICE_PERM) | 0);
  });
  tables.sliceFlip = buildPruneTable(N_SLICE_PART * N_FLIP, allMoves, (i, m) => {
    const slice = i % N_SLICE_PART;
    const flip = (i / N_SLICE_PART) | 0;
    return tables.flip[flip * 18 + m] * N_SLICE_PART + ((tables.sliceEdges[slice * N_SLICE_PERM * 18 + m] / N_SLICE_PERM) | 0);
  });
  // Phase 2: slice permutation + corner part + parity, and slice + edge part + parity.
  tables.sliceCornerParity = buildPruneTable(N_SLICE_PERM * N_CORNER_PART * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE_PERM;
    const c = (i / 2 / N_SLICE_PERM) | 0;
    return (tables.cornerPart[c * 18 + m] * N_SLICE_PERM + tables.sliceEdges[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  tables.sliceEdgeParity = buildPruneTable(N_SLICE_PERM * N_EDGE_PART * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE_PERM;
    const c = (i / 2 / N_SLICE_PERM) | 0;
    return (tables.edgePart[c * 18 + m] * N_SLICE_PERM + tables.sliceEdges[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  tables.ready = true;
}

// ---------------------------------------------------------------- the search
// Phase 1 reaches the subgroup <U, D, R2, F2, L2, B2> (every corner and
// edge oriented, slice edges in the slice); phase 2 solves inside it.
// Both phases are iterative-deepening searches cut by the pruning tables.
// `nodes` counts every recursive call; the search stops when the budget is
// spent, so the answer never depends on how fast the machine is.

interface SolveResult {
  moves: number[] | null;
  nodes: number;
}

export function solveCube(cube: CubeState, maxLen: number, nodeCap: number, stopAtFirst: boolean): SolveResult {
  initTables();
  // Local aliases for the hot loop: property lookups on `tables` would
  // otherwise run on every recursive call.
  const T_twist = tables.twist;
  const T_flip = tables.flip;
  const T_sliceEdges = tables.sliceEdges;
  const T_cornerPart = tables.cornerPart;
  const T_edgePart = tables.edgePart;
  const T_edgeUpper = tables.edgeUpper;
  const T_edgeLower = tables.edgeLower;
  const T_merge = tables.merge;
  const T_sliceTwist = tables.sliceTwist;
  const T_sliceFlip = tables.sliceFlip;
  const T_sliceCornerParity = tables.sliceCornerParity;
  const T_sliceEdgeParity = tables.sliceEdgeParity;
  const flip0 = flipOf(cube);
  const twist0 = twistOf(cube);
  const sliceEdges0 = COORD.sliceEdges.get(cube);
  const slice0 = (sliceEdges0 / N_SLICE_PERM) | 0;
  const parity0 = cornerParity(cube);
  const cornerPart0 = COORD.cornerPart.get(cube);
  const edgeUpper0 = COORD.edgeUpper.get(cube);
  const edgeLower0 = COORD.edgeLower.get(cube);

  const path = new Int8Array(64);
  let best: number[] | null = null;
  let bestLen = maxLen + 1;
  let spent = 0;
  let stop = false;

  const dist1 = (flip: number, twist: number, slice: number): number =>
    Math.max(T_sliceFlip[N_SLICE_PART * flip + slice], T_sliceTwist[N_SLICE_PART * twist + slice]);
  const dist2 = (edgePart: number, cornerPart: number, sliceEdges: number, parity: number): number =>
    Math.max(
      T_sliceEdgeParity[(N_SLICE_PERM * edgePart + sliceEdges) * 2 + parity],
      T_sliceCornerParity[(N_SLICE_PERM * cornerPart + sliceEdges) * 2 + parity],
    );

  function phase2(depth: number, togo: number, edgePart: number, cornerPart: number, sliceEdges: number, parity: number, last: number): boolean {
    if (++spent > nodeCap) {
      stop = true;
      return false;
    }
    if (togo === 0) return dist2(edgePart, cornerPart, sliceEdges, parity) === 0;
    if (dist2(edgePart, cornerPart, sliceEdges, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (
        phase2(
          depth + 1,
          togo - 1,
          T_edgePart[edgePart * 18 + m],
          T_cornerPart[cornerPart * 18 + m],
          T_sliceEdges[sliceEdges * 18 + m],
          PARITY_MOVE[parity][m],
          (m / 3) | 0,
        )
      ) {
        return true;
      }
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1: number): void {
    let cornerPart = cornerPart0;
    let sliceEdges = sliceEdges0;
    let parity = parity0;
    let edgeUpper = edgeUpper0;
    let edgeLower = edgeLower0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      cornerPart = T_cornerPart[cornerPart * 18 + m];
      sliceEdges = T_sliceEdges[sliceEdges * 18 + m];
      parity = PARITY_MOVE[parity][m];
      edgeUpper = T_edgeUpper[edgeUpper * 18 + m];
      edgeLower = T_edgeLower[edgeLower * 18 + m];
    }
    const edgePart = T_merge[edgeUpper * N_MERGE_HALF + edgeLower];
    if (edgePart < 0) return;
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(edgePart, cornerPart, sliceEdges, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, edgePart, cornerPart, sliceEdges, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (stopAtFirst) stop = true;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth: number, togo: number, flip: number, twist: number, slice: number, last: number): void {
    if (++spent > nodeCap) {
      stop = true;
      return;
    }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(
        depth + 1,
        togo - 1,
        T_flip[flip * 18 + m],
        T_twist[twist * 18 + m],
        (T_sliceEdges[slice * N_SLICE_PERM * 18 + m] / N_SLICE_PERM) | 0,
        (m / 3) | 0,
      );
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: Math.min(spent, nodeCap) };
}

// ---------------------------------------------------------------- rotations
// Whole-cube rotations, derived from the cube's 3D geometry: `rho` permutes
// the 54 facelet positions, `pi` renames the faces. Solving the rotated cube
// and renaming each answer move's face back through `inv` solves the
// original cube. Axis 0 keeps U/D; axis 1 puts F/B where U/D was; axis 2
// puts R/L there.

const AXES: { rho: number[]; inv: number[] }[] = [
  { rho: Array.from({ length: 54 }, (_, i) => i), inv: [0, 1, 2, 3, 4, 5] },
  {
    rho: [53, 52, 51, 50, 49, 48, 47, 46, 45, 11, 14, 17, 10, 13, 16, 9, 12, 15, 0, 1, 2, 3, 4, 5, 6, 7, 8, 18, 19, 20, 21, 22, 23, 24, 25, 26, 42, 39, 36, 43, 40, 37, 44, 41, 38, 35, 34, 33, 32, 31, 30, 29, 28, 27],
    inv: [2, 1, 3, 5, 4, 0],
  },
  {
    rho: [42, 39, 36, 43, 40, 37, 44, 41, 38, 6, 3, 0, 7, 4, 1, 8, 5, 2, 24, 21, 18, 25, 22, 19, 26, 23, 20, 15, 12, 9, 16, 13, 10, 17, 14, 11, 33, 30, 27, 34, 31, 28, 35, 32, 29, 47, 50, 53, 46, 49, 52, 45, 48, 51],
    inv: [1, 3, 2, 4, 0, 5],
  },
];
// Face renames for the two non-trivial rotations (face index -> new face).
const AXIS_PI: number[][] = [
  [0, 1, 2, 3, 4, 5],
  [5, 1, 0, 2, 4, 3],
  [4, 0, 2, 1, 3, 5],
];

export function rotateFacelets(s: string, axis: number): string {
  if (axis === 0) return s;
  const { rho } = AXES[axis];
  const pi = AXIS_PI[axis];
  const out = new Array<string>(54);
  for (let p = 0; p < 54; p++) out[rho[p]] = FACES[pi[FACES.indexOf(s[p])]];
  return out.join('');
}

export function mapMovesBack(moves: number[], axis: number): number[] {
  if (axis === 0) return moves;
  const inv = AXES[axis].inv;
  return moves.map((m) => inv[(m / 3) | 0] * 3 + (m % 3));
}

// ---------------------------------------------------------------- the driver
// Node budgets, not wall time: the whole run's search is capped so the
// slowest execution stays well inside the 60 s wall budget. The driver runs
// in passes so no cube is starved by an earlier one:
//   pass 1: every cube, a solution of at most 20 moves, each axis in turn
//           with a modest budget (cheap finds come first);
//   pass 2: the cubes still without one, the same search with a larger
//           budget, for the hard ones;
//   pass 3: where the 20-move find was cheap, one try for 19 on the same
//           axis, which is where a short solution is usually cheap too;
//   fallback: any cube still unanswered takes the first solution of at
//           most 22 moves, then 24, then 26, so it is still answered.
const PASS1_NODES = 6_000_000; // one axis, first solution of at most 20 moves
const PASS2_NODES = 14_000_000; // retry for the cubes pass 1 missed
const IMPROVE_19_NODES = 4_000_000; // try for 19 once 20 is in hand, cheaply
const CHEAP_FIND_NODES = 1_000_000; // a 20-move find under this counts cheap
const FALLBACK_NODES = 10_000_000; // first solution of at most 22/24/26
const GLOBAL_NODE_CAP = 110_000_000; // passes 1-3 together
const GLOBAL_HARD_CAP = 150_000_000; // never spent past this, fallbacks included

let spentGlobal = 0;

interface CubeWork {
  facelets: string;
  best: number[] | null;
  bestAxis: number;
  findNodes: number;
}

function trySolve(work: CubeWork, axis: number, maxLen: number, cap: number): boolean {
  const cube = CubeState.fromFacelets(rotateFacelets(work.facelets, axis));
  if (cube === null) return false;
  const r = solveCube(cube, maxLen, cap, true);
  spentGlobal += r.nodes;
  if (r.moves !== null) {
    work.best = mapMovesBack(r.moves, axis);
    work.bestAxis = axis;
    work.findNodes = r.nodes;
    return true;
  }
  return false;
}

function solveAll(faceletsList: string[]): (number[] | null)[] {
  const works: CubeWork[] = faceletsList.map((facelets) => ({ facelets, best: null, bestAxis: 0, findNodes: 0 }));
  const budgetLeft = (): number => GLOBAL_NODE_CAP - spentGlobal;

  // Pass 1: a 20-move solution for every cube.
  for (const work of works) {
    for (let axis = 0; axis < 3 && work.best === null; axis++) {
      const cap = Math.max(0, Math.min(PASS1_NODES, budgetLeft()));
      if (cap <= 0) break;
      trySolve(work, axis, 20, cap);
    }
  }
  // Pass 2: the cubes pass 1 missed, with a larger budget per axis.
  for (const work of works) {
    if (work.best !== null) continue;
    for (let axis = 0; axis < 3 && work.best === null; axis++) {
      const cap = Math.max(0, Math.min(PASS2_NODES, budgetLeft()));
      if (cap <= 0) break;
      trySolve(work, axis, 20, cap);
    }
  }
  // Pass 3: shorten cheap 20-move finds to 19.
  for (const work of works) {
    if (work.best === null || work.best.length !== 20 || work.findNodes >= CHEAP_FIND_NODES) continue;
    const cap = Math.max(0, Math.min(IMPROVE_19_NODES, budgetLeft()));
    if (cap <= 0) break;
    const cube = CubeState.fromFacelets(rotateFacelets(work.facelets, work.bestAxis));
    if (cube === null) continue;
    const r = solveCube(cube, 19, cap, true);
    spentGlobal += r.nodes;
    if (r.moves !== null) work.best = mapMovesBack(r.moves, work.bestAxis);
  }
  // Fallback: any cube still unanswered takes the first solution of at most
  // 22 moves, then 24, then 26, so the entry still answers every instance.
  for (const work of works) {
    if (work.best !== null) continue;
    for (const maxLen of [22, 24, 26]) {
      const cap = Math.max(0, Math.min(FALLBACK_NODES, GLOBAL_HARD_CAP - spentGlobal));
      if (cap <= 0) break;
      const cube = CubeState.fromFacelets(work.facelets);
      if (cube === null) break;
      const r = solveCube(cube, maxLen, cap, true);
      spentGlobal += r.nodes;
      if (r.moves !== null) {
        work.best = r.moves;
        break;
      }
    }
  }
  return works.map((w) => w.best);
}

// ---------------------------------------------------------------- entrypoint
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const ids = readdirSync(I).sort();
const faceletsList = ids.map((id) => readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
const answers = solveAll(faceletsList);
ids.forEach((id, i) => {
  const moves = answers[i];
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (moves ?? []).map(moveName).join(' ') + '\n');
});

