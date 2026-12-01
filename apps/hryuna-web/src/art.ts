import { PAL, PLAYER_COLORS } from '@kto/assets';
import { B, GRASS, ROCK } from '@kto/hryuna-core';
import type { BldKind, UnitKind } from '@kto/hryuna-core';
import { canvas, ellipse, outlineOf, px } from './pixels';
import type { Ctx } from './pixels';

/**
 * Пиксельный арт «Хрюны» кодом: свиньи, постройки, волки, земля и трюфели. Цвета — только PAL.
 * Клетка карты — 16 пикселей (в симуляции 32), спрайты юнитов якорятся за середину ног.
 */

export const TILE = 16;
/** Сколько пикселей экрана в одном «пикселе» симуляции. */
export const SCALE = TILE / 32;

const NEUTRAL = PAL.slate;
export const teamColor = (owner: number): string => (owner >= 0 ? PLAYER_COLORS[owner % 4] : NEUTRAL);
/** Тень цвета команды — для полос и тени флага. */
const TEAM_DARK: Record<string, string> = {
  [PAL.red]: PAL.wine,
  [PAL.cyan]: PAL.blue,
  [PAL.yellow]: PAL.amber,
  [PAL.green]: PAL.forest,
  [NEUTRAL]: PAL.steel,
};
const teamDark = (owner: number): string => TEAM_DARK[teamColor(owner)] ?? PAL.steel;

function rect(g: Ctx, x: number, y: number, w: number, h: number, c: string): void {
  g.fillStyle = c;
  g.fillRect(x, y, w, h);
}

/** Нарисовать в чистом холсте и обвести контуром (спрайт на 2 пикселя больше). */
function sprite(w: number, h: number, draw: (g: Ctx) => void, ol: string = PAL.ink): HTMLCanvasElement {
  const a = canvas(w, h);
  draw(a.g);
  const b = canvas(w + 2, h + 2);
  outlineOf(a.g, w, h, b.g, 0, 0, ol);
  b.g.drawImage(a.c, 1, 1);
  return b.c;
}

/* ---------- Свиньи ---------- */

interface PigLook {
  body: string;
  dark: string;
  snout: string;
  tusk?: boolean;
  ridge?: boolean;
}
const PINK: PigLook = { body: PAL.coral, dark: PAL.orchid, snout: PAL.peach };
const BOAR: PigLook = { body: PAL.brick, dark: PAL.umber, snout: PAL.fawn, tusk: true, ridge: true };

/** Свинья 13×10, смотрит вправо. step: 0 стоит, 1 и 2 — шаги. */
function pig(g: Ctx, x: number, y: number, look: PigLook, team: string, step: number): void {
  // ноги
  const lf = step === 1 ? 1 : 0;
  const lb = step === 2 ? 1 : 0;
  rect(g, x + 2 - lb, y + 7, 1, 2, look.dark);
  rect(g, x + 4 + lb, y + 7, 1, 2, look.dark);
  rect(g, x + 7 - lf, y + 7, 1, 2, look.dark);
  rect(g, x + 9 + lf, y + 7, 1, 2, look.dark);
  // тело и голова
  ellipse(g, x + 5, y + 5, 4, 2, look.body);
  ellipse(g, x + 9, y + 4, 2, 2, look.body);
  rect(g, x + 2, y + 7, 7, 1, look.dark);
  if (look.ridge) for (let i = 2; i <= 8; i += 2) px(g, x + i, y + 2, look.dark);
  // хвостик
  px(g, x, y + 3, look.dark);
  px(g, x + 1, y + 4, look.dark);
  // пятачок, глаз, ухо
  rect(g, x + 11, y + 4, 2, 2, look.snout);
  px(g, x + 12, y + 4, PAL.wine);
  px(g, x + 10, y + 3, PAL.ink);
  px(g, x + 8, y + 1, look.dark);
  // повязка цвета команды
  rect(g, x + 7, y + 2, 4, 1, team);
  px(g, x + 6, y + 3, team);
  if (look.tusk) {
    px(g, x + 11, y + 6, PAL.white);
    px(g, x + 12, y + 7, PAL.white);
  }
}

type Frame = 0 | 1 | 2 | 3;
/** Кадры: 0 стоит, 1–2 идёт, 3 бьёт (у хрюкомбайна — копает). */
export const UNIT_FRAMES: readonly Frame[] = [0, 1, 2, 3];

