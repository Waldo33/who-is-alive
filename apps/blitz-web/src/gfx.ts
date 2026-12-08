import { PAL } from '@kto/assets';

/**
 * Экран «Блиц-клуба»: один canvas шириной 360 логических пикселей (вдвое чётче Массовки — решение владельца:
 * «пиксельность, но разрешение повыше»), масштаб только целый, без сглаживания. Высота подстраивается под
 * телефон (не меньше 520): iPhone SE внутри Telegram с его шапкой влезает без прокрутки.
 */
export const W = 360;
export const MIN_H = 520;
export const MAX_H = 900;

export type Color = string;

export class Gfx {
  readonly c: HTMLCanvasElement;
  readonly g: CanvasRenderingContext2D;
  h = 640;
  zoom = 2;
  /** Положение и масштаб canvas в CSS-пикселях — для перевода касаний. */
  private rect = { x: 0, y: 0, s: 1 };

  /**
   * `fixedH` — холст W×fixedH без подгонки под окно (ролики: src/replay.ts); `fixedW` — другая ширина.
   * `root` = null — холст без страницы (видео партии на сервере, фабрика — setCanvasFactory).
   */
  constructor(root: HTMLElement | null, fixedH?: number, fixedW = W) {
    if (!root) {
      const { c, g } = canvas(fixedW, fixedH ?? 640);
      this.c = c;
      this.g = g;
      this.h = c.height;
      return;
    }
    this.c = document.createElement('canvas');
    this.c.style.cssText = 'position:absolute;image-rendering:pixelated;image-rendering:crisp-edges;touch-action:none';
    root.appendChild(this.c);
    this.g = this.c.getContext('2d', { alpha: false })!;
    if (fixedH) {
      this.h = fixedH;
      this.c.width = fixedW;
      this.c.height = fixedH;
      this.g.imageSmoothingEnabled = false;
      return;
    }
    this.fit();
    addEventListener('resize', () => this.fit());
  }

  /**
   * Подобрать целый масштаб: по ширине, а высоту — сколько поместится (MIN_H..MAX_H). Узкий телефон
   * (320 точек, где целый масштаб дал бы экран вдвое уже) — по ширине экрана, но с pixelated, без сглаживания.
   */
  fit(): void {
    const dpr = Math.max(1, Math.round(devicePixelRatio || 1));
    const top = cssVar('--tg-top') + safe('top');
    const bottom = cssVar('--tg-bottom') + safe('bottom');
    const availH = Math.max(200, innerHeight - top - bottom);
    let z = Math.max(1, Math.floor((innerWidth * dpr) / W));
    while (z > 1 && (availH * dpr) / z < MIN_H) z--;
    // CSS-пикселей на логический пиксель
    let s = z / dpr;
    // на плотных экранах (2× и выше) дробный масштаб незаметен — растягиваем на всю ширину, как и узкие телефоны
    if (dpr >= 2 || W * s < innerWidth * 0.75) s = Math.min(innerWidth / W, availH / MIN_H);
    this.zoom = z;
    this.h = Math.max(MIN_H, Math.min(MAX_H, Math.floor(availH / s)));
    this.c.width = W;
    this.c.height = this.h;
    const cssW = W * s;
    const cssH = this.h * s;
    const x = Math.round((innerWidth - cssW) / 2);
    const y = Math.round(top + Math.max(0, (availH - cssH) / 2));
    this.c.style.width = `${cssW}px`;
    this.c.style.height = `${cssH}px`;
    this.c.style.left = `${x}px`;
    this.c.style.top = `${y}px`;
    this.rect = { x, y, s };
    this.g.imageSmoothingEnabled = false;
  }

  /** Касание (CSS-пиксели окна) → логические пиксели экрана. */
  toLocal(cx: number, cy: number): { x: number; y: number } {
    return { x: Math.floor((cx - this.rect.x) / this.rect.s), y: Math.floor((cy - this.rect.y) / this.rect.s) };
  }

  box(x: number, y: number, w: number, h: number, c: Color): void {
    this.g.fillStyle = c;
    this.g.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
  }

  /** Рамка в 1 пиксель. */
  frame(x: number, y: number, w: number, h: number, c: Color, t = 1): void {
    this.box(x, y, w, t, c);
    this.box(x, y + h - t, w, t, c);
    this.box(x, y, t, h, c);
    this.box(x + w - t, y, t, h, c);
  }

  /** Пиксельная «пилюля»: прямоугольник со срезанными углами, тень снизу. */
  panel(x: number, y: number, w: number, h: number, fill: Color, edge: Color = PAL.ink, shadow: Color | null = PAL.ink): void {
    if (shadow) {
      this.box(x + 1, y + h, w - 2, 2, shadow);
    }
    this.box(x + 1, y, w - 2, h, edge);
    this.box(x, y + 1, w, h - 2, edge);
    this.box(x + 2, y + 1, w - 4, h - 2, fill);
    this.box(x + 1, y + 2, w - 2, h - 4, fill);
  }

  image(img: CanvasImageSource, x: number, y: number, w?: number, h?: number): void {
    if (w !== undefined && h !== undefined) this.g.drawImage(img, Math.round(x), Math.round(y), w, h);
    else this.g.drawImage(img, Math.round(x), Math.round(y));
  }
}

function cssVar(name: string): number {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)) || 0;
}

let probe: HTMLDivElement | null = null;
/** Безопасная зона экрана (вырез, полоска «домой»). */
function safe(side: 'top' | 'bottom'): number {
  if (!probe) {
    probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;visibility:hidden;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)';
    document.body.appendChild(probe);
  }
  return parseFloat(getComputedStyle(probe)[side === 'top' ? 'paddingTop' : 'paddingBottom']) || 0;
}

let factory: ((w: number, h: number) => HTMLCanvasElement) | null = null;

/** Откуда брать холсты вне страницы: сервер монтирует видео партии на @napi-rs/canvas (apps/blitz-server › replay-worker.ts). */
export function setCanvasFactory(f: (w: number, h: number) => HTMLCanvasElement): void {
  factory = f;
}

/** Холст в памяти без сглаживания. */
export function canvas(w: number, h: number): { c: HTMLCanvasElement; g: CanvasRenderingContext2D } {
  const c = factory ? factory(w, h) : document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  g.imageSmoothingEnabled = false;
  return { c, g };
}

export function hexRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
