import { PAL } from '@kto/assets';
import type { Arms, Face, Legs, View } from '../themes/types';
import { frameSpec } from '../sprites';
import { canvas, outlineOf } from '../pixels';

/**
 * Скин «Снеговик» — награда «Новогодней премьеры» за 60 контрамарок, не продаётся (решение владельца 28.11.2026).
 * Два снежных кома, ведро на голове, нос-морковка, красный шарф, руки-веточки. Позы — от человечка (`frameSpec`):
 * руки-веточки повторяют руки, вид сбоку — морковкой вперёд, на ходу снеговик подпрыгивает (ног нет).
 * Кадр того же размера, что у Кот-банана (16×28 + контур = 18×30, ноги на 28-й строке, середина — 9-й столбец),
 * чтобы скин вставал на место человечка так же. Без DOM: холсты — из pixels.ts (фильм рисует сервер).
 */
export const SN_W = 18;
export const SN_H = 30;
const W = 16;
const H = 28;

/** Веточка: точки [dx от середины, y] для левой (для смотрящего) руки; правая — зеркально. Последние — развилка. */
const TWIG: Record<string, [number, number][]> = {
  down: [[-5, 17], [-6, 18], [-7, 19], [-8, 20], [-7, 21]],
  up: [[-5, 16], [-6, 15], [-7, 14], [-7, 13], [-8, 12], [-6, 12]],
  out: [[-5, 17], [-6, 16], [-7, 16], [-8, 15], [-8, 17]],
  spread: [[-5, 16], [-6, 15], [-7, 14], [-8, 13], [-8, 15]],
};
/** Вид сбоку (морковкой в +x): одна ближняя веточка. */
const SIDE_TWIG: Record<'down' | 'guard' | 'jab', [number, number][]> = {
  down: [[-1, 17], [-2, 18], [-3, 19], [-3, 20], [-4, 19]],
  guard: [[2, 17], [3, 16], [4, 15], [5, 15], [4, 14]],
  jab: [[3, 17], [4, 17], [5, 17], [6, 17], [7, 16], [7, 18]],
};

function twigsOf(view: View, arms: Arms, face: Face): [string, string] | keyof typeof SIDE_TWIG {
  if (view === 'S') return arms === 'guard' || arms === 'jab' ? arms : 'down';
  if (arms === 'up') return ['up', 'up'];
  if (arms === 'leftUp') return ['up', 'down'];
  if (arms === 'rightUp') return ['down', 'up'];
  if (arms === 'waveA') return ['down', 'out'];
  if (arms === 'waveB') return ['down', 'up'];
  if (face === 'wide') return ['spread', 'spread'];
  return ['down', 'down'];
}

const hop = (legs: Legs) => (legs === 'idle' ? 0 : -1);

/**
 * Кадр Снеговика: кадр человечка `frame` (F.*), вид `view`; `shift` — сдвиг по x (танец), `outline` — цвет
 * контура (чёрный; цвет игрока — вторым кольцом снаружи, как у людей).
 */