function drawUnit(kind: UnitKind, owner: number, f: Frame): HTMLCanvasElement {
  const team = teamColor(owner);
  const step = f === 1 ? 1 : f === 2 ? 2 : 0;
  const bob = f === 1 ? 1 : 0;
  switch (kind) {
    case 'fork':
      return sprite(17, 11, (g) => {
        pig(g, 0, 1 + bob, PINK, team, step);
        const t = f === 3 ? 2 : 0;
        rect(g, 9 + t, 6 + bob, 5, 1, PAL.umber);
        rect(g, 14 + t, 4 + bob, 1, 5, PAL.mist);
        px(g, 15 + t, 4 + bob, PAL.mist);
        px(g, 15 + t, 6 + bob, PAL.mist);
        px(g, 15 + t, 8 + bob, PAL.mist);
      });
    case 'sling':
      return sprite(14, 13, (g) => {
        pig(g, 0, 3 + bob, PINK, team, step);
        if (f === 3) {
          rect(g, 10, 0, 1, 4, PAL.umber);
          px(g, 11, 0, PAL.amber);
          px(g, 12, 0, PAL.umber);
        } else {
          rect(g, 6, 1 + bob, 1, 3, PAL.umber);
          px(g, 5, 0 + bob, PAL.amber);
          px(g, 7, 0 + bob, PAL.umber);
        }
      });
    case 'boar':
      return sprite(15, 11, (g) => {
        pig(g, 1, 1 + bob, BOAR, team, step);
        if (f === 3) rect(g, 13, 6, 2, 1, PAL.white);
      });
    case 'harv':
      return sprite(17, 14, (g) => {
        // кузов и бункер
        rect(g, 1, 5, 12, 5, PAL.rust);
        rect(g, 1, 9, 12, 1, PAL.umber);
        rect(g, 2, 7, 10, 1, team);
        rect(g, 1, 3, 5, 2, PAL.umber);
        // кабина и свин за рулём
        rect(g, 7, 1, 5, 4, PAL.steel);
        rect(g, 8, 2, 3, 2, PAL.coral);
        px(g, 10, 2, PAL.ink);
        px(g, 11, 3, PAL.peach);
        // колёса
        const sp = f === 1 || f === 2 ? f - 1 : 0;
        ellipse(g, 4, 10, 2, 2, PAL.ink);
        px(g, 4 + sp, 10, PAL.slate);
        ellipse(g, 11, 11, 1, 1, PAL.ink);
        // ковш: опущен, когда копает
        const dig = f === 3 ? 2 : 0;
        rect(g, 13, 7 + dig, 3, 2, PAL.slate);
        px(g, 15, 9 + dig, PAL.mist);
      });
    case 'cycle':
      return sprite(17, 12, (g) => {
        ellipse(g, 3, 9, 2, 2, PAL.ink);
        ellipse(g, 13, 9, 2, 2, PAL.ink);
        px(g, 3, 9, PAL.slate);
        px(g, 13, 9, PAL.slate);
        rect(g, 3, 7, 11, 1, team);
        rect(g, 12, 4, 1, 4, PAL.steel);
        rect(g, 11, 3, 3, 1, PAL.steel);
        // седок
        ellipse(g, 7, 5, 3, 2, PAL.coral);
        ellipse(g, 10, 3, 2, 2, PAL.coral);
        rect(g, 9, 2, 3, 1, PAL.ink);
        px(g, 12, 3, PAL.peach);
        if (f === 3) {
          px(g, 15, 3, PAL.amber);
          px(g, 16, 3, PAL.yellow);
        }
        if (f === 1) px(g, 0, 8, PAL.sand);
      });
    case 'cat':
      return sprite(17, 14, (g) => {
        // рама и колёса
        rect(g, 2, 8, 12, 3, PAL.umber);
        rect(g, 2, 8, 12, 1, PAL.brick);
        rect(g, 3, 9, 10, 1, team);
        ellipse(g, 4, 11, 2, 2, PAL.ink);
        ellipse(g, 12, 11, 2, 2, PAL.ink);
        rect(g, 7, 4, 2, 4, PAL.umber);
        // рычаг с жёлудем
        if (f === 3) {
          rect(g, 8, 1, 6, 1, PAL.brick);
          px(g, 14, 0, PAL.amber);
        } else {
          rect(g, 2, 2, 7, 1, PAL.brick);
          px(g, 1, 1, PAL.amber);
          px(g, 2, 1, PAL.amber);
        }
        // свин-заряжающий
        ellipse(g, 14, 6, 2, 2, PAL.coral);
        px(g, 15, 5, PAL.ink);
        px(g, 16, 6, PAL.peach);
      });
    case 'wolf':
      return sprite(19, 11, (g) => {
        const lf = step === 1 ? 1 : 0;
        const lb = step === 2 ? 1 : 0;
        rect(g, 4 - lb, 7, 1, 3, PAL.steel);
        rect(g, 6 + lb, 7, 1, 3, PAL.steel);
        rect(g, 11 - lf, 7, 1, 3, PAL.steel);
        rect(g, 13 + lf, 7, 1, 3, PAL.steel);
        ellipse(g, 9, 5, 6, 2, PAL.slate);
        rect(g, 4, 3, 10, 1, PAL.steel);
        rect(g, 5, 7, 8, 1, PAL.mist);
        // хвост
        rect(g, 0, 3, 3, 1, PAL.steel);
        px(g, 0, 2, PAL.steel);
        // голова
        ellipse(g, 15, 4, 2, 2, PAL.slate);
        rect(g, 16, 5, 3, 1, PAL.slate);
        px(g, 18, 5, PAL.ink);
        px(g, 14, 1, PAL.steel);
        px(g, 15, 1, PAL.steel);
        px(g, 16, 3, PAL.red);
        if (f === 3) rect(g, 16, 6, 3, 1, PAL.white);
      });
    case 'boss':
      return sprite(29, 18, (g) => {
        const lf = step === 1 ? 1 : 0;
        const lb = step === 2 ? 1 : 0;
        rect(g, 6 - lb, 12, 2, 5, PAL.night);
        rect(g, 10 + lb, 12, 2, 5, PAL.night);
        rect(g, 17 - lf, 12, 2, 5, PAL.night);
        rect(g, 21 + lf, 12, 2, 5, PAL.night);
        ellipse(g, 14, 9, 10, 4, PAL.dusk);
        ellipse(g, 12, 6, 6, 2, PAL.night);
        rect(g, 7, 12, 13, 1, PAL.steel);
        rect(g, 0, 6, 5, 2, PAL.night);
        ellipse(g, 24, 6, 4, 4, PAL.dusk);
        rect(g, 25, 8, 4, 2, PAL.dusk);
        px(g, 28, 8, PAL.ink);
        rect(g, 22, 1, 2, 2, PAL.night);
        rect(g, 25, 1, 2, 2, PAL.night);
        px(g, 25, 5, PAL.red);
        px(g, 26, 5, PAL.magenta);
        // шрам
        px(g, 22, 4, PAL.mist);
        px(g, 23, 5, PAL.mist);
        if (f === 3) rect(g, 25, 10, 4, 1, PAL.white);
      });
  }
}

