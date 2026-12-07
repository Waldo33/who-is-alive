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

export function drawCover(g: CanvasRenderingContext2D, title: string, sub: string, w = COVER_W, h = COVER_H): void {
  g.imageSmoothingEnabled = false;
  g.fillStyle = PAL.ink;
  g.fillRect(0, 0, w, h);
  g.fillStyle = PAL.night;
  const dy = h - COVER_H;
  for (let y = 0; y < 120 + dy; y += 8) for (let x = (y / 8) % 2 ? 8 : 0; x < w; x += 16) g.fillRect(x, y, 8, 8);
  checks(g, 0, h - 48, w, 48, 24);
  text(g, title, w / 2, 18 + dy / 2, { scale: 3, color: PAL.amber, align: 'center' });
  text(g, sub, w / 2, 50 + dy / 2, { color: PAL.mist, align: 'center' });
  // фигуры выстроились на доске
  const row: [PieceType, 'w' | 'b'][] = [['p', 'w'], ['n', 'b'], ['b', 'w'], ['k', 'w'], ['q', 'b'], ['r', 'w'], ['p', 'b']];
  const x0 = 12 + Math.floor((w - COVER_W) / 2);
  row.forEach(([t, s], i) => g.drawImage(pieceSprite(t, s, 2), x0 + i * 43, 82 + dy + (t === 'k' ? -4 : 0)));
  drawMask(g, BOLT, x0 + 270, 62 + dy, BOLT_PAL, 3);
}

/** Превью ссылки на сайт игры (og:image): 400×210, ×3 = 1200×630. */
export const OG_W = 400;
export const OG_H = 210;

/** Значок заставки Mini App (Telegram: Configure Splash Screen) — король с молнией на прозрачном фоне. */
export const SPLASH = 36;

export function drawSplash(g: CanvasRenderingContext2D): void {
  g.imageSmoothingEnabled = false;
  g.drawImage(pieceSprite('k', 'w', 1), 3, 4);
  drawMask(g, BOLT, 28, 1, BOLT_PAL, 1);
}

/** Пиксели холста → SVG из прямоугольников (полосы одного цвета по строкам), чёткие края при любом размере. */
export function toSvg(g: CanvasRenderingContext2D, w: number, h: number): string {
  const d = g.getImageData(0, 0, w, h).data;
  const hex = (i: number) => '#' + [d[i], d[i + 1], d[i + 2]].map((v) => v.toString(16).padStart(2, '0')).join('');
  const rects: string[] = [];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; ) {
      const i = (y * w + x) * 4;
      if (d[i + 3] < 128) {
        x++;
        continue;
      }
      const col = hex(i);
      let e = x + 1;
      while (e < w && d[(y * w + e) * 4 + 3] >= 128 && hex((y * w + e) * 4) === col) e++;
      rects.push(`<rect x="${x}" y="${y}" width="${e - x}" height="1" fill="${col}"/>`);
      x = e;
    }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="512" height="512" shape-rendering="crispEdges">${rects.join('')}</svg>`;
}
