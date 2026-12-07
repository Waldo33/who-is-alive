import { PAL } from '@kto/assets';
import { BADGES } from '@kto/blitz-core';
import { BOLT, BOLT_PAL, CLOCK, CLOCK_PAL, FLAME, FLAME_PAL, drawMask, pieceSprite } from './art';
import type { Side } from './art';
import { text } from './font';
import { canvas } from './gfx';
import type { Dict } from './locale';
import { PW } from './pieces';
import type { PieceType } from './pieces';

/**
 * Стикеры (шахматные мемы) и значки статусов — рисует код. Стикер — 128×128 логических пикселей
 * (для Telegram — ×4 = 512, `pnpm --filter @kto/blitz-web art`), значок статуса — 50×50 (×2 = 100).
 * Белая «наклейка» вокруг рисунка — как у настоящих стикеров; подпись — крупным пиксельным шрифтом.
 */
export const STICKER = 128;
export const BADGE = 50;

const PIGEON = ['....oooo....', '...o####o...', '..o#y##o#o..', '..o####oooo.', '.o######o...', 'o#######o...', 'o##+++##o...', '.o#+++###o..', '..o#####oo..', '...ooo#o....', '....o.o.....'];
const PIGEON_PAL = { o: PAL.ink, '#': PAL.slate, '+': PAL.mist, y: PAL.orange };
const CHECK = ['.........oo', '........o#o', '.......o#o.', 'oo....o#o..', 'o#o..o#o...', '.o#oo#o....', '..o##o.....', '...oo......'];
const CHECK_PAL = { o: PAL.ink, '#': PAL.green };
const GLASSES = ['oooooo.oooooo', 'o####ooo####o', '.o##o...o##o.', '..oo.....oo..'];

/** Белая наклейка-контур вокруг всего непрозрачного на холсте (толщина 3). */
function outline(g: CanvasRenderingContext2D, w: number, h: number, t = 3): void {
  const d = g.getImageData(0, 0, w, h);
  const a = d.data;
  const on = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && a[(y * w + x) * 4 + 3] > 0;
  const out: [number, number][] = [];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (on(x, y)) continue;
      let near = false;
      for (let oy = -t; oy <= t && !near; oy++) for (let ox = -t; ox <= t && !near; ox++) if (ox * ox + oy * oy <= t * t + 1 && on(x + ox, y + oy)) near = true;
      if (near) out.push([x, y]);
    }
  g.fillStyle = PAL.white;
  for (const [x, y] of out) g.fillRect(x, y, 1, 1);
}

function piece(g: CanvasRenderingContext2D, t: PieceType, side: Side, x: number, y: number, scale = 2): void {
  g.drawImage(pieceSprite(t, side, scale), x, y);
}

/** Фигура, повёрнутая на угол (лежащий король — мат). Поворот — по пикселям, без сглаживания. */
function rotated(g: CanvasRenderingContext2D, t: PieceType, side: Side, cx: number, cy: number, angle: number, scale = 2): void {
  const spr = pieceSprite(t, side, scale);
  g.save();
  g.translate(cx, cy);
  g.rotate(angle);
  g.drawImage(spr, -spr.width / 2, -spr.height / 2);
  g.restore();
}