/* ---------- Постройки ---------- */

/** Сколько пикселей постройка выше своего основания (крыша, флаг). */
export const BLD_RISE: Record<BldKind, number> = { home: 12, silo: 10, trough: 2, pen: 6, shop: 12, yard: 8, tower: 18 };

function flag(g: Ctx, x: number, y: number, owner: number): void {
  rect(g, x, y, 1, 7, PAL.umber);
  rect(g, x + 1, y, 4, 3, teamColor(owner));
  rect(g, x + 1, y + 2, 4, 1, teamDark(owner));
}

function bricks(g: Ctx, x: number, y: number, w: number, h: number, a: string, b: string): void {
  rect(g, x, y, w, h, a);
  for (let j = 0; j < h; j += 3) {
    rect(g, x, y + j, w, 1, b);
    for (let i = (j / 3) % 2 ? 2 : 0; i < w; i += 5) px(g, x + i, y + j + 1, b);
  }
}

function drawBld(kind: BldKind, owner: number, tier: number): HTMLCanvasElement {
  const d = B[kind];
  const W = d.w * TILE;
  const rise = BLD_RISE[kind];
  const H = d.h * TILE + rise;
  const { c, g } = canvas(W, H);
  const base = H - d.h * TILE; // где начинается клетка основания
  // тень основания
  rect(g, 2, H - 3, W - 4, 3, PAL.forest);
  switch (kind) {
    case 'home': {
      const wall = tier === 3 ? PAL.rust : tier === 2 ? PAL.brick : PAL.tan;
      const wall2 = tier === 3 ? PAL.wine : tier === 2 ? PAL.umber : PAL.fawn;
      const roof = tier === 3 ? PAL.wine : tier === 2 ? PAL.clay : PAL.amber;
      const roof2 = tier === 3 ? PAL.plum : tier === 2 ? PAL.rust : PAL.yellow;
      // стены
      if (tier === 3) bricks(g, 5, 20, W - 10, H - 24, wall, wall2);
      else {
        rect(g, 5, 20, W - 10, H - 24, wall);
        for (let i = 7; i < W - 6; i += tier === 2 ? 3 : 4) rect(g, i, 20, 1, H - 24, wall2);
      }
      // крыша треугольником
      for (let y = 0; y < 18; y++) {
        const half = Math.floor((y * (W / 2 + 1)) / 18) + 1;
        rect(g, W / 2 - half, 4 + y, half * 2, 1, (y + (tier === 1 ? y >> 1 : 0)) % 3 === 0 ? roof2 : roof);
      }
      rect(g, 0, 21, W, 2, roof2);
      // дверь и окно
      rect(g, W / 2 - 4, H - 14, 8, 11, PAL.umber);
      rect(g, W / 2 - 3, H - 13, 6, 10, PAL.plum);
      px(g, W / 2 + 1, H - 8, PAL.amber);
      rect(g, 9, 27, 6, 6, PAL.ink);
      rect(g, 10, 28, 4, 4, PAL.amber);
      rect(g, W - 15, 27, 6, 6, PAL.ink);
      rect(g, W - 14, 28, 4, 4, PAL.amber);
      flag(g, W / 2 - 1, 0, owner);
      break;
    }
    case 'silo': {
      // два бочонка-силоса и навес
      for (const cx of [12, 36]) {
        rect(g, cx - 9, base - 2, 18, H - base - 1, PAL.umber);
        rect(g, cx - 8, base - 2, 16, H - base - 2, PAL.brick);
        for (let y = base + 2; y < H - 4; y += 5) rect(g, cx - 8, y, 16, 1, PAL.umber);
        ellipse(g, cx, base - 3, 8, 3, PAL.clay);
        ellipse(g, cx, base - 4, 6, 1, PAL.tan);
      }
      rect(g, 20, H - 14, 8, 10, PAL.umber);
      // трюфель на вывеске
      ellipse(g, 24, H - 20, 3, 2, PAL.plum);
      px(g, 23, H - 21, PAL.fawn);
      flag(g, 1, 0, owner);
      break;
    }
    case 'trough': {
      rect(g, 3, base + 8, W - 6, 14, PAL.umber);
      rect(g, 4, base + 9, W - 8, 4, PAL.amber);
      for (let i = 6; i < W - 6; i += 4) px(g, i, base + 10, PAL.yellow);
      rect(g, 4, base + 14, W - 8, 1, PAL.brick);
      rect(g, 4, base + 22, 2, 5, PAL.umber);
      rect(g, W - 6, base + 22, 2, 5, PAL.umber);
      rect(g, 6, base + 17, W - 12, 1, teamColor(owner));
      flag(g, W - 6, base - 2, owner);
      break;
    }
    case 'pen': {
      // домик и загон
      rect(g, 4, base + 4, 18, 14, PAL.tan);
      for (let y = 0; y < 8; y++) rect(g, 3 + (8 - y) - 2, base - 4 + y, 22 - 2 * (8 - y) + 4, 1, y % 2 ? PAL.clay : PAL.rust);
      rect(g, 10, base + 9, 6, 9, PAL.umber);
      for (let i = 1; i < W - 1; i += 4) rect(g, i, base + 18, 1, 10, PAL.umber);
      rect(g, 0, base + 20, W, 1, PAL.brick);
      rect(g, 0, base + 25, W, 1, PAL.brick);
      // пятачок из-за забора
      ellipse(g, 26, base + 22, 2, 2, PAL.coral);
      px(g, 27, base + 22, PAL.ink);
      flag(g, W - 7, base - 6, owner);
      break;
    }
    case 'shop': {
      rect(g, 4, 14, W - 8, H - 18, PAL.slate);
      for (let i = 6; i < W - 6; i += 5) rect(g, i, 14, 1, H - 18, PAL.steel);
      // скатная жестяная крыша
      for (let y = 0; y < 10; y++) rect(g, 2, 4 + y, W - 4, 1, y % 2 ? PAL.dusk : PAL.steel);
      // труба с дымком
      rect(g, W - 12, 0, 4, 6, PAL.umber);
      px(g, W - 11, 0, PAL.mist);
      // ворота и шестерёнка
      rect(g, W / 2 - 8, H - 18, 16, 15, PAL.ink);
      for (let y = H - 17; y < H - 3; y += 3) rect(g, W / 2 - 7, y, 14, 1, PAL.dusk);
      ellipse(g, 11, 22, 4, 4, PAL.amber);
      ellipse(g, 11, 22, 1, 1, PAL.slate);
      rect(g, 4, 16, W - 8, 1, teamColor(owner));
      flag(g, 3, 0, owner);
      break;
    }
    case 'yard': {
      // штабель досок, козлы и кран
      rect(g, 2, base + 16, 18, 8, PAL.tan);
      for (let y = base + 16; y < base + 24; y += 2) rect(g, 2, y, 18, 1, PAL.fawn);
      rect(g, 22, base + 2, 2, 24, PAL.umber);
      rect(g, 12, base + 2, 14, 2, PAL.umber);
      rect(g, 13, base + 4, 1, 6, PAL.slate);
      rect(g, 12, base + 10, 3, 2, PAL.steel);
      // молоток
      rect(g, 5, base + 8, 6, 3, PAL.slate);
      rect(g, 7, base + 11, 2, 5, PAL.umber);
      rect(g, 2, base + 25, 18, 1, teamColor(owner));
      flag(g, W - 6, 0, owner);
      break;
    }
    case 'tower': {
      // сторожка на сваях
      rect(g, 6, 18, 2, H - 20, PAL.umber);
      rect(g, W - 8, 18, 2, H - 20, PAL.umber);
      for (let y = 22; y < H - 4; y += 6) rect(g, 6, y, W - 12, 1, PAL.brick);
      rect(g, 3, 10, W - 6, 10, PAL.tan);
      rect(g, 6, 12, W - 12, 4, PAL.ink);
      rect(g, 8, 13, W - 16, 2, PAL.plum);
      for (let y = 0; y < 8; y++) rect(g, 1 + (8 - y), 2 + y, W - 2 - 2 * (8 - y), 1, y % 2 ? PAL.rust : PAL.clay);
      rect(g, 3, 18, W - 6, 1, teamColor(owner));
      flag(g, W / 2, 0, owner);
      break;
    }
  }
  return c;
}

