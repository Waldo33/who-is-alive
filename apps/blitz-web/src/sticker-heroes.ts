import { PAL } from '@kto/assets';
import { BOARD, drawMask } from './art';
import type { Shade } from './boards';
import { canvas } from './gfx';
import { BIG_ART } from './pieces';
import type { PieceType } from './pieces';

/**
 * Герои стикеров «Блиц-клуба» (Стикеры 2.0): фигуры-персонажи с лицами. Пешка — обычный человек, Король — ворчун
 * и драматург, Конь — пижон в очках, Ферзь — дива. Тело «чиби» — большая круглая голова на короткой точёной
 * подставке; светотень — как у фигур на доске (art.ts › bigPiece). Всё рисуется крупными пикселями ×K.
 */
export const K = 2;

const BAYER = [
  [0, 2],
  [3, 1],
];

/** Цвета масок лиц и предметов (только PAL). */
export const FP: Record<string, string> = {
  o: PAL.ink,
  w: PAL.white,
  c: PAL.cyan,
  b: PAL.blue,
  r: PAL.coral,
  R: PAL.red,
  y: PAL.yellow,
  a: PAL.amber,
  k: PAL.night,
  g: PAL.slate,
  m: PAL.mist,
  u: PAL.umber,
  n: PAL.green,
  f: PAL.forest,
  s: PAL.sand,
  p: PAL.orange,
};

export const IVORY = BOARD.w;
export const EBONY = BOARD.b;
/** Красный от злости («Я спокоен»). */
export const ANGRY: Shade = { lv: [PAL.wine, PAL.red, PAL.red, PAL.coral, PAL.coral, PAL.peach], o: PAL.ink, x: PAL.wine, e: PAL.ink };

/** Светотень точёной фигуры по маске (как bigPiece): холст = рисунок + поле 1 под контур, масштаб K. */
export function shade(art: string[], pal: Shade): HTMLCanvasElement {
  const w = Math.max(...art.map((l) => l.length));
  const at = (x: number, y: number) => (y < 0 || y >= art.length ? '.' : (art[y][x] ?? '.'));
  const { c, g } = canvas((w + 2) * K, (art.length + 2) * K);
  const put = (x: number, y: number, col: string) => {
    g.fillStyle = col;
    g.fillRect((x + 1) * K, (y + 1) * K, K, K);
  };
  for (let y = -1; y <= art.length; y++)
    for (let x = -1; x <= w; x++) {
      const ch = at(x, y);
      if (ch === '.') {
        if ([at(x - 1, y), at(x + 1, y), at(x, y - 1), at(x, y + 1)].some((n) => n !== '.')) put(x, y, pal.o);
        continue;
      }
      if (ch === 'x' || ch === 'e') {
        put(x, y, pal[ch]);
        continue;
      }
      let l = x;
      let r = x;
      while (at(l - 1, y) !== '.') l--;
      while (at(r + 1, y) !== '.') r++;
      const n = ((x + 0.5 - l) / (r - l + 1)) * 2 - 1;
      let d = -0.55 * n + 0.83 * Math.sqrt(Math.max(0, 1 - n * n));
      if (at(x, y - 1) === '.') d += 0.3;
      if (ch === '=') d -= 0.5;
      if (y >= art.length - 2) d -= 0.15;
      const v = d * 4.4 + (BAYER[(y + 8) & 1][(x + 8) & 1] / 4 - 0.375) * 0.9;
      put(x, y, pal.lv[Math.max(0, Math.min(5, Math.floor(v)))]);
    }
  return c;
}

/** Крупная фигура с доски (без лица) в светотени стикера. */
export function piece(t: PieceType, pal: Shade = IVORY): HTMLCanvasElement {
  return shade(BIG_ART[t], pal);
}

// ——— тело «чиби» ———
const HALF = 12;
const row = (h: number, ch = '#'): string => '.'.repeat(HALF - h) + ch.repeat(h);
/** Голова — овал шире, чем выше (rx × ry): круглая «чиби», а не яйцо. */
const head = (rx: number, ry: number): string[] =>
  Array.from({ length: 2 * ry }, (_, i) => {
    // суперэллипс: бока полнее круга, низ головы широкий — голова отделяется от тонкой шеи, а не «яйцо»
    const dy = Math.abs((i - ry + 0.5) / ry);
    return row(Math.max(1, Math.round(rx * Math.pow(Math.max(0, 1 - Math.pow(dy, 2.6)), 1 / 2.6))));
  });
