import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { PgStore } from '../src/store';
import { silentLogger } from '../src/log';

// Только пустая локальная тестовая БД. Никогда не используем DATABASE_URL приложения.
const url = process.env.TEST_PG_URL;
it.skipIf(!url)('PostgreSQL: миграции, одновременные операции, повторный вход и возврат', async () => {
  const store = new PgStore(url!, silentLogger);
  try {
    await store.migrate();
    await store.migrate();
    const charge = randomUUID();
    const id = Math.floor(Math.random() * 1e12) + 1;
    const user = { userId: id, items: [], issued: [], lang: 'ru' as const, name: 'Test', pack: null };
    const grant = { user, add: ['test'], wear: false };
    const pay = () => store.saveShopPayment({ charge, userId: id, item: 'test', stars: 1, refunded: false }, grant);
    expect((await Promise.all([pay(), pay()])).sort()).toEqual([false, true]);
    await store.saveShopUser({ ...user, items: [] });
    expect((await store.shopUser(id))?.items).toEqual(['test']);
    const claims = await Promise.all([store.refundShopPayment(charge), store.refundShopPayment(charge)]);
    expect(claims.filter((c) => c?.claimed)).toHaveLength(1);
    expect((await store.pendingRefunds()).find((p) => p.charge === charge)).toMatchObject({ userId: id, stars: 1 });
    await store.finishRefund(charge, 'rejected');
    expect((await store.refundShopPayment(charge))?.claimed).toBe(true);
    expect(await store.finishRefund(charge, 'confirmed')).toBe(true);
    await store.saveShopUser({ ...user, items: ['test', 'wear:test'] });
    expect(await pay()).toBe(false);
    expect((await store.shopUser(id))?.items).toEqual([]);
    const draw = { list: [], digest: 'abc', frozenAt: 1, round: 1 };
    expect(await store.premiereDrawSave(charge, draw, null)).toBe(true);
    const claim = () => store.premiereDrawSave(charge, { ...draw, pending: { 1: { at: 2, slot: 0, stars: 1 } } }, draw);
    expect((await Promise.all([claim(), claim()])).sort()).toEqual([false, true]);
  } finally {
    await store.close();
  }
});
