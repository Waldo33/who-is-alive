import { createHash, createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { Bot } from '../src/bot';
import { silentLogger } from '../src/log';
import { GameServer } from '../src/server';
import { Shop, boughtText, localLedger, packName, wantedStickers } from '../src/shop';
import { MemoryStore } from '../src/store';
import { MY_MAX, NO_STATS, STICKER_LIST, PREMIERE_BADGE, mySlots, SHOP_ITEMS, buyItem, shopItem, auraOf, badgesOf, skinOf } from '@kto/game-core';

/** Гардероб: бесплатный пак, покупка за звёзды, выдача стикеров в личный пак (shop.ts). */

const TOKEN = '123456:TEST-token';
const STICKERS = join(import.meta.dirname, '..', 'stickers');

function initData(user: object, auth = Math.floor(Date.now() / 1000)): string {
  const p = new URLSearchParams({ auth_date: String(auth), user: JSON.stringify(user) });
  const check = [...p.entries()].map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(TOKEN).digest();
  p.set('hash', createHmac('sha256', secret).update(check).digest('hex'));
  return p.toString();
}

/** Данные входа через Telegram на сайте (Login Widget), подписанные как в Telegram. */
function webLogin(user: { id: number; first_name?: string; username?: string }, auth = Math.floor(Date.now() / 1000)): Record<string, string | number> {
  const d: Record<string, string | number> = { ...user, auth_date: auth };
  const check = Object.entries(d).map(([k, v]) => `${k}=${v}`).sort().join('\n');
  d.hash = createHmac('sha256', createHash('sha256').update(TOKEN).digest()).update(check).digest('hex');
  return d;
}

interface Call {
  method: string;
  body: Record<string, unknown>;
  files: string[];
}

function makeBot(opts: { result?: (method: string) => unknown; fail?: (method: string) => string | null; store?: MemoryStore; ledger?: ConstructorParameters<typeof Bot>[0]['shopLedger']; drawMy?: ConstructorParameters<typeof Bot>[0]['drawMy'] } = {}) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string, init: { body: string | FormData }) => {
    const method = url.split('/').pop()!;
    let body: Record<string, unknown> = {};
    const files: string[] = [];
    if (init.body instanceof FormData) {
      for (const [k, v] of init.body.entries()) {
        if (typeof v === 'string') body[k] = /^[[{]/.test(v) ? JSON.parse(v) : v;
        else files.push(`${k}:${(v as File).name}:${(v as File).size}`);
      }
    } else body = JSON.parse(init.body) as Record<string, unknown>;
    calls.push({ method, body, files });
    const err = opts.fail?.(method);
    if (err) return new Response(JSON.stringify({ ok: false, description: err }));
    const result = opts.result?.(method) ?? (method === 'getMe' ? { username: 'be_nobody_bot' } : method === 'createInvoiceLink' ? 'https://t.me/$invoice' : true);
    return new Response(JSON.stringify({ ok: true, result }));
  }) as unknown as typeof fetch;
  const store = opts.store ?? new MemoryStore();
  const bot = new Bot({ token: TOKEN, apiBase: 'https://api.example', site: 'https://site.example', store, log: silentLogger, fetchImpl, stickersDir: STICKERS, shopLedger: opts.ledger, drawMy: opts.drawMy });
  return { bot, calls, store };
}

/** Чат поддержки по умолчанию (bot.ts › SUPPORT_CHAT). */
const SUPPORT = '-5387784292';
const ANYA = { id: 77, first_name: 'Аня @spam', language_code: 'ru' };
/** Сервер засчитал игроку сыгранный матч (бесплатный пак — после первого матча, любого). */
const played = (bot: Bot, id = 77) => bot.shop.earn({ users: [{ tgUser: id, name: 'Аня @spam', lang: 'ru', stickers: [] }] });
/** Стартовые стикеры бесплатного пака открываются по одному за матч: три матча — открыты все. */
const openStarters = async (bot: Bot, id = 77) => {
  for (let i = 0; i < 3; i++) await bot.shop.earn({ users: [{ tgUser: id, name: 'Аня @spam', lang: 'ru', stickers: ['dance', 'oops', 'who'] }] });
};
const hook = (bot: Bot, upd: unknown) => bot.handle('POST', '/hook', { 'x-telegram-bot-api-secret-token': bot.hookSecret }, upd);
const payment = (over: Record<string, unknown> = {}) => ({
  message: {
    chat: { id: 77, type: 'private' },
    from: ANYA,
    successful_payment: { currency: 'XTR', total_amount: 79, invoice_payload: 'kotBanan:77', telegram_payment_charge_id: 'ch_1', ...over },
  },
});

