import { PAL } from '@kto/assets';
import { BOARD_THEMES, boardTheme } from './boards';
import type { BoardTheme } from './boards';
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

/** Фигура-призрак крупно («Туман», фора): одним цветом. Остальные — светотень темы доски (boards.ts). */
const GHOST_SHADE = {
  lv: [PAL.steel, PAL.steel, PAL.steel, PAL.steel, PAL.steel, PAL.slate],
  o: PAL.dusk,
  x: PAL.dusk,
  e: PAL.dusk,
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
export function bigPiece(t: PieceType, side: Side | 'ghost', scale = 1, theme: BoardTheme = boardTheme(), bright = false): HTMLCanvasElement {
  const key = `big${t}${side}${scale}${theme.id}${bright ? '+' : ''}`;
  const had = cache.get(key);
  if (had) return had;
  const art = BIG_ART[t];
  const base = side === 'ghost' ? GHOST_SHADE : theme[side];
  // блеск: светотень на две ступени светлее, блик — белый (волна «переливания» по доске)
  const pal = bright ? { ...base, lv: [...base.lv.slice(2), PAL.white, PAL.white] } : base;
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
  // Корпоратив: праздничный колпак вместо креста на короле
  if (theme.hat && t === 'k' && side !== 'ghost') {
    g.clearRect(0, top * scale, BW * scale, 7 * scale);
    const cx = Math.floor((BW - HAT[0].length) / 2);
    drawMask(g, HAT, cx * scale, Math.max(0, top - 2) * scale, HAT_PAL, scale);
  }
  cache.set(key, c);
  return c;
}

/** Праздничный колпак 16×13 с помпоном: садится на корону короля вместо креста. */
const HAT = [
  '......oooo......',
  '.....oyyyyo.....',
  '.....oyyyyo.....',
  '......oooo......',
  '......o##o......',
  '.....o#++#o.....',
  '.....o++##o.....',
  '....o##++##o....',
  '....o++##++o....',
  '...o##++##++o...',
  '...o++##++##o...',
  '..oyyyyyyyyyyo..',
  '..oooooooooooo..',
];
const HAT_PAL = { o: PAL.ink, '#': PAL.red, '+': PAL.white, y: PAL.yellow };

/** Клетка доски. */
export const SQ = 43;

/** Цвета клубной доски (аватар и обложка бота рисуются ею, какая бы тема ни стояла у игрока). */
export const BOARD = BOARD_THEMES[0];

/** Доска 8×8 с фактурой темы — рисуется один раз на тему. */
export function boardSprite(theme: BoardTheme = boardTheme()): HTMLCanvasElement {
  const key = `board${theme.id}`;
  const had = cache.get(key);
  if (had) return had;
  const { c, g } = canvas(SQ * 8, SQ * 8);
  // псевдослучайная фактура — одно и то же зерно, доска одинаковая всегда
  let seed = 1234567;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const n = (k: number) => Math.floor(rnd() * k);
  for (let r = 0; r < 8; r++)
    for (let f = 0; f < 8; f++) {
      const light = (r + f) % 2 === 0;
      const X = f * SQ;
      const Y = r * SQ;
      g.fillStyle = light ? theme.light : theme.dark;
      g.fillRect(X, Y, SQ, SQ);
      const grain = light ? theme.lightGrain : theme.darkGrain;
      g.fillStyle = grain;
      switch (theme.grain) {
        case 'wood':
          // волокна: короткие горизонтальные штрихи
          for (let k = 0; k < 7; k++) {
            const y = n(SQ - 2) + 1;
            const x = n(SQ - 12);
            g.fillRect(X + x, Y + y, 4 + n(9), 1);
          }
          break;
        case 'felt':
          for (let k = 0; k < 40; k++) g.fillRect(X + n(SQ), Y + n(SQ), 1, 1);
          break;
        case 'sand':
          // песок — редкие крупинки, вода — блики волн
          if (light) for (let k = 0; k < 14; k++) g.fillRect(X + 1 + n(SQ - 2), Y + 1 + n(SQ - 2), 1, 1);
          else
            for (let k = 0; k < 3; k++) {
              const x = X + 3 + n(SQ - 14);
              const y = Y + 4 + n(SQ - 8);
              g.fillRect(x, y, 3, 1);
              g.fillRect(x + 3, y - 1, 3, 1);
              g.fillRect(x + 6, y, 3, 1);
            }
          break;
        case 'snow':
          // снег — сугробы-крупинки, хвоя — веточки
          if (light) for (let k = 0; k < 10; k++) g.fillRect(X + 1 + n(SQ - 3), Y + 1 + n(SQ - 3), 2, 1);
          else
            for (let k = 0; k < 3; k++) {
              const x = X + 4 + n(SQ - 10);
              const y = Y + 4 + n(SQ - 10);
              for (let i = 0; i < 4; i++) g.fillRect(x + i, y + i, 1, 1);
              for (let i = 0; i < 3; i++) g.fillRect(x + 4 + i, y + 2 - i, 1, 1);
            }
          break;
        case 'moss':
          for (let k = 0; k < 18; k++) g.fillRect(X + n(SQ - 3), Y + n(SQ - 2), 2 + n(2), 1);
          break;
        case 'ice':
          // трещинки во льду
          for (let k = 0; k < 2; k++) {
            let x = X + 4 + n(SQ - 14);
            let y = Y + 4 + n(SQ - 10);
            for (let i = 0; i < 9; i++) {
              g.fillRect(x, y, 1, 1);
              x += 1;
              y = Math.max(Y + 1, Math.min(Y + SQ - 2, y + (rnd() < 0.5 ? 1 : -1)));
            }
          }
          break;
        case 'crater':
          for (let k = 0; k < 2; k++) {
            const x = X + 5 + n(SQ - 16);
            const y = Y + 5 + n(SQ - 16);
            const s = 4 + n(5);
            g.fillStyle = grain;
            g.fillRect(x, y, s, 1);
            g.fillRect(x - 1, y + 1, 1, s - 2);
            g.fillStyle = light ? theme.lightShade : theme.darkShade;
            g.fillRect(x, y + s - 1, s, 1);
            g.fillRect(x + s, y + 1, 1, s - 2);
          }
          break;
        case 'tile':
          // блик глазури в углу плитки
          g.fillRect(X + 4, Y + 4, 4, 1);
          g.fillRect(X + 4, Y + 4, 1, 4);
          break;
        case 'none':
          break;
      }
      // фаска: блик сверху-слева, тень снизу-справа — клетка как выточенная плитка
      g.fillStyle = light ? theme.lightEdge : theme.darkEdge;
      g.fillRect(X, Y, SQ - 1, 1);
      g.fillRect(X, Y, 1, SQ - 1);
      g.fillStyle = light ? theme.lightShade : theme.darkShade;
      g.fillRect(X + 1, Y + SQ - 1, SQ - 1, 1);
      g.fillRect(X + SQ - 1, Y + 1, 1, SQ - 1);
    }
  cache.set(key, c);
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
/** Билет розыгрыша 11×7: вырезы по бокам, линия отрыва. */
export const TICKET = ['ooooooooooo', 'o####+y###o', '.o###+####o', '..o##+###o.', '.o###+####o', 'o####+y###o', 'ooooooooooo'];
export const TICKET_PAL = { o: PAL.ink, '#': PAL.amber, '+': PAL.orange, y: PAL.yellow };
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