const mir = (half: string[]): string[] => half.map((l) => l + [...l].reverse().join(''));
const taper = (n: number, a: number, b: number): string[] => Array.from({ length: n }, (_, i) => row(Math.round(a + ((b - a) * i) / Math.max(1, n - 1))));
/** Голова 22×18 (x 1..22, y 0..17), воротник, короткая шея, подставка — 24×27. */
const CHIBI = mir([...head(11, 9), row(4), row(7, '='), ...taper(2, 5, 6), row(8), row(9, '='), row(10), row(10)]);
/** Лицо — маска 18×18 от левого верхнего угла головы. */
const HEAD_X = 3;

export interface Hat {
  mask: string[];
  dx: number;
  dy: number;
}

/** Корона короля с крестом-камнем. */
export const CROWN: Hat = {
  mask: ['....o....o....o....', '...oyo..oyo..oyo...', '...oyo.oyyyo.oyo...', '..oyyyooyyyyooyyyo..', '..oyyyyyyRyyyyyyyo.', '..oyayyyyyyyyyayyo..', '..ooooooooooooooooo.'],
  dx: 2,
  dy: -5,
};
/** Корона ферзя — зубцы с жемчужинами. */
export const TIARA: Hat = {
  mask: ['..oo.....oo.....oo..', '.oyyo...oyyo...oyyo.', '..oyo...oyyo...oyo..', '..oyyo.oyyyyo.oyyo..', '..oyyyyyyccyyyyyyo..', '..oyayyyyyyyyyyayo..', '..oooooooooooooooo..'],
  dx: 2,
  dy: -5,
};

/**
 * Персонаж: тело + лицо + шапка. Возвращает холст (поле 1 пиксель спрайта под контур) и `top` — сколько
 * пикселей спрайта добавила шапка сверху (голова начинается с y = 1 + top).
 */
export function chibi(pal: Shade, face: string[], hat?: Hat): HTMLCanvasElement {
  const body = shade(CHIBI, pal);
  const top = hat ? Math.max(0, -hat.dy) : 0;
  const { c, g } = canvas(body.width, body.height + top * K);
  g.drawImage(body, 0, top * K);
  drawMask(g, face, (HEAD_X + 1) * K, (1 + top) * K, FP, K);
  if (hat) drawMask(g, hat.mask, (1 + hat.dx) * K, (1 + top + hat.dy) * K, FP, K);
  return c;
}

/** Наклон вперёд без поворота: каждая строка спрайта сдвинута на целое число пикселей ×K (бег, прыжок). */
export function lean(src: HTMLCanvasElement, k: number): HTMLCanvasElement {
  const rows = src.height / K;
  const { c, g } = canvas(src.width + Math.ceil(rows * Math.abs(k)) * K, src.height);
  for (let y = 0; y < rows; y++) {
    const dx = Math.round((rows - 1 - y) * Math.abs(k));
    g.drawImage(src, 0, y * K, src.width, K, (k >= 0 ? dx : Math.ceil(rows * Math.abs(k)) - dx) * K, y * K, src.width, K);
  }
  return c;
}

/** Поворот на четверть оборота по часовой (лежащая фигура) — без полутонов. */
export function quarter(src: HTMLCanvasElement, dir: 1 | -1 = 1): HTMLCanvasElement {
  const { c, g } = canvas(src.height, src.width);
  g.imageSmoothingEnabled = false;
  g.translate(c.width / 2, c.height / 2);
  g.rotate((dir * Math.PI) / 2);
  g.drawImage(src, -src.width / 2, -src.height / 2);
  return c;
}

/** Поворот на угол; полупрозрачное после поворота — в «есть/нет» (пиксели без сглаживания). */
export function tilt(src: HTMLCanvasElement, a: number): HTMLCanvasElement {
  const d = Math.ceil(Math.hypot(src.width, src.height));
  const { c, g } = canvas(d, d);
  g.imageSmoothingEnabled = false;
  g.translate(d / 2, d / 2);
  g.rotate(a);
  g.drawImage(src, Math.round(-src.width / 2), Math.round(-src.height / 2));
  g.setTransform(1, 0, 0, 1, 0, 0);
  const id = g.getImageData(0, 0, d, d);
  for (let i = 3; i < id.data.length; i += 4) id.data[i] = id.data[i] > 100 ? 255 : 0;
  g.putImageData(id, 0, 0);
  return c;
}

// ——— лица 18×18 (o — тушь, w — белок, c — слёзы и пот, r — румянец, R — рот) ———
const E = '..................';
const face = (rows: Record<number, string>): string[] => Array.from({ length: 18 }, (_, i) => rows[i] ?? E);

