import { GRASS, MH, MW, N, ROCK, SAND } from './rules';

/** xorshift32 — тот же генератор, что в прототипе: одно зерно → одна и та же карта и тот же матч. */
export function rng(seed: number): () => number {
  let s = seed >>> 0 || 0x1234567;
  return function () {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

export interface GameMap {
  seed: number;
  /** Тип клетки: SAND / GRASS / ROCK. Меняется дёрном (песок → трава). */
  terr: Uint8Array;
  /** Трюфели сейчас. */
  tru: Float32Array;
  /** Трюфели в начале (до них поля отрастают). */
  tru0: Uint16Array;
  /** Клетки с трюфелями (растёт от грибниц). */
  fields: number[];
}

/** Карта: генерируем четверть 48×48 и зеркалим, чтобы старты были честными. */
export function genMap(seed: number): GameMap {
  const R = rng(seed * 7919 + 13);
  const Q = 48;
  function noise(cell: number): (x: number, y: number) => number {
    const n = Math.ceil(Q / cell) + 2;
    const g = new Float32Array(n * n);
    for (let i = 0; i < g.length; i++) g[i] = R();
    return (x, y) => {
      const fx = x / cell;
      const fy = y / cell;
      const ix = fx | 0;
      const iy = fy | 0;
      let tx = fx - ix;
      let ty = fy - iy;
      tx = tx * tx * (3 - 2 * tx);
      ty = ty * ty * (3 - 2 * ty);
      const a = g[iy * n + ix];
      const b = g[iy * n + ix + 1];
      const c = g[(iy + 1) * n + ix];
      const d = g[(iy + 1) * n + ix + 1];
      return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
    };
  }
  const n1 = noise(9);
  const n2 = noise(4);
  const n3 = noise(7);
  const q = new Uint8Array(Q * Q);
  const qt = new Float32Array(Q * Q);
  const BX = 9.5;
  const BY = 9.5;
  for (let y = 0; y < Q; y++)
    for (let x = 0; x < Q; x++) {
      const nz = n1(x, y) * 0.65 + n2(x, y) * 0.35;
      const d = Math.hypot(x + 0.5 - BX, y + 0.5 - BY);
      let t = SAND;
      if (d < 10 || d < 12 + (nz - 0.5) * 6) t = GRASS;
      else if (d > 19 && n3(x, y) > 0.66) t = GRASS;
      if (t === SAND && d > 14.5 && nz > 0.63 && n2(x, y) > 0.42) t = ROCK;
      q[y * Q + x] = t;
    }
  const fields: [number, number, number, number][] = [
    [8 + R() * 3, 25 + R() * 3, 4.2, 440],
    [25 + R() * 3, 8 + R() * 3, 4.2, 440],
    [35 + R() * 5, 35 + R() * 5, 6, 560],
    [17 + R() * 6, 38 + R() * 5, 3.8, 400],
    [38 + R() * 5, 17 + R() * 6, 3.8, 400],
  ];
  for (const [fx, fy, rad, amt] of fields) {
    for (let y = Math.max(0, (fy - rad - 2) | 0); y <= Math.min(Q - 1, (fy + rad + 2) | 0); y++)
      for (let x = Math.max(0, (fx - rad - 2) | 0); x <= Math.min(Q - 1, (fx + rad + 2) | 0); x++) {
        const d = Math.hypot(x + 0.5 - fx, y + 0.5 - fy) + (n2(x, y) - 0.5) * 1.6;
        if (d >= rad) continue;
        if (Math.hypot(x + 0.5 - BX, y + 0.5 - BY) < 13.5) continue;
        const i = y * Q + x;
        q[i] = SAND;
        qt[i] = Math.max(qt[i], Math.round(120 + amt * (1 - d / rad)));
      }
  }
  // связность: от базы должен быть путь в центр карты
  const reach = (): boolean => {
    const seen = new Uint8Array(Q * Q);
    const st = [9 * Q + 9];
    seen[9 * Q + 9] = 1;
    while (st.length) {
      const i = st.pop()!;
      const x = i % Q;
      const y = (i / Q) | 0;
      if (x === Q - 1 && y === Q - 1) return true;
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= Q || ny >= Q) continue;
        const j = ny * Q + nx;
        if (seen[j] || q[j] === ROCK) continue;
        seen[j] = 1;
        st.push(j);
      }
    }
    return false;
  };
  if (!reach())
    for (let k = 0; k <= 80; k++) {
      const x = Math.round(9 + (38 * k) / 80);
      const y = Math.round(9 + (38 * k) / 80);
      for (const [dx, dy] of [
        [0, 0],
        [1, 0],
        [0, 1],
      ]) {
        const xx = Math.min(Q - 1, x + dx);
        const yy = Math.min(Q - 1, y + dy);
        if (q[yy * Q + xx] === ROCK) q[yy * Q + xx] = SAND;
      }
    }
  const terr = new Uint8Array(N);
  const tru0 = new Uint16Array(N);
  for (let y = 0; y < MH; y++)
    for (let x = 0; x < MW; x++) {
      const qx = x < Q ? x : MW - 1 - x;
      const qy = y < Q ? y : MH - 1 - y;
      terr[y * MW + x] = q[qy * Q + qx];
      tru0[y * MW + x] = qt[qy * Q + qx];
    }
  const tru = Float32Array.from(tru0);
  const fl: number[] = [];
  for (let i = 0; i < N; i++) if (tru0[i] > 0) fl.push(i);
  return { seed, terr, tru, tru0, fields: fl };
}
