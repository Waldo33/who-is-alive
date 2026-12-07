import { describe, expect, it } from 'vitest';
import { PAL } from '@kto/assets';
import { BOARD_THEMES } from '../src/boards';

describe('темы доски', () => {
  it('девять тем, у каждой свой id, клуб — первая (как было до тем)', () => {
    expect(BOARD_THEMES).toHaveLength(9);
    expect(new Set(BOARD_THEMES.map((t) => t.id)).size).toBe(9);
    expect(BOARD_THEMES[0].id).toBe('club');
  });

  it('цвета — только из палитры', () => {
    const pal = new Set<string>(Object.values(PAL));
    for (const th of BOARD_THEMES) {
      const cols: string[] = [];
      for (const [k, v] of Object.entries(th)) if (typeof v === 'string' && v.startsWith('#')) cols.push(`${k}=${v}`);
      for (const sh of [th.w, th.b]) cols.push(...sh.lv, sh.o, sh.x, sh.e);
      for (const c of cols) expect(pal.has(c.includes('=') ? c.split('=')[1] : c), `${th.id}: ${c}`).toBe(true);
      expect(th.w.lv).toHaveLength(6);
      expect(th.b.lv).toHaveLength(6);
    }
  });

  it('у музыки каждой темы — 4 такта аккордов и корней', () => {
    for (const th of BOARD_THEMES) {
      const m = th.music;
      expect(m.chords).toHaveLength(4);
      for (const ch of m.chords) expect(ch).toHaveLength(4);
      expect(m.roots).toHaveLength(4);
      expect(m.minor).toHaveLength(4);
      expect(m.swing).toBeGreaterThanOrEqual(1);
      expect(m.swing).toBeLessThan(1.5);
    }
  });
});
