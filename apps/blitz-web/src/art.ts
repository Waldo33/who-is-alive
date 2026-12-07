import { PAL } from '@kto/assets';
import { canvas } from './gfx';
import { BH, BIG_ART, BW, KNIGHT_EYE, PH, PIECE_ART, PW } from './pieces';
import type { PieceType } from './pieces';

/**
 * Процедурный арт «Блиц-клуба»: фигуры из pieces.ts в цветах клубного комплекта (слоновая кость и чёрное дерево),
 * доска «орех и клён» с прожилками. Только цвета PAL, без полупрозрачности (подсветки — рамками и точками).
 */
export type Side = 'w' | 'b';

const SKIN: Record<Side, Record<string, string>> = {
  w: { o: PAL.ink, '+': PAL.white, '#': PAL.sand, '-': PAL.tan },
  b: { o: PAL.ink, '+': PAL.steel, '#': PAL.dusk, '-': PAL.night },
};

/** Фигура-призрак («Туман», фора): одним цветом. */
const GHOST: Record<string, string> = { o: PAL.dusk, '+': PAL.steel, '#': PAL.steel, '-': PAL.steel };

const cache = new Map<string, HTMLCanvasElement>();

export function pieceSprite(t: PieceType, side: Side | 'ghost', scale = 1): HTMLCanvasElement {
  const key = `${t}${side}${scale}`;
  const had = cache.get(key);
  if (had) return had;
  const pal = side === 'ghost' ? GHOST : SKIN[side];
  const { c, g } = canvas(PW * scale, PH * scale);
  PIECE_ART[t].forEach((row, y) => {
    [...row].forEach((ch, x) => {
      const col = pal[ch];
      if (!col) return;
      g.fillStyle = col;
      g.fillRect(x * scale, y * scale, scale, scale);
    });
  });
  if (t === 'n') {
    g.fillStyle = side === 'b' ? PAL.yellow : PAL.ink;
    g.fillRect(KNIGHT_EYE.x * scale - scale, KNIGHT_EYE.y * scale, 2 * scale, scale);
  }
  cache.set(key, c);
  return c;
}

/** Светотень крупных фигур: уровни от глубокой тени до блика. */
const SHADE: Record<Side | 'ghost', { lv: string[]; o: string; x: string; e: string }> = {
  w: {
    lv: [PAL.fawn, PAL.tan, PAL.peach, PAL.sand, PAL.sand, PAL.white],
    o: PAL.ink,
    x: PAL.umber,
    e: PAL.ink,
  },
  b: {
    lv: [PAL.ink, PAL.night, PAL.night, PAL.dusk, PAL.steel, PAL.slate],
    o: PAL.ink,
    x: PAL.ink,
    e: PAL.yellow,
  },
  ghost: {
    lv: [PAL.steel, PAL.steel, PAL.steel, PAL.steel, PAL.steel, PAL.slate],
    o: PAL.dusk,
    x: PAL.dusk,
    e: PAL.dusk,
  },
};
const BAYER = [
  [0, 2],
  [3, 1],
];

/**
 * Крупная фигура для доски (BW×BH): силуэт из pieces.ts › BIG_ART, светотень — как у точёного цилиндра:
 * каждая строка — срез, нормаль по положению в срезе, свет слева спереди; верхние грани светлее, пояски темнее,
 * переходы — упорядоченным дизерингом 2×2. Контур — по четырём соседям (без «ступенек» в углах).
 */
export function bigPiece(t: PieceType, side: Side | 'ghost', scale = 1): HTMLCanvasElement {
  const key = `big${t}${side}${scale}`;
  const had = cache.get(key);
  if (had) return had;
  const art = BIG_ART[t];
  const pal = SHADE[side];
  const top = BH - 1 - art.length;
  const at = (x: number, y: number) => (y < 0 || y >= art.length ? '.' : (art[y][x] ?? '.'));
  const { c, g } = canvas(BW * scale, BH * scale);
  const put = (x: number, y: number, col: string) => {
    g.fillStyle = col;
    g.fillRect(x * scale, (y + top) * scale, scale, scale);
  };
  for (let y = -1; y <= art.length; y++)
    for (let x = 0; x < BW; x++) {
      const ch = at(x, y);
      if (ch === '.') {
        if ([at(x - 1, y), at(x + 1, y), at(x, y - 1), at(x, y + 1)].some((n) => n !== '.')) put(x, y, pal.o);
        continue;
      }
      if (ch === 'x') {
        put(x, y, pal.x);
        continue;
      }
      if (ch === 'e') {
        put(x, y, pal.e);
        continue;
      }
      // срез: от левого до правого края этой строки
      let l = x;
      let r = x;
      while (at(l - 1, y) !== '.') l--;
      while (at(r + 1, y) !== '.') r++;
      const n = ((x + 0.5 - l) / (r - l + 1)) * 2 - 1;
      let d = -0.55 * n + 0.83 * Math.sqrt(Math.max(0, 1 - n * n));
      if (at(x, y - 1) === '.') d += 0.3;
      if (ch === '=') d -= 0.5;
      if (y >= art.length - 2) d -= 0.15;
      const v = d * 4.4 + (BAYER[y & 1][x & 1] / 4 - 0.375) * 0.9;
      put(x, y, pal.lv[Math.max(0, Math.min(5, Math.floor(v)))]);
    }
  cache.set(key, c);
  return c;
}

