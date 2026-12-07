import { PAL } from '@kto/assets';
import { canvas } from './gfx';
import { KNIGHT_EYE, PH, PIECE_ART, PW } from './pieces';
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

/** Клетка доски. */
export const SQ = 40;

export const BOARD = {
  light: PAL.tan,
  lightGrain: PAL.peach,
  dark: PAL.brick,
  darkGrain: PAL.fawn,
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

export const BOLT_PAL = { o: PAL.ink, '+': PAL.white, '#': PAL.yellow };
export const FLAME_PAL = { o: PAL.ink, '#': PAL.red, '+': PAL.orange, y: PAL.yellow };
export const CLOCK_PAL = { o: PAL.ink, '+': PAL.sand, '#': PAL.ink };