export const FACE = {
  /** Испуг на бегу: брови домиком, глаза навыкате, рот «а». */
  worry: face({
    3: '.....o......o.....',
    4: '...oo........oo...',
    6: '..ooooo....ooooo..',
    7: '.owwwwwo..owwwwwo.',
    8: '.owwoowo..owoowwo.',
    9: '.owwoowo..owoowwo.',
    10: '.owwwwwo..owwwwwo.',
    11: '..ooooo....ooooo..',
    13: '.......oooo.......',
    14: '......oRRRRo......',
    15: '......oRRRRo......',
    16: '.......oooo.......',
  }),
  /** Слёзы: веки опущены, ручьи по щекам, губа дрожит. */
  sad: face({
    3: '.....oo....oo.....',
    4: '...oo........oo...',
    7: '.ooooooo..ooooooo.',
    8: '.owwwwwo..owwwwwo.',
    9: '..owwwo....owwwo..',
    10: '..cooo......oooc..',
    11: '..c............c..',
    12: '..cc..........cc..',
    13: '..c...oooooo...c..',
    14: '.....o......o.....',
  }),
  /** Злость: брови «V», оскал. */
  mad: face({
    3: '.oo............oo.',
    4: '..ooo........ooo..',
    5: '....ooo....ooo....',
    7: '..ooooo....ooooo..',
    8: '..owwoo....oowwo..',
    9: '..owwwo....owwwo..',
    10: '...ooo......ooo...',
    12: '....oooooooooo....',
    13: '....owwowwowwo....',
    14: '....owwowwowwo....',
    15: '....oooooooooo....',
  }),
  /** Шок: точки-зрачки, брови на лбу, рот «О». */
  shock: face({
    3: '..oooo......oooo..',
    6: '..ooooo....ooooo..',
    7: '.owwwwwo..owwwwwo.',
    8: '.owwwwwo..owwwwwo.',
    9: '.owwowwo..owwowwo.',
    10: '.owwwwwo..owwwwwo.',
    11: '..ooooo....ooooo..',
    13: '.......oooo.......',
    14: '......oRRRRo......',
    15: '......oRRRRo......',
    16: '.......oooo.......',
  }),
  /** Без сил: глаза крестиками, язык набок. */
  dead: face({
    6: '..o...o....o...o..',
    7: '...o.o......o.o...',
    8: '....o........o....',
    9: '...o.o......o.o...',
    10: '..o...o....o...o..',
    13: '.....oooooooo.....',
    14: '.........oRRo.....',
    15: '..........oo......',
  }),
  /** Счастье: глаза-дужки, улыбка до ушей, румянец. */
  happy: face({
    7: '...ooo......ooo...',
    8: '..o...o....o...o..',
    9: '.o.....o..o.....o.',
    11: '.rr.oooooooooo.rr.',
    12: '.rr.owwwwwwwwo.rr.',
    13: '.....oRRRRRRo.....',
    14: '......oooooo......',
  }),
  /** Самодовольство: веки прикрыты, ухмылка набок. */
  smug: face({
    6: '.ooooooo..ooooooo.',
    7: '.owwwooo..owwwooo.',
    8: '..ooooo....ooooo..',
    12: '...........oo.....',
    13: '......ooooo.......',
  }),
  /** Смущение: взгляд в сторону, румянец, улыбочка. */
  shy: face({
    6: '..ooooo....ooooo..',
    7: '.owwwwwo..owwwwwo.',
    8: '.owwwooo..owwwooo.',
    9: '.owwwooo..owwwooo.',
    10: '..ooooo....ooooo..',
    11: '.rrr..........rrr.',
    12: '.rrr...o..o...rrr.',
    13: '........oo........',
  }),
  /** Отвага: брови вниз, боевой клич. */
  brave: face({
    4: '.oo............oo.',
    5: '...ooo......ooo...',
    7: '..ooooo....ooooo..',
    8: '..owwoo....oowwo..',
    9: '..owwwo....owwwo..',
    10: '...ooo......ooo...',
    12: '.....oooooooo.....',
    13: '.....owwwwwwo.....',
    14: '.....oRRRRRRo.....',
    15: '......oRRRRo......',
    16: '.......oooo.......',
  }),
  /** Невинность: большие блестящие глаза, рот «о», румянец. */
  innocent: face({
    5: '..ooooo....ooooo..',
    6: '.ooowooo..ooowooo.',
    7: '.oowwooo..oowwooo.',
    8: '.ooooooo..ooooooo.',
    9: '.ooooooo..ooooooo.',
    10: '..ooooo....ooooo..',
    11: '.rr............rr.',
    12: '.rr.....oo.....rr.',
    13: '.......o..o.......',
    14: '........oo........',
  }),
  /** Раздумье: бровь вверх, взгляд в угол, рот набок. */
  think: face({
    3: '.............ooo..',
    4: '..ooooo.....o...o.',
    6: '..ooooo....ooooo..',
    7: '.owwwooo..owwwooo.',
    8: '.owwwwwo..owwwwwo.',
    9: '.owwwwwo..owwwwwo.',
    10: '..ooooo....ooooo..',
    13: '.......ooooo......',
    14: '............o.....',
  }),
};
