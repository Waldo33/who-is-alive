import { MH, MW, N, ROCK, SAND, T } from './rules';
import type { Game, WalkMode } from './types';

/** Поиск пути: A* по клеткам, 8 направлений, со сглаживанием по прямой видимости. */

// общие буферы: симуляция однопоточная, поиск не прерывается
const A = {
  g: new Float32Array(N),
  from: new Int32Array(N),
  stamp: new Uint32Array(N),
  closed: new Uint32Array(N),
  cur: 0,
  heap: new Int32Array(N * 8),
  hf: new Float32Array(N * 8),
  hn: 0,
};

function hpush(i: number, f: number): void {
  let k = A.hn++;
  A.heap[k] = i;
  A.hf[k] = f;
  while (k > 0) {
    const p = (k - 1) >> 1;
    if (A.hf[p] <= f) break;
    A.heap[k] = A.heap[p];
    A.hf[k] = A.hf[p];
    A.heap[p] = i;
    A.hf[p] = f;
    k = p;
  }
}

function hpop(): number {
  const top = A.heap[0];
  A.hn--;
  if (A.hn > 0) {
    const i = A.heap[A.hn];
    const f = A.hf[A.hn];
    let k = 0;
    for (;;) {
      const l = 2 * k + 1;
      const r = l + 1;
      let m = k;
      let mf = f;
      if (l < A.hn && A.hf[l] < mf) {
        m = l;
        mf = A.hf[l];
      }
      if (r < A.hn && A.hf[r] < mf) {
        m = r;
        mf = A.hf[r];
      }
      if (m === k) break;
      A.heap[k] = A.heap[m];
      A.hf[k] = A.hf[m];
      k = m;
    }
    A.heap[k] = i;
    A.hf[k] = f;
  }
  return top;
}

type Grid = Pick<Game, 'map' | 'occ' | 'zone'>;

export function walk(G: Grid, i: number, mode: WalkMode): boolean {
  if (i < 0 || i >= N) return false;
  const t = G.map.terr[i];
  if (t === ROCK || G.occ[i] !== 0) return false;
  if (mode === 2) return !G.zone[i];
  return mode !== 1 || t === SAND;
}

export function nearestWalk(G: Grid, g: number, mode: WalkMode, s: number): number {
  const gx = g % MW;
  const gy = (g / MW) | 0;
  const sx = s % MW;
  const sy = (s / MW) | 0;
  for (let r = 1; r <= 9; r++) {
    let best = -1;
    let bd = Infinity;
    for (let y = gy - r; y <= gy + r; y++)
      for (let x = gx - r; x <= gx + r; x++) {
        if (Math.max(Math.abs(x - gx), Math.abs(y - gy)) !== r) continue;
        if (x < 0 || y < 0 || x >= MW || y >= MH) continue;
        const j = y * MW + x;
        if (!walk(G, j, mode)) continue;
        const d = (x - sx) * (x - sx) + (y - sy) * (y - sy) + ((x - gx) * (x - gx) + (y - gy) * (y - gy)) * 4;
        if (d < bd) {
          bd = d;
          best = j;
        }
      }
    if (best >= 0) return best;
  }
  return -1;
}

export function los(G: Grid, a: number, b: number, mode: WalkMode): boolean {
  const ax = (a % MW) + 0.5;
  const ay = ((a / MW) | 0) + 0.5;
  const bx = (b % MW) + 0.5;
  const by = ((b / MW) | 0) + 0.5;
  const d = Math.hypot(bx - ax, by - ay);
  const n = Math.ceil(d / 0.3);
  for (let k = 1; k < n; k++) {
    const x = ax + ((bx - ax) * k) / n;
    const y = ay + ((by - ay) * k) / n;
    const i = (y | 0) * MW + (x | 0);
    if (i !== a && i !== b && !walk(G, i, mode)) return false;
  }
  return true;
}

export function findPath(G: Grid, s: number, g: number, mode: WalkMode): number[] | null {
  if (!walk(G, g, mode)) {
    g = nearestWalk(G, g, mode, s);
    if (g < 0) return null;
  }
  if (s === g) return [g];
  if (los(G, s, g, mode)) return [g];
  const st = ++A.cur;
  A.hn = 0;
  const gx = g % MW;
  const gy = (g / MW) | 0;
  A.stamp[s] = st;
  A.g[s] = 0;
  A.from[s] = -1;
  hpush(s, 0);
  let best = s;
  let bestH = Infinity;
  let exp = 0;
  let found = false;
  while (A.hn > 0) {
    const i = hpop();
    if (A.closed[i] === st) continue;
    A.closed[i] = st;
    if (i === g) {
      found = true;
      break;
    }
    if (++exp > 7000) break;
    const ix = i % MW;
    const iy = (i / MW) | 0;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = ix + dx;
        const ny = iy + dy;
        if (nx < 0 || ny < 0 || nx >= MW || ny >= MH) continue;
        const j = ny * MW + nx;
        if (!walk(G, j, mode)) continue;
        if (dx && dy && (!walk(G, iy * MW + nx, mode) || !walk(G, ny * MW + ix, mode))) continue;
        const ng = A.g[i] + (dx && dy ? 1.4142 : 1);
        if (A.stamp[j] !== st || ng < A.g[j]) {
          A.stamp[j] = st;
          A.g[j] = ng;
          A.from[j] = i;
          const hx = Math.abs(nx - gx);
          const hy = Math.abs(ny - gy);
          const h = Math.max(hx, hy) + 0.4142 * Math.min(hx, hy);
          hpush(j, ng + h * 1.001);
          if (h < bestH) {
            bestH = h;
            best = j;
          }
        }
      }
  }
  const end = found ? g : best;
  if (end === s) return null;
  const raw: number[] = [];
  for (let i = end; i !== s && i >= 0; i = A.from[i]) raw.push(i);
  raw.reverse();
  const out: number[] = [];
  let cur = s;
  let k = 0;
  while (k < raw.length) {
    let far = k;
    for (let j = Math.min(raw.length - 1, k + 14); j > k; j--)
      if (los(G, cur, raw[j], mode)) {
        far = j;
        break;
      }
    out.push(raw[far]);
    cur = raw[far];
    k = far + 1;
  }
  return out;
}

export const tileOf = (x: number, y: number): number =>
  Math.max(0, Math.min(MH - 1, (y / T) | 0)) * MW + Math.max(0, Math.min(MW - 1, (x / T) | 0));
export const tcx = (i: number): number => ((i % MW) + 0.5) * T;
export const tcy = (i: number): number => (((i / MW) | 0) + 0.5) * T;
