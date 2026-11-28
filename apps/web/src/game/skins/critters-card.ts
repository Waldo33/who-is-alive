import { PAL } from '@kto/assets';
import { canvas, dither } from '../pixels';
import type { Ctx } from '../pixels';
import { F } from '../sprites';
import { critterFrame } from './critters';
import type { CritterId } from './critters';
import { holoOver, holoSparks } from './shine';

/**
 * Витрина наборов-«темпераментов» в «Гардеробе»: площадка в крупном пикселе (×4, как сам зверёк — фон не
 * мельче героя), зверёк ×4 стоит, моргает, машет и танцует. Капибара — в горячем источнике с мандаринками,
 * Гусь — у пруда за забором, Бобр — у реки с плотиной.
 */
const CARD_W = 180;
const P = 4;

type Pose = { f: number; ms: number };
const blinkWave: Pose[] = [
  { f: F.D, ms: 900 },
  { f: F.D + 1, ms: 150 },
  { f: F.D, ms: 500 },
  ...[0, 1, 0, 1].map((i) => ({ f: F.WAVE + i, ms: 220 })),
  { f: F.D, ms: 400 },
];
const dance: Pose[] = [0, 1, 2].flatMap(() => [0, 1, 2, 3].map((i) => ({ f: F.DANCE + i, ms: 160 })));
const SEQ: Record<CritterId, Pose[]> = {
  // флегматик: подолгу стоит, моргает медленно, танцует один круг
  capybara: [{ f: F.D, ms: 1600 }, { f: F.D + 1, ms: 400 }, ...blinkWave, ...dance.slice(0, 4), { f: F.D, ms: 600 }],
  // холерик: вздрагивает, вскидывает крылья
  goose: [...blinkWave, { f: F.STARTLE, ms: 500 }, { f: F.STARTLE + 1, ms: 300 }, { f: F.FREEZE, ms: 700 }, { f: F.D, ms: 300 }, ...dance.slice(0, 8)],
  // сангвиник: танцует дольше всех
  beaver: [...blinkWave, ...dance, { f: F.D, ms: 300 }, ...dance],
};

function poseAt(id: CritterId, ms: number): number {
  const seq = SEQ[id];
  let t = ms % seq.reduce((a, p) => a + p.ms, 0);
  for (const p of seq) {
    if (t < p.ms) return p.f;
    t -= p.ms;
  }
  return F.D;
}

type Rect = (x: number, y: number, w: number, h: number, col: string) => void;

function backdrop(id: CritterId, R: Rect, b: Ctx, W: number, fl: number, ms: number): void {
  const k = Math.floor(ms / 100);
  if (id === 'capybara') {
    R(0, 0, W, fl, PAL.deep);
    dither(b, 0, 0, W, 6, PAL.pine);
    // камни по краю источника
    R(0, fl - 2, W, 4, PAL.steel);
    for (let x = 0; x < W; x += 3) R(x, fl - 2, 2, 1, PAL.slate);
    R(3, fl - 7, W - 6, 6, PAL.blue);
    for (let x = 4; x < W - 4; x += 4) R(x + ((k >> 2) % 2), fl - 7, 2, 1, PAL.cyan);
    // мандаринки покачиваются
    for (const [x, ph] of [[6, 0], [14, 1], [W - 9, 1], [W - 15, 0]]) {
      const dy = (k >> 2) % 2 === ph ? 0 : 1;
      R(x, fl - 7 + dy, 2, 2, PAL.orange);
      R(x + 1, fl - 8 + dy, 1, 1, PAL.green);
    }
    // пар
    for (let i = 0; i < 4; i++) {
      const x = i % 2 ? W - 6 - i : 4 + i;
      const y = fl - 10 - ((i * 3 + (k >> 1)) % 12);
      R(x, y, 1, 1, PAL.mist);
    }
  } else if (id === 'goose') {
    R(0, 0, W, fl, PAL.green);
    dither(b, 0, 0, W, 10, PAL.forest);
    // забор
    R(0, 12, W, 1, PAL.sand);
    for (let x = 1; x < W; x += 4) R(x, 9, 1, 7, PAL.sand);
    // пруд
    for (let y = 0; y < 6; y++) {
      const hw = Math.round(14 * Math.sqrt(1 - ((y - 2.5) / 3.2) ** 2));
      R(Math.round(W / 2) - hw, fl - 5 + y, hw * 2, 1, PAL.blue);
    }
    R(Math.round(W / 2) - 8 + ((k >> 3) % 3), fl - 3, 4, 1, PAL.cyan);
    // перо летит
    const fx = (k >> 1) % (W + 4);
    R(fx - 2, 4 + ((k >> 2) % 3), 2, 1, PAL.white);
  } else {
    R(0, 0, W, fl, PAL.forest);
    dither(b, 0, 0, W, 10, PAL.pine);
    for (const x of [2, W - 5]) R(x, 0, 3, fl - 6, PAL.umber);
    // река
    R(0, fl - 6, W, 6, PAL.navy);
    for (let x = 0; x < W; x += 5) R((x + (k >> 2)) % W, fl - 5 + (x % 2), 2, 1, PAL.blue);
    // плотина из брёвен слева
    for (let i = 0; i < 4; i++) {
      R(1 + i, fl - 9 + i * 2, 10, 2, i % 2 ? PAL.umber : PAL.brick);
      R(1 + i, fl - 9 + i * 2, 1, 2, PAL.tan);
    }
  }
}

/** Сцена набора-зверька: фон и сам зверёк ×4 с голограммой (премиальный скин). */
export function critterScene(g: Ctx, id: CritterId, ms: number, SY: number, SH: number, FLOOR: number): void {
  const k = Math.floor(ms / 100);
  const OX = -2;
  const W = Math.ceil((CARD_W - OX) / P);
  const H = Math.ceil(SH / P);
  const fl = Math.round((FLOOR - SY) / P);
  const { c, g: b } = canvas(W, H);
  const R: Rect = (x, y, w, h, col) => {
    b.fillStyle = col;
    b.fillRect(x, y, w, h);
  };
  backdrop(id, R, b, W, fl, ms);
  // прожектор: ступеньками по строкам
  b.fillStyle = 'rgba(254,231,97,0.10)';
  for (let y = 0; y <= fl; y++) {
    const hw = 4 + Math.floor((y * 9) / fl);
    b.fillRect(Math.round(W / 2) - hw, y, hw * 2, 1);
  }
  R(0, fl, W, H - fl, PAL.dusk);
  g.save();
  g.beginPath();
  g.rect(0, SY, CARD_W, SH);
  g.clip();
  g.drawImage(c, OX, SY, W * P, H * P);
  g.restore();
  const h = critterFrame(id, poseAt(id, ms));
  const x0 = Math.round(CARD_W / 2 - (h.width * P) / 2);
  const y0 = FLOOR + 2 - h.height * P;
  holoOver(h.getContext('2d') as Ctx, k, { x: 0, y: 0, w: h.width, h: h.height, k: 1 }, 0.12);
  g.drawImage(h, x0, y0, h.width * P, h.height * P);
  holoSparks(g, k, { x: x0, y: y0, w: h.width * P, h: h.height * P, k: P }, 2);
}
