import { describe, expect, it, vi, onTestFinished } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { HryBot, botFromEnv, botLang, cardNick } from '../src/bot';
import { Rooms } from '../src/room';
import type { CardState } from '../src/room';
import { Subs } from '../src/subs';
import { BOT_TEXT } from '../src/bot-text';
import { makeServer } from '../src/server';

const TOKEN = '123456:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

/** Telegram понарошку: запоминает вызовы, на get* отвечает пустым профилем. */
function fakeTg() {
  const calls: { method: string; body: Record<string, unknown> }[] = [];
  const f = (async (url: string, init: { body: string }) => {
    const method = String(url).split('/').pop()!;
    const body = JSON.parse(init.body) as Record<string, unknown>;
    calls.push({ method, body });
    const result = method === 'getMe' ? { username: 'DunestyBot' } : method.startsWith('getMy') ? { name: '', description: '', short_description: '' } : true;
    return new Response(JSON.stringify({ ok: true, result }), { headers: { 'Content-Type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { calls, f };
}

const msg = (text: string, o: { lang?: string; type?: string; chat?: number } = {}) => ({
  update_id: 1,
  message: { message_id: 1, chat: { id: o.chat ?? 42, type: o.type ?? 'private' }, from: { id: 42, language_code: o.lang ?? 'ru' }, text },
});

describe('бот Хрюны', () => {
  it('тексты влезают в лимиты Telegram', () => {
    for (const t of Object.values(BOT_TEXT)) {
      expect(t.name.length).toBeLessThanOrEqual(64);
      expect(t.short.length).toBeLessThanOrEqual(120);
      expect(t.description.length).toBeLessThanOrEqual(512);
      for (const c of t.commands) expect(c.description.length).toBeLessThanOrEqual(256);
      for (const s of [t.start, t.help, t.friends, t.invite]) {
        expect(s.length).toBeLessThanOrEqual(4096);
        // HTML-разметка — только <b>: иначе Telegram откажет в отправке
        expect(s.replace(/<\/?b>/g, '')).not.toMatch(/[<>]/);
      }
    }
  });

  it('язык: русский для ru/uk/be/kk, иначе английский', () => {
    expect(botLang('ru')).toBe('ru');
    expect(botLang('uk')).toBe('ru');
    expect(botLang('en-US')).toBe('en');
    expect(botLang(undefined)).toBe('en');
  });

  it('setup: вебхук с секретом и профиль на двух языках', async () => {
    const tg = fakeTg();
    const bot = new HryBot({ token: TOKEN, site: 'https://dunesty.example', fetch: tg.f, log: () => undefined });
    await bot.setup();
    expect(bot.username).toBe('DunestyBot');
    const hook = tg.calls.find((c) => c.method === 'setWebhook')!;
    expect(hook.body.url).toBe('https://dunesty.example/tg/hook');
    expect(hook.body.secret_token).toBe(bot.hookSecret);
    expect(bot.hookSecret).not.toContain(TOKEN.split(':')[1]);
    const names = tg.calls.filter((c) => c.method === 'setMyName').map((c) => [c.body.language_code, c.body.name]);
    expect(names).toEqual([
      [undefined, 'Dunesty'],
      ['ru', 'Хрюна'],
    ]);
    expect(tg.calls.some((c) => c.method === 'setChatMenuButton')).toBe(true);
  });

  it('/start: кнопки «Играть» и «С друзьями»; /start r_КОД — приглашение в комнату', async () => {
    const tg = fakeTg();
    const bot = new HryBot({ token: TOKEN, site: 'https://dunesty.example', fetch: tg.f });
    await bot.onUpdate(msg('/start'));
    let sent = tg.calls.at(-1)!;
    expect(sent.method).toBe('sendMessage');
    expect(sent.body.text).toBe(BOT_TEXT.ru.start);
    const rows = (sent.body.reply_markup as { inline_keyboard: { web_app: { url: string } }[][] }).inline_keyboard;
    expect(rows[0][0].web_app.url).toBe('https://dunesty.example/?src=tg');
    expect(rows[0][1].web_app.url).toBe('https://dunesty.example/?src=tg&friends=1');

    await bot.onUpdate(msg('/start r_abcd', { lang: 'en' }));
    sent = tg.calls.at(-1)!;
    expect(sent.body.text).toBe(BOT_TEXT.en.invite);
    expect(JSON.stringify(sent.body.reply_markup)).toContain('r=ABCD');

    // кривой код — обычное приветствие, в адрес не попадает
    await bot.onUpdate(msg('/start r_<b>x'));
    expect(JSON.stringify(tg.calls.at(-1)!.body.reply_markup)).not.toContain('<b>');
  });

  it('в группе — ссылки на бота вместо web_app; чужой бот в команде — молчим', async () => {
    const tg = fakeTg();
    const bot = new HryBot({ token: TOKEN, site: 'https://dunesty.example', fetch: tg.f, log: () => undefined });
    await bot.setup();
    const n = tg.calls.length;
    await bot.onUpdate(msg('/friends@OtherBot', { type: 'group', chat: -100 }));
    expect(tg.calls.length).toBe(n);
    await bot.onUpdate(msg('/friends@DunestyBot', { type: 'group', chat: -100 }));
    const kb = JSON.stringify(tg.calls.at(-1)!.body.reply_markup);
    expect(kb).not.toContain('web_app');
    expect(kb).toContain('https://t.me/DunestyBot?start=play');
  });

  it('не больше 5 ответов в чат за 10 секунд', async () => {
    const tg = fakeTg();
    let t = 0;
    const bot = new HryBot({ token: TOKEN, site: 'https://dunesty.example', fetch: tg.f, now: () => t });
    for (let i = 0; i < 20; i++) await bot.onUpdate(msg('/help'));
    expect(tg.calls.length).toBe(5);
    t = 11_000;
    await bot.onUpdate(msg('/help'));
    expect(tg.calls.length).toBe(6);
  });

  it('вебхук: без подписи — 404, с подписью — 200 и ответ', async () => {
    const tg = fakeTg();
    const bot = new HryBot({ token: TOKEN, site: 'https://dunesty.example', fetch: tg.f });
    const srv = makeServer({ tick: false, bot });
    await new Promise<void>((r) => srv.http.listen(0, '127.0.0.1', () => r()));
    const base = `http://127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
    try {
      const body = JSON.stringify(msg('/help'));
      const bad = await fetch(`${base}/tg/hook`, { method: 'POST', body, headers: { 'X-Telegram-Bot-Api-Secret-Token': 'nope' } });
      expect(bad.status).toBe(404);
      const ok = await fetch(`${base}/tg/hook`, { method: 'POST', body, headers: { 'X-Telegram-Bot-Api-Secret-Token': bot.hookSecret } });
      expect(ok.status).toBe(200);
      await new Promise((r) => setTimeout(r, 50));
      expect(tg.calls.at(-1)!.body.text).toBe(BOT_TEXT.ru.help);
      const add = vi.spyOn(bot.subs, 'add').mockImplementationOnce(() => { throw Error('disk full'); });
      const remind = () => fetch(`${base}/tg/hook`, { method: 'POST', body: JSON.stringify(msg('/remind')), headers: { 'X-Telegram-Bot-Api-Secret-Token': bot.hookSecret } });
      expect((await remind()).status).toBe(503);
      expect(bot.subs.has(42)).toBe(false);
      expect((await remind()).status).toBe(200);
      expect(bot.subs.has(42)).toBe(true);
      add.mockRestore();
    } finally {
      await srv.close();
    }
  });

  it('нет ключа или он кривой — бота нет', () => {
    expect(botFromEnv({})).toBeNull();
    expect(botFromEnv({ HRYUNA_BOT_TOKEN: 'abc' })).toBeNull();
    expect(botFromEnv({ HRYUNA_BOT_TOKEN: TOKEN })).not.toBeNull();
  });
});

describe('бот Хрюны: inline', () => {
  it('карточки: «Собрать комнату» со своей меткой каждый раз, код — карточка комнаты, кнопки — ссылки startapp', async () => {
    const tg = fakeTg();
    const bot = new HryBot({ token: TOKEN, site: 'https://dunesty.example', fetch: tg.f, log: () => undefined });
    await bot.setup();
    expect(tg.calls.find((c) => c.method === 'setWebhook')!.body.allowed_updates).toContain('inline_query');
    const ask = async (query: string) => {
      await bot.onUpdate({ update_id: 2, inline_query: { id: 'q1', query, from: { id: 1, language_code: 'ru' } } });
      const c = tg.calls.at(-1)!;
      expect(c.method).toBe('answerInlineQuery');
      return c.body as { results: { id: string; reply_markup: { inline_keyboard: { url: string }[][] } }[]; cache_time: number };
    };
    const r1 = await ask('');
    const r2 = await ask('');
    expect(r1.cache_time).toBe(0);
    expect(r1.results.map((r) => r.id.split('-')[0])).toEqual(['lobby', 'play']);
    expect(r1.results[0].id).not.toBe(r2.results[0].id);
    const url = r1.results[0].reply_markup.inline_keyboard[0][0].url;
    expect(url).toMatch(/^https:\/\/t\.me\/DunestyBot\?startapp=g_[A-Za-z0-9]{12}$/);
    const r3 = await ask('abcd');
    expect(r3.results[0].id).toBe('room-ABCD');
    expect(r3.results[0].reply_markup.inline_keyboard[0][0].url).toBe('https://t.me/DunestyBot?startapp=r_ABCD');
    // /start g_МЕТКА (карточка открыта без главного Mini App) — кнопка в общую комнату
    await bot.onUpdate(msg('/start g_abcDEF123456'));
    expect(JSON.stringify(tg.calls.at(-1)!.body.reply_markup)).toContain('g=abcDEF123456');
  });
});

describe('бот Хрюны: живая карточка и напоминания', () => {
  it('имя в карточке — без ссылок, @ и разметки', () => {
    expect(cardNick('<b>Вася</b>')).toBe('bВасяb');
    expect(cardNick('@spam t.me/x')).toBe('spam t.mex');
    expect(cardNick('<>&')).toBe('?');
  });

  it('карточку отправили — бот правит её по комнате: состав, бой, итог; без отправки — молчит', async () => {
    const tg = fakeTg();
    const bot = new HryBot({ token: TOKEN, site: 'https://dunesty.example', fetch: tg.f, log: () => undefined, cardDelay: 5 });
    bot.username = 'DunestyBot';
    const wait = () => new Promise((r) => setTimeout(r, 30));
    // не отправленная карточка: ничего не правим
    bot.roomCard({ tag: 'abcDEF123456', code: 'ABCD', playing: false, nicks: ['Вася'] });
    await wait();
    expect(tg.calls.filter((c) => c.method === 'editMessageText')).toHaveLength(0);
    await bot.onUpdate({ update_id: 3, chosen_inline_result: { result_id: 'lobby-abcDEF123456', inline_message_id: 'IM1', from: { id: 1, language_code: 'ru' } } });
    // два входа подряд — одна правка
    bot.roomCard({ tag: 'abcDEF123456', code: 'ABCD', playing: false, nicks: ['Вася'] });
    bot.roomCard({ tag: 'abcDEF123456', code: 'ABCD', playing: false, nicks: ['Вася', '@Петя'] });
    await wait();
    let edits = tg.calls.filter((c) => c.method === 'editMessageText');
    expect(edits).toHaveLength(1);
    expect(edits[0].body.inline_message_id).toBe('IM1');
    expect(edits[0].body.text).toContain('(2/4): Вася, Петя');
    expect(JSON.stringify(edits[0].body.reply_markup)).toContain('startapp=g_abcDEF123456');
    bot.roomCard({ tag: 'abcDEF123456', code: 'ABCD', playing: true, nicks: ['Вася', 'Петя'] });
    await wait();
    bot.roomCard({ tag: 'abcDEF123456', code: 'ABCD', playing: false, nicks: ['Вася'], winner: { nick: 'Петя', clan: 0, bot: false } });
    await wait();
    // то же состояние ещё раз — без правки
    bot.roomCard({ tag: 'abcDEF123456', code: 'ABCD', playing: false, nicks: ['Вася'], winner: { nick: 'Петя', clan: 0, bot: false } });
    await wait();
    edits = tg.calls.filter((c) => c.method === 'editMessageText');
    expect(edits).toHaveLength(3);
    expect(edits[1].body.text).toContain('идёт бой');
    expect(edits[1].body.text).toContain('Вася, Петя, боты');
    expect(edits[2].body.text).toContain('победил Петя');
    expect(bot.cardText({ tag: 'x', code: 'ABCD', playing: false, nicks: [], winner: { nick: 'b', clan: 1, bot: true } }, 'en')).toMatch(/\(bot\) won/);
    expect(bot.cardText({ tag: 'x', code: 'ABCD', playing: false, nicks: [], winner: null }, 'ru')).toContain('вничью');
  });

  it('комната с меткой сообщает о себе: вход, старт, итог', () => {
    const rooms = new Rooms(12);
    const seen: CardState[] = [];
    rooms.onCard = (c) => seen.push(c);
    const r = rooms.create()!;
    r.tag = 'abcDEF123456';
    const conn = { send: () => undefined, close: () => undefined };
    r.join(conn, 'Вася', 0);
    expect(seen.at(-1)).toMatchObject({ tag: 'abcDEF123456', playing: false, nicks: ['Вася'] });
    expect(r.start(conn)).toBeNull();
    expect(seen.at(-1)!.playing).toBe(true);
    // без метки — тишина
    const n = seen.length;
    rooms.create()!.join(conn, 'Петя', 1);
    expect(seen.length).toBe(n);
  });

  it('напоминание: кнопка и /remind подписывают, /stop отписывает; раз в день в окне, заблокировал — отписан', async () => {
    let now = Date.parse('2026-12-02T10:00:00Z');
    const calls: { method: string; body: Record<string, unknown> }[] = [];
    let blocked = false;
    const f = (async (url: string, init: { body: string }) => {
      const method = String(url).split('/').pop()!;
      const body = JSON.parse(init.body) as Record<string, unknown>;
      calls.push({ method, body });
      if (method === 'sendMessage' && blocked && body.chat_id === 7) return new Response(JSON.stringify({ ok: false, description: 'Forbidden: bot was blocked by the user' }));
      return new Response(JSON.stringify({ ok: true, result: true }));
    }) as unknown as typeof fetch;
    const bot = new HryBot({ token: TOKEN, site: 'https://dunesty.example', fetch: f, log: () => undefined, now: () => now, subs: new Subs('') });
    // в /start — кнопка «Напоминать»
    await bot.onUpdate(msg('/start', { chat: 7 }));
    expect(JSON.stringify(calls.at(-1)!.body.reply_markup)).toContain('"callback_data":"remind"');
    await bot.onUpdate({ update_id: 5, callback_query: { id: 'cb', from: { id: 7, language_code: 'ru' }, data: 'remind', message: { message_id: 1, chat: { id: 7, type: 'private' } } } });
    expect(calls.at(-1)!.method).toBe('answerCallbackQuery');
    expect(bot.subs.has(7)).toBe(true);
    await bot.onUpdate(msg('/remind', { chat: 8, lang: 'en' }));
    expect(bot.subs.size).toBe(2);
    // подписан — кнопки в /start уже нет
    await bot.onUpdate(msg('/start', { chat: 7 }));
    expect(JSON.stringify(calls.at(-1)!.body.reply_markup)).not.toContain('callback_data');
    // в группе /remind не работает
    await bot.onUpdate(msg('/remind', { chat: -5, type: 'group' }));
    expect(bot.subs.has(-5)).toBe(false);
    // до 18:00 МСК — рано; подписались сегодня — сегодня не напоминаем
    expect(await bot.remindTick()).toBe(0);
    now = Date.parse('2026-12-02T15:10:00Z');
    expect(await bot.remindTick()).toBe(0);
    now = Date.parse('2026-12-03T15:10:00Z');
    expect(await bot.remindTick()).toBe(2);
    const sent = calls.filter((c) => c.method === 'sendMessage').slice(-2);
    expect(String(sent[0].body.text)).toMatch(/задание дня/);
    expect(String(sent[1].body.text)).toMatch(/daily task/);
    expect(await bot.remindTick()).toBe(0);
    // назавтра 7 заблокировал бота — отписан; 8 отписался сам
    blocked = true;
    await bot.onUpdate(msg('/stop', { chat: 8 }));
    now = Date.parse('2026-12-04T16:00:00Z');
    expect(await bot.remindTick()).toBe(0);
    expect(bot.subs.size).toBe(0);
  });
});

describe('подписки на напоминания', () => {
  it('файл в папке службы: пишется и читается другим экземпляром; мусор отброшен', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hry-subs-'));
    const a = new Subs(dir);
    a.add(1, 'ru', '2026-12-02');
    a.add(2, 'en', '2026-12-02');
    const b = new Subs(dir);
    expect(b.size).toBe(2);
    expect(b.due('2026-12-03').map(([id]) => id)).toEqual([1, 2]);
    writeFileSync(join(dir, 'reminders.json'), JSON.stringify({ 3: { lang: 'xx', last: '' }, x: { lang: 'ru', last: '' }, 4: { lang: 'ru', last: '2026' } }));
    b.load();
    expect(b.due('2026-12-03').map(([id]) => id)).toEqual([4]);
  });
});

it('рассылка: оба цвета резервируют один раз, отписка не теряет чужую отправку', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hry-delivery-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const a = new Subs(dir);
  const b = new Subs(dir);
  for (const id of [1, 2, 3]) a.add(id, 'ru', '2026-12-12');
  const today = '2026-12-13';
  expect(b.due(today)).toHaveLength(3);
  expect(a.mark(1, today)).toBe(true);
  expect(b.mark(1, today)).toBe(false);
  b.remove(2);
  expect(a.mark(2, today)).toBe(false);
  a.flush();
  expect(new Subs(dir).due(today).map(([id]) => id)).toEqual([3]);
  expect(b.mark(1, '2026-12-14')).toBe(true);
});
