import { PAL } from '@kto/assets';
import { BOLT, BOLT_PAL, BOARD, drawMask, pieceSprite } from './art';
import { text } from './font';
import type { PieceType } from './pieces';

/**
 * Картинки для профиля бота в @BotFather (ставит владелец руками): аватар 160×160 (×4 = 640)
 * и картинка описания 320×180 (×2 = 640×360). Рисует код, как и всё остальное.
 */
export const AVATAR = 160;
export const COVER_W = 320;
export const COVER_H = 180;

/** Клетки доски полосой. */
function checks(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, sq: number): void {
  for (let r = 0; r * sq < h; r++)
    for (let f = 0; f * sq < w; f++) {
      g.fillStyle = (r + f) % 2 ? BOARD.dark : BOARD.light;
      g.fillRect(x + f * sq, y + r * sq, Math.min(sq, w - f * sq), Math.min(sq, h - r * sq));
    }
}

export function drawAvatar(g: CanvasRenderingContext2D): void {
  g.imageSmoothingEnabled = false;
  g.fillStyle = PAL.ink;
  g.fillRect(0, 0, AVATAR, AVATAR);
  // доска снизу, по ней — тень
  checks(g, 0, 112, AVATAR, 48, 20);
  g.fillStyle = PAL.night;
  for (let y = 0; y < 112; y += 8) for (let x = (y / 8) % 2 ? 8 : 0; x < AVATAR; x += 16) g.fillRect(x, y, 8, 8);
  // король крупно (×4) и молния
  g.drawImage(pieceSprite('k', 'w', 4), AVATAR / 2 - 48 - 8, 18);
  drawMask(g, BOLT, AVATAR - 58, 14, BOLT_PAL, 6);
}

export function drawCover(g: CanvasRenderingContext2D, title: string, sub: string): void {
  g.imageSmoothingEnabled = false;
  g.fillStyle = PAL.ink;
  g.fillRect(0, 0, COVER_W, COVER_H);
  g.fillStyle = PAL.night;
  for (let y = 0; y < 120; y += 8) for (let x = (y / 8) % 2 ? 8 : 0; x < COVER_W; x += 16) g.fillRect(x, y, 8, 8);
  checks(g, 0, 132, COVER_W, 48, 24);
  text(g, title, COVER_W / 2, 18, { scale: 3, color: PAL.amber, align: 'center' });
  text(g, sub, COVER_W / 2, 50, { color: PAL.mist, align: 'center' });
  // фигуры выстроились на доске
  const row: [PieceType, 'w' | 'b'][] = [['p', 'w'], ['n', 'b'], ['b', 'w'], ['k', 'w'], ['q', 'b'], ['r', 'w'], ['p', 'b']];
  row.forEach(([t, s], i) => g.drawImage(pieceSprite(t, s, 2), 12 + i * 43, 82 + (t === 'k' ? -4 : 0)));
  drawMask(g, BOLT, 282, 62, BOLT_PAL, 3);
}
