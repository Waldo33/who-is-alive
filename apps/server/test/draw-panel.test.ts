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

async function setup(drawn = true, restricted = false) {
  const store = new MemoryStore();
  if (drawn) await store.premiereDrawSave(PREMIERE.draw, record, null);
  const messages: Message[] = [];
  const payments: number[] = [];
  const fake = async (url: string, init: RequestInit) => {
    const m = url.split('/').pop();
    const data = JSON.parse(String(init.body));
    if (m === 'sendMessage' && restricted && data.reply_markup?.inline_keyboard?.[0]?.[0]?.url?.startsWith('tg://user'))
      return Response.json({ ok: false, description: 'Bad Request: BUTTON_USER_PRIVACY_RESTRICTED' }, { status: 400 });
    if (m === 'sendMessage' && data.chat_id === 42) messages.push(data);
    if (m === 'giftPremiumSubscription') payments.push(data.user_id);
    const result = m === 'sendMessage' ? { message_id: messages.length } : m === 'getMyStarBalance' ? { amount: 5500 }
      : m === 'getChatMember' ? { status: 'member', user: { id: data.user_id, first_name: 'Игрок', username: restricted ? undefined : 'test_user' } } : true;
    return Response.json({ ok: true, result });
  };
  const bot = new Bot({ token: '1:T', apiBase: 'https://api.example', site: 'https://site.example', badgesOwner: 42, store,
    log: silentLogger, fetchImpl: fake as typeof fetch });
  const balance = vi.spyOn(bot.shop.blitzPrizes, 'balance').mockResolvedValue(5500);
  const send = vi.spyOn(bot.shop.blitzPrizes, 'send').mockResolvedValue(true);
  const hook = (body: object) => bot.handle('POST', '/hook', { 'x-telegram-bot-api-secret-token': bot.hookSecret }, body);
  const open = (id = 42, type = 'private') => hook({ message: { text: '/draw', from: { id }, chat: { id, type } } });
  const participants = async (id = 42, type = 'private', chat = id) => {
    await hook({ message: { text: '/participants', from: { id }, chat: { id: chat, type } } });
    await new Promise(resolve => setImmediate(resolve));
  };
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
  return { bot, store, messages, payments, open, participants, last, click, press, button, balance, send };
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('панель организатора', () => {
  it('/participants доступна организатору в личке. Сначала игроки без подписки, отдельно от участников', async () => {
    const t = await setup(false);
    const raw = vi.fn(async () => Response.json({ list: [
      { tg: 42, tickets: 100 }, { tg: 101, tickets: 7 }, { tg: 102, tickets: 5 }, { tg: 103, tickets: 4 },
    ] }));
    vi.stubGlobal('fetch', raw);
    const check = vi.spyOn(t.bot.shop, 'channelMembership').mockImplementation(async id => id !== 102);
    await t.participants(42, 'group');
    await t.participants(99);
    await t.participants(42, 'private', 77);
    expect(raw).not.toHaveBeenCalled();
    expect(t.messages).toHaveLength(0);
    await t.participants();
    expect(check.mock.calls).toEqual([[101], [102]]);
    expect(t.last().text).toContain('Участников — 1 · билетов — 7');
    expect(t.last().text).toContain('1. 🔔 Без подписки · 🎟 5\nID 102');
    expect(t.last().text).toContain('2. ✅ Участвует · 🎟 7\nID 101');
    expect(t.last().text).not.toMatch(/ID 42|ID 103/);
    expect(t.last().reply_markup!.inline_keyboard[0][0]).toMatchObject({ url: 'https://t.me/test_user?profile' });
    expect(t.messages.every(m => m.protect_content && m.chat_id === 42)).toBe(true);
    expect(await t.bot.shop.drawRecord()).toBeNull();
    const preview = await t.bot.shop.premiereAdmin({ action: 'preview' }, Date.now());
    expect(preview.body).toMatchObject({ count: 1, tickets: 7 });
    expect(preview.body).not.toHaveProperty('list');
    expect(preview.body).not.toHaveProperty('unsubscribed');
    check.mockResolvedValue(true);
    await t.participants();
    expect(t.last().text).toContain('Участников — 2 · билетов — 12');
    expect(t.last().text).toContain('без подписки — 0');
    expect(t.payments).toEqual([]);
  });

  it('после фиксации открывает сохранённый состав, даже если подписки изменились', async () => {
    const t = await setup();
    const check = vi.spyOn(t.bot.shop, 'channelMembership').mockResolvedValue(false);
    vi.spyOn(t.bot.shop, 'drawProfile').mockRejectedValue(new Error('unavailable'));
    await t.open();
    await t.click('Список участников');
    expect(check).not.toHaveBeenCalled();
    expect(t.last().text).toContain('Зафиксированный список');
    expect(t.last().text).toContain('ID 103');
    expect(t.last().reply_markup!.inline_keyboard[0][0]).toMatchObject({ url: 'tg://user?id=101' });
    expect(await t.bot.shop.drawRecord()).toEqual(record);
  });

  it('отказ Telegram для одной ссылки не скрывает остальные профили и не ломает навигацию', async () => {
    const t = await setup(false, true);
    const list = Array.from({ length: 7 }, (_, i) => ({ tg: 101 + i, tickets: 5 }));
    vi.stubGlobal('fetch', async () => Response.json({ list }));
    vi.spyOn(t.bot.shop, 'drawProfile').mockImplementation(async id =>
      ({ name: 'Игрок', username: id === 101 ? undefined : 'player' + id }));
    await t.participants();
    expect(t.messages.some(m => m.text.includes('ID 101') && m.text.includes('не разрешил'))).toBe(true);
    expect(t.last().reply_markup!.inline_keyboard[0][0]).toMatchObject({ url: 'https://t.me/player102?profile' });
    expect(t.last().text).not.toContain('ID 107');
    await t.click('Далее');
    expect(t.last().text).toContain('ID 107');
    await t.click('Назад');
    expect(t.last().text).toContain('ID 101');
    expect(t.messages.every(m => m.protect_content)).toBe(true);
  });

  it('при неизвестной подписке не выдаёт неполный список и не помечает игрока как отписавшегося', async () => {
    const t = await setup(false);
    vi.stubGlobal('fetch', async () => Response.json({ list: record.list }));
    vi.spyOn(t.bot.shop, 'channelMembership').mockResolvedValue(null);
    await t.participants();
    await vi.waitFor(() => expect(t.last().text).toContain('Не все подписки подтверждены'), { timeout: 3000 });
    expect(t.messages.map(m => m.text).join()).not.toMatch(/ID 101|Без подписки/);
    expect(await t.bot.shop.drawRecord()).toBeNull();
  });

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

  it('вручение вручную — только владелец, по одному месту, без платежей и с итогами после всех отметок', async () => {
    const t = await setup();
    t.balance.mockResolvedValue(0);
    const buttons = () => t.last().reply_markup!.inline_keyboard.flat().map(b => b.text);
    await t.open();
    await t.click('Подарю сам');
    await t.click('Отмена');
    expect(await t.bot.shop.drawRecord()).toEqual(record);
    await t.click('Подарю сам');
    await t.press(t.button('Включить'), 13);
    expect(await t.bot.shop.drawRecord()).toEqual(record);
    await t.click('Включить');
    expect(await t.bot.shop.drawRecord()).toMatchObject({ sender: 'manual' });
    expect(t.last().text).toContain('вручено 0 из 3');
    expect(buttons().join()).not.toMatch(/Отправитель|Итоги/);
    const balance = vi.spyOn(t.bot.shop, 'drawBalance');
    for (const [i, place] of [2, 1, 3].entries()) {
      await t.click('Место ' + place);
      expect(t.last().text).toContain('ID ' + record.winners[place - 1]);
      expect(t.last().text).toContain(place === 1 ? '12 мес.' : '6 мес.');
      expect(t.last().protect_content).toBe(true);
      expect(t.last().reply_markup!.inline_keyboard[0][0]).toEqual({ text: 'Открыть профиль', url: 'https://t.me/test_user?profile' });
      await t.click('Отметить');
      await t.click('Назад');
      await t.click('Отметить');
      const key = t.button('Да, я вручил');
      await t.press(key, 13);
      expect(Object.keys((await t.bot.shop.drawRecord())!.gifted ?? {})).toHaveLength(i);
      await Promise.all([t.press(key), t.press(key)]);
      await new Promise(resolve => setImmediate(resolve));
      await t.open();
      expect(t.last().text).toContain(`вручено ${i + 1} из 3`);
      expect(buttons().join()).not.toContain('Место ' + place);
      expect(buttons().join().includes('Итоги')).toBe(i === 2);
    }
    await t.click('Итоги');
    const post = t.messages.find(m => !m.protect_content)!;
    expect(post.text).toContain('Все подписки');
    expect(post.text).not.toMatch(/@test_user|ID |101/);
    expect(balance).not.toHaveBeenCalled();
    expect(t.payments).toEqual([]);
    expect(t.send).not.toHaveBeenCalled();
  });

  it('без username использует ID. После истечения кнопок можно вернуться к тому же месту без новой выдачи', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now());
    const t = await setup();
    vi.spyOn(t.bot.shop, 'drawProfile').mockResolvedValue({ name: 'Игрок', username: undefined });
    await t.open();
    await t.click('Подарю сам');
    await t.click('Включить');
    await t.click('Место 3');
    expect(t.last().reply_markup!.inline_keyboard[0][0]).toMatchObject({ url: 'tg://user?id=103' });
    expect(t.last().text).toContain('без повторной оплаты');
    const old = t.button('Отметить');
    clock.mockReturnValue(Date.now() + 301000);
    await t.press(old);
    expect((await t.bot.shop.drawRecord())?.gifted).toBeUndefined();
    await t.open();
    await t.click('Место 3');
    await t.click('Отметить');
    await t.click('Да, я вручил');
    expect((await t.bot.shop.drawRecord())?.gifted).toEqual({ 103: Date.now() });
    expect(t.payments).toEqual([]);
    expect(t.send).not.toHaveBeenCalled();
  });

  it('если Telegram отклонил ссылку по ID, остаются карточка и подтверждение', async () => {
    const t = await setup(true, true);
    await t.open();
    await t.click('Подарю сам');
    await t.click('Включить');
    await t.click('Место 1');
    expect(t.last().text).toContain('ID 101');
    expect(t.last().text).toContain('Если профиль недоступен');
    expect(t.button('Отметить').data).toMatch(/^draw:/);
    expect(JSON.stringify(t.last().reply_markup)).not.toContain('tg://');
  });

  it('ручной режим блокирует обоих ботов и старую выдачу из Actions, отвергает чужой ID и устаревшие отметки', async () => {
    const t = await setup();
    const shop = t.bot.shop;
    const mark = { slot: 1, tg: 102 };
    const before = drawVersion(record);
    expect((await shop.manualDraw(before, mark)).status).toBe(409);
    expect((await shop.manualDraw(before)).status).toBe(200);
    for (const sender of [undefined, 'blitz', 'massovka']) {
      expect(await shop.premiereAdmin({ action: 'gift', sender }, Date.now())).toMatchObject({ status: 409, body: { error: 'sender_locked' } });
    }
    const version = drawVersion((await shop.drawRecord())!);
    expect((await shop.manualDraw(version, { ...mark, tg: 101 })).status).toBe(409);
    expect((await shop.manualDraw(before, mark)).status).toBe(409);
    const results = await Promise.all([shop.manualDraw(version, mark), shop.manualDraw(version, mark)]);
    expect(results.map(x => x.status).sort()).toEqual([200, 409]);
    expect((await shop.manualDraw(drawVersion((await shop.drawRecord())!), mark)).status).toBe(409);
    expect(t.send).not.toHaveBeenCalled();
    expect(t.payments).toEqual([]);
  });

  it('нельзя включить ручную выдачу до жеребьёвки, при спорном списке или после начала автоматической выдачи', async () => {
    for (const fields of [
      { winners: undefined }, { winners: [] }, { winners: [42] }, { gifted: { 101: 1 } },
      { pending: { 101: { at: 1, slot: 0, stars: 2500 } } }, { sender: 'blitz' as const },
    ]) {
      const t = await setup(false);
      const old = { ...record, ...fields };
      await t.store.premiereDrawSave(PREMIERE.draw, old, null);
      expect((await t.bot.shop.manualDraw(drawVersion(old))).status).toBe(409);
      expect(await t.bot.shop.drawRecord()).toEqual(old);
    }
  });

  it('ручной режим и начатая одновременно автоотправка не могут обе записать результат', async () => {
    const t = await setup();
    const shop = t.bot.shop;
    const [manual, automatic] = await Promise.all([
      shop.manualDraw(drawVersion(record)),
      shop.premiereAdmin({ action: 'gift', sender: 'blitz', slot: 0, expected: drawVersion(record) }, Date.now()),
    ]);
    expect([manual.status, automatic.status].sort()).toEqual([200, 409]);
    expect(t.send).toHaveBeenCalledTimes(manual.status === 200 ? 0 : 1);
    expect((await shop.drawRecord())?.sender).toBe(manual.status === 200 ? 'manual' : 'blitz');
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
