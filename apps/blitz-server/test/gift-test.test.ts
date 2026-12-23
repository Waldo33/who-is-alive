import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { describe, it, expect, vi } from 'vitest';
import { Store } from '../src/store';
import { BlitzBot } from '../src/bot';
import { makeServer } from '../src/server';
import { bank } from './helpers';

const command = (text = '/testgift', id = 42, type = 'private') => ({
  message: { from: { id }, chat: { id, type }, text, message_id: 1 },
});

function setup(dir: string | null = null) {
  const calls: { method: string; args: Record<string, unknown> }[] = [];
  const options = { topics: false, balance: 0, owner: true, rejectGifts: false, price: 15, now: 1, send: 'ok', refund: true };
  const requests = (method: string) => calls.filter(c => c.method === method).map(c => c.args);
  const transport: typeof fetch = async (url, init) => {
    const method = String(url).split('/').at(-1)!;
    const args = JSON.parse(String(init?.body));
    calls.push({ method, args });
    const ok = (result: unknown) => Response.json({ ok: true, result });
    switch (method) {
      case 'membership': return Response.json({ organizer: args.id === 42 && options.owner, subscribed: true });
      case 'getMe': return ok({ is_bot: true, has_topics_enabled: options.topics });
      case 'getChat': return ok({ accepted_gift_types: { unlimited_gifts: !options.rejectGifts } });
      case 'getMyStarBalance': return ok({ amount: options.balance });
      case 'getAvailableGifts': return ok({ gifts: [
        { id: 'limited', star_count: 2, total_count: 100 }, { id: 'premium', star_count: 3, is_premium: true },
        { id: 'expensive', star_count: 50 }, { id: 'cheap', star_count: options.price },
      ] });
      case 'sendGift':
        if (options.send === 'timeout') throw Error('timeout');
        if (options.send === 'reject') return Response.json({ ok: false, error_code: 400 }, { status: 400 });
        options.balance -= options.price;
        return ok(true);
      case 'refundStarPayment': return ok(options.refund);
      default: return ok(true);
    }
  };
  const token = '1:TEST';
  const create = (store: Store) => new BlitzBot({ store, token, site: 'https://test.example', fetch: transport, now: () => options.now });
  const store = new Store(dir);
  const bot = create(store);
  const invoice = async () => {
    await bot.onUpdate(command());
    const paid = { currency: 'XTR', total_amount: options.price, invoice_payload: requests('sendInvoice').at(-1)!.payload };
    const q = { ...paid, id: 'query', from: { id: 42 } };
    const receipt = { message: { ...command().message, text: undefined,
      successful_payment: { ...paid, telegram_payment_charge_id: 'charge' } } };
    return { q, receipt };
  };
  const checkout = async () => {
    const { q, receipt } = await invoice();
    await bot.onUpdate({ pre_checkout_query: q });
    expect(requests('answerPreCheckoutQuery').at(-1)?.ok).toBe(true);
    options.balance = options.price;
    return receipt;
  };
  return { token, bot, store, create, options, requests, invoice, checkout };
}