/** Нарисовать стикер `id` на холст 128×128. */
export function drawSticker(g: CanvasRenderingContext2D, id: string, d: Dict): void {
  g.imageSmoothingEnabled = false;
  g.clearRect(0, 0, STICKER, STICKER);
  const cx = STICKER / 2;
  const P2W = PW * 2;
  const art = canvas(STICKER, STICKER);
  const a = art.g;
  switch (id) {
    case 'blunder':
      piece(a, 'q', 'w', cx - P2W / 2, 18);
      text(a, '??', cx + 12, 10, { color: PAL.red, scale: 3 });
      break;
    case 'mate':
      rotated(a, 'k', 'b', cx, 58, Math.PI / 2);
      piece(a, 'q', 'w', cx - 4, 2, 1);
      break;
    case 'planned':
      piece(a, 'n', 'w', cx - P2W / 2, 14);
      drawMask(a, GLASSES, cx - 1, 22, { o: PAL.ink, '#': PAL.ink }, 2);
      break;
    case 'knight':
      piece(a, 'n', 'b', cx - P2W / 2, 22);
      piece(a, 'k', 'w', 6, 4, 1);
      piece(a, 'q', 'w', STICKER - PW - 6, 4, 1);
      a.fillStyle = PAL.red;
      for (let k = 0; k < 10; k++) {
        a.fillRect(30 + k * 2, 36 - k, 2, 2);
        a.fillRect(96 - k * 2, 36 - k, 2, 2);
      }
      break;
    case 'promo':
      piece(a, 'p', 'w', 14, 30);
      piece(a, 'q', 'w', STICKER - P2W - 10, 14);
      text(a, '>', cx - 8, 54, { color: PAL.yellow, scale: 2 });
      break;
    case 'passant':
      piece(a, 'p', 'b', 10, 26);
      piece(a, 'p', 'w', STICKER - P2W - 10, 26);
      text(a, '!?', cx - 16, 6, { color: PAL.yellow, scale: 3 });
      break;
    case 'pigeon':
      rotated(a, 'k', 'w', 34, 70, -0.5);
      drawMask(a, PIGEON, 58, 14, PIGEON_PAL, 5);
      break;
    case 'flag':
      drawMask(a, CLOCK, cx - 27, 14, CLOCK_PAL, 6);
      a.fillStyle = PAL.red;
      a.fillRect(cx + 26, 4, 3, 30);
      a.fillRect(cx + 29, 4, 14, 10);
      break;
    case 'bolt':
      drawMask(a, BOLT, cx - 21, 6, BOLT_PAL, 6);
      break;
    case 'tilt':
      rotated(a, 'k', 'w', cx, 54, 0.35);
      text(a, '@#!', cx + 6, 8, { color: PAL.red, scale: 2 });
      break;
    case 'draw':
      piece(a, 'k', 'w', 8, 18);
      piece(a, 'k', 'b', STICKER - P2W - 8, 18);
      break;
    case 'plan':
      drawMask(a, CHECK, cx - 33, 16, CHECK_PAL, 6);
      break;
    case 'lure':
      piece(a, 'p', 'w', 6, 26, 1);
      piece(a, 'n', 'b', 34, 18, 1);
      piece(a, 'q', 'w', 62, 10, 1);
      piece(a, 'k', 'b', 92, 2, 1);
      text(a, '+', cx - 8, 46, { color: PAL.green, scale: 3 });
      break;
    default:
      if (id.startsWith('streak')) {
        drawMask(a, FLAME, cx - 27, 2, FLAME_PAL, 6);
        text(a, id.slice(6), cx, 40, { color: PAL.white, scale: 3, align: 'center' });
      }
  }
  // подпись: до 2 строк по 7 знаков крупно (длиннее — помельче; test/locale.test.ts следит)
  const lines = (d.sticker[id] ?? '').split('\n');
  const scale: 1 | 2 = lines.some((l) => [...l].length > 7) ? 1 : 2;
  const lh = scale === 2 ? 18 : 11;
  lines.forEach((l, i) => {
    const y = STICKER - 8 * scale - 4 - (lines.length - 1 - i) * lh;
    text(a, l, cx, y, { color: id === 'blunder' || id === 'tilt' ? PAL.red : PAL.yellow, scale, align: 'center' });
  });
  outline(a, STICKER, STICKER, 3);
  g.drawImage(art.c, 0, 0);
}

/** Значок статуса 50×50. */
export function drawBadge(g: CanvasRenderingContext2D, id: string): void {
  g.imageSmoothingEnabled = false;
  g.clearRect(0, 0, BADGE, BADGE);
  const ring = id.startsWith('rank_') ? PAL.amber : id === 'bolt' ? PAL.yellow : id === 'daybest' ? PAL.green : PAL.red;
  g.fillStyle = PAL.ink;
  g.fillRect(4, 2, 42, 46);
  g.fillRect(2, 4, 46, 42);
  g.fillStyle = ring;
  g.fillRect(5, 3, 40, 44);
  g.fillRect(3, 5, 44, 40);
  g.fillStyle = PAL.night;
  g.fillRect(7, 6, 36, 38);
  g.fillRect(6, 7, 38, 36);
  if (id.startsWith('rank_')) g.drawImage(pieceSprite(id.slice(5) as PieceType, 'w'), 13, 9);
  else if (id === 'bolt') drawMask(g, BOLT, 11, 3, BOLT_PAL, 4);
  else if (id === 'streak30') drawMask(g, FLAME, 7, 3, FLAME_PAL, 4);
  else drawMask(g, CHECK, 3, 9, CHECK_PAL, 4);
}

export const BADGE_IDS = BADGES.map((b) => b.id);
