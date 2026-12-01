import { describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { HryBot, botFromEnv, botLang } from '../src/bot';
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
