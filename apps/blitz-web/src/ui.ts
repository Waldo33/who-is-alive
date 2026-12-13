import { PAL } from '@kto/assets';
import { text } from './font';
import type { Gfx } from './gfx';

/**
 * Кнопки «по кадру»: экран каждый кадр перерисовывается и заново объявляет свои кнопки, касание ищет
 * кнопку под пальцем. Срабатывает на отпускании (pointerup) — это «свежий жест» для «Поделиться» и вибрации.
 */
export interface Btn {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  on: () => void;
  kind?: BtnKind;
}

export type BtnKind = 'main' | 'second' | 'ghost' | 'chip' | 'chipOn';

const STYLE: Record<BtnKind, { fill: string; edge: string; text: string; outline: string | null }> = {
  main: { fill: PAL.amber, edge: PAL.ink, text: PAL.ink, outline: null },
  second: { fill: PAL.dusk, edge: PAL.ink, text: PAL.white, outline: PAL.ink },
  ghost: { fill: PAL.night, edge: PAL.dusk, text: PAL.mist, outline: PAL.ink },
  chip: { fill: PAL.night, edge: PAL.dusk, text: PAL.slate, outline: null },
  chipOn: { fill: PAL.green, edge: PAL.ink, text: PAL.ink, outline: null },
};

export class UI {
  btns: Btn[] = [];
  pressed: string | null = null;
  /** Отпущенная кнопка пружинит: какая и когда (performance.now()). */
  released: { id: string; at: number } | null = null;
  /** Сдвиг по вертикали (экран нарисован с translate): кнопки запоминаются в координатах холста. */
  shift = 0;

  begin(): void {
    this.btns = [];
  }

  add(b: Btn): void {
    this.btns.push(this.shift ? { ...b, y: b.y + this.shift } : b);
  }

  /** Кнопка с подписью; scale 2 — крупный шрифт. */
  button(gx: Gfx, id: string, x: number, y: number, w: number, h: number, label: string, on: () => void, kind: BtnKind = 'second', scale: 1 | 2 = 2, disabled = false, caption?: string): void {
    const s = STYLE[kind];
    const down = this.pressed === id && !disabled;
    // нажата — сплющена и ниже; отпущена — на миг шире и выше (пружина), потом на место
    const rel = this.released?.id === id ? performance.now() - this.released.at : 1e9;
    const spring = !down && rel < 140 ? 2 : 0;
    const sq = down ? 2 : 0;
    const oy = down ? 2 : 0;
    const bx = x + sq - spring;
    const bw = w - sq * 2 + spring * 2;
    const by = y + oy - spring;
    const bh = h + spring * 2 - sq;
    gx.panel(bx, by, bw, bh, disabled ? PAL.night : s.fill, s.edge, down ? null : PAL.ink);
    if (!down && kind === 'main') gx.box(bx + 3, by + 2, bw - 6, 2, PAL.yellow);
    const labelY = by + Math.round((bh - 8 * scale - (caption ? 16 : 0)) / 2);
    if (caption) text(gx.g, caption, x + w / 2, labelY + 8 * scale + 8, {
      color: kind === 'main' ? PAL.ink : PAL.mist, outline: s.outline, align: 'center',
    });
    text(gx.g, label, x + w / 2, labelY, { color: disabled ? PAL.steel : s.text, outline: s.outline, scale, align: 'center' });
    if (!disabled) this.add({ id, x, y, w, h, on, kind });
  }

  hit(px: number, py: number): Btn | null {
    for (let i = this.btns.length - 1; i >= 0; i--) {
      const b = this.btns[i];
      if (px >= b.x && px < b.x + b.w && py >= b.y && py < b.y + b.h + 2) return b;
    }
    return null;
  }
}