export function snowmanFrame(frame: number, view: View, shift = 0, headDy = 0, outline: string = PAL.ink): HTMLCanvasElement {
  const { c, g } = canvas(W, H);
  const spec = frameSpec(frame);
  const dy = hop(spec.legs) + headDy;
  const cx = 8 + shift;
  const P = (x: number, y: number, col: string) => {
    g.fillStyle = col;
    g.fillRect(x, y + dy, 1, 1);
  };
  const flip = view === 'S' ? 1 : 0;
  // комья: туловище и голова; тень — справа снизу (свет слева сверху, как у прожектора)
  const ball = (ox: number, oy: number, r: number, y0: number, y1: number) => {
    for (let y = y0; y <= y1; y++)
      for (let x = 0; x < W; x++) {
        const u = (x + 0.5 - ox) / r;
        const v = (y + 0.5 - oy) / r;
        const d = u * u + v * v;
        if (d > 1) continue;
        P(x, y, u * 0.7 + v * 0.7 > 0.75 ? PAL.slate : u + v > 0.55 || d > 0.82 ? PAL.mist : PAL.white);
      }
  };
  ball(cx, 21.5, 6.4, 15, H - 1);
  ball(cx, 10, 4.7, 5, 14);
  // ведро: эмаль синяя, блик слева, тень справа, ободок снизу
  for (let y = 1; y <= 5; y++) {
    const half = y === 5 ? 4 : 3;
    for (let x = cx - half; x < cx + half; x++) P(x, y, y === 5 ? PAL.navy : x === cx - half + 1 ? PAL.cyan : x >= cx + half - 2 ? PAL.navy : PAL.blue);
  }
  P(cx - 1, 0, PAL.steel); P(cx, 0, PAL.steel);
  // шарф: красный, по шее, с хвостом на груди (спиной — на спине)
  for (let x = cx - 4; x < cx + 4; x++) {
    P(x, 14, PAL.red);
    P(x, 15, x % 2 ? PAL.wine : PAL.red);
  }
  const tail = view === 'U' ? cx - 2 : flip ? cx - 3 : cx + 1;
  for (const [x, y, col] of [[0, 16, PAL.red], [1, 16, PAL.wine], [0, 17, PAL.red], [1, 17, PAL.wine], [0, 18, PAL.red], [0, 19, PAL.wine], [1, 19, PAL.red]] as [number, number, string][]) P(tail + x, y, col);
  if (view !== 'U') {
    const f = spec.face;
    if (view === 'D') {
      // глаза-угольки, нос-морковка, улыбка угольками, пуговицы
      if (f === 'blink' || f === 'happy') {
        P(cx - 3, 9, PAL.ink); P(cx - 2, 8, PAL.ink); P(cx + 1, 8, PAL.ink); P(cx + 2, 9, PAL.ink);
      } else if (f === 'dizzy') {
        P(cx - 3, 8, PAL.ink); P(cx - 2, 9, PAL.ink); P(cx + 1, 9, PAL.ink); P(cx + 2, 8, PAL.ink);
      } else {
        P(cx - 2, 8, PAL.ink); P(cx + 1, 8, PAL.ink);
        if (f === 'wide') { P(cx - 2, 7, PAL.ink); P(cx + 1, 7, PAL.ink); }
      }
      P(cx - 1, 10, PAL.orange); P(cx, 10, PAL.orange); P(cx, 11, PAL.clay);
      if (f === 'wide') { P(cx - 1, 12, PAL.ink); P(cx, 12, PAL.ink); }
      else { P(cx - 2, 12, PAL.ink); P(cx - 1, 13, PAL.ink); P(cx, 13, PAL.ink); P(cx + 1, 12, PAL.ink); }
      for (const y of [19, 22, 25]) P(cx - 1, y, PAL.ink);
    } else {
      // сбоку: глаз, морковка вперёд за край кома
      P(cx + 1, 8, PAL.ink);
      for (let x = cx + 3; x <= cx + 6; x++) P(x, 10, x === cx + 6 ? PAL.amber : PAL.orange);
      P(cx + 3, 11, PAL.clay); P(cx + 4, 11, PAL.clay);
      P(cx + 2, 12, PAL.ink);
      for (const y of [19, 22]) P(cx + 3, y, PAL.ink);
    }
  }
  // руки-веточки
  const tw = twigsOf(view, spec.arms, spec.face);
  if (Array.isArray(tw)) {
    tw.forEach((kind, side) => {
      TWIG[kind].forEach(([x, y], i, all) => P(side ? 2 * cx - 1 - (cx + x) : cx + x, y, i === all.length - 1 ? PAL.umber : PAL.brick));
    });
  } else {
    SIDE_TWIG[tw].forEach(([x, y], i, all) => P(cx + x, y, i === all.length - 1 ? PAL.umber : PAL.brick));
  }
  const o = canvas(SN_W, SN_H);
  outlineOf(g, W, H, o.g, 0, 0, outline);
  o.g.drawImage(c, 1, 1);
  return o.c;
}
