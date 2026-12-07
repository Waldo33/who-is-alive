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
  /** Сдвиг по вертикали (экран нарисован с translate): кнопки запоминаются в координатах холста. */
  shift = 0;

  begin(): void {
    this.btns = [];
  }

  add(b: Btn): void {
    this.btns.push(this.shift ? { ...b, y: b.y + this.shift } : b);
  }

  /** Кнопка с подписью; scale 2 — крупный шрифт. */
  button(gx: Gfx, id: string, x: number, y: number, w: number, h: number, label: string, on: () => void, kind: BtnKind = 'second', scale: 1 | 2 = 2, disabled = false): void {
    const s = STYLE[kind];
    const down = this.pressed === id && !disabled;
    const oy = down ? 2 : 0;
    gx.panel(x, y + oy, w, h, disabled ? PAL.night : s.fill, s.edge, down ? null : PAL.ink);
    if (!down && kind === 'main') gx.box(x + 3, y + 2, w - 6, 2, PAL.yellow);
    text(gx.g, label, x + w / 2, y + oy + Math.round((h - 8 * scale) / 2), { color: disabled ? PAL.steel : s.text, outline: s.outline, scale, align: 'center' });
    if (!disabled) this.add({ id, x, y, w, h, on });
  }

  hit(px: number, py: number): Btn | null {
    for (let i = this.btns.length - 1; i >= 0; i--) {
      const b = this.btns[i];
      if (px >= b.x && px < b.x + b.w && py >= b.y && py < b.y + b.h + 2) return b;
    }
    return null;
  }
}
