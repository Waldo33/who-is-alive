import { describe, expect, it, vi } from 'vitest';
import { PREMIERE } from '@kto/game-core';
import { Shop, TelegramRefusal, localLedger } from '../src/shop';
import { silentLogger } from '../src/log';
import { MemoryStore } from '../src/store';

const payment = (id = 'one') => ({
  from: { id: 1 }, successful_payment: { currency: 'XTR', total_amount: 1, invoice_payload: 'test:1', telegram_payment_charge_id: id },
});
function make(store: MemoryStore, api: (m: string) => unknown) {
  return new Shop({ drawOwner: async () => 42, ledger: localLedger(store), log: silentLogger, username: async () => 'test',
    stickersDir: '', channel: '', api: async <T>(m: string) => api(m) as T });
}
describe('возврат Stars', () => {
  it('после отказа повтор разрешён, повтор платежа после возврата не возвращает вещь', async () => {
    const store = new MemoryStore();
    const api = vi.fn().mockRejectedValueOnce(new TelegramRefusal('rate limited')).mockResolvedValue(true);
    const shop = make(store, api);
    await shop.paid(payment());
    expect((await shop.refund('one')).status).toBe(502);
    expect(store.payments.get('one')?.refunded).toBe(false);
    expect((await shop.refund('one')).status).toBe(200);
    await shop.paid(payment());
    expect((await store.shopUser(1))?.items).not.toContain('test');
    expect(api).toHaveBeenCalledTimes(2);
  });
  it('при неизвестном ответе сверяем историю, не отправляем второй запрос', async () => {
    const store = new MemoryStore();
    const api = vi.fn().mockRejectedValueOnce(new Error('timeout'));
    const shop = make(store, api);
    await shop.paid(payment());
    expect((await shop.refund('one')).status).toBe(502);
    api.mockResolvedValueOnce({ transactions: [] });
    expect((await make(store, api).refund('one')).status).toBe(409);
    expect((await store.shopUser(1))?.items).toContain('test');
    api.mockResolvedValueOnce({ transactions: [{ id: 'one', amount: 1, receiver: { type: 'user', user: { id: 1 } } }] });
    expect((await make(store, api).refund('one')).status).toBe(200);
    expect((await store.shopUser(1))?.items).not.toContain('test');
    expect(api.mock.calls.flat()).toEqual(['refundStarPayment', 'getStarTransactions', 'getStarTransactions']);
  });
  it('фоновая сверка после сбоя проверяет получателя и сумму, старый гардероб не отменяет возврат', async () => {
    const store = new MemoryStore();
    const api = vi.fn().mockRejectedValueOnce(new Error('timeout'));
    const shop = make(store, api);
    await shop.paid(payment());
    const stale = (await store.shopUser(1))!;
    await store.saveShopUser({ ...stale, items: [] });
    expect((await store.shopUser(1))?.items).toContain('test');
    expect((await shop.refund('one')).status).toBe(502);
    for (const [id, amount] of [[2, 1], [1, 2], [1, 1]]) {
      api.mockResolvedValueOnce({ transactions: [{ id: 'one', amount, receiver: { type: 'user', user: { id } } }] });
      await make(store, api).reconcileAll();
      expect(store.payments.get('one')?.refunded).toBe(id === 1 && amount === 1);
    }
    await store.saveShopUser(stale);
    expect((await store.shopUser(1))?.items).not.toContain('test');
    expect(api.mock.calls.flat().filter((m) => m === 'refundStarPayment')).toHaveLength(1);
  });
  it('два процесса не возвращают дважды и не отзывают право от второй покупки', async () => {
    const store = new MemoryStore();
    const api = vi.fn((_method: string) => true);
    const shop = make(store, api);
    await shop.paid(payment());
    await shop.paid(payment('two'));
    await Promise.all([shop.refund('one'), make(store, api).refund('one')]);
    expect(api.mock.calls.flat().filter((m) => m === 'refundStarPayment')).toHaveLength(1);
    expect((await store.shopUser(1))?.items).toContain('test');
  });
});

describe('Premium', () => {
  it('потеря ответа, параллельный запуск и перезапуск не повторяют подарок', async () => {
    const store = new MemoryStore();
    const rec = { list: [{ tg: 1, tickets: 5 }], winners: [1], round: 1, digest: 'abc', frozenAt: 1 };
    await store.premiereDrawSave(PREMIERE.draw, rec, null);
    const api = vi.fn(() => { throw new Error('timeout'); });
    const issue = () => make(store, api).premiereAdmin({ action: 'gift' }, 100);
    await Promise.all([issue(), issue()]);
    expect((await issue()).body).toMatchObject({ pendingCount: 1 });
    expect(await store.premiereDraw(PREMIERE.draw)).toMatchObject({ pending: { 1: { at: 100, slot: 0 } } });
    expect(api).toHaveBeenCalledOnce();
    expect(await store.premiereDrawSave(PREMIERE.draw, rec, null)).toBe(false);
    expect(await store.premiereDrawSave(PREMIERE.draw, rec, rec)).toBe(false);
  });
});
