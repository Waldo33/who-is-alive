import { afterEach, describe, expect, it, vi } from 'vitest';
import { PREMIERE } from '@kto/game-core';
import { Bot } from '../src/bot';
import { BlitzPrizes } from '../src/blitz-prizes';
import { silentLogger } from '../src/log';
import { MemoryStore } from '../src/store';
import { drawVersion, entrantsText, sha256 } from '../src/premiere-draw';

const record = {
  frozenAt: 1, round: 1, digest: 'abc', winners: [101, 102, 103],
  list: [101, 102, 103].map(tg => ({ tg, tickets: 7 })),
};
type Message = { text: string; chat_id: number; protect_content: boolean; reply_markup?: { inline_keyboard: { text: string; callback_data: string }[][] } };

async function setup(drawn = true) {
  const store = new MemoryStore();
  if (drawn) await store.premiereDrawSave(PREMIERE.draw, record, null);
  const messages: Message[] = [];
  const payments: number[] = [];
  const fake = async (url: string, init: RequestInit) => {
    const m = url.split('/').pop();
    const data = JSON.parse(String(init.body));
    if (m === 'sendMessage' && data.chat_id === 42) messages.push(data);
    if (m === 'giftPremiumSubscription') payments.push(data.user_id);
    const result = m === 'sendMessage' ? { message_id: messages.length } : m === 'getMyStarBalance' ? { amount: 5500 }
      : m === 'getChatMember' ? { status: 'member', user: { first_name: 'Игрок', username: 'test_user' } } : true;
    return Response.json({ ok: true, result });
  };
  const bot = new Bot({ token: '1:T', apiBase: 'https://api.example', site: 'https://site.example', badgesOwner: 42, store,
    log: silentLogger, fetchImpl: fake as typeof fetch });
  const balance = vi.spyOn(bot.shop.blitzPrizes, 'balance').mockResolvedValue(5500);
  const send = vi.spyOn(bot.shop.blitzPrizes, 'send').mockResolvedValue(true);
  const hook = (body: object) => bot.handle('POST', '/hook', { 'x-telegram-bot-api-secret-token': bot.hookSecret }, body);
  const open = (id = 42, type = 'private') => hook({ message: { text: '/draw', from: { id }, chat: { id, type } } });
  const last = () => messages.at(-1)!;
  const button = (text: string) => {
    const b = last().reply_markup!.inline_keyboard.flat().find(x => x.text.includes(text));
    if (!b) throw new Error('Нет кнопки ' + text + ': ' + JSON.stringify(last()));
    return { data: b.callback_data, message: { message_id: messages.length, chat: { id: 42, type: 'private' } } };
  };
  const press = (key: ReturnType<typeof button>, id = 42) => hook({ callback_query: { ...key, id: 'q', from: { id } } });
  const click = async (text: string) => {
    await press(button(text));
    await new Promise(resolve => setImmediate(resolve));
  };
  return { bot, store, messages, payments, open, last, click, press, button, balance, send };
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('панель организатора', () => {
  it('только личный чат владельца, чужие и просроченные нажатия не принимаются', async () => {
    const t = await setup();
    await t.open(42, 'group');
    await t.open(1);
    expect(t.messages).toHaveLength(0);
    expect(t.balance).not.toHaveBeenCalled();
    await t.open();
    expect(t.last().protect_content).toBe(true);
    expect(t.last().text).toContain('@test_user');
    await t.click('Блиц-клуб');
    const key = t.button('Подтвердить');
    await t.press(key, 1);
    await t.press({ ...key, message: { ...key.message, chat: { id: 42, type: 'group' } } });
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 301000);
    await t.press(key);
    expect(t.send).not.toHaveBeenCalled();
    expect(t.payments).toEqual([]);
  });

  it('отмена, двойной клик, выдача по местам и остатка через Блиц, без переключения на Массовку', async () => {
    const t = await setup();
    await t.open();
    await t.click('Блиц-клуб');
    const old = t.button('Подтвердить');
    await t.click('Отмена');
    await t.press(old);
    await t.click('Блиц-клуб');
    await t.click('Место 2');
    const key = t.button('Подтвердить');
    expect(t.send).not.toHaveBeenCalled();
    await Promise.all([t.press(key), t.press(key)]);
    await new Promise(resolve => setImmediate(resolve));
    expect(t.send).toHaveBeenCalledTimes(1);
    expect(t.send).toHaveBeenCalledWith(expect.objectContaining({ tg: 102, months: 6, stars: 1500 }));
    expect((await t.bot.shop.premiereAdmin({ action: 'gift' }, 5)).status).toBe(409);
    await t.click('Блиц-клуб');
    await t.click('4000');
    expect(t.send.mock.calls.map(([p]) => p.tg)).toEqual([102, 101, 103]);
    expect(t.payments).toEqual([]);
    await t.click('Итоги');
    const draft = t.messages.find(m => !m.protect_content)!;
    expect(draft.text).toContain('Все подписки');
    expect(draft.text).not.toMatch(/@test_user|ID |101/);
  });

  it('баланс перепроверяется при подтверждении, нет автоматического перехода на второй счёт', async () => {
    const t = await setup();
    await t.open();
    await t.click('Блиц-клуб');
    t.balance.mockResolvedValue(5499);
    await t.click('Подтвердить');
    expect(t.send).not.toHaveBeenCalled();
    expect(t.last().text).toContain('не хватает 1 ⭐');
    expect(await t.store.premiereDraw(PREMIERE.draw)).toEqual(record);
    await t.click('Массовка');
    await t.click('Подтвердить');
    expect(t.payments).toEqual(record.winners);
  });

  it('таймаут блокирует следующие призы, повтор и смену отправителя', async () => {
    const t = await setup();
    t.send.mockRejectedValue(new Error('timeout'));
    await t.open();
    await t.click('Блиц-клуб');
    await t.click('Подтвердить');
    expect(t.last().text).toContain('сверить');
    for (const sender of ['massovka', 'blitz']) expect((await t.bot.shop.premiereAdmin({ action: 'gift', sender }, 10)).status).toBe(409);
    expect(t.payments).toEqual([]);
    expect(t.send).toHaveBeenCalledTimes(1);
    expect(await t.bot.shop.drawRecord()).toMatchObject({ sender: 'blitz', pending: { 101: { stars: 2500 } } });
  });

  it('после изменения записи старое подтверждение недействительно', async () => {
    const t = await setup();
    const cmd = { action: 'gift', sender: 'blitz', expected: drawVersion(record) };
    await t.store.premiereDrawSave(PREMIERE.draw, { ...record, gifted: { 101: 1 } }, record);
    expect((await t.bot.shop.premiereAdmin(cmd, 100)).status).toBe(409);
    expect(t.send).not.toHaveBeenCalled();
  });

  it('без достоверного id владельца список не фиксируется даже из Actions', async () => {
    const t = await setup(false);
    const owner = vi.spyOn(t.bot.postEmoji, 'ownerId');
    owner.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(0);
    for (const action of ['preview', 'freeze']) {
      const result = await t.bot.shop.premiereAdmin({ action }, Date.parse('2026-12-24T11:00Z'));
      expect(result).toEqual({ status: 503, body: { error: 'owner_unavailable' } });
    }
    expect(await t.bot.shop.drawRecord()).toBeNull();
  });

  it('старый список с организатором не меняем, жребий и выплаты блокируем', async () => {
    const t = await setup(false);
    const frozen = { ...record, list: [...record.list, { tg: 42, tickets: 55 }], winners: undefined };
    await t.store.premiereDrawSave(PREMIERE.draw, frozen, null);
    expect(await t.bot.shop.premiereAdmin({ action: 'draw' }, Date.now())).toMatchObject({ status: 409, body: { error: 'owner_in_draw' } });
    const drawn = { ...frozen, winners: [42, 101, 102] };
    expect(await t.store.premiereDrawSave(PREMIERE.draw, drawn, frozen)).toBe(true);
    for (const sender of [undefined, 'blitz', 'massovka']) {
      expect(await t.bot.shop.premiereAdmin({ action: 'gift', sender }, Date.now())).toMatchObject({ status: 409, body: { error: 'owner_in_draw' } });
    }
    expect(await t.bot.shop.drawRecord()).toEqual(drawn);
    expect(t.send).not.toHaveBeenCalled();
    expect(t.payments).toEqual([]);
  });

  it('предпросмотр до конца сезона, изменение списка, фиксация и жеребьёвка без оплаты', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-22T12:00Z'));
    const t = await setup(false);
    const entrants = [...record.list, { tg: 42, tickets: 500 }];
    let list = entrants;
    vi.stubGlobal('fetch', async (url: string) => url.includes('drand.sh')
      ? Response.json({ round: Number(url.split('/').pop()), randomness: 'b'.repeat(64) }) : Response.json({ list }));
    await t.open();
    await t.click('Проверить');
    expect(t.last().text).toContain('билетов — 21');
    expect(t.last().reply_markup!.inline_keyboard.flat()).toHaveLength(1);
    clock.mockReturnValue(Date.parse('2026-12-24T10:00Z'));
    await t.open();
    await t.click('Проверить');
    list = list.slice(1);
    await t.click('фиксацию');
    expect(await t.bot.shop.drawRecord()).toBeNull();
    list = entrants;
    await t.click('Проверить');
    await t.click('фиксацию');
    expect(await t.bot.shop.drawRecord()).toMatchObject({
      list: record.list, digest: sha256(entrantsText(record.list)),
    });
    await t.click('Текст для канала');
    expect(t.messages.at(-2)?.text).toContain('6756446');
    clock.mockReturnValue(Date.parse('2026-12-24T15:01Z'));
    await t.open();
    await t.click('Провести');
    await t.click('Подтвердить');
    expect((await t.bot.shop.drawRecord())?.winners?.slice().sort()).toEqual(record.winners);
    expect(t.payments).toEqual([]);
    expect(t.send).not.toHaveBeenCalled();
  });
});

it('Блиц получает только одноразовый номер, при сбое повтор на соседнем сервере исключён', async () => {
  const ids: string[] = [];
  const p = { tg: 501, stars: 1500, months: 6, text: 'приз', message: 'ура' };
  const prizes = new BlitzPrizes(async (_url, init) => {
    const data = JSON.parse(String(init!.body));
    expect(Object.keys(data)).toEqual(['id']);
    ids.push(data.id);
    expect(prizes.take(data.id)).toEqual(p);
    expect(prizes.take(data.id)).toBeNull();
    throw new Error('timeout');
  });
  await expect(prizes.send(p)).rejects.toThrow('timeout');
  expect(ids).toHaveLength(1);
});