describe('гардероб', () => {
  it('бесплатный пак: один пак на игрока — 4 стикера актёра и приманка, повтор ничего не создаёт', async () => {
    const { bot, calls } = makeBot();
    await played(bot);
    calls.length = 0;
    const r = await bot.handle('POST', '/shop/claim', {}, { initData: initData(ANYA) });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ items: ['starter', 'pack'], pack: 'https://t.me/addstickers/m77_by_be_nobody_bot', issued: 2, wanted: 2 });
    const create = calls.filter((c) => c.method === 'createNewStickerSet');
    expect(create).toHaveLength(1);
    // имя без @: подпись пака уходит в Telegram
    expect(create[0].body.title).toBe('Массовка · Аня spam · @be_nobody_bot');
    expect((create[0].body.stickers as { format: string }[]).map((s) => s.format)).toEqual(['video', 'video']);
    // сразу — «Привет!» и приманка, остальные стартовые — по одному за следующие матчи
    expect(create[0].files.map((f) => f.split(':')[1])).toEqual(['hi.webm', 'lure~vhs.webm']);
    expect(calls.some((c) => c.method === 'sendMessage' && String(c.body.text).includes('стикерпак'))).toBe(true);

    calls.length = 0;
    await bot.handle('POST', '/shop/claim', {}, { initData: initData(ANYA) });
    expect(calls.filter((c) => /StickerSet|StickerToSet/.test(c.method))).toHaveLength(0);
  });

  it('сообщение после покупки — про купленный набор, а не всегда про Кот-банана', () => {
    expect(boughtText('ru', 'extinguisher')).toBe('🧯 Набор «Огнетушка» твой! Его стикеры уже в твоём паке: 2 сразу, ещё 5 откроются в матчах.');
    expect(boughtText('ru', 'kotBanan')).toContain('🍌 Набор «Кот-банан»');
    expect(boughtText('en', 'goose')).toMatch(/^🪿 The .+ set is yours!/);
  });

  it('скидка до срока: счёт по цене скидки, оплата по ней проходит ещё час после конца', async () => {
    const end = Date.parse(shopItem('extinguisher')!.sale!.until);
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const { bot, calls } = makeBot();
      const invoice = async () => {
        calls.length = 0;
        await bot.handle('POST', '/shop/buy', {}, { initData: initData(ANYA), item: 'extinguisher' });
        return calls.find((c) => c.method === 'createInvoiceLink')!.body.prices;
      };
      const pre = async (amount: number) => {
        calls.length = 0;
        await hook(bot, { pre_checkout_query: { id: 'q', from: { id: 77 }, currency: 'XTR', total_amount: amount, invoice_payload: 'extinguisher:77' } });
        return calls.find((c) => c.method === 'answerPreCheckoutQuery')!.body.ok;
      };
      vi.setSystemTime(end - 60_000);
      expect(await invoice()).toEqual([expect.objectContaining({ amount: 39 })]);
      expect(await pre(39)).toBe(true);
      expect(await pre(1)).toBe(false);
      vi.setSystemTime(end + 30 * 60_000);
      expect(await invoice()).toEqual([expect.objectContaining({ amount: 99 })]);
      expect(await pre(39)).toBe(true);
      vi.setSystemTime(end + 2 * 3600_000);
      expect(await pre(39)).toBe(false);
      expect(await pre(99)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('покупка: счёт в звёздах; проверка перед оплатой — тот ли игрок и цена; стикеры — сразу в пак игрока', async () => {
    const { bot, calls, store } = makeBot();
    const buy = await bot.handle('POST', '/shop/buy', {}, { initData: initData(ANYA), item: 'kotBanan' });
    expect(buy).toEqual({ status: 200, body: { link: 'https://t.me/$invoice' } });
    const inv = calls.find((c) => c.method === 'createInvoiceLink')!.body;
    expect(inv).toMatchObject({ currency: 'XTR', payload: 'kotBanan:77', prices: [{ amount: 79 }] });
    expect(inv.provider_token).toBeUndefined();
    expect((await bot.handle('POST', '/shop/buy', {}, { initData: initData(ANYA), item: 'nope' })).status).toBe(400);

    const pre = async (q: Record<string, unknown>) => {
      calls.length = 0;
      await hook(bot, { pre_checkout_query: { id: 'q', from: { id: 77 }, currency: 'XTR', total_amount: 79, invoice_payload: 'kotBanan:77', ...q } });
      return calls.find((c) => c.method === 'answerPreCheckoutQuery')!.body.ok;
    };
    expect(await pre({})).toBe(true);
    expect(await pre({ from: { id: 78 } })).toBe(false);
    expect(await pre({ total_amount: 1 })).toBe(false);
    expect(await pre({ invoice_payload: 'starter:77' })).toBe(false);

    calls.length = 0;
    expect((await hook(bot, payment())).status).toBe(200);
    // набор записан; пака не было — бот создал один пак игрока: с ним и бесплатный пак («Привет!»), 2 стикера набора
    // и приманка последней (28.11.2026: раньше покупка давала пак без стартовых стикеров, и матчи их не открывали)
    const u = await store.shopUser(77);
    expect(u?.items).toEqual(['kotBanan', 'pack', 'starter', 'drip']);
    expect(u?.issued).toEqual(['hi', 'justBanana', 'aaa', 'lure~vhs']);
    const made = calls.find((c) => c.method === 'createNewStickerSet')!;
    expect(made.body.name).toBe('m77_by_be_nobody_bot');
    expect(made.body.title).toBe('Массовка · Аня spam · @be_nobody_bot');
    expect(made.files.map((f) => f.split(':')[1])).toEqual(['hi.webm', 'justBanana.webm', 'aaa.webm', 'lure~vhs.webm']);
    // сообщение — без вопросов, со ссылкой на пак
    const msg = calls.find((c) => c.method === 'sendMessage')!.body;
    expect(msg.text).toContain('Кот-банан');
    expect(JSON.stringify(msg.reply_markup)).toContain('https://t.me/addstickers/m77_by_be_nobody_bot');
    expect(JSON.stringify(msg.reply_markup)).not.toContain('pk:');
    const st = await bot.handle('POST', '/shop', {}, { initData: initData(ANYA) });
    expect(st.body).toMatchObject({ pack: 'https://t.me/addstickers/m77_by_be_nobody_bot', issued: 4, wanted: 4 });

    // Telegram повторил обновление — второй раз не выдаём и не пишем
    calls.length = 0;
    await hook(bot, payment());
    expect(calls.filter((c) => c.method !== 'getMe')).toHaveLength(0);
    // уже куплено — второй счёт не выставляем, и перед оплатой — отказ
    expect((await bot.handle('POST', '/shop/buy', {}, { initData: initData(ANYA), item: 'kotBanan' })).status).toBe(409);
    expect(await pre({})).toBe(false);
  });

  it('пока бот выдаёт стикеры, покупка не теряется: выдача пишет только свой ход поверх свежей записи', async () => {
    const store = new MemoryStore();
    const { bot } = makeBot({
      store,
      // Telegram создаёт пак — а игрок в это время купил набор (запись поменялась в обход выдачи)
      result: (m) => {
        if (m === 'createNewStickerSet') {
          const cur = (store as unknown as { shop: Map<number, { items: string[] }> }).shop.get(77)!;
          cur.items.push('kotBanan');
        }
        return undefined;
      },
    });
    await played(bot);
    await bot.handle('POST', '/shop/claim', {}, { initData: initData(ANYA) });
    const u = await store.shopUser(77);
    expect(u?.items).toContain('kotBanan');
    expect(u?.items).toContain('starter');
    expect(u?.pack).toBe('m77_by_be_nobody_bot');
  });

  it('оплата с настоящим номером платежа (длинный, base64) записывается и выдаёт набор', async () => {
    const { bot, store } = makeBot();
    const charge = `stxmDht2QrZc${'aZ09+/_-='.repeat(14)}`;
    expect(charge.length).toBeGreaterThan(128);
    expect((await hook(bot, payment({ telegram_payment_charge_id: charge }))).status).toBe(200);
    expect((await store.shopUser(77))?.items).toContain('kotBanan');
    // кавычки и пробелы — нет (номер уходит в команду возврата)
    const { bot: b2, store: s2 } = makeBot();
    await hook(b2, payment({ telegram_payment_charge_id: "x'; rm -rf /" }));
    expect((await s2.shopUser(77))?.items ?? []).not.toContain('kotBanan');
  });

  it('уведомление об оплате потерялось — гардероб сверяется с Telegram и выдаёт набор; возвращённое не выдаёт', async () => {
    let txs: unknown[] = [];
    const { bot, calls, store } = makeBot({ result: (m) => (m === 'getStarTransactions' ? { transactions: txs } : undefined) });
    const pay = (id: string, user = 77) => ({ id, amount: 79, date: 1, source: { type: 'user', user: { id: user }, invoice_payload: `kotBanan:${user}` } });
    // чужая оплата и оплата с возвратом (встречная транзакция с тем же id) — не наши
    txs = [pay('ch_other', 78), pay('ch_back'), { id: 'ch_back', amount: 49, date: 2, receiver: { type: 'user', user: { id: 77 } } }];
    const st0 = await bot.handle('POST', '/shop', {}, { initData: initData(ANYA) });
    expect((st0.body as { items: string[] }).items).not.toContain('kotBanan');

    // новая оплата появилась, но сверка — не чаще раза в 30 с
    // настоящий номер платежа звёздами — длинный, с символами base64 (раньше не проходил проверку)
    const LOST = `stx${'Ab9+/='.repeat(25)}x`;
    txs.push(pay(LOST));
    calls.length = 0;
    await bot.handle('POST', '/shop', {}, { initData: initData(ANYA) });
    expect(calls.some((c) => c.method === 'getStarTransactions')).toBe(false);
    expect((await store.shopUser(77))?.items ?? []).not.toContain('kotBanan');

    // другой экземпляр (или позже) — сверка находит оплату: набор записан и выдан, как при обычной оплате
    const second = makeBot({ store, result: (m) => (m === 'getStarTransactions' ? { transactions: txs } : undefined) });
    const st = await second.bot.handle('POST', '/shop', {}, { initData: initData(ANYA) });
    expect((st.body as { items: string[] }).items).toContain('kotBanan');
    expect(second.calls.some((c) => c.method === 'sendMessage' && String(c.body.text).includes('Кот-банан'))).toBe(true);
    // теперь платёж в учёте — возврат по нему пройдёт
    expect(await store.saveShopPayment({ charge: LOST, userId: 77, item: 'kotBanan', stars: 79, refunded: false })).toBe(false);
  });

  it('сверка по расписанию выдаёт оплату, хотя игрок не заходил в гардероб; повторная сверка ничего не дублирует', async () => {
    const LOST = `stx${'Qw7+/='.repeat(20)}y`;
    const txs = [{ id: LOST, amount: 79, date: 1, source: { type: 'user', user: { id: 77, first_name: 'Аня', language_code: 'ru' }, invoice_payload: 'kotBanan:77' } }];
    const { bot, calls, store } = makeBot({ result: (m) => (m === 'getStarTransactions' ? { transactions: txs } : undefined) });
    expect(await bot.shop.reconcileAll()).toBe(1);
    const u = await store.shopUser(77);
    expect(u?.items).toContain('kotBanan');
    expect(u?.lang).toBe('ru');
    expect(calls.filter((c) => c.method === 'sendMessage' && String(c.body.text).includes('Кот-банан'))).toHaveLength(1);
    // второй проход (или второй экземпляр) — уже выдано: ни записи, ни сообщения
    calls.length = 0;
    expect(await bot.shop.reconcileAll()).toBe(0);
    expect(calls.some((c) => c.method === 'sendMessage')).toBe(false);
  });

  it('сверку по расписанию делает тот, кто держит аренду: синий и зелёный не сверяют вдвоём', async () => {
    const store = new MemoryStore();
    expect(await store.lease('shop_reconcile', 'blue:1', 60_000)).toBe(true);
    expect(await store.lease('shop_reconcile', 'green:2', 60_000)).toBe(false);
    // свою аренду продлевает
    expect(await store.lease('shop_reconcile', 'blue:1', 60_000)).toBe(true);
  });

  it('проверочная покупка за 1 звезду: без пака и стикеров, возвращается кнопкой; наборы так не вернуть', async () => {
    const CH = `stx${'Zz1+/='.repeat(20)}t`;
    let txs: unknown[] = [];
    const { bot, calls, store } = makeBot({ result: (m) => (m === 'getStarTransactions' ? { transactions: txs } : undefined) });
    const buy = await bot.handle('POST', '/shop/buy', {}, { initData: initData(ANYA), item: 'test' });
    expect(buy.status).toBe(200);
    expect(calls.find((c) => c.method === 'createInvoiceLink')?.body).toMatchObject({ payload: 'test:77', prices: [{ amount: 1 }] });
    // оплата прошла — только отметка: пака нет, стикеров и сообщения тоже
    calls.length = 0;
    await hook(bot, payment({ total_amount: 1, invoice_payload: 'test:77', telegram_payment_charge_id: CH }));
    expect((await store.shopUser(77))?.items).toEqual(['test']);
    expect(calls.some((c) => /StickerSet|StickerToSet|sendMessage/.test(c.method))).toBe(false);
    // «Вернуть звёзды»: номер платежа — из списка Telegram, отметка снимается
    txs = [{ id: CH, amount: 1, date: 1, source: { type: 'user', user: { id: 77 }, invoice_payload: 'test:77' } }];
    const back = await bot.handle('POST', '/shop/refund', {}, { initData: initData(ANYA), item: 'test' });
    expect(back.status).toBe(200);
    expect((back.body as { items: string[] }).items).not.toContain('test');
    expect(calls.find((c) => c.method === 'refundStarPayment')?.body).toEqual({ user_id: 77, telegram_payment_charge_id: CH });
    // чужая покупка не найдётся, набор так не вернуть
    const BOB = { id: 78, first_name: 'Боб', language_code: 'ru' };
    expect((await bot.handle('POST', '/shop/refund', {}, { initData: initData(BOB), item: 'test' })).status).toBe(404);
    expect((await bot.handle('POST', '/shop/refund', {}, { initData: initData(ANYA), item: 'kotBanan' })).status).toBe(403);
  });

  it('игрок удалил пак в Telegram: при открытии страницы бот собирает его заново, имя занято — следующим', async () => {
    // Telegram: удалённого набора нет (STICKERSET_INVALID), а имя m77 не отдаёт («already occupied»)
    const alive = new Set<string>();
    const dead = new Set<string>();
    let last = '';
    const { bot, calls, store } = makeBot({
      result: (m) => (m === 'getStickerSet' ? { stickers: [] } : undefined),
      fail: (m) => {
        if (m === 'getStickerSet' && !alive.has(last)) return 'Bad Request: STICKERSET_INVALID';
        if (m === 'createNewStickerSet' && dead.has(last)) return 'Bad Request: sticker set name is already occupied';
        if (m === 'addStickerToSet' && !alive.has(last)) return 'Bad Request: STICKERSET_INVALID';
        return null;
      },
    });
    // имя набора из последнего запроса — fetch видит тело раньше, чем решает, падать ли
    const orig = calls.push.bind(calls);
    calls.push = (...c: Call[]) => {
      last = String(c[0].body.name ?? '');
      if (c[0].method === 'createNewStickerSet' && !dead.has(last)) alive.add(last);
      return orig(...c);
    };
    await played(bot);
    await bot.handle('POST', '/shop/claim', {}, { initData: initData(ANYA) });
    expect((await store.shopUser(77))?.pack).toBe('m77_by_be_nobody_bot');
    // через @Stickers: пака нет, имя занято навсегда
    alive.delete('m77_by_be_nobody_bot');
    dead.add('m77_by_be_nobody_bot');
    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 120_000);
    try {
      calls.length = 0;
      const r = (await bot.handle('POST', '/shop', {}, { initData: initData(ANYA) })).body as { pack: string | null; pending: number };
      // пока собирается — без ссылки, со «Собираем…»
      expect(r.pack).toBeNull();
      expect(r.pending).toBeGreaterThan(0);
      await new Promise((res) => setTimeout(res, 50));
      const made = calls.filter((c) => c.method === 'createNewStickerSet').map((c) => c.body.name);
      expect(made).toEqual(['m77_by_be_nobody_bot', 'm77_2_by_be_nobody_bot']);
      const again = (await bot.handle('POST', '/shop', {}, { initData: initData(ANYA) })).body as { pack: string; pending: number; error: string | null };
      expect(again).toMatchObject({ pack: 'https://t.me/addstickers/m77_2_by_be_nobody_bot', pending: 0, error: null });
      expect((await store.shopUser(77))?.issued).toEqual(['hi', 'lure~vhs']);
    } finally {
      later.mockRestore();
    }
  });

  it('пак удалён, а выдача пришла раньше страницы (новый стикер за матч) — тоже собирает заново, не падает', async () => {
    const store = new MemoryStore();
    await store.saveShopUser({ userId: 77, lang: 'ru', name: 'Аня', items: ['starter', 'pack', 'played'], pack: 'm77_by_be_nobody_bot', issued: ['hi'] });
    let gone = true;
    const { bot, calls } = makeBot({
      store,
      // Telegram отдал имя удалённого набора — пересоздаём тем же
      fail: (m) => (gone && (m === 'getStickerSet' || m === 'addStickerToSet') ? 'Bad Request: STICKERSET_INVALID' : null),
      result: (m) => (m === 'createNewStickerSet' ? ((gone = false), true) : undefined),
    });
    await bot.shop.issue(77);
    expect(calls.filter((c) => c.method === 'addStickerToSet')).toEqual([]);
    expect(calls.filter((c) => c.method === 'createNewStickerSet').map((c) => c.body.name)).toEqual(['m77_by_be_nobody_bot']);
    const u = await store.shopUser(77);
    expect(u?.pack).toBe('m77_by_be_nobody_bot');
    // «Привет!» был выдан в удалённый пак — снова в новом, вместе с приманкой
    expect(u?.issued).toEqual(expect.arrayContaining(['hi', 'lure~vhs']));
  });

  it('пак удалён, а getStickerSet его ещё отдаёт (кэш Telegram): дополнять нельзя — собирает новый под следующим именем', async () => {
    const store = new MemoryStore();
    await store.saveShopUser({ userId: 77, lang: 'ru', name: 'Аня', items: ['starter', 'pack', 'played'], pack: 'm77_by_be_nobody_bot', issued: ['hi'] });
    const { bot, calls } = makeBot({
      store,
      // так было 29.11.2026: набор «жив» для getStickerSet, но addStickerToSet — STICKERSET_INVALID, имя занято
      result: (m) => (m === 'getStickerSet' ? { stickers: [{ file_id: 'f0', emoji: '👋' }] } : undefined),
      fail: (m) => {
        const name = String(calls.at(-1)?.body.name ?? '');
        if (name !== 'm77_by_be_nobody_bot') return null;
        if (m === 'addStickerToSet') return 'Bad Request: STICKERSET_INVALID';
        if (m === 'createNewStickerSet') return 'Bad Request: sticker set name is already occupied';
        return null;
      },
    });
    await bot.shop.issue(77);
    expect(calls.filter((c) => c.method === 'createNewStickerSet').map((c) => c.body.name)).toEqual(['m77_2_by_be_nobody_bot']);
    const u = await store.shopUser(77);
    expect(u?.pack).toBe('m77_2_by_be_nobody_bot');
    expect(u?.issued).toEqual(expect.arrayContaining(['hi', 'lure~vhs']));
    const st = (await bot.handle('POST', '/shop', {}, { initData: initData(ANYA) })).body as { pack: string; error: string | null };
    expect(st).toMatchObject({ pack: 'https://t.me/addstickers/m77_2_by_be_nobody_bot', error: null });
  });

  it('бесплатный пак есть — купленный набор сразу добавляется в него; пак по внешней ссылке /start stickers', async () => {
    // пак в Telegram: приманка (🎁) уже не последняя — бот переставит её в конец
    const set = { stickers: [...['👋', '💃', '😵', '🤨'].map((e, i) => ({ file_id: `f${i}`, emoji: e })), { file_id: 'lure_id', emoji: '🎁' }, { file_id: 'f5', emoji: '😭' }, { file_id: 'f6', emoji: '🍌' }] };
    const { bot, calls, store } = makeBot({ result: (m) => (m === 'getStickerSet' ? set : undefined) });
    await played(bot);
    calls.length = 0;
    await hook(bot, { message: { chat: { id: 77, type: 'private' }, from: ANYA, text: '/start stickers' } });
    expect((await store.shopUser(77))?.issued).toHaveLength(2);
    calls.length = 0;
    await hook(bot, payment());
    // свой пак уже есть — стикеры набора сразу в него, без вопросов
    expect(calls.filter((c) => c.method === 'createNewStickerSet')).toHaveLength(0);
    expect(calls.filter((c) => c.method === 'addStickerToSet').map((c) => c.body.name)).toEqual(['m77_by_be_nobody_bot', 'm77_by_be_nobody_bot']);
    expect((await store.shopUser(77))?.issued).toHaveLength(4);
    expect(calls.find((c) => c.method === 'setStickerPositionInSet')?.body).toEqual({ sticker: 'lure_id', position: 6 });
    // старая кнопка «Новый пак» из прошлого сообщения — ничего не создаёт
    calls.length = 0;
    await hook(bot, { callback_query: { id: 'cb2', from: ANYA, data: 'pk:own:kotBanan' } });
    expect(calls.filter((c) => /StickerSet|StickerToSet/.test(c.method))).toHaveLength(0);
    // в группе — не выдаём (пак личный)
    await hook(bot, { message: { chat: { id: -5, type: 'group' }, from: { id: 90 }, text: '/start stickers' } });
    expect(await store.shopUser(90)).toBeNull();
  });

  it('стикеры набора без покупки не выдаются: ни кнопкой, ни маршрутом, ни бесплатным паком', async () => {
    const { bot, calls, store } = makeBot();
    await played(bot);
    calls.length = 0;
    await bot.handle('POST', '/shop/pack', {}, { initData: initData(ANYA), item: 'kotBanan', mode: 'in' });
    await hook(bot, { callback_query: { id: 'cb', from: ANYA, data: 'pk:in:kotBanan' } });
    await hook(bot, { callback_query: { id: 'cb', from: ANYA, data: 'pk:own:kotBanan' } });
    await bot.handle('POST', '/shop/claim', {}, { initData: initData(ANYA) });
    expect((await store.shopUser(77))?.issued).toEqual(['hi', 'lure~vhs']);
    expect(calls.flatMap((c) => c.files).some((f) => /aaa|justBanana/.test(f))).toBe(false);
  });

  it('/paysupport: запрос — в чат поддержки с номером и покупками, ответ оттуда — игроку', async () => {
    const { bot, calls } = makeBot();
    const sent = (chat: number | string) => calls.filter((c) => c.method === 'sendMessage' && String(c.body.chat_id) === String(chat)).map((c) => String(c.body.text));
    // пустой /paysupport — подсказка игроку, в поддержку ничего
    await hook(bot, { message: { chat: { id: 77, type: 'private' }, from: ANYA, text: '/paysupport' } });
    expect(sent(77).at(-1)).toContain('77');
    expect(sent(SUPPORT)).toHaveLength(0);
    // следующее сообщение — в поддержку: имя без @, номер, покупки, без чужих ссылок
    await hook(bot, payment());
    await hook(bot, { message: { chat: { id: 77, type: 'private' }, from: ANYA, text: 'скин не появился evil.example/x @spammer' } });
    const card = sent(SUPPORT).at(-1)!;
    expect(card).toContain('Номер покупателя: 77');
    expect(card).toContain('kotBanan');
    expect(card).toContain('скин не появился');
    expect(card).not.toMatch(/evil\.example|@spam/);
    expect(card).toMatch(/#u77$/);
    const msg = calls.filter((c) => c.method === 'sendMessage' && String(c.body.chat_id) === SUPPORT).at(-1)!;
    // кнопки — профиль покупателя (у Ани нет ника — по id) и сразу запуск подарка и возврата в GitHub Actions
    expect(msg.body.reply_markup).toEqual({
      inline_keyboard: [
        [{ text: '👤 Профиль покупателя', url: 'tg://user?id=77' }],
        [
          { text: '🎁 Подарить: shop-gift', url: 'https://github.com/Waldo33/who-is-alive/actions/workflows/shop-gift.yml' },
          { text: '↩️ Возврат: shop-refund', url: 'https://github.com/Waldo33/who-is-alive/actions/workflows/shop-refund.yml' },
        ],
        [{ text: '✅ Закрыть обращение', callback_data: 'sup:close' }],
      ],
    });
    // ответ на пересылку в чате поддержки — игроку; чужая группа и не ответ — никому
    const before = sent(77).length;
    await hook(bot, { message: { message_id: 5, chat: { id: Number(SUPPORT), type: 'group' }, from: { id: 1, first_name: 'Owner' }, text: 'Вернули звёзды', reply_to_message: { text: card, from: { id: 9, is_bot: true } } } });
    expect(sent(77).at(-1)).toBe('Вернули звёзды');
    await hook(bot, { message: { chat: { id: -100, type: 'group' }, from: { id: 1 }, text: 'чужое', reply_to_message: { text: card, from: { id: 9, is_bot: true } } } });
    await hook(bot, { message: { chat: { id: Number(SUPPORT), type: 'group' }, from: { id: 1 }, text: 'просто так' } });
    expect(sent(77).length).toBe(before + 1);
    // «Закрыть обращение»: кнопки убраны, кто закрыл — в сообщении, метка #u77 — по-прежнему последней
    calls.length = 0;
    await hook(bot, { callback_query: { id: 'cq', from: { id: 1, first_name: 'Owner' }, data: 'sup:close', message: { message_id: 42, chat: { id: Number(SUPPORT) }, text: card } } });
    const edit = calls.find((c) => c.method === 'editMessageText')!;
    expect(edit.body).toMatchObject({ chat_id: Number(SUPPORT), message_id: 42 });
    expect(edit.body.reply_markup).toBeUndefined();
    expect(String(edit.body.text)).toMatch(/✅ Закрыто · Owner\n#u77$/);
    // в чужом чате кнопка ничего не правит
    calls.length = 0;
    await hook(bot, { callback_query: { id: 'cq2', from: { id: 5 }, data: 'sup:close', message: { message_id: 7, chat: { id: -100 }, text: card } } });
    expect(calls.some((c) => c.method === 'editMessageText')).toBe(false);
  });

  it('/support и кнопка «Поддержка» в настройках (/start support): любой вопрос — в тот же чат поддержки, ответ — игроку', async () => {
    const { bot, calls } = makeBot();
    const sent = (chat: number | string) => calls.filter((c) => c.method === 'sendMessage' && String(c.body.chat_id) === String(chat)).map((c) => String(c.body.text));
    // кнопка в настройках игры: /start support — подсказка игроку (общая, не про покупку), в поддержку пока ничего
    await hook(bot, { message: { chat: { id: 77, type: 'private' }, from: ANYA, text: '/start support' } });
    expect(sent(77).at(-1)).toMatch(/Поддержка на связи.*77/);
    expect(sent(77).at(-1)).not.toContain('покуп');
    expect(sent(SUPPORT)).toHaveLength(0);
    // следующее сообщение — в поддержку с меткой общего вопроса; ссылки и @ вычищены
    await hook(bot, { message: { chat: { id: 77, type: 'private' }, from: ANYA, text: 'зависло на дубле evil.example/x @spammer' } });
    const card = sent(SUPPORT).at(-1)!;
    expect(card).toMatch(/^🎬 Поддержка: /);
    expect(card).toContain('зависло на дубле');
    expect(card).not.toMatch(/evil\.example|@spam/);
    expect(card).toMatch(/#u77$/);
    // /support с текстом сразу — одной командой; ответ из чата поддержки — игроку
    await hook(bot, { message: { chat: { id: 78, type: 'private' }, from: { ...ANYA, id: 78 }, text: '/support нет звука' } });
    expect(sent(SUPPORT).at(-1)).toMatch(/нет звука[\s\S]*#u78$/);
    expect(sent(78).at(-1)).toMatch(/Передали команде.*78/);
    await hook(bot, { message: { message_id: 6, chat: { id: Number(SUPPORT), type: 'group' }, from: { id: 1, first_name: 'Owner' }, text: 'Починили', reply_to_message: { text: card, from: { id: 9, is_bot: true } } } });
    expect(sent(77).at(-1)).toBe('Починили');
    // /paysupport по-прежнему — про покупку
    await hook(bot, { message: { chat: { id: 79, type: 'private' }, from: { ...ANYA, id: 79 }, text: '/paysupport верните звёзды' } });
    expect(sent(SUPPORT).at(-1)).toMatch(/^🧾 Поддержка \(покупка\): /);
  });

  it('поддержка без спама: карточка одна на обращение, дальше — коротко ответом на неё, сообщения подряд склеиваются', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-11-29T20:00:00Z'));
      let n = 100;
      const { bot, calls } = makeBot({ result: (m) => (m === 'sendMessage' ? { message_id: ++n } : undefined) });
      const toSupport = () => calls.filter((c) => (c.method === 'sendMessage' || c.method === 'editMessageText') && String(c.body.chat_id) === SUPPORT);
      const say = (text: string) => hook(bot, { message: { chat: { id: 77, type: 'private' }, from: ANYA, text } });
      await say('/support');
      await say('кошка-банана');
      const [card] = toSupport();
      expect(card.method).toBe('sendMessage');
      expect(String(card.body.text)).toMatch(/^🎬 Поддержка: [\s\S]*кошка-банана[\s\S]*#u77$/);
      const cardId = n;
      // ещё сообщение — не карточка: коротко, ответом на карточку, без кнопок, метка последней
      vi.advanceTimersByTime(60_000);
      await say('кошка или банан непонятно');
      const more = toSupport().at(-1)!;
      expect(more.method).toBe('sendMessage');
      expect(more.body.text).toBe('💬 Аня:\nкошка или банан непонятно\n#u77');
      expect(more.body.reply_markup).toBeUndefined();
      expect(more.body.reply_parameters).toEqual({ message_id: cardId, allow_sending_without_reply: true });
      const moreId = n;
      // подряд (в пределах 15 с) — дописываются в то же сообщение правкой, нового нет
      vi.advanceTimersByTime(5_000);
      await say('кот-банан');
      vi.advanceTimersByTime(5_000);
      await say('хочу его');
      expect(toSupport().filter((c) => c.method === 'sendMessage')).toHaveLength(2);
      const edit = toSupport().at(-1)!;
      expect(edit.method).toBe('editMessageText');
      expect(edit.body).toMatchObject({ message_id: moreId, text: '💬 Аня:\nкошка или банан непонятно\nкот-банан\nхочу его\n#u77' });
      // ответ из чата на короткое сообщение — тоже игроку
      await hook(bot, { message: { message_id: 9, chat: { id: Number(SUPPORT), type: 'group' }, from: { id: 1, first_name: 'Owner' }, text: 'Подарили!', reply_to_message: { text: String(edit.body.text), from: { id: 9, is_bot: true } } } });
      expect(calls.filter((c) => c.method === 'sendMessage' && c.body.chat_id === 77).at(-1)?.body.text).toBe('Подарили!');
      // пауза — снова новым коротким сообщением; новая команда — новая карточка
      vi.advanceTimersByTime(60_000);
      await say('ау');
      expect(toSupport().at(-1)!.body.text).toBe('💬 Аня:\nау\n#u77');
      await say('/paysupport верните звёзды');
      expect(String(toSupport().at(-1)!.body.text)).toMatch(/^🧾 Поддержка \(покупка\): /);
    } finally {
      vi.useRealTimers();
    }
  });

  it('«Надеть» / «Снять»: только купленный скин; новая покупка надевается сама', async () => {
    const { bot, store } = makeBot();
    const wear = (item: unknown) => bot.handle('POST', '/shop/wear', {}, { initData: initData(ANYA), item });
    // не куплен — не надеть, чужое имя — отказ
    expect((await wear('kotBanan')).status).toBe(403);
    expect((await wear('<b>')).status).toBe(400);
    await hook(bot, payment());
    expect(skinOf((await store.shopUser(77))!.items)).toBe('kotBanan');
    const off = await wear(null);
    expect(off.status).toBe(200);
    expect((off.body as { worn: string | null }).worn).toBeNull();
    expect(skinOf((await store.shopUser(77))!.items)).toBeUndefined();
    const on = await wear('kotBanan');
    expect((on.body as { worn: string | null }).worn).toBe('kotBanan');
    expect((await store.shopUser(77))!.items.filter((x) => x.startsWith('wear:'))).toEqual(['wear:kotBanan']);
  });

  it('эффект на персонажа: только купленный, активен один, «Снять» снимает; вернул звёзды — снят', async () => {
    const { bot, store } = makeBot();
    const aura = (item: unknown) => bot.handle('POST', '/shop/aura', {}, { initData: initData(ANYA), item });
    // не куплен — не надеть; скин — не эффект; чужое имя — отказ
    expect((await aura('holo')).status).toBe(403);
    expect((await aura('kotBanan')).status).toBe(400);
    expect((await aura('<b>')).status).toBe(400);
    await hook(bot, payment({ total_amount: 59, invoice_payload: 'holo:77', telegram_payment_charge_id: 'ch_h' }));
    await hook(bot, payment({ total_amount: 19, invoice_payload: 'sepia:77', telegram_payment_charge_id: 'ch_s' }));
    // покупка эффекта сама на персонажа не надевается
    expect(auraOf((await store.shopUser(77))!.items)).toBeUndefined();
    const on = await aura('holo');
    expect(on.status).toBe(200);
    expect((on.body as { aura: string | null }).aura).toBe('holo');
    expect((await aura('sepia')).status).toBe(200);
    expect((await store.shopUser(77))!.items.filter((x) => x.startsWith('aura:'))).toEqual(['aura:sepia']);
    const off = await aura(null);
    expect((off.body as { aura: string | null }).aura).toBeNull();
    expect(auraOf((await store.shopUser(77))!.items)).toBeUndefined();
    // отметка без покупки (вернул звёзды) эффекта не даёт
    expect(auraOf(['aura:holo'])).toBeUndefined();
    expect(auraOf(['holo', 'aura:holo'])).toBe('holo');
  });

  it('значки для статуса: по счётчикам и покупкам, с id эмодзи из набора бота; «Звезда дубля» — со сроком', async () => {
    const won = Date.now() - 3600_000;
    const set = [
      { emoji: '🎬', custom_emoji_id: 'e1' },
      { emoji: '⭐️', custom_emoji_id: 'e2' },
      { emoji: '🍌', custom_emoji_id: 'e3' },
    ];
    const { bot, store } = makeBot({ result: (m) => (m === 'getStickerSet' ? { stickers: set } : undefined) });
    await store.bumpTgStats(77, { matches: 3, wins: 1, rooms: 0, winAt: won });
    // первый заход: набор ещё сверяется в фоне — id эмодзи появятся следом
    await bot.handle('POST', '/shop', {}, { initData: initData(ANYA) });
    await bot.badges.kick();
    await hook(bot, payment());
    const st = await bot.handle('POST', '/shop', {}, { initData: initData(ANYA) });
    const badges = (st.body as { badges: { id: string; have: boolean; n: number; of: number; until: number | null; emoji: string | null }[] }).badges;
    const by = (id: string) => badges.find((b) => b.id === id)!;
    expect(by('onSet')).toMatchObject({ have: true, emoji: 'e1' });
    expect(by('star')).toMatchObject({ have: true, until: won + 24 * 3600_000, emoji: 'e2' });
    expect(by('reel')).toMatchObject({ have: false, n: 3, of: 50 });
    expect(by('director')).toMatchObject({ have: false, n: 0, of: 10, emoji: null });
    expect(by('kotBanan')).toMatchObject({ have: true, emoji: 'e3' });
  });

  it('сбой Telegram: выдано записано, остальное дошлётся при заходе в гардероб; без «Старт» у бота — need_bot', async () => {
    let down = true;
    const { bot, calls } = makeBot({ fail: (m) => (m === 'createNewStickerSet' && down ? 'Bad Request: PEER_ID_INVALID' : null) });
    await played(bot);
    const r = await bot.handle('POST', '/shop/claim', {}, { initData: initData(ANYA) });
    expect(r.body).toMatchObject({ pack: null, issued: 0, wanted: 2, error: 'need_bot' });
    down = false;
    calls.length = 0;
    await bot.handle('POST', '/shop', {}, { initData: initData(ANYA) });
    await new Promise((res) => setTimeout(res, 50));
    expect(calls.filter((c) => c.method === 'createNewStickerSet')).toHaveLength(1);
    const st = await bot.handle('POST', '/shop', {}, { initData: initData(ANYA) });
    expect(st.body).toMatchObject({ issued: 2, error: null });
  });

  it('оплата не записалась (учёт недоступен) — вебхук не 200, Telegram повторит', async () => {
    const store = new MemoryStore();
    const ledger = {
      shopUser: store.shopUser.bind(store),
      saveShopUser: store.saveShopUser.bind(store),
      saveShopPayment: async () => {
        throw new Error('db down');
      },
      refundShopPayment: store.refundShopPayment.bind(store),
      finishRefund: store.finishRefund.bind(store),
      linkGame: async () => false as const,
    };
    const { bot } = makeBot({ store, ledger });
    expect((await hook(bot, payment())).status).toBe(500);
  });

  it('возврат: звёзды назад, набор и скин забраны, его стикеры удалены из пака — только изнутри машины', async () => {
    // пак игрока в Telegram: стикеры набора узнаются по первому эмодзи (🌧 — с вариантом U+FE0F, как отдаёт Telegram)
    const inPack = [
      { file_id: 'F_aaa', emoji: '😱' },
      { file_id: 'F_banana', emoji: '🍌' },
      { file_id: 'F_lure', emoji: '🎁' },
    ];
    const { bot, calls, store } = makeBot({ result: (m) => (m === 'getStickerSet' ? { stickers: inPack } : undefined) });
    await hook(bot, payment());
    const srv = new GameServer({ authSecret: 'x'.repeat(32), log: silentLogger, trustProxy: true, store, bot });
    const port = await srv.listen(0, '127.0.0.1');
    try {
      const url = `http://127.0.0.1:${port}/internal/tg/refund`;
      expect((await fetch(url, { method: 'POST', headers: { 'x-forwarded-for': '1.2.3.4' }, body: JSON.stringify({ charge: 'ch_1' }) })).status).toBe(404);
      const r = await fetch(url, { method: 'POST', body: JSON.stringify({ charge: 'ch_1' }) });
      expect(r.status).toBe(200);
      expect(calls.find((c) => c.method === 'refundStarPayment')?.body).toEqual({ user_id: 77, telegram_payment_charge_id: 'ch_1' });
      // набор забран (скина больше нет), пак (и бесплатный пак с ним) остаётся, стикеры набора удалены, приманка — на месте
      const u = (await store.shopUser(77))!;
      expect(u.items).toEqual(['pack', 'starter', 'drip']);
      expect(skinOf(u.items)).toBeUndefined();
      expect(calls.filter((c) => c.method === 'deleteStickerFromSet').map((c) => c.body.sticker)).toEqual(['F_banana', 'F_aaa']);
      expect(u.issued.some((id) => id === 'aaa' || id === 'justBanana')).toBe(false);
      expect(await r.json()).toMatchObject({ ok: true, item: 'kotBanan', removed: 2 });
      // второй возврат того же платежа — нет
      expect((await fetch(url, { method: 'POST', body: JSON.stringify({ charge: 'ch_1' }) })).status).toBe(404);
    } finally {
      await srv.close();
    }
  });

  it('подарок от админа: вещь без звёзд, как после оплаты; повтор — 409; забрать — тем же возвратом, без звёзд; снаружи — 404', async () => {
    const { bot, calls, store } = makeBot();
    const srv = new GameServer({ authSecret: 'x'.repeat(32), log: silentLogger, trustProxy: true, store, bot });
    const port = await srv.listen(0, '127.0.0.1');
    const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
      fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
    try {
      expect((await post('/internal/tg/gift', { userId: 77, item: 'kotBanan' }, { 'x-forwarded-for': '1.2.3.4' })).status).toBe(404);
      expect((await post('/internal/tg/gift', { userId: 77, item: 'test' })).status).toBe(400);
      expect((await post('/internal/tg/gift', { userId: -1, item: 'kotBanan' })).status).toBe(400);
      expect(await store.shopUser(77)).toBeNull();

      const r = await post('/internal/tg/gift', { userId: 77, item: 'kotBanan' });
      expect(r.status).toBe(200);
      const body = (await r.json()) as { charge: string; known: boolean };
      expect(body).toMatchObject({ ok: true, item: 'kotBanan', known: false });
      // как после оплаты: набор, пак, скин надет, стикеры набора выданы, игроку — сообщение о подарке
      const u = (await store.shopUser(77))!;
      expect(u.items).toEqual(expect.arrayContaining(['kotBanan', 'pack']));
      expect(skinOf(u.items)).toBe('kotBanan');
      expect(u.issued).toContain('justBanana');
      expect(calls.some((c) => c.method === 'sendMessage' && String(c.body.text).startsWith('🎁 Подарок'))).toBe(true);

      expect((await post('/internal/tg/gift', { userId: 77, item: 'kotBanan' })).status).toBe(409);
      // эффект — другой вещью тому же игроку
      expect((await post('/internal/tg/gift', { userId: 77, item: 'vhs' })).status).toBe(200);
      expect((await store.shopUser(77))!.items).toContain('vhs');

      // забрать подарок: звёзд не было — Telegram не зовём, вещь пропадает
      const back = await post('/internal/tg/refund', { charge: body.charge });
      expect(back.status).toBe(200);
      expect(calls.some((c) => c.method === 'refundStarPayment')).toBe(false);
      expect((await store.shopUser(77))!.items).not.toContain('kotBanan');
    } finally {
      await srv.close();
    }
  });

  it('премьера, награды по пути: стикер в пак, значок, свои эффекты подарком — по одному разу; купить их нельзя', async () => {
    const { bot, calls, store } = makeBot();
    await bot.shop.premiereReward(77, 'sticker');
    await bot.shop.premiereReward(77, 'snow');
    await bot.shop.premiereReward(77, 'badge');
    await bot.shop.premiereReward(77, 'garland');
    await bot.shop.premiereReward(77, 'garland');
    const u = (await store.shopUser(77))!;
    expect(u.items).toEqual(expect.arrayContaining(['st:premiere', PREMIERE_BADGE, 'snow', 'garland']));
    expect(u.items.filter((x) => x === 'garland')).toHaveLength(1);
    expect(buyItem('snow')).toBeUndefined();
    expect(buyItem('garland')).toBeUndefined();
    expect(badgesOf(NO_STATS, u.items, 0).find((b) => b.id === 'premiere')?.have).toBe(true);
    expect(calls.filter((c) => c.method === 'sendMessage').length).toBeGreaterThanOrEqual(3);
    // 60 — скин «Снеговик»: сразу надет, значок скина открыт, купить нельзя
    await bot.shop.premiereReward(77, 'skin');
    const w = (await store.shopUser(77))!;
    expect(skinOf(w.items)).toBe('snowman');
    expect(buyItem('snowman')).toBeUndefined();
    expect(badgesOf(NO_STATS, w.items, 0).find((b) => b.id === 'snowman')?.have).toBe(true);
  });

  it('«Смена»: стикер за отметку серии — один раз, с сообщением; неизвестная отметка — ничего', async () => {
    const { bot, calls, store } = makeBot();
    await bot.shop.shiftReward(77, 3);
    await bot.shop.shiftReward(77, 3);
    await bot.shop.shiftReward(77, 5);
    const u = (await store.shopUser(77))!;
    expect(u.items.filter((x) => x === 'st:shift3')).toHaveLength(1);
    expect(u.items.some((x) => x.startsWith('st:shift5'))).toBe(false);
    expect(calls.filter((c) => c.method === 'sendMessage' && String(c.body.text).includes('Смена'))).toHaveLength(1);
  });

  it('«План на день»: стикер за первый выполненный план — один раз, с сообщением', async () => {
    const { bot, calls, store } = makeBot();
    await bot.shop.planReward(77);
    await bot.shop.planReward(77);
    const u = (await store.shopUser(77))!;
    expect(u.items.filter((x) => x === 'st:planDone')).toHaveLength(1);
    expect(calls.filter((c) => c.method === 'sendMessage' && String(c.body.text).includes('План'))).toHaveLength(1);
  });

  it('список кнопки shop-gift — весь каталог гардероба', async () => {
    const yml = await readFile(join(import.meta.dirname, '..', '..', '..', '.github', 'workflows', 'shop-gift.yml'), 'utf8');
    const ids = [...yml.matchAll(/^ {10}- '([A-Za-z]+) — /gm)].map((m) => m[1]);
    expect(ids).toEqual(SHOP_ITEMS.map((x) => x.id));
  });

  it('безопасность: без подписи initData — 401; чужой payload не выдаёт набор; поддельный счёт ничего не выдаёт', async () => {
    const { bot, store } = makeBot();
    expect((await bot.handle('POST', '/shop/claim', {}, { initData: 'user=%7B%22id%22%3A77%7D&hash=00' })).status).toBe(401);
    // оплата пришла от 77, а в payload — другой игрок (подделанный счёт): ничего не выдаём
    await hook(bot, payment({ invoice_payload: 'kotBanan:78' }));
    expect(await store.shopUser(77)).toBeNull();
    expect(await store.shopUser(78)).toBeNull();
  });

  it('положенные стикеры и имя пака', () => {
    expect(wantedStickers([]).length).toBe(0);
    expect(wantedStickers(['kotBanan', 'st:aaa'])).toEqual([]);
    expect(wantedStickers(['kotBanan', 'pack', 'st:aaa']).map((s) => s.id)).toEqual(['lure', 'justBanana', 'aaa']);
    // выбор пака без покупки ничего не даёт
    expect(wantedStickers(['pack', 'starter', 'st:aaa']).map((s) => s.id)).toEqual(['hi', 'dance', 'oops', 'who', 'lure']);
    expect(packName('  Вася‮ https://x.y @boss ')).toBe('Вася x.y boss');
  });

  it('связь с Telegram: игрок сервера по своему токену; чужой или поддельный токен — отказ', async () => {
    const store = new MemoryStore();
    // бот в процессе игрового сервера: учёт — серверный (useLedger), связь проверяет его ключ токенов
    const { bot } = makeBot({ store });
    const srv = new GameServer({ authSecret: 'x'.repeat(32), log: silentLogger, trustProxy: true, store, bot });
    const port = await srv.listen(0, '127.0.0.1');
    try {
      const me = (await (await fetch(`http://127.0.0.1:${port}/v1/auth/anon`, { method: 'POST' })).json()) as { userId: string; token: string };
      const link = (token: unknown, init = initData(ANYA)) => bot.handle('POST', '/shop/link', {}, { initData: init, token });
      expect((await link(me.token)).status).toBe(200);
      expect(await store.telegramOf([me.userId])).toEqual([{ gameUser: me.userId, tgUser: 77, name: 'Аня spam', lang: 'ru' }]);
      // токен с чужой подписью
      const [h, b] = me.token.split('.');
      expect((await link(`${h}.${b}.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`)).status).toBe(403);
      expect((await link('not a token')).status).toBe(400);
      expect((await bot.handle('POST', '/shop/link', {}, { initData: 'user=%7B%22id%22%3A78%7D&hash=00', token: me.token })).status).toBe(401);
      expect((await store.telegramOf([me.userId]))[0].tgUser).toBe(77);
    } finally {
      await srv.close();
    }
  });

  it('один человек — один игрок: второй телефон того же Telegram получает главного игрока, чужой — нет', async () => {
    const store = new MemoryStore();
    const { bot } = makeBot({ store });
    const srv = new GameServer({ authSecret: 'x'.repeat(32), log: silentLogger, trustProxy: true, store, bot });
    const port = await srv.listen(0, '127.0.0.1');
    try {
      const anon = async () => (await (await fetch(`http://127.0.0.1:${port}/v1/auth/anon`, { method: 'POST' })).json()) as { userId: string; token: string };
      const link = async (token: string, init = initData(ANYA)) => (await bot.handle('POST', '/shop/link', {}, { initData: init, token })).body as { ok?: boolean; user?: { userId: string; token: string } };
      const phone1 = await anon();
      // первый вход — этот игрок и есть главный, отдавать нечего
      expect(await link(phone1.token)).toEqual({ ok: true });
      // второй телефон (или Mini App после Safari) — получает главного, и его токен сервер принимает
      const phone2 = await anon();
      const r = await link(phone2.token);
      expect(r.user?.userId).toBe(phone1.userId);
      const shift = await fetch(`http://127.0.0.1:${port}/v1/shift`, { headers: { authorization: `Bearer ${r.user!.token}` } });
      expect(shift.status).toBe(200);
      // повторный вход главным — без перехода
      expect(await link(r.user!.token)).toEqual({ ok: true });
      // другой аккаунт Telegram главного не получает, даже с токеном его телефона
      const other = await link(phone2.token, initData({ ...ANYA, id: 78 }));
      expect(other).toEqual({ ok: true });
      // поддельный токен — отказ, никого не выдаём
      const [h, b] = phone2.token.split('.');
      expect(await link(`${h}.${b}.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`)).toEqual({ error: 'bad_token' });
    } finally {
      await srv.close();
    }
  });

  it('главный игрок у старого аккаунта — тот, у кого лучшая «Смена»', async () => {
    const store = new MemoryStore();
    const { bot } = makeBot({ store });
    const srv = new GameServer({ authSecret: 'x'.repeat(32), log: silentLogger, trustProxy: true, store, bot });
    const port = await srv.listen(0, '127.0.0.1');
    try {
      const anon = async () => (await (await fetch(`http://127.0.0.1:${port}/v1/auth/anon`, { method: 'POST' })).json()) as { userId: string; token: string };
      const safari = await anon();
      const app = await anon();
      // связаны до этой версии (главного ещё нет), серия — в Safari
      await store.linkTelegram({ gameUser: safari.userId, tgUser: 77, name: 'Аня', lang: 'ru' });
      await store.shiftUpdate(safari.userId, () => ({ day: '2026-12-03', streak: 3, best: 3, dublers: 1, today: 1, prog: {}, done: [] }) as never);
      const r = (await bot.handle('POST', '/shop/link', {}, { initData: initData(ANYA), token: app.token })).body as { user?: { userId: string } };
      expect(r.user?.userId).toBe(safari.userId);
    } finally {
      await srv.close();
    }
  });

  it('матч на сайте до входа через Telegram: при входе засчитан (бесплатный пак) и стикеры открываются', async () => {
    const store = new MemoryStore();
    // бот в процессе игрового сервера: учёт — серверный (useLedger), связь проверяет его ключ токенов
    const { bot } = makeBot({ store });
    const srv = new GameServer({ authSecret: 'x'.repeat(32), log: silentLogger, trustProxy: true, store, bot });
    const port = await srv.listen(0, '127.0.0.1');
    try {
      const me = (await (await fetch(`http://127.0.0.1:${port}/v1/auth/anon`, { method: 'POST' })).json()) as { userId: string; token: string };
      // так пишет server.ts › stickersToBot, когда связи ещё нет
      await store.savePendingEarn(me.userId, ['cut']);
      await store.savePendingEarn(me.userId, ['cut', 'nope']);
      expect((await bot.handle('POST', '/shop/link', {}, { initData: initData(ANYA), token: me.token })).status).toBe(200);
      expect((await store.shopUser(77))?.items).toContain('played');
      // отложенное забрано: второй вход ничего не добавляет
      expect(await store.takePendingEarn(me.userId)).toBeNull();
    } finally {
      await srv.close();
    }
  });

  it('вход через Telegram на сайте: подпись виджета, 30 дней; связь с игроком — как из Mini App; покупка — ссылкой на счёт', async () => {
    const store = new MemoryStore();
    // бот в процессе игрового сервера: учёт — серверный (useLedger), связь проверяет его ключ токенов
    const { bot } = makeBot({ store });
    const srv = new GameServer({ authSecret: 'x'.repeat(32), log: silentLogger, trustProxy: true, store, bot });
    const port = await srv.listen(0, '127.0.0.1');
    try {
      const me = (await (await fetch(`http://127.0.0.1:${port}/v1/auth/anon`, { method: 'POST' })).json()) as { userId: string; token: string };
      const login = webLogin({ id: 77, first_name: 'Аня', username: 'anya' });
      expect(bot.verifyLogin(login, 'ru')?.user).toEqual({ id: 77, first_name: 'Аня', username: 'anya', language_code: 'ru' });
      // подмена id, лишнее поле, старый вход, мусор — отказ
      expect(bot.verifyLogin({ ...login, id: 78 })).toBeNull();
      expect(bot.verifyLogin({ ...login, admin: 1 })).toBeNull();
      expect(bot.verifyLogin(webLogin({ id: 77 }, Math.floor(Date.now() / 1000) - 31 * 86_400))).toBeNull();
      expect(bot.verifyLogin(webLogin({ id: 77 }, Math.floor(Date.now() / 1000) - 29 * 86_400))?.user.id).toBe(77);
      expect(bot.verifyLogin('id=77&hash=00')).toBeNull();
      expect(bot.verifyLogin({ ...login, hash: { $ne: 1 } })).toBeNull();
      // подпись Mini App (initData) для виджета не годится и наоборот
      expect(bot.verify(new URLSearchParams(Object.entries(login).map(([k, v]) => [k, String(v)])).toString())).toBeNull();

      expect((await bot.handle('POST', '/shop/link', {}, { login, lang: 'ru', token: me.token })).status).toBe(200);
      expect(await store.telegramOf([me.userId])).toEqual([{ gameUser: me.userId, tgUser: 77, name: 'Аня', lang: 'ru' }]);
      expect((await bot.handle('POST', '/shop', {}, { login })).status).toBe(200);
      expect((await bot.handle('POST', '/shop/link', {}, { login: { ...login, id: 99 }, token: me.token })).status).toBe(401);
      // покупка с сайта — ссылка на счёт этого игрока Telegram (оплатить в приложении)
      const buy = await bot.handle('POST', '/shop/buy', {}, { login, item: 'kotBanan' });
      expect(buy.status).toBe(200);
      expect(buy.body).toEqual({ link: 'https://t.me/$invoice' });
      expect((await bot.handle('GET', '/info', {}, null)).body).toMatchObject({ id: 123456 });
    } finally {
      await srv.close();
    }
  });

  it('вход на сайт через бота: код → «Войти» в чате → сайт получает вход один раз; без секрета и чужим кодом — нет', async () => {
    const { bot, calls } = makeBot();
    const st = (await bot.handle('POST', '/login/start', {}, null)).body as { code: string; secret: string; link: string };
    expect(st.link).toBe(`https://t.me/be_nobody_bot?start=login_${st.code}`);
    const poll = async (b: unknown) => (await bot.handle('POST', '/login/poll', {}, b)).body as { state: string; login?: Record<string, unknown> };
    expect((await poll({ code: st.code, secret: st.secret })).state).toBe('wait');
    // /start по ссылке — только вопрос с кнопкой, вход ещё не выдан
    await hook(bot, { message: { chat: { id: 77, type: 'private' }, from: ANYA, text: `/start login_${st.code}` } });
    const ask = calls.find((c) => c.method === 'sendMessage')!;
    expect(JSON.stringify(ask.body)).toContain(`login:${st.code}`);
    expect((await poll({ code: st.code, secret: st.secret })).state).toBe('wait');
    await hook(bot, { callback_query: { id: 'q1', from: ANYA, data: `login:${st.code}`, message: { message_id: 5, chat: { id: 77 } } } });
    expect(calls.some((c) => c.method === 'editMessageText')).toBe(true);
    // чужой секрет — нет
    expect((await poll({ code: st.code, secret: 'x'.repeat(22) })).state).toBe('gone');
    const ok = await poll({ code: st.code, secret: st.secret });
    expect(ok.state).toBe('ok');
    // подпись — как у виджета: бот её принимает, игрок — тот, кто нажал «Войти»
    expect(bot.verifyLogin(ok.login, 'ru')?.user.id).toBe(77);
    expect((await bot.handle('POST', '/shop', {}, { login: ok.login })).status).toBe(200);
    // второй раз — уже нет; повторное «Войти» — отказ
    expect((await poll({ code: st.code, secret: st.secret })).state).toBe('gone');
    await hook(bot, { callback_query: { id: 'q2', from: { id: 99 }, data: `login:${st.code}` } });
    expect(JSON.stringify(calls.filter((c) => c.method === 'answerCallbackQuery').at(-1)!.body)).toContain('show_alert');
    expect((await poll({ code: 'bad', secret: st.secret })).state).toBe('gone');
  });

  it('купил набор раньше бесплатного пака: стартовые стикеры за уже сыгранные матчи — сразу, дальше по одному за матч (28.11)', async () => {
    const { bot, store } = makeBot();
    // сыграл 3 матча, бесплатный пак не забирал (нет подписки), купил набор
    await played(bot);
    await store.bumpTgStats(77, { matches: 3, wins: 0, rooms: 0, winAt: null });
    await hook(bot, payment());
    const u = (await store.shopUser(77))!;
    // первый матч открыл сам пак, два следующих — по стартовому стикеру и шаг к месту под свой
    expect(u.items).toEqual(expect.arrayContaining(['kotBanan', 'pack', 'starter', 'drip', 'st:dance', 'st:oops', 'games:2']));
    expect(u.issued).toEqual(['hi', 'dance', 'oops', 'justBanana', 'aaa', 'lure~vhs']);
    // следующий матч — последний стартовый и третий шаг: открылось второе место под свой стикер
    await bot.shop.earn({ users: [{ tgUser: 77, name: 'Аня', lang: 'ru', stickers: ['dance', 'oops', 'who'] }] });
    const after = (await store.shopUser(77))!;
    expect(after.issued).toContain('who');
    expect(mySlots(after.items)).toBe(2);
    // экран: закрытых стартовых нет, бесплатный пак не просит
    const st = (await bot.handle('POST', '/shop', {}, { initData: initData(ANYA) })).body as { open: string[]; free?: unknown };
    expect(st.open).toEqual(expect.arrayContaining(['hi', 'dance', 'oops', 'who']));
    expect(st.free).toBeUndefined();
  });

  it('«Забрать»: стикеры за матч ждут нажатия (hold), выдаются по «Забрать» один раз; не забрал — сами через сутки', async () => {
    const { bot, store, calls } = makeBot();
    await played(bot);
    await bot.handle('POST', '/shop/claim', {}, { initData: initData(ANYA) });
    calls.length = 0;
    await bot.shop.earn({ users: [{ tgUser: 77, name: 'Аня', lang: 'ru', stickers: ['dance', 'oops', 'who'], hold: true }] });
    let u = (await store.shopUser(77))!;
    // ждёт: в пак не положен, бот не писал, в дневной счёт уже вошёл
    expect(u.items.some((i) => /^wt:\d+:st:dance$/.test(i))).toBe(true);
    expect(u.items).not.toContain('st:dance');
    expect(u.issued).not.toContain('dance');
    expect(calls.filter((c) => c.method === 'addStickerToSet' || c.method === 'sendMessage')).toHaveLength(0);
    // следующий матч не открывает тот же стикер второй раз
    await bot.shop.earn({ users: [{ tgUser: 77, name: 'Аня', lang: 'ru', stickers: ['dance'], hold: true }] });
    u = (await store.shopUser(77))!;
    expect(u.items.filter((i) => i.endsWith(':st:dance'))).toHaveLength(1);
    const st = (await bot.handle('POST', '/shop', {}, { initData: initData(ANYA) })).body as { waiting: { stickers: string[] } };
    expect(st.waiting.stickers).toEqual(['dance']);
    // «Забрать» — выдано и положено в пак
    const r = (await bot.handle('POST', '/shop/take', {}, { initData: initData(ANYA) })).body as { took: { stickers: string[] }; waiting: { stickers: string[] } };
    expect(r.took.stickers).toEqual(['dance']);
    expect(r.waiting.stickers).toEqual([]);
    await bot.shop.issue(77);
    u = (await store.shopUser(77))!;
    expect(u.items).toContain('st:dance');
    expect(u.issued).toContain('dance');
    // повтор ничего не выдаёт
    const again = (await bot.handle('POST', '/shop/take', {}, { initData: initData(ANYA) })).body as { took: { stickers: string[] } };
    expect(again.took.stickers).toEqual([]);
    // чужой initData не забирает чужое: без подписи — 401
    expect((await bot.handle('POST', '/shop/take', {}, { initData: 'user=%7B%22id%22%3A77%7D' })).status).toBe(401);
    // не забрал сутки — выдаётся само при заходе
    u = (await store.shopUser(77))!;
    u.items = [...u.items.filter((i) => !i.startsWith('day:')), `wt:${Date.now() - 25 * 3600_000}:st:oops`];
    await store.saveShopUser(u);
    const late = (await bot.handle('POST', '/shop', {}, { initData: initData(ANYA) })).body as { waiting: { stickers: string[] } };
    expect(late.waiting.stickers).toEqual([]);
    expect((await store.shopUser(77))!.items).toContain('st:oops');
  });

  it('«Карьера»: пройденные ступени — в «Забрать» (уже сыгранное тоже), бонусный стикер вне дневного лимита, звание после «Забрать»', async () => {
    const { bot, store } = makeBot();
    await played(bot);
    await bot.handle('POST', '/shop/claim', {}, { initData: initData(ANYA) });
    await store.bumpTgStats(77, { matches: 3, wins: 1, rooms: 0, winAt: Date.now(), cuts: 1 });
    type St = { waiting: { stickers: string[]; career: string[] }; career: { matches: number; cuts: number; taken: string[]; rank: string | null; pose: string | null } };
    const st = (await bot.handle('POST', '/shop', {}, { initData: initData(ANYA) })).body as St;
    expect([...st.waiting.career].sort()).toEqual(['cuts1', 'played1', 'played3', 'wins1']);
    // стикер у played1 и played3 — два бонусных, ждут вместе со ступенями; только «за игру»: чужое задание («Выбей 777») не открывается
    expect(st.waiting.stickers.length).toBeLessThanOrEqual(2);
    expect(st.waiting.stickers.every((id) => STICKER_LIST.find((x) => x.id === id)?.earn === 'played')).toBe(true);
    expect(st.career).toMatchObject({ matches: 3, cuts: 1, taken: [], rank: null });
    // повторный заход не выдаёт второй раз
    const again = (await bot.handle('POST', '/shop', {}, { initData: initData(ANYA) })).body as St;
    expect(again.waiting.career.length).toBe(4);
    expect(again.waiting.stickers).toEqual(st.waiting.stickers);
    const r = (await bot.handle('POST', '/shop/take', {}, { initData: initData(ANYA) })).body as St & { took: { career: string[]; stickers: string[] } };
    expect([...r.took.career].sort()).toEqual(['cuts1', 'played1', 'played3', 'wins1']);
    expect(r.took.stickers).toEqual(st.waiting.stickers);
    expect(r.career).toMatchObject({ rank: 'episode', pose: 'kiss' });
    expect(r.waiting.career).toEqual([]);
    // следующий заход без новых матчей — ничего нового
    const later = (await bot.handle('POST', '/shop', {}, { initData: initData(ANYA) })).body as St;
    expect(later.waiting.career).toEqual([]);
    const u = (await store.shopUser(77))!;
    expect(u.items.filter((i) => i.startsWith('lad:')).sort()).toEqual(['lad:cuts1', 'lad:played1', 'lad:played3', 'lad:wins1']);
  });

  it('«Карьера», починка: ждущий чужой стикер, выданный со ступенью (Джекпот без 777), убирается при заходе', async () => {
    const { bot, store } = makeBot();
    await played(bot);
    await bot.handle('POST', '/shop/claim', {}, { initData: initData(ANYA) });
    await store.bumpTgStats(77, { matches: 1, wins: 0, rooms: 0, winAt: null });
    const u = (await store.shopUser(77))!;
    const at = Date.now() - 60_000;
    await store.saveShopUser({ ...u, items: [...u.items, `wt:${at}:lad:played1`, `wt:${at}:st:jackpot`, `wt:${at - 5}:st:star`, 'wtq'] });
    const st = (await bot.handle('POST', '/shop', {}, { initData: initData(ANYA) })).body as { waiting: { stickers: string[]; career: string[] } };
    expect(st.waiting.career).toEqual(['played1']);
    // джекпот ушёл, стикер за матч (не со ступенью) остался
    expect(st.waiting.stickers).toEqual(['star']);
  });

  it('ждущие «Забрать» без захода в игру: обход выдаёт их через сутки и снимает отметку', async () => {
    const { bot, store } = makeBot();
    await played(bot);
    await bot.handle('POST', '/shop/claim', {}, { initData: initData(ANYA) });
    await bot.shop.earn({ users: [{ tgUser: 77, name: 'Аня', lang: 'ru', stickers: ['dance'], hold: true }] });
    expect((await store.shopUser(77))!.items).toContain('wtq');
    // свежие — не трогает
    expect((await bot.shop.waitingAll()).took).toBe(0);
    const u = (await store.shopUser(77))!;
    u.items = u.items.map((i) => (i.startsWith('wt:') ? i.replace(/^wt:\d+:/, `wt:${Date.now() - 25 * 3600_000}:`) : i));
    await store.saveShopUser(u);
    expect((await bot.shop.waitingAll()).took).toBe(1);
    const after = (await store.shopUser(77))!;
    expect(after.items).toContain('st:dance');
    expect(after.items).not.toContain('wtq');
    expect(after.items.some((i) => i.startsWith('wt:'))).toBe(false);
  });

  it('бесплатный пак после нескольких матчей — тоже со стартовыми стикерами за них; покупка потом ничего не дублирует', async () => {
    const { bot, store } = makeBot();
    await played(bot);
    await store.bumpTgStats(77, { matches: 2, wins: 0, rooms: 0, winAt: null });
    const r = await bot.handle('POST', '/shop/claim', {}, { initData: initData(ANYA) });
    expect(r.status).toBe(200);
    expect((await store.shopUser(77))!.issued).toEqual(['hi', 'dance', 'lure~vhs']);
    await hook(bot, payment());
    const u = (await store.shopUser(77))!;
    expect(u.items.filter((i) => i === 'starter' || i === 'drip' || i === 'pack' || i.startsWith('games:'))).toEqual(['starter', 'pack', 'drip', 'games:1']);
    expect([...u.issued].sort()).toEqual(['aaa', 'dance', 'hi', 'justBanana', 'lure~vhs']);
  });

  it('досыпка: купившим раньше бесплатного пака — все стартовые стикеры сразу и сообщение, один раз; остальных не трогает', async () => {
    const { bot, calls, store } = makeBot();
    // как было до 28.11.2026: покупка — пак без бесплатного
    await store.saveShopUser({ userId: 77, lang: 'ru', name: 'Аня', items: ['played', 'extinguisher', 'pack'], pack: 'm77_by_be_nobody_bot', issued: ['asPlanned', 'spray', 'lure~vhs'] });
    // забравший бесплатный пак и без пака — не трогаем
    await store.saveShopUser({ userId: 78, lang: 'ru', name: 'Петя', items: ['played', 'starter', 'pack', 'drip'], pack: 'm78_by_be_nobody_bot', issued: ['hi', 'lure~vhs'] });
    await store.saveShopUser({ userId: 79, lang: 'en', name: 'Max', items: ['played'], pack: null, issued: [] });
    calls.length = 0;
    expect(await bot.shop.freeFixAll()).toBe(1);
    const u = (await store.shopUser(77))!;
    // все места под свои стикеры у него уже были (без выдачи по одному) — не отнимаем
    expect(u.items).toEqual(['played', 'extinguisher', 'pack', 'starter']);
    expect(mySlots(u.items)).toBe(MY_MAX);
    expect(u.issued).toEqual(expect.arrayContaining(['hi', 'dance', 'oops', 'who', 'asPlanned', 'spray', 'lure~vhs']));
    const msg = calls.filter((c) => c.method === 'sendMessage');
    expect(msg).toHaveLength(1);
    expect(msg[0].body.chat_id).toBe(77);
    expect(String(msg[0].body.text)).toContain('бесплатные стикеры');
    expect((await store.shopUser(78))!.items).toEqual(['played', 'starter', 'pack', 'drip']);
    expect((await store.shopUser(79))!.items).toEqual(['played']);
    // повтор — ничего
    calls.length = 0;
    expect(await bot.shop.freeFixAll()).toBe(0);
    expect(calls.filter((c) => c.method !== 'getMe')).toHaveLength(0);
  });

  it('стикеры за матч: только в купленный набор, каждый один раз, сообщение «Новый стикер» с кнопкой «Играть»', async () => {
    const { bot, calls, store } = makeBot();
    await hook(bot, payment());
    calls.length = 0;
    const earned = { users: [{ tgUser: 77, name: 'Аня', lang: 'ru', stickers: ['splat', 'happyTears', 'aaa'] }] };
    expect(await bot.shop.earn(earned)).toEqual({ users: 1 });
    const adds = calls.filter((c) => c.method === 'addStickerToSet');
    expect(adds.map((c) => c.body.name)).toEqual(['m77_by_be_nobody_bot', 'm77_by_be_nobody_bot']);
    expect(adds.flatMap((c) => c.files.map((f) => f.split(':')[1]))).toEqual(['splat.webm', 'happyTears.webm']);
    expect((await store.shopUser(77))?.issued).toEqual(['hi', 'justBanana', 'aaa', 'lure~vhs', 'splat', 'happyTears']);
    // первый матч — ещё и предложение бесплатного пака; новое в паке — отдельным сообщением
    const msg = calls.find((c) => c.method === 'sendMessage' && String(c.body.text).includes('Новый стикер'))!.body;
    expect(msg.text).toContain('«Шмяк!»');
    expect(msg.text).toContain('4 из 7');
    expect(JSON.stringify(msg.reply_markup)).toContain('https://site.example/?src=tg_sticker');
    expect(JSON.stringify(msg.reply_markup)).toContain('https://t.me/addstickers/m77_by_be_nobody_bot');

    // тот же матч пришёл второй раз — ничего
    calls.length = 0;
    await bot.shop.earn(earned);
    expect(calls.filter((c) => c.method !== 'getMe')).toHaveLength(0);

    // набор не куплен — стикеры не выдаются и не копятся; мусор во входе отбрасывается
    await bot.shop.earn({ users: [{ tgUser: 78, name: 'Петя', lang: 'ru', stickers: ['splat', 'meow'] }, { tgUser: -1, name: 'x', lang: 'ru', stickers: [] }, { tgUser: 79, name: 'x', lang: 'ru', stickers: ['evil'] }] });
    // матч засчитан (бесплатный пак), но стикеры набора — нет
    expect((await store.shopUser(78))?.items).toEqual(['played']);
    expect((await store.shopUser(79))?.items).toBeUndefined();
    expect(calls.filter((c) => /StickerSet|StickerToSet/.test(c.method))).toHaveLength(0);
  });

  it('за матч — не больше двух стикеров за обычную игру (сначала редкие), за достижения — все сразу и вне лимита', async () => {
    const { bot, store } = makeBot();
    const all = ['action', 'retake', 'cut', 'offscreen', 'still', 'chef', 'jackpot'];
    await bot.shop.earn({ users: [{ tgUser: 77, name: 'Аня', lang: 'ru', stickers: all }] });
    const got = async () => ((await store.shopUser(77))?.items ?? []).filter((i) => i.startsWith('st:')).sort();
    // 777 и новая площадка — достижения; из обычных — два самых редких
    expect(await got()).toEqual(['st:chef', 'st:cut', 'st:jackpot', 'st:offscreen']);
    await bot.shop.earn({ users: [{ tgUser: 77, name: 'Аня', lang: 'ru', stickers: all }] });
    // третий обычный за сутки — последний (EARN_PER_DAY), достижения в счёт не идут
    expect(await got()).toEqual(['st:chef', 'st:cut', 'st:jackpot', 'st:offscreen', 'st:still']);
    expect((await store.shopUser(77))!.items.filter((i) => i.startsWith('day:'))[0]).toMatch(/:3$/);
  });

  it('за сутки (по Москве) — не больше трёх стикеров за матчи; экран говорит, когда снова', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-11-28T10:00:00Z'));
      const { bot, calls, store } = makeBot();
      await hook(bot, payment());
      // набор Кот-банана куплен — его стикеры за матчи идут в пак
      const all = ['splat', 'allGood', 'cut', 'action', 'retake'];
      const play = () => bot.shop.earn({ users: [{ tgUser: 77, name: 'Аня', lang: 'ru', stickers: all }] });
      const n = async () => (await store.shopUser(77))!.items.filter((i) => i.startsWith('st:')).length;
      const said = () => calls.filter((c) => c.method === 'sendMessage' && String(c.body.text).includes('Новый стикер')).map((c) => String(c.body.text));
      const state = async () => (await bot.handle('POST', '/shop', {}, { initData: initData(ANYA) })).body as { earnNext: number | null };
      await play();
      expect(said().at(-1)).toContain('следующие откроются');
      expect((await state()).earnNext).toBeNull();
      await play();
      expect(await n()).toBe(3);
      expect(said().at(-1)).toContain('следующие откроются');
      // следующие сутки по Москве — с 21:00 UTC
      expect((await state()).earnNext).toBe(Date.parse('2026-11-28T21:00:00Z'));
      await play();
      expect(await n()).toBe(3);
      // 23:30 по Москве — те же сутки
      vi.setSystemTime(new Date('2026-11-28T20:30:00Z'));
      await play();
      expect(await n()).toBe(3);
      // 00:30 по Москве — новые сутки
      vi.setSystemTime(new Date('2026-11-28T21:30:00Z'));
      await play();
      expect(await n()).toBe(5);
      expect((await state()).earnNext).toBeNull();
      expect((await store.shopUser(77))!.items.filter((i) => i.startsWith('day:'))).toEqual(['day:20261129:2']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('«Выиграй матч» после трёх стикеров за сутки — стикер сразу (достижение вне лимита); обычный сверх лимита ждёт завтра', async () => {
    // жалоба 01.12.2026: игрок выиграл матч, когда лимит суток уже вышел, — «Плачу от счастья» не пришёл и не пришёл бы,
    // пока игрок снова не выиграет в другие сутки
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-11-28T10:00:00Z'));
      const { bot, store } = makeBot();
      await hook(bot, payment());
      const play = (stickers: string[], hold = false) => bot.shop.earn({ users: [{ tgUser: 77, name: 'Аня', lang: 'ru', stickers, ...(hold ? { hold } : {}) }] });
      const items = async () => (await store.shopUser(77))!.items;
      const state = async () => (await bot.handle('POST', '/shop', {}, { initData: initData(ANYA) })).body as { earnNext: number | null; later: string[]; waiting: { stickers: string[] } };
      await play(['splat', 'allGood']);
      await play(['cut']);
      expect((await items()).filter((i) => i.startsWith('st:'))).toHaveLength(3);
      // победа после лимита — стикер всё равно в «Забрать», в дневной счёт не идёт
      await play(['happyTears'], true);
      let s = await state();
      expect(s.waiting.stickers).toEqual(['happyTears']);
      expect(s.later).toEqual([]);
      expect((await items()).filter((i) => i.startsWith('day:'))).toEqual(['day:20261128:3']);
      // обычный стикер сверх лимита — отложен, экран это знает
      await play(['action'], true);
      expect(await items()).toContain('nx:20261128:st:action');
      s = await state();
      expect(s.later).toEqual(['action']);
      expect(s.earnNext).toBe(Date.parse('2026-11-28T21:00:00Z'));
      // ещё раз в те же сутки — не задваивается
      await play(['action'], true);
      expect((await items()).filter((i) => i.endsWith(':action'))).toEqual(['nx:20261128:st:action']);
      // новые сутки по Москве: обход переводит отложенное в «Забрать», в счёт новых суток
      vi.setSystemTime(new Date('2026-11-28T21:30:00Z'));
      await bot.shop.waitingAll();
      s = await state();
      expect(s.later).toEqual([]);
      expect([...s.waiting.stickers].sort()).toEqual(['action', 'happyTears']);
      expect((await items()).filter((i) => i.startsWith('day:'))).toEqual(['day:20261129:1']);
      expect(await items()).not.toContain('nxq');
      const took = (await bot.handle('POST', '/shop/take', {}, { initData: initData(ANYA) })).body as { took: { stickers: string[] } };
      expect([...took.took.stickers].sort()).toEqual(['action', 'happyTears']);
      expect(await items()).toContain('st:happyTears');
    } finally {
      vi.useRealTimers();
    }
  });

  it('отложенный лимитом стикер, заработанный снова, открывается сразу, если в сутках есть место', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-11-28T10:00:00Z'));
      const { bot, store } = makeBot();
      await hook(bot, payment());
      const play = (stickers: string[]) => bot.shop.earn({ users: [{ tgUser: 77, name: 'Аня', lang: 'ru', stickers }] });
      const items = async () => (await store.shopUser(77))!.items;
      // три условия за матч — третье (самое частое) ждёт
      await play(['splat', 'allGood', 'cut']);
      expect((await items()).filter((i) => i.startsWith('nx:'))).toHaveLength(1);
      const [later] = (await items()).filter((i) => i.startsWith('nx:'));
      const id = later.split(':st:')[1];
      // в следующем матче снова заработал — открылся (третий за сутки), отметки «отложен» нет
      await play([id]);
      expect(await items()).toContain(`st:${id}`);
      expect((await items()).some((i) => i.startsWith('nx'))).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('«Напомнить»: только при исчерпанном лимите; бот пишет один раз в новые сутки, днём', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-11-28T10:00:00Z'));
      const { bot, calls } = makeBot();
      await hook(bot, payment());
      const remind = async () => bot.handle('POST', '/shop/remind', {}, { initData: initData(ANYA) });
      const play = () => bot.shop.earn({ users: [{ tgUser: 77, name: 'Аня', lang: 'ru', stickers: ['splat', 'allGood', 'cut', 'action', 'retake'] }] });
      // лимит не исчерпан — напоминать не о чем
      expect((await remind()).body).toEqual({ error: 'no_limit' });
      await play();
      await play();
      const r = await remind();
      expect(r.status).toBe(200);
      expect((r.body as { remind: boolean }).remind).toBe(true);
      const reminds = () => calls.filter((c) => c.method === 'sendMessage' && String(c.body.text).includes('снова открываются'));
      // те же сутки и ночь — молчит
      expect(await bot.shop.remindAll()).toBe(0);
      vi.setSystemTime(new Date('2026-11-29T03:00:00Z'));
      expect(await bot.shop.remindAll()).toBe(0);
      // 10:30 по Москве — пишет, второй раз — нет
      vi.setSystemTime(new Date('2026-11-29T07:30:00Z'));
      expect(await bot.shop.remindAll()).toBe(1);
      expect(reminds()).toHaveLength(1);
      expect(reminds()[0].body.text).toContain('ещё 3');
      expect(await bot.shop.remindAll()).toBe(0);
      expect(((await bot.handle('POST', '/shop', {}, { initData: initData(ANYA) })).body as { remind: boolean }).remind).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('бесплатный пак: после первого матча, любого — подписка на канал не нужна, а даёт бонус +1 стикер', async () => {
    let status = 'left';
    const { bot, calls, store } = makeBot({ result: (m) => (m === 'getChatMember' ? { status } : undefined) });
    // по ссылке без матча — «сыграй дубль» и кнопка «Играть», пака нет
    await hook(bot, { message: { chat: { id: 77, type: 'private' }, from: ANYA, text: '/start stickers' } });
    expect(await store.shopUser(77)).toBeNull();
    expect(JSON.stringify(calls.find((c) => c.method === 'sendMessage')!.body.reply_markup)).toContain('web_app');
    expect((await bot.handle('POST', '/shop/claim', {}, { initData: initData(ANYA) })).body).toMatchObject({ error: 'need_match' });

    // первый матч без подписки — сразу «Забрать стикерпак», без просьбы подписаться
    calls.length = 0;
    await played(bot);
    const offer = calls.find((c) => c.method === 'sendMessage')!.body;
    expect(offer.text).toContain('Первый дубль снят');
    expect(JSON.stringify(offer.reply_markup)).toContain('free:claim');
    expect(JSON.stringify(offer.reply_markup)).not.toContain('t.me/benobody_app');
    // экран-замок старых вкладок не держит кнопку серой
    const st = (await bot.handle('POST', '/shop', {}, { initData: initData(ANYA) })).body as { free?: { played: boolean; sub: boolean } };
    expect(st.free).toMatchObject({ played: true, sub: true });

    // «Забрать» без подписки — пак; следом — предложение бонуса за подписку
    calls.length = 0;
    await hook(bot, { callback_query: { id: 'cb', from: ANYA, data: 'free:claim' } });
    expect((await store.shopUser(77))?.issued).toHaveLength(2);
    const bonus = calls.filter((c) => c.method === 'sendMessage').map((c) => JSON.stringify(c.body));
    expect(bonus.some((b) => b.includes('free:bonus') && b.includes('https://t.me/benobody_app'))).toBe(true);

    // «Я подписался», а подписки нет — всплывашка, стикера нет
    calls.length = 0;
    await hook(bot, { callback_query: { id: 'cb', from: ANYA, data: 'free:bonus' } });
    expect(calls.find((c) => c.method === 'answerCallbackQuery')?.body.show_alert).toBe(true);
    expect((await store.shopUser(77))?.items).not.toContain('subbonus');
    // подписался — +1 стартовый стикер вне очереди, один раз
    status = 'member';
    await hook(bot, { callback_query: { id: 'cb', from: ANYA, data: 'free:bonus' } });
    const u = (await store.shopUser(77))!;
    expect(u.items).toContain('subbonus');
    expect(u.issued).toHaveLength(3);
    await hook(bot, { callback_query: { id: 'cb', from: ANYA, data: 'free:bonus' } });
    expect((await store.shopUser(77))?.issued).toHaveLength(3);

    // подписан заранее — пак без предложения бонуса
    calls.length = 0;
    await played(bot, 88);
    await hook(bot, { callback_query: { id: 'cb', from: { id: 88, first_name: 'Петя', language_code: 'ru' }, data: 'free:claim' } });
    expect(calls.some((c) => c.method === 'sendMessage' && JSON.stringify(c.body).includes('free:bonus'))).toBe(false);
  });

  it('проверить подписку нельзя (бот не админ канала) — пак всё равно выдаём', async () => {
    const { bot, store } = makeBot({ fail: (m) => (m === 'getChatMember' ? 'Bad Request: member list is inaccessible' : null) });
    await played(bot);
    await bot.handle('POST', '/shop/claim', {}, { initData: initData(ANYA) });
    expect((await store.shopUser(77))?.issued).toHaveLength(2);
  });

  it('стикеры «за игру» — в свой пак, когда открыты в матче (и только открытые)', () => {
    const got = wantedStickers(['starter', 'pack', 'st:cut', 'st:jackpot']).map((s) => s.id);
    expect(got).toEqual(['hi', 'dance', 'oops', 'who', 'lure', 'cut', 'jackpot']);
    // пак ещё не забран — «за игру» копятся, но не выдаются
    expect(wantedStickers(['st:cut', 'played'])).toEqual([]);
  });

  it('«Собери свой стикерпак»: убрать и вернуть стикер, приманку убрать нельзя, закрытый — нельзя', async () => {
    const set = { stickers: [...['👋', '💃', '😵', '🤨', '🎁'].map((e, i) => ({ file_id: `f${i}`, emoji: e }))] };
    const { bot, calls, store } = makeBot({ result: (m) => (m === 'getStickerSet' ? set : undefined) });
    await played(bot);
    await bot.handle('POST', '/shop/claim', {}, { initData: initData(ANYA) });
    await openStarters(bot);
    const pick = (id: string, on: unknown) => bot.handle('POST', '/shop/pick', {}, { initData: initData(ANYA), id, on });
    calls.length = 0;
    const r = await pick('dance', false);
    expect(r.status).toBe(200);
    await bot.shop.issue(77);
    expect(calls.find((c) => c.method === 'deleteStickerFromSet')?.body).toEqual({ sticker: 'f1' });
    expect((await store.shopUser(77))?.issued).not.toContain('dance');
    expect((await bot.handle('POST', '/shop', {}, { initData: initData(ANYA) })).body).toMatchObject({ off: ['dance'], pending: 0, wanted: 4, issued: 4 });
    // вернуть — снова в пак, приманка опять последней
    calls.length = 0;
    await pick('dance', true);
    await bot.shop.issue(77);
    expect(calls.filter((c) => c.method === 'addStickerToSet').map((c) => c.files[0].split(':')[1])).toEqual(['dance.webm']);
    expect((await store.shopUser(77))?.items).not.toContain('off:dance');
    expect((await pick('lure', false)).status).toBe(400);
    expect((await pick('aaa', false)).status).toBe(409);
    expect((await pick('nope', false)).status).toBe(400);
  });

  it('свой стикер: рисует сервер, правка меняет его в паке на месте, удаление убирает; мат и чужая фигурка — отказ', async () => {
    const drawn: string[] = [];
    let set = { stickers: [...['👋', '💃', '😵', '🤨', '🎁'].map((e, i) => ({ file_id: `f${i}`, emoji: e }))] };
    const { bot, calls, store } = makeBot({
      result: (m) => (m === 'getStickerSet' ? set : undefined),
      drawMy: async (look) => {
        drawn.push(JSON.stringify(look));
        return Buffer.from('webm');
      },
    });
    const my = (sticker: unknown, slot?: number) => bot.handle('POST', '/shop/my', {}, { initData: initData(ANYA), sticker, slot });
    // без пака — сначала забрать бесплатный
    expect((await my({ fig: 'actor', pose: 'wave', color: 0, caption: 'Йо' })).status).toBe(409);
    await played(bot);
    await bot.handle('POST', '/shop/claim', {}, { initData: initData(ANYA) });
    calls.length = 0;
    const r = await my({ fig: 'actor', pose: 'dance', color: 1, caption: 'Это мой дубль' });
    expect(r.status).toBe(200);
    await bot.shop.issue(77);
    expect(drawn).toEqual([JSON.stringify({ fig: 'actor', pose: 'dance', color: 1, text: ['Это мой', 'дубль'] })]);
    const add = calls.find((c) => c.method === 'addStickerToSet')!;
    // метка места первой: по ней бот найдёт стикер для замены; вторая — эмодзи позы
    expect((add.body.sticker as { emoji_list: string[] }).emoji_list).toEqual(['✏️', '💃']);
    expect((await store.shopUser(77))?.issued).toContain('my0.1');
    expect((await bot.handle('POST', '/shop', {}, { initData: initData(ANYA) })).body).toMatchObject({ my: [{ slot: 0, rev: 1, fig: 'actor' }], pending: 0 });

    // правка — replaceStickerInSet того же места, номер правки растёт
    set = { stickers: [...set.stickers, { file_id: 'my0', emoji: '✏' }] };
    calls.length = 0;
    expect((await my({ fig: 'actor', pose: 'stun', color: 2, caption: 'Ой' }, 0)).status).toBe(200);
    await bot.shop.issue(77);
    const rep = calls.find((c) => c.method === 'replaceStickerInSet')!;
    expect(rep.body.old_sticker).toBe('my0');
    // правленый стикер — сообщением в чат: игрок сразу видит его, Telegram обновляет копию пака
    expect(calls.find((c) => c.method === 'sendSticker')?.body).toEqual({ chat_id: 77, sticker: 'my0' });
    expect((await store.shopUser(77))?.issued).toContain('my0.2');
    expect((await store.shopUser(77))?.issued).not.toContain('my0.1');
    expect(calls.some((c) => c.method === 'addStickerToSet')).toBe(false);

    // удалить
    calls.length = 0;
    await bot.handle('POST', '/shop/my/del', {}, { initData: initData(ANYA), slot: 0 });
    await bot.shop.issue(77);
    expect(calls.find((c) => c.method === 'deleteStickerFromSet')?.body).toEqual({ sticker: 'my0' });
    expect((await store.shopUser(77))?.issued.some((x) => x.startsWith('my'))).toBe(false);

    // отказы: мат, ссылка, закрытая фигурка, чужая поза
    expect((await my({ fig: 'actor', pose: 'wave', color: 0, caption: 'сука' })).body).toEqual({ error: 'rude' });
    expect((await my({ fig: 'actor', pose: 'wave', color: 0, caption: '@spam' })).body).toEqual({ error: 'chars' });
    expect((await my({ fig: 'kotBanan', pose: 'wave', color: 0 })).body).toEqual({ error: 'locked' });
    expect((await my({ fig: 'actor', pose: 'fly', color: 0 })).status).toBe(400);
    expect((await my({ fig: 'actor', pose: 'wave', color: 0 }, 9)).status).toBe(400);
  });

  it('убрал свой стикер и сразу сделал новый на то же место — новый заменяет старый в паке (27.11)', async () => {
    let set = { stickers: [...['👋', '💃', '😵', '🤨', '🎁'].map((e, i) => ({ file_id: `f${i}`, emoji: e }))] };
    const { bot, calls, store } = makeBot({ result: (m) => (m === 'getStickerSet' ? set : undefined), drawMy: async () => Buffer.from('webm') });
    const my = (caption: string) => bot.handle('POST', '/shop/my', {}, { initData: initData(ANYA), sticker: { fig: 'actor', pose: 'wave', color: 0, caption } });
    await played(bot);
    await bot.handle('POST', '/shop/claim', {}, { initData: initData(ANYA) });
    await my('Старый');
    await bot.shop.issue(77);
    expect((await store.shopUser(77))?.issued).toContain('my0.1');
    set = { stickers: [...set.stickers, { file_id: 'my0', emoji: '✏' }] };
    // удаление и новый стикер успели раньше, чем бот убрал старый из пака: в учёте всё ещё my0.1
    const u = (await store.shopUser(77))!;
    await store.saveShopUser({ ...u, my: [] });
    calls.length = 0;
    await my('Новый');
    expect((await store.shopUser(77))?.my?.[0]).toMatchObject({ slot: 0, rev: 2 });
    await bot.shop.issue(77);
    expect(calls.find((c) => c.method === 'replaceStickerInSet')?.body.old_sticker).toBe('my0');
    expect((await store.shopUser(77))?.issued).toContain('my0.2');
  });

  it('эффекты: купил «Голограмму» — накинул на стикер, бот рисует и заменяет его на месте; снял или вернул звёзды — обратно', async () => {
    const set = { stickers: [...['👋', '💃', '😵', '🤨', '🎁'].map((e, i) => ({ file_id: `f${i}`, emoji: e }))] };
    const jobs: unknown[] = [];
    const { bot, calls, store } = makeBot({ result: (m) => (m === 'getStickerSet' ? set : undefined), drawMy: async (look) => (jobs.push(look), Buffer.from('webm')) });
    const fx = (id: string, f: string | null) => bot.handle('POST', '/shop/fx', {}, { initData: initData(ANYA), id, fx: f });
    await played(bot);
    await bot.handle('POST', '/shop/claim', {}, { initData: initData(ANYA) });
    await bot.shop.issue(77);
    // эффект не куплен — нельзя; мусор — 400
    expect((await fx('hi', 'holo')).body).toEqual({ error: 'need_fx' });
    expect((await fx('hi', 'glitter')).status).toBe(400);
    expect((await fx('lure', null)).status).toBe(400);
    await hook(bot, payment({ invoice_payload: 'holo:77', total_amount: 59, telegram_payment_charge_id: 'ch_holo' }));
    expect((await store.shopUser(77))?.items).toContain('holo');
    expect(calls.some((c) => c.method === 'sendMessage' && String(c.body.text).includes('Эффект «Голограмма» твой'))).toBe(true);
    calls.length = 0;
    const r = await fx('hi', 'holo');
    expect(r.status).toBe(200);
    expect((r.body as { fx: Record<string, string>; effects: string[] }).fx).toEqual({ hi: 'holo' });
    expect((r.body as { effects: string[] }).effects).toEqual(['holo']);
    await bot.shop.issue(77);
    expect(jobs.at(-1)).toEqual({ std: 'hi', fx: 'holo', color: null, lang: 'ru' });
    expect(calls.find((c) => c.method === 'replaceStickerInSet')?.body.old_sticker).toBe('f0');
    expect((await store.shopUser(77))?.issued).toContain('hi~holo');
    // снял — снова файл без эффекта
    calls.length = 0;
    await fx('hi', null);
    await bot.shop.issue(77);
    expect(calls.find((c) => c.method === 'replaceStickerInSet')?.files[0]).toContain('hi.webm');
    expect((await store.shopUser(77))?.issued).toContain('hi');
    // свой стикер с эффектом: рисуется с ним; без покупки — нельзя
    const my = (f?: string) => bot.handle('POST', '/shop/my', {}, { initData: initData(ANYA), sticker: { fig: 'actor', pose: 'wave', color: 0, caption: 'Эй', fx: f } });
    expect((await my('noir')).body).toEqual({ error: 'locked' });
    expect((await my('holo')).status).toBe(200);
    await bot.shop.issue(77);
    expect(jobs.at(-1)).toMatchObject({ fig: 'actor', fx: 'holo' });
    // вернул звёзды за эффект — стикер снова без эффекта
    await openStarters(bot);
    await fx('dance', 'holo');
    await bot.shop.issue(77);
    expect((await store.shopUser(77))?.issued).toContain('dance~holo');
    expect((await bot.shop.refund('ch_holo')).status).toBe(200);
    expect((await store.shopUser(77))?.items).not.toContain('holo');
    await bot.shop.issue(77);
    expect((await store.shopUser(77))?.issued).toContain('dance');
    expect((await store.shopUser(77))?.issued).not.toContain('dance~holo');
  });

  it('готовый стикер: цвет надписи без покупки, с эффектом — вместе; приманка всегда в VHS и не меняется', async () => {
    const set = { stickers: [...['👋', '💃', '😵', '🤨', '🎁'].map((e, i) => ({ file_id: `f${i}`, emoji: e }))] };
    const jobs: unknown[] = [];
    const { bot, calls, store } = makeBot({ result: (m) => (m === 'getStickerSet' ? set : undefined), drawMy: async (look) => (jobs.push(look), Buffer.from('webm')) });
    const look = (id: string, fx: string | null, color?: unknown) => bot.handle('POST', '/shop/fx', {}, { initData: initData(ANYA), id, fx, ...(color !== undefined ? { color } : {}) });
    await played(bot);
    await bot.handle('POST', '/shop/claim', {}, { initData: initData(ANYA) });
    await bot.shop.issue(77);
    // приманка — готовым файлом в VHS, без рисования на сервере
    expect((await store.shopUser(77))?.issued).toContain('lure~vhs');
    expect(jobs).toEqual([]);
    expect((await look('lure', null, 2)).status).toBe(400);
    expect((await look('hi', null, 9)).status).toBe(400);
    expect((await look('hi', null, 1.5)).status).toBe(400);
    // цвет — бесплатно
    calls.length = 0;
    const r = await look('hi', null, 3);
    expect(r.status).toBe(200);
    expect((r.body as { col: Record<string, number> }).col).toEqual({ hi: 3 });
    await bot.shop.issue(77);
    expect(jobs.at(-1)).toEqual({ std: 'hi', fx: null, color: 3, lang: 'ru' });
    expect((await store.shopUser(77))?.issued).toContain('hi~c3');
    expect(calls.find((c) => c.method === 'replaceStickerInSet')?.body.old_sticker).toBe('f0');
    // эффект без поля цвета — цвет остаётся
    await hook(bot, payment({ invoice_payload: 'fire:77', total_amount: 49, telegram_payment_charge_id: 'ch_fire' }));
    await look('hi', 'fire');
    await bot.shop.issue(77);
    expect(jobs.at(-1)).toEqual({ std: 'hi', fx: 'fire', color: 3, lang: 'ru' });
    expect((await store.shopUser(77))?.issued).toContain('hi~fire.c3');
    // родной цвет и без эффекта — снова файл
    calls.length = 0;
    await look('hi', null, null);
    await bot.shop.issue(77);
    expect(calls.find((c) => c.method === 'replaceStickerInSet')?.files[0]).toContain('hi.webm');
    expect((await store.shopUser(77))?.issued).toContain('hi');
  });

  it('игрок удалил «Собери свой пак!» руками в Telegram — при следующем обновлении пака она возвращается', async () => {
    let set = { stickers: [...['👋', '💃', '😵', '🤨', '🎁'].map((e, i) => ({ file_id: `f${i}`, emoji: e }))] };
    const { bot, calls, store } = makeBot({ result: (m) => (m === 'getStickerSet' ? set : undefined) });
    await played(bot);
    await bot.handle('POST', '/shop/claim', {}, { initData: initData(ANYA) });
    await bot.shop.issue(77);
    // удалил приманку в Telegram, потом убрал «Привет» на странице стикерпака
    set = { stickers: set.stickers.filter((x) => x.emoji !== '🎁') };
    calls.length = 0;
    await bot.handle('POST', '/shop/pick', {}, { initData: initData(ANYA), id: 'hi', on: false });
    await bot.shop.issue(77);
    expect(calls.filter((c) => c.method === 'addStickerToSet').flatMap((c) => c.files.map((f) => f.split(':')[1]))).toEqual(['lure~vhs.webm']);
    expect((await store.shopUser(77))?.issued).toContain('lure~vhs');
    // приманка на месте — ничего не добавляется
    set = { stickers: [...set.stickers, { file_id: 'fL', emoji: '🎁' }] };
    calls.length = 0;
    await bot.handle('POST', '/shop/pick', {}, { initData: initData(ANYA), id: 'hi', on: true });
    await bot.shop.issue(77);
    expect(calls.filter((c) => c.method === 'addStickerToSet').flatMap((c) => c.files.map((f) => f.split(':')[1]))).toEqual(['hi.webm']);
  });

  it('уборка паков: чужие стикеры (игрок добавил сам в Telegram) удаляются молча, всё из «Моего стикерпака» — на месте', async () => {
    const store = new MemoryStore();
    await store.saveShopUser({ userId: 77, lang: 'ru', name: 'Аня', items: ['pack', 'starter'], pack: 'm77_by_be_nobody_bot', issued: ['hi', 'dance', 'lure~vhs'] });
    // пак собран до уборки: свои узнаём по первому эмодзи выданного (💃 — тоже с U+FE0F не страшно)
    let set = {
      stickers: [
        { file_id: 'F_hi', file_unique_id: 'U_hi', emoji: '👋' },
        { file_id: 'F_frog', file_unique_id: 'U_frog', emoji: '🐸' },
        { file_id: 'F_dance', file_unique_id: 'U_dance', emoji: '💃' },
        { file_id: 'F_cat', file_unique_id: 'U_cat', emoji: '😺' },
        { file_id: 'F_lure', file_unique_id: 'U_lure', emoji: '🎁' },
      ],
    };
    const { bot, calls } = makeBot({ store, result: (m) => (m === 'getStickerSet' ? set : undefined) });
    expect(await bot.shop.cleanPacks()).toBe(2);
    expect(calls.filter((c) => c.method === 'deleteStickerFromSet').map((c) => c.body.sticker)).toEqual(['F_frog', 'F_cat']);
    // игроку ничего не пишем
    expect(calls.some((c) => /^send/.test(c.method))).toBe(false);
    expect(await store.packOwn(77)).toEqual(['U_hi', 'U_dance', 'U_lure']);

    // дальше — по file_unique_id: чужой с тем же эмодзи, что у игрового, удаляется; свой с изменённым эмодзи — нет
    set = {
      stickers: [
        { file_id: 'F_hi', file_unique_id: 'U_hi', emoji: '🙂' },
        { file_id: 'F_dance', file_unique_id: 'U_dance', emoji: '💃' },
        { file_id: 'F_fake', file_unique_id: 'U_fake', emoji: '👋' },
        { file_id: 'F_lure', file_unique_id: 'U_lure', emoji: '🎁' },
      ],
    };
    calls.length = 0;
    expect(await bot.shop.cleanPacks()).toBe(1);
    expect(calls.filter((c) => c.method === 'deleteStickerFromSet').map((c) => c.body.sticker)).toEqual(['F_fake']);

    // чужих нет — ничего не трогаем; пак удалён игроком — тоже
    set = { stickers: set.stickers.filter((s) => s.file_id !== 'F_fake') };
    calls.length = 0;
    expect(await bot.shop.cleanPacks()).toBe(0);
    expect(calls.filter((c) => c.method === 'deleteStickerFromSet')).toEqual([]);
    const gone = makeBot({ store, fail: (m) => (m === 'getStickerSet' ? 'Bad Request: STICKERSET_INVALID' : null) });
    expect(await gone.bot.shop.cleanPacks()).toBe(0);
  });

  it('уборка паков — раз в сутки после 4:00 по Москве и одним экземпляром (аренда на день)', async () => {
    vi.useFakeTimers();
    try {
      // 02:00 по Москве
      let now = Date.UTC(2026, 10, 27, 23, 0);
      const held = new Set<string>();
      const make = (owner: boolean) => {
        const shop = new Shop({ drawOwner: async () => 42, api: async () => true as never, username: async () => 'b', ledger: localLedger(new MemoryStore()), log: silentLogger, stickersDir: '', channel: '', now: () => now, lease: async (name) => (owner ? (held.add(name), true) : !held.has(name)) });
        const spy = vi.spyOn(shop, 'cleanPacks').mockResolvedValue(0);
        return { stop: shop.cleanDaily(), spy };
      };
      const a = make(true);
      const tick = async (ms: number) => {
        now += ms;
        await vi.advanceTimersByTimeAsync(ms);
      };
      await tick(5 * 60_000);
      expect(a.spy).not.toHaveBeenCalled();
      await tick(2 * 3600_000);
      expect(a.spy).toHaveBeenCalledTimes(1);
      // второй экземпляр (синий/зелёный) в тот же день — не убирает; первый — тоже не повторяет
      const b = make(false);
      await tick(3 * 3600_000);
      expect(a.spy).toHaveBeenCalledTimes(1);
      expect(b.spy).not.toHaveBeenCalled();
      a.stop();
      b.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('уборка паков: стикеры, которые положил бот при выдаче, запоминаются своими и не удаляются', async () => {
    const store = new MemoryStore();
    await store.saveShopUser({ userId: 77, lang: 'ru', name: 'Аня', items: ['pack', 'starter', 'st:cut'], pack: 'm77_by_be_nobody_bot', issued: ['hi', 'lure~vhs'] });
    await store.savePackOwn(77, ['U_hi', 'U_lure']);
    const set = {
      stickers: [
        { file_id: 'F_hi', file_unique_id: 'U_hi', emoji: '👋' },
        { file_id: 'F_frog', file_unique_id: 'U_frog', emoji: '🐸' },
        { file_id: 'F_lure', file_unique_id: 'U_lure', emoji: '🎁' },
      ],
    };
    // Telegram кладёт добавленный стикер в конец пака
    const { bot, calls } = makeBot({
      store,
      result: (m) => {
        if (m === 'addStickerToSet') set.stickers.push({ file_id: `F_new${set.stickers.length}`, file_unique_id: `U_new${set.stickers.length}`, emoji: '✂️' });
        return m === 'getStickerSet' ? structuredClone(set) : undefined;
      },
    });
    await bot.shop.issue(77);
    expect(calls.some((c) => c.method === 'addStickerToSet')).toBe(true);
    const own = (await store.packOwn(77))!;
    expect(own).toContain('U_hi');
    expect(own.some((x) => x.startsWith('U_new'))).toBe(true);
    expect(own).not.toContain('U_frog');
    calls.length = 0;
    await bot.shop.cleanPacks();
    expect(calls.filter((c) => c.method === 'deleteStickerFromSet').map((c) => c.body.sticker)).toEqual(['F_frog']);
  });

  it('стикер, убранный из набора («Я не плачу», 27.11), уходит и из выданного пака', async () => {
    const inPack = [{ file_id: 'F_cry', emoji: '😭' }, { file_id: 'F_banana', emoji: '🍌' }];
    const { bot, calls, store } = makeBot({ result: (m) => (m === 'getStickerSet' ? { stickers: inPack } : undefined) });
    await hook(bot, payment());
    await bot.shop.issue(77);
    const u = (await store.shopUser(77))!;
    await store.saveShopUser({ ...u, issued: ['notCrying', ...u.issued] });
    calls.length = 0;
    await bot.shop.issue(77);
    expect(calls.find((c) => c.method === 'deleteStickerFromSet')?.body).toEqual({ sticker: 'F_cry' });
    expect((await store.shopUser(77))?.issued).not.toContain('notCrying');
  });

  it('свои стикеры: места открываются постепенно (1 сразу, +1 за 3 матча, до пяти), правки — не чаще 12 в час', async () => {
    const { bot, calls } = makeBot({ drawMy: async () => Buffer.from('webm') });
    await played(bot);
    await bot.handle('POST', '/shop/claim', {}, { initData: initData(ANYA) });
    const my = (caption: string) => bot.handle('POST', '/shop/my', {}, { initData: initData(ANYA), sticker: { fig: 'actor', pose: 'wave', color: 0, caption } });
    const state = async () => (await bot.handle('POST', '/shop', {}, { initData: initData(ANYA) })).body as { slots: number; slotIn: number | null };
    expect(await state()).toMatchObject({ slots: 1, slotIn: 3 });
    expect((await my('Раз')).status).toBe(200);
    expect((await my('Два')).body).toEqual({ error: 'full' });
    await played(bot);
    await played(bot);
    expect(await state()).toMatchObject({ slots: 1, slotIn: 1 });
    calls.length = 0;
    await played(bot);
    expect(await state()).toMatchObject({ slots: 2, slotIn: 3 });
    expect(calls.find((c) => c.method === 'sendMessage')?.body.text).toContain('2 из 5');
    for (let i = 0; i < 9; i++) await played(bot);
    expect(await state()).toMatchObject({ slots: 5, slotIn: null });
    for (let i = 0; i < 4; i++) expect((await my(`Ещё ${i}`)).status).toBe(200);
    expect((await my('Шестой')).body).toEqual({ error: 'full' });
    for (let i = 0; i < 5; i++) await my(`Правка ${i}`);
    expect((await my('Хватит')).body).toEqual({ error: 'rate' });
  });
});


describe('подписка для карточки Блиц-клуба', () => {
  it.each([
    ['member', true], ['administrator', true], ['creator', true],
    ['left', false], ['kicked', false], ['unknown', null],
  ] as const)('%s', async (status, expected) => {
    const { bot } = makeBot({ result: () => ({ status }) });
    expect(await bot.shop.channelMembership(42)).toBe(expected);
  });

  it('ошибка Telegram не означает отписку', async () => {
    const { bot } = makeBot({ fail: () => 'Bad Request: member list is inaccessible' });
    expect(await bot.shop.channelMembership(42)).toBeNull();
  });
});
