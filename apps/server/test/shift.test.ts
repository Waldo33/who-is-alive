import { afterEach, describe, expect, it } from 'vitest';
import { silentLogger } from '../src/log';
import { GameServer } from '../src/server';
import { shiftAfterMatch, shiftRiskOf } from '../src/shift';
import { MemoryStore } from '../src/store';
import type { PremiereFacts } from '@kto/game-core';

/** «Смена» и «План на день» на сервере: учёт по итогам матча, свой — только по токену, лимит по адресу. */

const SECRET = 'test-secret-test-secret-test-secret!!';
let servers: GameServer[] = [];
afterEach(async () => {
  for (const s of servers) await s.close();
  servers = [];
});

const facts = (o: Partial<PremiereFacts> = {}): PremiereFacts => ({ won: false, clean: 0, accused: 0, cuts: 0, survived: 0, stars: false, awards: [], themes: [], ...o });
const NOON = Date.parse('2026-12-02T09:00:00Z');

describe('«Смена» на сервере', () => {
  it('матч засчитывает смену всем людям; телефон видит только свой учёт', async () => {
    const store = new MemoryStore();
    let now = NOON;
    const srv = new GameServer({ authSecret: SECRET, log: silentLogger, trustProxy: true, store, now: () => now });
    servers.push(srv);
    const http = `http://127.0.0.1:${await srv.listen(0, '127.0.0.1')}`;
    const anon = async () => (await (await fetch(`${http}/v1/auth/anon`, { method: 'POST' })).json()) as { token: string; userId: string };
    const a = await anon();
    expect((await fetch(`${http}/v1/shift`)).status).toBe(401);
    const empty = await (await fetch(`${http}/v1/shift`, { headers: { authorization: `Bearer ${a.token}` } })).json();
    expect(empty).toMatchObject({ streak: 0, playedToday: false, played: false });
    await shiftAfterMatch(store, { [a.userId]: facts({ survived: 2 }), other: facts() }, now);
    const body = (await (await fetch(`${http}/v1/shift`, { headers: { authorization: `Bearer ${a.token}` } })).json()) as { streak: number; playedToday: boolean; plan: { id: string; done: boolean }[]; gain?: { newDay: boolean } };
    expect(body.streak).toBe(1);
    expect(body.playedToday).toBe(true);
    expect(body.plan[0]).toMatchObject({ id: 'play', done: true });
    expect(body.gain?.newDay).toBe(true);
    expect(body).toMatchObject({ played: true });
    now += 30 * 3600_000;
    // лимит по адресу
    const st: number[] = [];
    for (let i = 0; i < 31; i++) st.push((await fetch(`${http}/v1/shift`, { headers: { authorization: `Bearer ${a.token}`, 'x-forwarded-for': '203.0.113.9' } })).status);
    expect(st.includes(429)).toBe(true);
  });

  it('уже играл под тем же Telegram в другом браузере — не новичок (played)', async () => {
    let now = NOON;
    const store = new MemoryStore();
    const srv = new GameServer({ authSecret: SECRET, log: silentLogger, trustProxy: true, store, now: () => now });
    servers.push(srv);
    const http = `http://127.0.0.1:${await srv.listen(0, '127.0.0.1')}`;
    const anon = async () => (await (await fetch(`${http}/v1/auth/anon`, { method: 'POST' })).json()) as { token: string; userId: string };
    const played = async (token: string) => ((await (await fetch(`${http}/v1/shift`, { headers: { authorization: `Bearer ${token}` } })).json()) as { played: boolean }).played;
    // Safari: доиграл матч, вошёл через Telegram
    const safari = await anon();
    await shiftAfterMatch(store, { [safari.userId]: facts() }, now);
    await store.linkTelegram({ gameUser: safari.userId, tgUser: 77, name: 'A', lang: 'ru' });
    // Mini App того же человека — своё хранилище, свой игрок
    const app = await anon();
    expect(await played(app.token)).toBe(false);
    await store.linkTelegram({ gameUser: app.userId, tgUser: 77, name: 'A', lang: 'ru' });
    expect(await played(app.token)).toBe(true);
    // другой человек Telegram без матчей — новичок
    const other = await anon();
    await store.linkTelegram({ gameUser: other.userId, tgUser: 88, name: 'B', lang: 'ru' });
    expect(await played(other.token)).toBe(false);
    // играл до «Смены» — по счётчикам Telegram
    await store.bumpTgStats(88, { matches: 1, wins: 0, rooms: 0, winAt: null });
    now += 1000;
    expect(await played(other.token)).toBe(true);
  });

  it('риск для напоминания — по всем телефонам игрока Telegram', async () => {
    const store = new MemoryStore();
    await store.linkTelegram({ gameUser: 'g1', tgUser: 77, name: 'A', lang: 'ru' });
    await shiftAfterMatch(store, { g1: facts() }, NOON);
    await shiftAfterMatch(store, { g1: facts() }, NOON + 24 * 3600_000);
    expect(await shiftRiskOf(store, 77, NOON + 24 * 3600_000)).toMatchObject({ playedToday: true });
    // вчера играл, сегодня ещё нет — напоминаем
    expect(await shiftRiskOf(store, 77, NOON + 48 * 3600_000)).toMatchObject({ streak: 2, risk: true });
    // пропустил вчера — не напоминаем, хоть дублёр и держит серию (решение владельца 06.12.2026)
    expect(await shiftRiskOf(store, 77, NOON + 72 * 3600_000)).toMatchObject({ risk: false });
    // другой телефон того же человека играл сегодня — не напоминаем
    await store.linkTelegram({ gameUser: 'g2', tgUser: 77, name: 'A', lang: 'ru' });
    await shiftAfterMatch(store, { g2: facts() }, NOON + 72 * 3600_000);
    expect(await shiftRiskOf(store, 77, NOON + 72 * 3600_000)).toMatchObject({ playedToday: true, risk: false });
  });

  it('отметка серии (3 дня) — в ответе для выдачи стикера', async () => {
    const store = new MemoryStore();
    const D = 24 * 3600_000;
    expect((await shiftAfterMatch(store, { g: facts() }, NOON)).milestones).toEqual([]);
    await shiftAfterMatch(store, { g: facts() }, NOON + D);
    expect((await shiftAfterMatch(store, { g: facts() }, NOON + 2 * D)).milestones).toEqual([{ pid: 'g', days: 3 }]);
    // второй матч того же дня — отметки нет
    expect((await shiftAfterMatch(store, { g: facts() }, NOON + 2 * D + 3600_000)).milestones).toEqual([]);
  });

  it('первый выполненный план дня — в ответе для выдачи стикера, один раз', async () => {
    const store = new MemoryStore();
    const all = facts({ won: true, clean: 1, accused: 1, cuts: 1, survived: 2, stars: true, awards: ['ninja'], themes: ['caps', 'chefs', 'penguins'] });
    expect((await shiftAfterMatch(store, { g: all, h: facts() }, NOON)).firstPlans).toEqual(['g']);
    expect((await shiftAfterMatch(store, { g: all }, NOON + 24 * 3600_000)).firstPlans).toEqual([]);
  });
});