/** Клетка доски. */
export const SQ = 43;

export const BOARD = {
  light: PAL.tan,
  lightGrain: PAL.peach,
  dark: PAL.brick,
  darkGrain: PAL.fawn,
  /** Тени фигур и нижняя фаска клеток. */
  lightShade: PAL.fawn,
  darkShade: PAL.umber,
  /** Верхняя фаска (блик) клеток. */
  lightEdge: PAL.peach,
  darkEdge: PAL.clay,
  frame: PAL.umber,
  frameEdge: PAL.plum,
};

/** Доска 8×8 с прожилками — рисуется один раз (одинаковая для всех). */
export function boardSprite(): HTMLCanvasElement {
  const had = cache.get('board');
  if (had) return had;
  const { c, g } = canvas(SQ * 8, SQ * 8);
  // псевдослучайные прожилки — одно и то же зерно, доска одинаковая всегда
  let seed = 1234567;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let r = 0; r < 8; r++)
    for (let f = 0; f < 8; f++) {
      const light = (r + f) % 2 === 0;
      g.fillStyle = light ? BOARD.light : BOARD.dark;
      g.fillRect(f * SQ, r * SQ, SQ, SQ);
      g.fillStyle = light ? BOARD.lightGrain : BOARD.darkGrain;
      // волокна: короткие горизонтальные штрихи
      for (let k = 0; k < 7; k++) {
        const y = Math.floor(rnd() * (SQ - 2)) + 1;
        const x = Math.floor(rnd() * (SQ - 12));
        g.fillRect(f * SQ + x, r * SQ + y, 4 + Math.floor(rnd() * 9), 1);
      }
      // фаска: блик сверху-слева, тень снизу-справа — клетка как выточенная плитка
      g.fillStyle = light ? BOARD.lightEdge : BOARD.darkEdge;
      g.fillRect(f * SQ, r * SQ, SQ - 1, 1);
      g.fillRect(f * SQ, r * SQ, 1, SQ - 1);
      g.fillStyle = light ? BOARD.lightShade : BOARD.darkShade;
      g.fillRect(f * SQ + 1, r * SQ + SQ - 1, SQ - 1, 1);
      g.fillRect(f * SQ + SQ - 1, r * SQ + 1, 1, SQ - 1);
    }
  cache.set('board', c);
  return c;
}

/** Маленькая иконка разряда: фигура в половину размера (каждый второй пиксель). */
export function rankIcon(piece: PieceType, side: Side = 'w'): HTMLCanvasElement {
  const key = `icon${piece}${side}`;
  const had = cache.get(key);
  if (had) return had;
  const full = pieceSprite(piece, side);
  const { c, g } = canvas(PW / 2, PH / 2);
  g.drawImage(full, 0, 0, PW, PH, 0, 0, PW / 2, PH / 2);
  cache.set(key, c);
  return c;
}

/** Пиксельная «молния» 7×11 (бонус за скорость). */
export const BOLT = ['...oooo', '..o+#o.', '..o#o..', '.o+#ooo', '.o####o', 'ooo#+o.', '..o#o..', '.o#o...', '.o#o...', 'o#o....', 'oo.....'];
/** Огонёк серии 9×11. */
export const FLAME = ['....o....', '...o#o...', '...o#o.o.', '..o#+#o#o', '.o#+++##o', '.o#+y+##o', 'o#++y++#o', 'o#+yyy+#o', 'o#+yyy+#o', '.o#+++#o.', '..ooooo..'];
/** Часы-фора 9×9. */
export const CLOCK = ['..ooooo..', '.o+++++o.', 'o++#+++#o', 'o+++#+++o', 'o+++##++o', 'o+++++++o', 'o++#+++#o', '.o+++++o.', '..ooooo..'];

export function drawMask(g: CanvasRenderingContext2D, mask: string[], x: number, y: number, pal: Record<string, string>, scale = 1): void {
  mask.forEach((row, yy) =>
    [...row].forEach((ch, xx) => {
      const col = pal[ch];
      if (!col) return;
      g.fillStyle = col;
      g.fillRect(Math.round(x) + xx * scale, Math.round(y) + yy * scale, scale, scale);
    }),
  );
}

/** Карандаш 8×8 — «сменить ник». */
export const PENCIL = ['.....oo.', '....o#yo', '...o#+o.', '..o#+o..', '.o#+o...', 'o+#o....', 'oco.....', 'oo......'];
export const PENCIL_PAL = {
  o: PAL.ink,
  '#': PAL.amber,
  '+': PAL.yellow,
  y: PAL.coral,
  c: PAL.sand,
};
export const BOLT_PAL = { o: PAL.ink, '+': PAL.white, '#': PAL.yellow };
export const FLAME_PAL = { o: PAL.ink, '#': PAL.red, '+': PAL.orange, y: PAL.yellow };
export const CLOCK_PAL = { o: PAL.ink, '+': PAL.sand, '#': PAL.ink };