describe('Подарок себе за звёзды', () => {
  it('показывает условия до оплаты и позволяет проверить статус без нового счёта', async () => {
    const { bot, requests } = setup();
    await bot.onUpdate(command('/terms'));
    expect(requests('sendMessage')[0].text).toContain('возврат');
    await bot.onUpdate(command('/start testgift'));
    await bot.onUpdate(command('/paysupport'));
    expect(requests('sendInvoice')).toHaveLength(1);
    expect(requests('sendInvoice')[0]).toMatchObject({
      reply_markup: { inline_keyboard: [[{ pay: true, text: 'Принимаю условия · Оплатить 15 ⭐' }]] },
    });
    expect(requests('sendGift')).toHaveLength(0);
  });

  it('только личный чат организатора, нет права по подписке или в группе', async () => {
    const { bot, requests } = setup();
    await bot.onUpdate(command('/testgift', 43));
    await bot.onUpdate(command('/testgift', 42, 'group'));
    await bot.onUpdate(command('/start testgift', 43));
    expect(requests('sendInvoice')).toHaveLength(0);
    expect(requests('getMyStarBalance')).toHaveLength(0);
  });

  it.each([{ topics: true }, { price: 26 }, { balance: 1 }, { rejectGifts: true }, { price: 0 }])('проверяет условия %j', async opts => {
    const { bot, options, requests } = setup();
    Object.assign(options, opts);
    await bot.onUpdate(command());
    expect(requests('sendInvoice')).toHaveLength(0);
    expect(requests('sendGift')).toHaveLength(0);
  });

  it('25 ⭐ включительно, только после чека, повторы на обоих серверах и после перезапуска безопасны', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gift-test-'));
    const { bot, store, options, requests, create, checkout } = setup(dir);
    const second = new Store(dir);
    try {
      options.price = 25;
      const receipt = await checkout();
      expect(requests('sendInvoice')[0]).toMatchObject({ chat_id: 42, currency: 'XTR', protect_content: true,
        prices: [{ amount: 25, label: 'Подарок себе' }] });
      expect(requests('sendGift')).toHaveLength(0);
      await Promise.all([bot.onUpdate(receipt), create(second).onUpdate(receipt)]);
      await create(second).onUpdate(receipt);
      await create(second).onUpdate(command('/testgift'));
      expect(requests('sendGift')).toEqual([expect.objectContaining({ user_id: 42, gift_id: 'cheap', pay_for_upgrade: false })]);
      expect(requests('sendInvoice')).toHaveLength(1);
      expect(requests('sendMessage').at(-1)?.text).toContain('0 → 25 → 0');
      expect(requests('refundStarPayment')).toHaveLength(0);
    } finally { store.close(); second.close(); rmSync(dir, { recursive: true, force: true }); }
  });

  it('отклоняет чужую, неверную и просроченную оплату и не верит чеку без checkout', async () => {
    const { bot, requests, options, invoice } = setup();
    const { q, receipt } = await invoice();
    await bot.onUpdate(receipt);
    for (const patch of [{ from: { id: 43 } }, { currency: 'USD' }, { total_amount: 24 }, { invoice_payload: 'other' }])
      await bot.onUpdate({ pre_checkout_query: { ...q, ...patch } });
    options.owner = false;
    await bot.onUpdate({ pre_checkout_query: q });
    options.owner = true;
    options.now += 600_000;
    await bot.onUpdate({ pre_checkout_query: q });
    expect(requests('answerPreCheckoutQuery').map(r => r.ok)).toEqual(Array(6).fill(false));
    expect(requests('sendGift')).toHaveLength(0);
  });

  it('из двух одновременных запросов одобряет только один, перепроверяет сумму чека', async () => {
    const { bot, requests, invoice } = setup();
    const { q, receipt } = await invoice();
    await Promise.all(['one','two'].map(id => bot.onUpdate({ pre_checkout_query: { ...q, id } })));
    expect(requests('answerPreCheckoutQuery').filter(r => r.ok)).toHaveLength(1);
    receipt.message.successful_payment.total_amount = 1;
    await bot.onUpdate(receipt);
    expect(requests('sendGift')).toHaveLength(0);
    expect(requests('refundStarPayment')).toHaveLength(0);
  });

  it.each([{ price: 30 }, { send: 'reject' }])('подарок не выдан, возвращает исходный платёж один раз %j', async opts => {
    const { bot, options, requests, checkout } = setup();
    const receipt = await checkout();
    Object.assign(options, opts);
    await bot.onUpdate(receipt);
    await bot.onUpdate(receipt);
    expect(requests('sendGift')).toHaveLength('price' in opts ? 0 : 1);
    expect(requests('refundStarPayment')).toEqual([{ user_id: 42, telegram_payment_charge_id: 'charge' }]);
    expect(requests('sendMessage').at(-1)?.text).toContain('возврат 15');
  });

  it('при неизвестном результате выдачи не повторяет и не возвращает деньги вслепую', async () => {
    const { bot, options, requests, checkout } = setup();
    const receipt = await checkout();
    options.send = 'timeout';
    await bot.onUpdate(receipt);
    await bot.onUpdate(receipt);
    await bot.onUpdate(command('/paysupport'));
    expect(requests('sendGift')).toHaveLength(1);
    expect(requests('refundStarPayment')).toHaveLength(0);
    expect(requests('sendMessage').at(-1)?.text).toContain('Сверь');
  });

  it('вебхук проверяет секрет и не подтверждает чек при сбое записи SQLite', async () => {
    const { bot, token, store, requests, checkout } = setup();
    const receipt = await checkout();
    const srv = makeServer({ bank: bank(), token, store, bot, tick: false });
    await new Promise<void>(resolve => srv.http.listen(0, '127.0.0.1', resolve));
    const post = (secret: string) => fetch('http://127.0.0.1:' + (srv.http.address() as AddressInfo).port + '/tg/hook', {
      method: 'POST', headers: { 'x-telegram-bot-api-secret-token': secret }, body: JSON.stringify(receipt),
    });
    try {
      expect((await post('invalid')).status).toBe(404);
      vi.spyOn(store, 'saveGiftTest').mockImplementationOnce(() => { throw Error('db'); });
      expect((await post(bot.hookSecret)).status).toBe(503);
      expect(requests('sendGift')).toHaveLength(0);
      expect((await post(bot.hookSecret)).status).toBe(200);
      expect(requests('sendGift')).toHaveLength(1);
    } finally { await srv.close(); store.close(); }
  });
});
