import { describe, expect, it, vi } from 'vitest';
import { newPremiere, PREMIERE } from '@kto/game-core';
import { silentLogger } from '../src/log';
import { Shop, localLedger } from '../src/shop';
import { MemoryStore } from '../src/store';
import { PRIZES, blitzEntrants, drandRound, drandTime, drawWinners, entrantsText, sha256 } from '../src/premiere-draw';

const R = 'a'.repeat(64);

describe('жеребьёвка премьеры', () => {
  it('список канонический: порядок входа не важен', () => {
    const a = entrantsText([{ tg: 5, tickets: 7 }, { tg: 2, tickets: 9 }]);
    expect(a).toBe('2 9\n5 7');
    expect(sha256(a)).toBe(sha256(entrantsText([{ tg: 2, tickets: 9 }, { tg: 5, tickets: 7 }])));
  });

  it('воспроизводимо, без повторов, призов не больше участников', () => {
    const list = Array.from({ length: 50 }, (_, i) => ({ tg: 1000 + i, tickets: 5 + (i % 7) }));
    const w = drawWinners(list, R);
    expect(w).toEqual(drawWinners([...list].reverse(), R));
    expect(w).toHaveLength(PRIZES.length);
    expect(new Set(w).size).toBe(w.length);
    expect(drawWinners(list.slice(0, 2), R)).toHaveLength(2);
    expect(drawWinners(list, 'b'.repeat(64))).not.toEqual(w);
    expect(() => drawWinners(list, 'zz')).toThrow();
  });

  it('шанс — по контрамаркам', () => {
    const list = [{ tg: 1, tickets: 90 }, { tg: 2, tickets: 10 }];
    let first = 0;
    for (let i = 0; i < 400; i++) if (drawWinners(list, sha256(String(i)), 1)[0] === 1) first++;
    expect(first / 400).toBeGreaterThan(0.8);
    expect(first / 400).toBeLessThan(0.97);
  });

  it('раунды drand: время ↔ номер', () => {
    const t = Date.parse('2026-12-24T18:00:00+03:00');
    const r = drandRound(t);
    expect(drandTime(r)).toBeGreaterThanOrEqual(t);
    expect(drandTime(r) - t).toBeLessThan(30_000);
  });
});

describe('жеребьёвка: шаги на сервере', () => {
  it('freeze → draw → gift: только подписанные с 5+ билетами Блица, повтор не дарит дважды', async () => {
    const store = new MemoryStore();
    const calls: { m: string; b: Record<string, unknown> }[] = [];
    const subs: Record<number, string> = { 1: 'member', 2: 'left', 3: 'member' };
    const api = async (m: string, b: Record<string, unknown> | FormData) => {
      const body = b as Record<string, unknown>;
      calls.push({ m, b: body });
      if (m === 'getChatMember') return { status: subs[body.user_id as number] ?? 'left' } as never;
      return true as never;
    };
    const rand = 'c'.repeat(64);
    let round = 0;
    const shop = new Shop({ drawOwner: async () => 42, api, username: async () => 'b', ledger: localLedger(store), log: silentLogger, stickersDir: '', channel: 'https://t.me/x', channelId: '-100', fetchJson: async () => ({ round, randomness: rand }), entrants: async (min) => blitz.filter((e) => e.tickets >= min) });
    // билеты Блиц-клуба — список с его сервера
    const blitz = [
      { tg: 1, tickets: 9 },
      { tg: 2, tickets: 9 },
      { tg: 3, tickets: 5 },
      { tg: 4, tickets: 4 },
      { tg: 42, tickets: 100 },
    ];
    // контрамарки Массовки в розыгрыш не идут (решение владельца 08.12.2026)
    await store.premiereUpdate(7, () => ({ state: { ...newPremiere(), tickets: 50 }, log: [] }));
    await store.premiereUpdate(3, () => ({ state: { ...newPremiere(), tickets: 40 }, log: [] }));
    const during = Date.parse('2026-12-13T12:00:00+03:00');
    expect((await shop.premiereAdmin({ action: 'freeze' }, during)).status).toBe(409);
    const after = Date.parse('2026-12-24T10:00:00+03:00');
    const f = await shop.premiereAdmin({ action: 'freeze' }, after);
    expect(calls.filter(c => c.m === 'getChatMember').map(c => c.b.user_id)).toEqual([1, 2, 3]);
    expect(f.body).toMatchObject({ count: 2, tickets: 14, digest: sha256('1 9\n3 5') });
    round = (f.body as { round: number }).round;
    expect((await shop.premiereAdmin({ action: 'draw' }, after)).status).toBe(409);
    const d = await shop.premiereAdmin({ action: 'draw' }, drandTime(round) + 1000);
    expect((d.body as { winners: number[] }).winners).toEqual(drawWinners([{ tg: 1, tickets: 9 }, { tg: 3, tickets: 5 }], rand));
    await shop.premiereAdmin({ action: 'gift' }, drandTime(round) + 2000);
    await shop.premiereAdmin({ action: 'gift' }, drandTime(round) + 3000);
    const gifts = calls.filter((c) => c.m === 'giftPremiumSubscription');
    expect(gifts).toHaveLength(2);
    expect(gifts.map((g) => g.b.month_count)).toEqual([12, 6]);
    expect(gifts.map((g) => g.b.user_id)).not.toContain(7);
    // после розыгрыша список не пересобрать
    expect((await shop.premiereAdmin({ action: 'freeze' }, drandTime(round) + 4000)).status).toBe(409);
  });
});

