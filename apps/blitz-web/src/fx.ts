import { PAL } from "@kto/assets";
import { text } from "./font";
import type { Gfx } from "./gfx";

/**
 * Эффекты поверх экрана: частицы (конфетти, пыль, осколки взятой фигуры), всплывающие надписи «+2»,
 * расходящиеся кольца, вспышка рамки и тряска. Всё пиксельное, без полупрозрачности: частица «гаснет»,
 * исчезая целиком, кольцо — уходя за край. Время — performance.now() вызывающего.
 */
interface Part {
  x: number;
  y: number;
  vx: number;
  vy: number;
  g: number;
  c: string;
  s: number;
  t0: number;
  life: number;
}

interface Floater {
  s: string;
  x: number;
  y: number;
  c: string;
  scale: 1 | 2 | 3;
  t0: number;
  life: number;
  rise: number;
}

interface Ring {
  x: number;
  y: number;
  c: string;
  t0: number;
  life: number;
  r0: number;
  r1: number;
}

/** Цвета конфетти — праздничные из палитры. */
export const CONFETTI = [
  PAL.yellow,
  PAL.amber,
  PAL.green,
  PAL.cyan,
  PAL.coral,
  PAL.white,
  PAL.orange,
];

/** Простое зерно: эффекты не влияют на игру, но одинаковые запуски — одинаковые картинки (скриншоты). */
let seed = 7;
const rnd = () =>
  (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

export class Fx {
  parts: Part[] = [];
  floaters: Floater[] = [];
  rings: Ring[] = [];
  shakeUntil = 0;
  shakeAmp = 0;
  /** Вспышка рамки доски: до какого времени и каким цветом. */
  flash: { until: number; c: string } | null = null;

  /** Всё убрать (видео партии на сервере: ролик за роликом в одном процессе). */
  clear(): void {
    this.parts = [];
    this.floaters = [];
    this.rings = [];
    this.shakeUntil = 0;
    this.flash = null;
  }

  /** Сколько сдвинуть экран сейчас (тряска). */
  offset(now: number): { x: number; y: number } {
    if (now >= this.shakeUntil) return { x: 0, y: 0 };
    const k = (this.shakeUntil - now) / 300;
    const a = Math.max(1, Math.round(this.shakeAmp * k));
    return {
      x: Math.round(Math.sin(now / 17) * a),
      y: Math.round(Math.cos(now / 23) * a),
    };
  }

  shake(now: number, amp = 3, ms = 300): void {
    this.shakeUntil = now + ms;
    this.shakeAmp = amp;
  }

  /** Взрыв конфетти из точки: n частиц, разлёт вверх и в стороны, падают под тяжестью. */
  burst(
    x: number,
    y: number,
    now: number,
    n = 40,
    colors: readonly string[] = CONFETTI,
    power = 1,
  ): void {
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + (rnd() - 0.5) * Math.PI * 1.6;
      const v = (0.12 + rnd() * 0.22) * power;
      this.parts.push({
        x,
        y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v - 0.05 * power,
        g: 0.0006,
        c: colors[i % colors.length],
        s: rnd() < 0.3 ? 4 : 3,
        t0: now,
        life: 700 + rnd() * 700,
      });
    }
  }

  /** Пыль из-под фигуры при постановке: пара клубков по сторонам основания. */
  dust(x: number, y: number, w: number, now: number, c: string): void {
    for (let i = 0; i < 8; i++) {
      const side = i % 2 ? 1 : -1;
      this.parts.push({
        x: x + w / 2 + side * (w / 2 - 4),
        y,
        vx: side * (0.03 + rnd() * 0.05),
        vy: -0.02 - rnd() * 0.03,
        g: 0.00008,
        c,
        s: 2,
        t0: now,
        life: 220 + rnd() * 160,
      });
    }
  }

  /** Осколки взятой фигуры: пиксели спрайта разлетаются квадратиками. */
  shatter(spr: HTMLCanvasElement, x: number, y: number, now: number): void {
    const g = spr.getContext("2d");
    if (!g) return;
    const d = g.getImageData(0, 0, spr.width, spr.height).data;
    const cx = x + spr.width / 2;
    const cy = y + spr.height / 2;
    for (let py = 0; py < spr.height; py += 3)
      for (let px = 0; px < spr.width; px += 3) {
        const i = (py * spr.width + px) * 4;
        if (d[i + 3] < 128 || rnd() < 0.35) continue;
        const c = `#${[d[i], d[i + 1], d[i + 2]].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
        const dx = x + px - cx;
        const dy = y + py - cy;
        this.parts.push({
          x: x + px,
          y: y + py,
          vx: dx * 0.006 + (rnd() - 0.5) * 0.08,
          vy: dy * 0.004 - 0.12 - rnd() * 0.1,
          g: 0.0009,
          c,
          s: 3,
          t0: now,
          life: 450 + rnd() * 350,
        });
      }
  }

  /** Всплывающая надпись: поднимается и пропадает. */
  float(
    s: string,
    x: number,
    y: number,
    now: number,
    c: string = PAL.yellow,
    scale: 1 | 2 | 3 = 2,
    life = 1100,
    rise = 28,
  ): void {
    this.floaters.push({ s, x, y, c, scale, t0: now, life, rise });
  }

  /** Квадратное кольцо, расходящееся от центра клетки. */
  ring(
    x: number,
    y: number,
    now: number,
    c: string = PAL.white,
    r0 = 10,
    r1 = 60,
    life = 420,
  ): void {
    this.rings.push({ x, y, c, t0: now, life, r0, r1 });
  }

  get busy(): boolean {
    return this.parts.length + this.floaters.length + this.rings.length > 0;
  }

  draw(gx: Gfx, now: number): void {
    this.parts = this.parts.filter((p) => now - p.t0 < p.life);
    this.floaters = this.floaters.filter((f) => now - f.t0 < f.life);
    this.rings = this.rings.filter((r) => now - r.t0 < r.life);
    for (const r of this.rings) {
      const k = (now - r.t0) / r.life;
      const e = 1 - (1 - k) * (1 - k);
      const rad = Math.round(r.r0 + (r.r1 - r.r0) * e);
      const t = k < 0.5 ? 3 : k < 0.8 ? 2 : 1;
      gx.frame(r.x - rad, r.y - rad, rad * 2, rad * 2, r.c, t);
    }
    for (const p of this.parts) {
      const t = now - p.t0;
      const x = p.x + p.vx * t;
      const y = p.y + p.vy * t + p.g * t * t;
      // мерцание конфетти: каждая третья частица иногда «переворачивается» (полоска вместо квадрата)
      const flip = p.s === 3 && ((t >> 6) + (p.c.length % 3)) % 3 === 0;
      gx.box(
        Math.round(x),
        Math.round(y),
        flip ? p.s + 1 : p.s,
        flip ? 1 : p.s,
        p.c,
      );
    }
    for (const f of this.floaters) {
      const k = (now - f.t0) / f.life;
      // всплыть быстро, повисеть, мигнуть перед исчезновением
      if (k > 0.8 && ((now - f.t0) >> 6) % 2) continue;
      const y = f.y - Math.round(f.rise * Math.min(1, k * 3));
      text(gx.g, f.s, f.x, y, { color: f.c, scale: f.scale, align: "center" });
    }
  }
}

export const fx = new Fx();
