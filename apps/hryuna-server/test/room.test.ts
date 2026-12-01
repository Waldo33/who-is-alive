import { describe, expect, it } from 'vitest';
import { applyCmd } from '@kto/hryuna-core';
import { Room } from '../src/room';
import type { Conn } from '../src/room';
import type { ServerMsg } from '../src/proto';

const phone = () => {
  const got: ServerMsg[] = [];
  const c: Conn & { got: ServerMsg[] } = { got, send: (m) => got.push(m), close: () => undefined };
  return c;
};

describe('комната: итоги и «Ещё раз»', () => {
  it('матч кончился — итоги всем, ушедший освобождает место, хозяин начинает новый', () => {
    const r = new Room('ABCD');
    const a = phone();
    const b = phone();
    r.join(a, 'Аня', 0);
    r.join(b, 'Боря', 1);
    expect(r.start(a)).toBeNull();
    const G = r.G!;
    const slotA = (a.got.find((m) => m.t === 'start') as { slot: number }).slot;
    const slotB = (b.got.find((m) => m.t === 'start') as { slot: number }).slot;
    // боты сдались, Боря сдался и ушёл — место держится до конца матча
    for (const p of G.players) if (p.slot !== slotA && p.slot !== slotB) applyCmd(G, p.slot, { t: 'surrender' });
    r.cmd(b, { t: 'surrender' });
    r.drop(b);
    expect(r.seats.length).toBe(2);
    r.tick();
    expect(G.over).toBe(true);
    const res = a.got.find((m) => m.t === 'result') as Extract<ServerMsg, { t: 'result' }>;
    expect(res.winner).toBe(slotA);
    expect(res.rows[slotA]).toMatchObject({ nick: 'Аня', bot: false, alive: true });
    expect(res.rows.filter((x) => x.bot).length).toBe(2);
    // ушедший Боря освободил место, лобби — снова
    expect(r.seats.map((s) => s.nick)).toEqual(['Аня']);
    expect(a.got.at(-1)).toMatchObject({ t: 'lobby', seats: [{ nick: 'Аня' }] });
    // новичок видит итоги прошлого матча
    const c = phone();
    r.join(c, 'Вика', 2);
    expect(c.got.some((m) => m.t === 'result')).toBe(true);
    // «Ещё раз»: новый матч
    expect(r.start(a)).toBeNull();
    expect(r.G).not.toBe(G);
    expect(c.got.some((m) => m.t === 'start')).toBe(true);
  });

  it('пока матч идёт, «Начать» — отказ, новые не входят', () => {
    const r = new Room('ABCE');
    const a = phone();
    r.join(a, 'Аня', 0);
    r.start(a);
    expect(r.start(a)).toBe('started');
    expect(r.join(phone(), 'x', 1)).toBe('started');
  });
});
