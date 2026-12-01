/** Помощники для процедурного пиксель-арта (копия нужного из apps/web/src/game/pixels.ts). */
export type Ctx = CanvasRenderingContext2D;

export function canvas(w: number, h: number): { c: HTMLCanvasElement; g: Ctx } {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  g.imageSmoothingEnabled = false;
  return { c, g };
}

export function px(g: Ctx, x: number, y: number, color: string, w = 1, h = 1): void {
  g.fillStyle = color;
  g.fillRect(Math.round(x), Math.round(y), w, h);
}

/** Эллипс по пикселям (заливка). */
export function ellipse(g: Ctx, cx: number, cy: number, rx: number, ry: number, color: string): void {
  for (let y = -ry; y <= ry; y++) {
    for (let x = -rx; x <= rx; x++) {
      if ((x * x) / (rx * rx) + (y * y) / (ry * ry) <= 1) px(g, cx + x, cy + y, color);
    }
  }
}

/** 1-пиксельный контур вокруг непрозрачных пикселей области. */
export function outlineOf(src: Ctx, w: number, h: number, dst: Ctx, ox: number, oy: number, color: string): void {
  const data = src.getImageData(0, 0, w, h).data;
  const op = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && data[(y * w + x) * 4 + 3] > 0;
  for (let y = -1; y <= h; y++) {
    for (let x = -1; x <= w; x++) {
      if (op(x, y)) continue;
      if (op(x - 1, y) || op(x + 1, y) || op(x, y - 1) || op(x, y + 1)) px(dst, ox + x + 1, oy + y + 1, color);
    }
  }
}