describe('жеребьёвка: проверка подписки перед freeze', () => {
  const after = Date.parse('2026-12-24T10:00:00+03:00');
  const candidates = [
    { tg: 1, tickets: 5 }, { tg: 2, tickets: 5 }, { tg: 3, tickets: 5 },
  ];
  function setup(result: (id: number) => { status: string; is_member?: boolean }, channelId?: string) {
    const store = new MemoryStore();
    const save = vi.spyOn(store, 'premiereDrawSave');
    const entrants = vi.fn(async () => candidates);
    const check = vi.fn(result);
    const api = async <T>(method: string, body: Record<string, unknown> | FormData): Promise<T> => {
      expect(method).toBe('getChatMember');
      return check(Number((body as Record<string, unknown>).user_id)) as T;
    };
    const shop = new Shop({
      drawOwner: async () => 42, api, username: async () => 'b', ledger: localLedger(store), log: silentLogger,
      stickersDir: '', channel: 'https://t.me/x', channelId, entrants,
    });
    return { store, save, entrants, check, freeze: () => shop.premiereAdmin({ action: 'freeze' }, after) };
  }

  it('после фиксации участники и раунд неизменны, даже если подписка изменилась', async () => {
    let member = true;
    const { save, freeze } = setup((id) => ({ status: id === 1 && !member ? 'left' : 'member' }), '-100');
    const original = await freeze();
    expect(original.status).toBe(200);
    expect(await freeze()).toEqual(original);
    member = false;
    expect(await freeze()).toMatchObject({ status: 409, body: { error: 'already_frozen', count: 3 } });
    expect(save).toHaveBeenCalledOnce();
  });

  it.each([false, true])('два сбоя не записывают неполный список (прежний список: %s)', async (prior) => {
    let unavailable = false;
    const { store, save, check, freeze } = setup((id) => {
      if (id === 3 && unavailable) throw new Error('Telegram недоступен');
      return { status: id === 2 ? 'left' : 'member' };
    }, '-100');
    if (prior) expect((await freeze()).status).toBe(200);
    const previous = await store.premiereDraw(PREMIERE.draw);
    save.mockClear();
    check.mockClear();
    unavailable = true;
    expect(await freeze()).toEqual({ status: 502, body: { error: 'subscription_unavailable' } });
    expect(check.mock.calls.flat()).toEqual([1, 2, 3, 3]);
    expect(save).not.toHaveBeenCalled();
    expect(await store.premiereDraw(PREMIERE.draw)).toEqual(previous);
  });

  it('повтор включает подтверждённого подписчика; явная отписка не перепроверяется', async () => {
    let attempts = 0;
    const { check, freeze, save } = setup((id) => {
      if (id === 3 && attempts++ === 0) return { status: 'restricted' }; // неполный ответ, не отписка
      return { status: id === 2 ? 'left' : 'member' };
    }, '-100');
    expect(await freeze()).toMatchObject({ status: 200, body: { count: 2, tickets: 10, digest: sha256('1 5\n3 5') } });
    expect(check.mock.calls.flat()).toEqual([1, 2, 3, 3]);
    expect(save).toHaveBeenCalledOnce();
  });

  it('без настроенного канала freeze не начинается', async () => {
    const { entrants, check, save, freeze } = setup(() => ({ status: 'member' }));
    expect(await freeze()).toEqual({ status: 503, body: { error: 'no_channel' } });
    expect(entrants).not.toHaveBeenCalled();
    expect(check).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });
});

describe('участники с сервера Блиц-клуба', () => {
  const ok = (list: unknown) => new Response(JSON.stringify({ list }), { status: 200 });
  it('сначала активный цвет, мусор в списке отбрасывается', async () => {
    const asked: string[] = [];
    const fetch = (async (url: string) => {
      asked.push(url);
      return ok([{ tg: 5, tickets: 7 }, { tg: 'x', tickets: 9 }, { tg: 6, tickets: 2 }, { tg: 8, tickets: 1.5 }]);
    }) as unknown as typeof globalThis.fetch;
    const list = await blitzEntrants(5, { fetch, active: '/nonexistent', ports: [1, 2] });
    expect(list).toEqual([{ tg: 5, tickets: 7 }]);
    expect(asked).toEqual(['http://127.0.0.1:1/internal/premiere']);
  });
  it('один цвет молчит — спрашиваем соседа; оба — ошибка', async () => {
    let n = 0;
    const fetch = (async () => {
      if (n++ === 0) throw new Error('down');
      return ok([{ tg: 9, tickets: 5 }]);
    }) as unknown as typeof globalThis.fetch;
    expect(await blitzEntrants(5, { fetch, active: '/nonexistent' })).toEqual([{ tg: 9, tickets: 5 }]);
    const dead = (async () => new Response('', { status: 500 })) as unknown as typeof globalThis.fetch;
    await expect(blitzEntrants(5, { fetch: dead, active: '/nonexistent' })).rejects.toThrow('blitz_unreachable');
  });
});
