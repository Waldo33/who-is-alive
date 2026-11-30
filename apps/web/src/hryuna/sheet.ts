import { PAL } from '@kto/assets';
import { _draw, buildArt } from './art';

/** Лист спрайтов «Хрюны» для проверки глазами (pnpm --filter web hryuna-sheet). */
export function drawSheet(scale: number): HTMLCanvasElement {
  const all: [string, HTMLCanvasElement][] = [];
  buildArt({ add: (k, c) => all.push([k, c]) });
  void _draw;
  const W = 420;
  let x = 4;
  let y = 4;
  let rowH = 0;
  const pos: [HTMLCanvasElement, number, number][] = [];
  for (const [, c] of all) {
    if (x + c.width > W) {
      x = 4;
      y += rowH + 4;
      rowH = 0;
    }
    pos.push([c, x, y]);
    x += c.width + 4;
    rowH = Math.max(rowH, c.height);
  }
  const out = document.createElement('canvas');
  out.width = W * scale;
  out.height = (y + rowH + 4) * scale;
  const g = out.getContext('2d')!;
  g.imageSmoothingEnabled = false;
  g.fillStyle = PAL.green;
  g.fillRect(0, 0, out.width, out.height);
  for (const [c, px, py] of pos) g.drawImage(c, px * scale, py * scale, c.width * scale, c.height * scale);
  return out;
}
(window as unknown as { drawSheet: typeof drawSheet }).drawSheet = drawSheet;