/* ---------- Земля ---------- */

function hash(i: number, k: number): number {
  let h = (i * 374761393 + k * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Нарисовать клетку земли в (x, y). n — соседи [верх, низ, лево, право] того же типа. */
export function drawTile(g: Ctx, x: number, y: number, t: number, i: number, up: number, down: number): void {
  if (t === GRASS) {
    rect(g, x, y, TILE, TILE, PAL.green);
    for (let k = 0; k < 6; k++) {
      const a = hash(i, k);
      const b = hash(i, k + 9);
      px(g, x + Math.floor(a * TILE), y + Math.floor(b * TILE), k < 4 ? PAL.forest : PAL.yellow);
    }
    if (hash(i, 30) < 0.25) {
      const tx = x + 3 + Math.floor(hash(i, 31) * 9);
      const ty = y + 4 + Math.floor(hash(i, 32) * 8);
      px(g, tx, ty, PAL.forest);
      px(g, tx + 2, ty, PAL.forest);
      px(g, tx + 1, ty - 1, PAL.forest);
    }
    // край у песка — травяная кромка
    if (down !== GRASS && down !== ROCK) for (let k = 0; k < TILE; k++) if ((k + i) % 3) px(g, x + k, y + TILE - 1, PAL.forest);
    return;
  }
  // песок (и под камнями)
  rect(g, x, y, TILE, TILE, PAL.sand);
  for (let k = 0; k < 5; k++) px(g, x + Math.floor(hash(i, k) * TILE), y + Math.floor(hash(i, k + 7) * TILE), PAL.tan);
  if (up === GRASS) for (let k = 0; k < TILE; k++) if ((k + i) % 2) px(g, x + k, y, PAL.tan);
  if (t === ROCK) {
    const ox = Math.floor(hash(i, 20) * 3);
    ellipse(g, x + 8, y + 9, 6 + (ox > 1 ? 1 : 0), 5, PAL.dusk);
    ellipse(g, x + 8, y + 8, 5, 4, PAL.steel);
    ellipse(g, x + 7, y + 7, 3, 2, PAL.slate);
    px(g, x + 5 + ox, y + 6, PAL.mist);
  }
}

/** Трюфели на клетке: 1–3 шляпки по запасу. */
export function truffleStage(v: number): number {
  return v < 1 ? 0 : v < 150 ? 1 : v < 350 ? 2 : 3;
}
export function drawTruffles(g: Ctx, x: number, y: number, i: number, stage: number): void {
  for (let k = 0; k < stage; k++) {
    const tx = x + 3 + Math.floor(hash(i, 40 + k) * 9);
    const ty = y + 3 + Math.floor(hash(i, 50 + k) * 9);
    ellipse(g, tx, ty, 2, 1, PAL.plum);
    px(g, tx - 1, ty - 1, PAL.umber);
    px(g, tx, ty - 1, PAL.umber);
    px(g, tx - 1, ty, PAL.fawn);
  }
}

/* ---------- Иконки панели 12×12 ---------- */

export type IconId = BldKind | UnitKind | 'build' | 'army' | 'house' | 'stop' | 'cancel' | 'ok' | 'up' | 'truffle' | 'pop' | 'loop' | 'sell' | 'fix' | 'attack' | 'move' | 'half' | 'sound' | 'mute';

function drawIcon(id: IconId): HTMLCanvasElement {
  const ok = (g: Ctx, c: string) => {
    for (let k = 0; k < 4; k++) rect(g, 1 + k, 5 + k, 2, 2, c);
    for (let k = 0; k < 6; k++) rect(g, 5 + k, 7 - k, 2, 2, c);
  };
  return sprite(12, 12, (g) => {
    switch (id) {
      case 'build':
        rect(g, 2, 2, 7, 3, PAL.slate);
        rect(g, 2, 2, 7, 1, PAL.mist);
        rect(g, 5, 5, 2, 7, PAL.umber);
        break;
      case 'army':
        for (let k = 0; k < 9; k++) {
          px(g, 1 + k, 10 - k, PAL.mist);
          px(g, 10 - k, 10 - k, PAL.mist);
        }
        rect(g, 1, 1, 3, 1, PAL.mist);
        rect(g, 8, 1, 3, 1, PAL.mist);
        rect(g, 2, 9, 2, 2, PAL.umber);
        rect(g, 8, 9, 2, 2, PAL.umber);
        break;
      case 'house':
        for (let y = 0; y < 5; y++) rect(g, 5 - y, 1 + y, 2 + 2 * y, 1, PAL.amber);
        rect(g, 2, 6, 8, 5, PAL.tan);
        rect(g, 5, 8, 2, 3, PAL.umber);
        break;
      case 'half':
        // отряд пополам: слева — кто останется в выборе (светлые), справа — остальные, между ними — черта
        for (const [x, y] of [[1, 2], [3, 5], [1, 8]]) rect(g, x, y, 2, 2, PAL.white);
        for (const [x, y] of [[9, 2], [7, 5], [9, 8]]) rect(g, x, y, 2, 2, PAL.slate);
        for (let y = 0; y < 12; y += 3) rect(g, 5, y, 2, 2, PAL.yellow);
        break;
      case 'stop':
        rect(g, 2, 2, 8, 8, PAL.red);
        rect(g, 4, 4, 4, 4, PAL.wine);
        break;
      case 'cancel':
        for (let k = 0; k < 8; k++) {
          rect(g, 2 + k, 2 + k, 1, 1, PAL.red);
          rect(g, 3 + k, 2 + k, 1, 1, PAL.red);
          rect(g, 9 - k, 2 + k, 1, 1, PAL.red);
          rect(g, 10 - k, 2 + k, 1, 1, PAL.red);
        }
        break;
      case 'ok':
        ok(g, PAL.green);
        break;
      case 'up':
        for (let y = 0; y < 5; y++) rect(g, 5 - y, 1 + y, 2 + 2 * y, 1, PAL.yellow);
        rect(g, 4, 6, 4, 5, PAL.yellow);
        break;
      case 'loop':
        rect(g, 2, 2, 8, 2, PAL.cyan);
        rect(g, 2, 8, 8, 2, PAL.cyan);
        rect(g, 2, 2, 2, 6, PAL.cyan);
        rect(g, 8, 4, 2, 6, PAL.cyan);
        px(g, 10, 1, PAL.cyan);
        break;
      case 'sell':
        ellipse(g, 6, 6, 4, 4, PAL.amber);
        rect(g, 5, 3, 2, 6, PAL.umber);
        break;
      case 'fix':
        rect(g, 2, 7, 6, 2, PAL.slate);
        rect(g, 6, 3, 2, 6, PAL.slate);
        rect(g, 7, 2, 3, 2, PAL.mist);
        break;
      case 'attack':
        // вилы наискосок: черенок и зубья
        for (let k = 0; k < 6; k++) rect(g, 1 + k, 9 - k, 2, 2, PAL.umber);
        rect(g, 6, 2, 4, 2, PAL.mist);
        rect(g, 8, 4, 2, 2, PAL.mist);
        rect(g, 7, 0, 1, 3, PAL.mist);
        rect(g, 9, 0, 1, 2, PAL.mist);
        rect(g, 10, 2, 2, 1, PAL.mist);
        rect(g, 10, 4, 2, 1, PAL.mist);
        break;
      case 'sound':
      case 'mute':
        rect(g, 1, 4, 3, 4, PAL.mist);
        for (let k = 0; k < 3; k++) rect(g, 4 + k, 3 - k, 1, 6 + 2 * k, PAL.mist);
        if (id === 'sound') {
          rect(g, 8, 5, 1, 2, PAL.mist);
          rect(g, 10, 3, 1, 6, PAL.mist);
        } else
          for (let k = 0; k < 4; k++) {
            px(g, 8 + k, 4 + k, PAL.red);
            px(g, 11 - k, 4 + k, PAL.red);
          }
        break;
      case 'move':
        rect(g, 1, 5, 7, 2, PAL.green);
        for (let k = 0; k < 4; k++) rect(g, 7 + k, 2 + k, 1, 8 - 2 * k, PAL.green);
        break;
      case 'truffle':
        ellipse(g, 6, 7, 4, 3, PAL.plum);
        ellipse(g, 5, 6, 2, 1, PAL.umber);
        px(g, 4, 5, PAL.fawn);
        break;
      case 'pop':
        ellipse(g, 6, 6, 4, 4, PAL.coral);
        rect(g, 4, 6, 4, 3, PAL.peach);
        px(g, 5, 7, PAL.wine);
        px(g, 7, 7, PAL.wine);
        px(g, 4, 4, PAL.ink);
        px(g, 8, 4, PAL.ink);
        px(g, 2, 2, PAL.orchid);
        px(g, 10, 2, PAL.orchid);
        break;
      default: {
        // юнит или постройка — уменьшенный рисунок
        const src = (B as Record<string, unknown>)[id] ? drawBldIcon(id as BldKind) : drawUnit(id as UnitKind, 0, 0);
        const ox = Math.floor((12 - src.width) / 2);
        const oy = Math.floor((12 - src.height) / 2);
        g.drawImage(src, ox, Math.max(0, oy));
      }
    }
  });
}

/** Постройка в иконку 12×12: свой маленький рисунок. */
function drawBldIcon(k: BldKind): HTMLCanvasElement {
  const { c, g } = canvas(12, 12);
  const roofTri = (col: string, col2: string) => {
    for (let y = 0; y < 5; y++) rect(g, 5 - y, y, 2 + 2 * y, 1, y % 2 ? col2 : col);
  };
  switch (k) {
    case 'home':
      roofTri(PAL.amber, PAL.yellow);
      rect(g, 1, 5, 10, 6, PAL.tan);
      rect(g, 5, 7, 2, 4, PAL.umber);
      break;
    case 'silo':
      rect(g, 1, 3, 4, 8, PAL.brick);
      rect(g, 7, 3, 4, 8, PAL.brick);
      rect(g, 1, 2, 4, 1, PAL.clay);
      rect(g, 7, 2, 4, 1, PAL.clay);
      rect(g, 5, 7, 2, 4, PAL.umber);
      break;
    case 'trough':
      rect(g, 0, 5, 12, 4, PAL.umber);
      rect(g, 1, 5, 10, 2, PAL.amber);
      rect(g, 1, 9, 1, 2, PAL.umber);
      rect(g, 10, 9, 1, 2, PAL.umber);
      break;
    case 'pen':
      roofTri(PAL.rust, PAL.clay);
      rect(g, 2, 5, 8, 3, PAL.tan);
      for (let i = 0; i < 12; i += 3) rect(g, i, 8, 1, 4, PAL.umber);
      rect(g, 0, 9, 12, 1, PAL.brick);
      break;
    case 'shop':
      rect(g, 0, 2, 12, 3, PAL.steel);
      rect(g, 1, 5, 10, 6, PAL.slate);
      rect(g, 4, 7, 4, 4, PAL.ink);
      rect(g, 9, 0, 2, 2, PAL.umber);
      break;
    case 'yard':
      rect(g, 1, 7, 7, 4, PAL.tan);
      rect(g, 9, 1, 2, 10, PAL.umber);
      rect(g, 4, 1, 6, 1, PAL.umber);
      rect(g, 4, 2, 1, 3, PAL.slate);
      break;
    case 'tower':
      for (let y = 0; y < 3; y++) rect(g, 3 - y, y, 6 + 2 * y, 1, PAL.clay);
      rect(g, 1, 3, 10, 3, PAL.tan);
      rect(g, 3, 4, 6, 1, PAL.ink);
      rect(g, 2, 6, 1, 6, PAL.umber);
      rect(g, 9, 6, 1, 6, PAL.umber);
      break;
  }
  return c;
}

/* ---------- Мелкий шрифт для чисел 3×5 ---------- */

const DIGITS: Record<string, string[]> = {
  '0': ['###', '#.#', '#.#', '#.#', '###'],
  '1': ['.#.', '##.', '.#.', '.#.', '###'],
  '2': ['###', '..#', '###', '#..', '###'],
  '3': ['###', '..#', '.##', '..#', '###'],
  '4': ['#.#', '#.#', '###', '..#', '..#'],
  '5': ['###', '#..', '###', '..#', '###'],
  '6': ['###', '#..', '###', '#.#', '###'],
  '7': ['###', '..#', '.#.', '.#.', '.#.'],
  '8': ['###', '#.#', '###', '#.#', '###'],
  '9': ['###', '#.#', '###', '..#', '###'],
  '/': ['..#', '..#', '.#.', '#..', '#..'],
  ':': ['...', '.#.', '...', '.#.', '...'],
  '+': ['...', '.#.', '###', '.#.', '...'],
  x: ['...', '#.#', '.#.', '#.#', '...'],
  '-': ['...', '...', '###', '...', '...'],
};
export const TINY_CHARS = Object.keys(DIGITS).join('');

/** Лист глифов мелкого шрифта одним цветом, по 4 пикселя на знак (3 + промежуток), с контуром. */
export function tinyFontSheet(color: string): HTMLCanvasElement {
  const chars = TINY_CHARS;
  const { c, g } = canvas(chars.length * 5, 7);
  [...chars].forEach((ch, n) => {
    const a = canvas(3, 5);
    DIGITS[ch].forEach((row, y) => [...row].forEach((v, x) => v === '#' && px(a.g, x, y, color)));
    outlineOf(a.g, 3, 5, g, n * 5, 0, PAL.ink);
    g.drawImage(a.c, n * 5 + 1, 1);
  });
  return c;
}

/* ---------- Сборка в текстуры Phaser ---------- */

export interface ArtSink {
  add(key: string, c: HTMLCanvasElement): void;
}

export const UNIT_KEY = (k: UnitKind, owner: number, f: number): string => `hu-${k}-${owner}-${f}`;
export const BLD_KEY = (k: BldKind, owner: number, tier: number): string => `hb-${k}-${owner}-${k === 'home' ? tier : 1}`;
export const ICON_KEY = (id: IconId): string => `hi-${id}`;

const UNIT_KINDS: readonly UnitKind[] = ['harv', 'fork', 'sling', 'cycle', 'boar', 'cat'];
const BLD_KINDS: readonly BldKind[] = ['home', 'silo', 'trough', 'pen', 'shop', 'yard', 'tower'];
const ICONS: readonly IconId[] = ['build', 'army', 'house', 'stop', 'cancel', 'ok', 'up', 'truffle', 'pop', 'loop', 'sell', 'fix', 'attack', 'move', 'half', 'sound', 'mute', ...UNIT_KINDS, ...BLD_KINDS];

/** Все спрайты: юниты 4 команд × 4 кадра, волки, постройки (дом — по уровням), иконки. */
export function buildArt(sink: ArtSink): void {
  for (let o = 0; o < 4; o++) {
    for (const k of UNIT_KINDS) for (const f of UNIT_FRAMES) sink.add(UNIT_KEY(k, o, f), drawUnit(k, o, f));
    for (const k of BLD_KINDS) {
      if (k === 'home') for (const t of [1, 2, 3]) sink.add(BLD_KEY(k, o, t), drawBld(k, o, t));
      else sink.add(BLD_KEY(k, o, 1), drawBld(k, o, 1));
    }
  }
  for (const k of ['wolf', 'boss'] as const) for (const f of UNIT_FRAMES) sink.add(UNIT_KEY(k, -1, f), drawUnit(k, -1, f));
  for (const id of ICONS) sink.add(ICON_KEY(id), drawIcon(id));
}

/** Для листа спрайтов (проверка глазами). */
export const _draw = { unit: drawUnit, bld: drawBld, icon: drawIcon };
