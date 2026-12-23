import { vi, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BADGES, STICKERS, STICKER_ART, packOrder } from '@kto/blitz-core';
import { BlitzBot, botLang, esc } from '../src/bot';
import { BOT_TEXT, fmtMs } from '../src/bot-text';
import { Store } from '../src/store';

const TOKEN = '123456:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

/** Telegram понарошку: запоминает вызовы. */
function fakeTg(opts: { noSet?: boolean; pack?: string[]; error?: (method: string, name: string) => string | undefined } = {}) {
  const calls: { method: string; body: Record<string, unknown> | FormData }[] = [];
  const f = (async (url: string, init: { body: string | FormData }) => {
    const method = String(url).split('/').pop()!;
    const body = typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : init.body;
    calls.push({ method, body });
    const name = String(body instanceof FormData ? body.get('name') : body.name);
    const error = opts.error?.(method, name) ?? (method === 'getStickerSet' && opts.noSet ? 'STICKERSET_INVALID' : undefined);
    if (error) return new Response(JSON.stringify({ ok: false, description: error }));
    const result =
      method === 'getMe'
        ? { username: 'BlitzClubBot' }
        : method === 'savePreparedInlineMessage'
          ? { id: 'P1' }
          : method.startsWith('getMy')
            ? { name: '', description: '', short_description: '' }
            : method === 'getStickerSet' && opts.pack && String((body as Record<string, unknown>).name).startsWith('bc')
              ? { name, stickers: opts.pack.map((emoji, i) => ({ file_id: `old${i}`, emoji })) }
              : method === 'getStickerSet'
              ? { name, stickers: BADGES.map((b, i) => ({ file_id: `f${i}`, emoji: b.emoji, custom_emoji_id: `ce${i}` })) }
              : true;
    return new Response(JSON.stringify({ ok: true, result }));
  }) as unknown as typeof fetch;
  return { calls, f };
}

const msg = (text: string, o: { lang?: string; chat?: number; type?: string } = {}) => ({
  update_id: 1,
  message: { message_id: 1, chat: { id: o.chat ?? 42, type: o.type ?? 'private' }, from: { id: 42, language_code: o.lang ?? 'ru', first_name: 'Аня' }, text },
});

describe('бот Блиц-клуба', () => {
  it('тексты влезают в лимиты Telegram, разметка — только <b>', () => {
    for (const t of Object.values(BOT_TEXT)) {
      expect(t.name.length).toBeLessThanOrEqual(64);
      expect(t.short.length).toBeLessThanOrEqual(120);
      expect(t.description.length).toBeLessThanOrEqual(512);
      for (const c of t.commands) expect(c.description.length).toBeLessThanOrEqual(256);
      for (const s of [t.start, t.help, t.invite('ABCD'), t.challenge('Аня', '12 с'), t.remind(5), t.challengeDone('A', '1', '2', true)]) {
        expect(s.length).toBeLessThanOrEqual(4096);
        expect(s.replace(/<\/?b>/g, '')).not.toMatch(/[<>]/);
      }
    }
  });

  it('язык, время, экранирование имён', () => {
    expect(botLang('ru')).toBe('ru');
    expect(botLang('uk')).toBe('ru');
    expect(botLang('en-US')).toBe('en');
    expect(fmtMs(12_400, 'ru')).toBe('12.4 с');
    expect(fmtMs(65_000, 'en')).toBe('1:05');
    expect(esc('<b>x</b>&')).toBe('&lt;b&gt;x&lt;/b&gt;&amp;');
  });

  it('setup: вебхук с секретом из ключа, профиль, статусы из готового набора', async () => {
    const tg = fakeTg();
    const bot = new BlitzBot({ token: TOKEN, site: 'https://blitz.example', store: new Store(null), fetch: tg.f, log: () => undefined });
    await bot.setup();
    const hook = tg.calls.find((c) => c.method === 'setWebhook')!.body as Record<string, unknown>;
    expect(hook.url).toBe('https://blitz.example/tg/hook');
    expect(hook.secret_token).toBe(bot.hookSecret);
    expect(hook.allowed_updates).toContain('pre_checkout_query');
    expect(bot.hookSecret).not.toContain(TOKEN.split(':')[1]);
    expect(bot.verify(bot.hookSecret)).toBe(true);
    expect(bot.verify('nope')).toBe(false);
    expect(bot.emoji.rank_p).toBe('ce0');
    expect(Object.keys(bot.emoji)).toHaveLength(BADGES.length);
  });

  it('/start: кнопка игры; r_КОД — стол; c_КОД — вызов; игрок разрешил писать', async () => {
    const tg = fakeTg();
    const store = new Store(null);
    store.touch('42', 'Аня', 'ru', 0);
    store.addChallenge({ code: 'Ab12Cd', owner: '1', nick: '<Боря>', ids: [], times: [], ms: 31_000, wrongs: 0, at: Date.now(), tries: {} });
    const bot = new BlitzBot({ token: TOKEN, site: 'https://blitz.example', store, fetch: tg.f });
    await bot.onUpdate(msg('/start'));
    let sent = tg.calls.at(-1)!.body as Record<string, unknown>;
    expect(sent.text).toBe(BOT_TEXT.ru.start);
    expect(store.player('42')!.chat).toBe(true);
    await bot.onUpdate(msg('/start r_QWER'));
    sent = tg.calls.at(-1)!.body as Record<string, unknown>;
    const rows = (sent.reply_markup as { inline_keyboard: { web_app: { url: string } }[][] }).inline_keyboard;
    expect(rows[0][0].web_app.url).toBe('https://blitz.example/?src=tg&start=r_QWER');
    await bot.onUpdate(msg('/start c_Ab12Cd'));
    sent = tg.calls.at(-1)!.body as Record<string, unknown>;
    expect(sent.text).toContain('&lt;Боря&gt;');
    expect(sent.text).toContain('31.0 с');
  });

  it('в группе — ссылка t.me вместо web_app; чужая команда другому боту — молчим', async () => {
    const tg = fakeTg();
    const bot = new BlitzBot({ token: TOKEN, site: 'https://blitz.example', store: new Store(null), fetch: tg.f });
    await bot.setup();
    const n = tg.calls.length;
    await bot.onUpdate(msg('/play@OtherBot', { type: 'group', chat: -5 }));
    expect(tg.calls.length).toBe(n);
    await bot.onUpdate(msg('/play', { type: 'group', chat: -5 }));
    const rows = ((tg.calls.at(-1)!.body as Record<string, unknown>).reply_markup as { inline_keyboard: { url: string }[][] }).inline_keyboard;
    expect(rows[0][0].url).toMatch(/^https:\/\/t\.me\/BlitzClubBot\?startapp=i_[a-f0-9]{24}$/);
  });

  it('не больше 5 ответов в чат за 10 секунд', async () => {
    const tg = fakeTg();
    const bot = new BlitzBot({ token: TOKEN, site: 'https://blitz.example', store: new Store(null), fetch: tg.f, now: () => 1000 });
    for (let i = 0; i < 9; i++) await bot.onUpdate(msg('/help'));
    expect(tg.calls.filter((c) => c.method === 'sendMessage')).toHaveLength(5);
  });

  it('inline: карточка вызова со ссылкой на игру', async () => {
    const tg = fakeTg();
    const store = new Store(null);
    store.addChallenge({ code: 'Ab12Cd', owner: '1', nick: 'Боря', ids: [], times: [], ms: 31_000, wrongs: 0, at: Date.now(), tries: {} });
    const bot = new BlitzBot({ token: TOKEN, site: 'https://blitz.example', store, fetch: tg.f });
    await bot.setup();
    await bot.onUpdate({ inline_query: { id: 'q', query: 'c_Ab12Cd', from: { id: 42, language_code: 'ru' } } });
    const res = (tg.calls.at(-1)!.body as { results: { id: string; reply_markup: { inline_keyboard: { url: string }[][] } }[] }).results;
    expect(res[0].id).toBe('c_Ab12Cd');
    expect(res[0].reply_markup.inline_keyboard[0][0].url).toBe('https://t.me/BlitzClubBot?startapp=c_Ab12Cd');
  });

  it('«Позвать» из игры: готовая карточка стола для shareMessage — одна, с кнопкой «Сесть за стол»', async () => {
    const tg = fakeTg();
    const bot = new BlitzBot({
      token: TOKEN,
      site: 'https://blitz.example',
      store: new Store(null),
      fetch: tg.f,
    });
    await bot.setup();
    expect(await bot.prepare('42', 'r_ABCD', 'ru')).toBe('P1');
    const body = tg.calls.at(-1)!.body as {
      user_id: number;
      result: {
        id: string;
        reply_markup: { inline_keyboard: { text: string; url: string }[][] };
      };
    };
    expect(body.user_id).toBe(42);
    expect(body.result.id).toBe('r_ABCD');
    expect(body.result.reply_markup.inline_keyboard[0][0]).toEqual({
      text: BOT_TEXT.ru.join,
      url: 'https://t.me/BlitzClubBot?startapp=r_ABCD',
    });
    // вызова нет — карточки нет, игра делится запасным путём
    expect(await bot.prepare('42', 'c_Zz99Zz', 'ru')).toBeNull();
  });

  it('картинка результата: подпись из учёта (вызов, ответ, задачник), фото по ссылке сайта, чужое — null', async () => {
    const tg = fakeTg();
    const store = new Store(null);
    const t0 = Date.UTC(2026, 11, 7, 12);
    const bot = new BlitzBot({ token: TOKEN, site: 'https://blitz.example', store, fetch: tg.f, now: () => t0 });
    await bot.setup();
    store.touch('1', 'Аня', 'ru', t0);
    const b = store.touch('2', '<Боря>', 'ru', t0);
    store.addChallenge({ code: 'AbC123', owner: '1', nick: 'Аня', ids: [], times: [], ms: 40_000, wrongs: 0, at: t0, tries: { '2': 31_200 } });
    type Res = { result: { type: string; photo_url: string; caption: string; parse_mode: string; reply_markup: { inline_keyboard: { text: string; url: string }[][] } } };
    expect(await bot.preparePhoto('1', 'c_AbC123', 'ru', 'abcdefghijklmnop')).toBe('P1');
    let r = (tg.calls.at(-1)!.body as Res).result;
    expect(r).toMatchObject({ type: 'photo', photo_url: 'https://blitz.example/card/abcdefghijklmnop.jpg', parse_mode: 'HTML' });
    expect(r.caption).toBe(BOT_TEXT.ru.challenge('Аня', fmtMs(40_000, 'ru')));
    expect(r.reply_markup.inline_keyboard[0][0].url).toBe('https://t.me/BlitzClubBot?startapp=c_AbC123');
    await bot.preparePhoto('2', 'c_AbC123', 'ru', 'abcdefghijklmnop');
    r = (tg.calls.at(-1)!.body as Res).result;
    expect(r.caption).toBe(BOT_TEXT.ru.challengeCard('&lt;Боря&gt;', fmtMs(31_200, 'ru'), 'Аня', fmtMs(40_000, 'ru')));
    // задачник: не пройден — null; пройден — место из таблицы, кнопка «Решить задачник»
    expect(await bot.preparePhoto('2', 'd', 'ru', 'abcdefghijklmnop')).toBeNull();
    const day = Math.floor((t0 + 3 * 3600_000) / 86_400_000);
    b.daily = { day, ms: 50_000, wrongs: 1 };
    store.addDaily(day, '1', { ms: 30_000, wrongs: 0, nick: 'Аня' });
    store.addDaily(day, '2', { ms: 50_000, wrongs: 1, nick: '<Боря>' });
    await bot.preparePhoto('2', 'd', 'ru', 'abcdefghijklmnop');
    r = (tg.calls.at(-1)!.body as Res).result;
    expect(r.caption).toBe(BOT_TEXT.ru.dailyCard('&lt;Боря&gt;', fmtMs(50_000, 'ru'), 2, 2));
    expect(r.reply_markup.inline_keyboard[0][0]).toEqual({ text: BOT_TEXT.ru.solve, url: 'https://t.me/BlitzClubBot?startapp=daily' });
    // чужой вызов, который не принимал
    store.touch('3', 'Вера', 'ru', t0);
    expect(await bot.preparePhoto('3', 'c_AbC123', 'ru', 'abcdefghijklmnop')).toBeNull();
  });

  it('видео партии: ролик и обложка по ссылке сайта, подпись из учёта сервера с экранированным ником, чужое — null', async () => {
    const tg = fakeTg();
    const bot = new BlitzBot({ token: TOKEN, site: 'https://blitz.example', store: new Store(null), fetch: tg.f });
    await bot.setup();
    const meta = { owner: '2', nick: '<Боря>', place: 1, score: '7:5', fastest: 900, lang: 'en' as const };
    expect(await bot.prepareVideo('1', 'abcdefghijklmnop', meta)).toBeNull();
    expect(await bot.prepareVideo('2', 'abcdefghijklmnop', meta)).toBe('P1');
    type Res = { result: Record<string, unknown> & { caption: string; reply_markup: { inline_keyboard: { url: string }[][] } } };
    const r = (tg.calls.at(-1)!.body as Res).result;
    expect(r).toMatchObject({ type: 'video', mime_type: 'video/mp4', video_url: 'https://blitz.example/replay/abcdefghijklmnop.mp4', thumbnail_url: 'https://blitz.example/replay/abcdefghijklmnop.jpg' });
    expect(r.caption).toBe(BOT_TEXT.en.replayCard('&lt;Боря&gt;', 1, '7:5', fmtMs(900, 'en')));
    expect(r.reply_markup.inline_keyboard[0][0].url).toBe('https://t.me/BlitzClubBot?startapp=s_replay');
  });

  it('напоминание о серии — вечером, раз в день, только тем, кто разрешил', async () => {
    const tg = fakeTg();
    const store = new Store(null);
    const evening = Date.UTC(2026, 11, 7, 17);
    const day = Math.floor((evening + 3 * 3600_000) / 86_400_000);
    const a = store.touch('1', 'Аня', 'ru', 0);
    a.chat = true;
    a.streak = { last: day - 1, days: 4, best: 4, spare: 1 };
    const b = store.touch('2', 'Боря', 'ru', 0);
    b.streak = { last: day - 1, days: 4, best: 4, spare: 1 };
    const bot = new BlitzBot({ token: TOKEN, site: 'https://blitz.example', store, fetch: tg.f, now: () => evening });
    expect(await bot.remindTick()).toBe(1);
    expect(await bot.remindTick()).toBe(0);
    const morning = new BlitzBot({ token: TOKEN, site: 'https://blitz.example', store, fetch: tg.f, now: () => Date.UTC(2026, 11, 8, 6) });
    expect(await morning.remindTick()).toBe(0);
  });

  it('стикерпак: создаётся из выданных стикеров, приманка — последней; потом дописывается', async () => {
    const tg = fakeTg({ pack: ['😱', '😴', '♟'] });
    const art = mkdtempSync(join(tmpdir(), 'blitz-art-'));
    for (const s of STICKERS) writeFileSync(join(art, `${s.id}.png`), Buffer.from([137, 80, 78, 71]));
    const store = new Store(null);
    const p = store.touch('42', 'Аня', 'ru', 0);
    p.chat = true;
    p.stickers = ['blunder', 'mate'];
    const bot = new BlitzBot({ token: TOKEN, site: 'https://blitz.example', store, fetch: tg.f, art });
    await bot.setup();
    expect(await bot.syncPack('42')).toBe(2);
    const create = tg.calls.find((c) => c.method === 'createNewStickerSet' && (c.body as FormData).get('name') === 'bc42_by_BlitzClubBot')!.body as FormData;
    const list = JSON.parse(String(create.get('stickers'))) as { emoji_list: string[] }[];
    expect(list.map((s) => s.emoji_list[0])).toEqual(['😱', '😴', '♟']);
    expect(p.packArt).toBe(STICKER_ART);
    expect(p.pack).toEqual(['blunder', 'mate', 'lure']);
    p.stickers.push('bolt');
    expect(await bot.syncPack('42')).toBe(1);
    expect(tg.calls.some((c) => c.method === 'addStickerToSet')).toBe(true);
    expect(tg.calls.some((c) => c.method === 'setStickerPositionInSet')).toBe(true);
    expect(await bot.syncPack('42')).toBe(0);
    // в названии — ссылка на бота
    expect(create.get('title')).toBe('Аня · Блиц-клуб @BlitzClubBot');
  });

  it('после сбоя в середине выдачи продолжает с недостающего стикера', async () => {
    const pack = ['😱', '♟️'];
    let calls = 0;
    const tg = fakeTg({ pack, error: method => {
      if (method !== 'addStickerToSet') return;
      if (++calls === 1) pack.push('😴');
      if (calls === 2) return 'Internal Server Error';
    } });
    const store = new Store(null);
    const bot = new BlitzBot({ token: TOKEN, site: 'https://blitz.example', store, fetch: tg.f, art: join(import.meta.dirname, '../stickers') });
    await bot.setup();
    const p = store.touch('42', 'Аня', 'ru', 0);
    p.stickers = ['blunder', 'mate', 'bolt'];
    p.pack = ['blunder', 'lure'];
    p.packTitle = bot.packTitle(p);
    p.packArt = STICKER_ART;
    await expect(bot.syncPack('42')).rejects.toThrow('Internal Server Error');
    expect(p.pack).toEqual(['blunder', 'mate', 'lure']);
    p.pack = ['blunder', 'lure']; // перезапуск с последнего снимка на диске
    expect(await bot.syncPack('42')).toBe(1);
    expect(tg.calls.filter(c => c.method === 'addStickerToSet').map(c =>
      ((c.body as FormData).get('s') as File).name)).toEqual(['mate.png', 'bolt.png', 'bolt.png']);
    expect(p.pack).toEqual(['blunder', 'mate', 'bolt', 'lure']);
  });

  it('занятое имя после перезапуска — восстанавливает состав из Telegram без повторной выдачи', async () => {
    const tg = fakeTg({ pack: ['😱', '🔥', '🔥', '♟️'], error: (m, n) =>
      m === 'createNewStickerSet' && n.startsWith('bc42_') ? 'SHORT_NAME_OCCUPIED' : undefined });
    const store = new Store(null);
    const bot = new BlitzBot({ token: TOKEN, site: 'https://blitz.example', store, fetch: tg.f, art: join(import.meta.dirname, '../stickers') });
    await bot.setup();
    const p = store.touch('42', 'Аня', 'ru', 0);
    p.stickers = ['blunder', 'streak3', 'streak7', 'blunder'];
    expect(await bot.syncPack('42')).toBe(0);
    expect(p.pack).toEqual(['blunder', 'streak3', 'streak7', 'lure']);
    expect(tg.calls.some(c => c.method === 'addStickerToSet' || c.method === 'deleteStickerFromSet')).toBe(false);
  });

  it('при запуске чистит существующий набор без смены ссылки и сообщений игроку', async () => {
    const tg = fakeTg({ pack: ['😱', '😱', '🔥', '🔥', '🔥', '👑', '😴', '♟️', '♟', '🛸'] });
    const store = new Store(null);
    const p = store.touch('42', 'Аня', 'ru', 0);
    p.chat = true;
    p.stickers = ['blunder', 'mate', 'streak3', 'streak7'];
    p.pack = packOrder(new Set(p.stickers));
    p.packTitle = 'Аня · Блиц-клуб @BlitzClubBot';
    p.packArt = STICKER_ART;
    const bot = new BlitzBot({ token: TOKEN, site: 'https://blitz.example', store, fetch: tg.f, art: join(import.meta.dirname, '../stickers') });
    await bot.setup();
    await vi.waitFor(() => expect(p.packAudited).toBe(true));
    const removed = () => tg.calls.filter(c => c.method === 'deleteStickerFromSet').map(c => (c.body as Record<string, string>).sticker);
    expect(removed()).toEqual(['old1', 'old4', 'old5', 'old8']);
    expect(tg.calls.filter(c => c.method === 'replaceStickerInSet').map(c =>
      ((c.body as FormData).get('s') as File).name)).toEqual(['streak3.png', 'streak7.png']);
    expect(tg.calls.some(c => ['createNewStickerSet', 'sendMessage', 'addStickerToSet'].includes(c.method))).toBe(false);
    expect(bot.packName('42')).toBe('bc42_by_BlitzClubBot');
    expect(bot.stats.pack_duplicates).toBe(4);
    await bot.stickers('42');
    expect(removed()).toHaveLength(4);
  });

  it('после перезапуска SQLite помнит сверку и бот не удаляет тот же дубль повторно', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'blitz-audit-'));
    const tg = fakeTg({ pack: ['😱', '😱', '♟'] });
    const check = async (seed: boolean) => {
      const store = new Store(dir);
      try {
        if (seed) store.atomic(() => {
          const p = store.touch('42', 'Аня', 'ru', 0);
          p.stickers = ['blunder'];
          p.pack = packOrder(new Set(p.stickers));
          p.packTitle = 'Аня · Блиц-клуб @BlitzClubBot';
          p.packArt = STICKER_ART;
        });
        const bot = new BlitzBot({ token: TOKEN, site: 'https://blitz.example', store, fetch: tg.f, art: join(import.meta.dirname, '../stickers') });
        await bot.setup();
        await vi.waitFor(() => expect(bot.stats.pack_audits).toBe(1));
        expect(store.player('42')?.packAudited).toBe(true);
        expect(bot.stats.pack_errors).toBe(0);
        return bot.stats.pack_duplicates;
      } finally { store.close(); }
    };
    try {
      expect(await check(true)).toBe(1);
      expect(await check(false)).toBe(0);
      expect(tg.calls.filter((c) => c.method === 'deleteStickerFromSet')).toHaveLength(1);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('после сбоя очистки снова читает набор и удаляет только оставшийся дубль', async () => {
    const pack = ['😱', '😱', '😱', '♟'];
    let n = 0;
    const tg = fakeTg({ pack, error: method => {
      if (method === 'deleteStickerFromSet' && ++n === 2) return 'Internal Server Error';
    } });
    const store = new Store(null);
    const bot = new BlitzBot({ token: TOKEN, site: 'https://blitz.example', store, fetch: tg.f, art: join(import.meta.dirname, '../stickers') });
    await bot.setup();
    const p = store.touch('42', 'Аня', 'ru', 0);
    p.stickers = ['blunder'];
    p.pack = ['blunder', 'lure'];
    p.packArt = STICKER_ART;
    await expect(bot.syncPack('42')).rejects.toThrow('Internal Server Error');
    expect(p.packAudited).toBeFalsy();
    pack.splice(1, 1);
    expect(await bot.syncPack('42')).toBe(0);
    expect(bot.stats.pack_duplicates).toBe(2);
    expect(p.packAudited).toBe(true);
    pack.splice(1, 1);
    await bot.syncPack('42');
    expect(n).toBe(3);
  });

  it('фоновая проверка не воссоздаёт удалённый игроком набор', async () => {
    const tg = fakeTg({ error: (m, n) => m === 'getStickerSet' && n.startsWith('bc42_') ? 'STICKERSET_INVALID' : undefined });
    const store = new Store(null);
    const p = store.touch('42', 'Аня', 'ru', 0);
    p.stickers = ['blunder'];
    p.pack = ['blunder', 'lure'];
    const bot = new BlitzBot({ token: TOKEN, site: 'https://blitz.example', store, fetch: tg.f, art: join(import.meta.dirname, '../stickers') });
    await bot.setup();
    await vi.waitFor(() => expect(bot.stats.pack_audits).toBe(1));
    expect(tg.calls.some(c => ['createNewStickerSet', 'sendMessage', 'deleteStickerFromSet'].includes(c.method))).toBe(false);
    expect(p.packVersion).toBeUndefined();
  });

  it('Стикеры 2.0: собранный пак перерисовывается на тех же местах, серии — по порядку', async () => {
    // в Telegram пак лежит в порядке выдачи, эмодзи — старые (⚡️ — с невидимым селектором)
    const tg = fakeTg({ pack: ['😱', '👑', '🔥', '⚡\uFE0F', '🔥', '♟'] });
    const art = mkdtempSync(join(tmpdir(), 'blitz-art-'));
    for (const s of STICKERS) writeFileSync(join(art, `${s.id}.png`), Buffer.from([137, 80, 78, 71]));
    const store = new Store(null);
    const p = store.touch('42', 'Аня', 'ru', 0);
    p.stickers = ['blunder', 'mate', 'streak3', 'bolt', 'streak7', 'lure'];
    p.pack = packOrder(new Set(p.stickers));
    p.packTitle = 'Аня · Блиц-клуб @BlitzClubBot';
    const bot = new BlitzBot({ token: TOKEN, site: 'https://blitz.example', store, fetch: tg.f, art });
    await bot.setup();
    await new Promise((r) => setTimeout(r, 20));
    const rep = tg.calls.filter((c) => c.method === 'replaceStickerInSet').map((c) => c.body as FormData);
    const got = Object.fromEntries(rep.map((f) => [f.get('old_sticker'), (JSON.parse(String(f.get('sticker'))) as { emoji_list: string[] }).emoji_list[0]]));
    expect(got).toEqual({ old0: '😱', old1: '😴', old2: '🔥', old3: '😏', old4: '🔥', old5: '♟' });
    // 🔥: streak3 — на первом огоньке, streak7 — на втором
    expect(rep.find((f) => f.get('old_sticker') === 'old2')!.get('s')).toBeTruthy();
    expect((rep.find((f) => f.get('old_sticker') === 'old2')!.get('s') as File).name).toBe('streak3.png');
    expect((rep.find((f) => f.get('old_sticker') === 'old4')!.get('s') as File).name).toBe('streak7.png');
    expect(p.packArt).toBe(STICKER_ART);
    // второй раз не перерисовывает
    const n = tg.calls.length;
    expect(await bot.syncPack('42')).toBe(0);
    expect(tg.calls.slice(n).some((c) => c.method === 'replaceStickerInSet')).toBe(false);
  });

  it.each(['getStickerSet', 'addStickerToSet'])('пересобирает удалённый пак при %s и отдаёт новую ссылку по /stickers', async (method) => {
    const old = 'bc42_by_BlitzClubBot';
    const next = 'bc42_2_by_BlitzClubBot';
    const tg = fakeTg({ pack: ['😱', '♟'], error: (m, name) => (m === method && name === old ? 'STICKERSET_INVALID' : undefined) });
    const art = mkdtempSync(join(tmpdir(), 'blitz-art-'));
    for (const id of ['blunder', 'mate', 'lure']) writeFileSync(join(art, `${id}.png`), Buffer.from([137, 80, 78, 71]));
    const store = new Store(null);
    const p = store.touch('42', 'Аня', 'ru', 0);
    p.stickers = ['blunder', 'mate'];
    const bot = new BlitzBot({ token: TOKEN, site: 'https://blitz.example', store, fetch: tg.f, art });
    await bot.setup();
    p.pack = method === 'getStickerSet' ? ['blunder', 'mate', 'lure'] : ['blunder', 'lure'];
    p.packTitle = bot.packTitle(p);
    p.packArt = STICKER_ART;

    await bot.onUpdate(msg('/stickers'));

    expect(bot.packName('42')).toBe(next);
    expect(p.pack).toEqual(['blunder', 'mate', 'lure']);
    expect(p.stickers).toEqual(['blunder', 'mate']);
    const creates = tg.calls.filter((c) => c.method === 'createNewStickerSet');
    expect(creates.map((c) => (c.body as FormData).get('name'))).toEqual([next]);
    const messages = tg.calls.filter((c) => c.method === 'sendMessage');
    expect(messages).toHaveLength(1);
    expect(JSON.stringify(messages[0].body)).toContain(`https://t.me/addstickers/${next}`);
  });

  it('при временной ошибке Telegram сохраняет существующий пак', async () => {
    const tg = fakeTg({ error: (m, name) => (m === 'getStickerSet' && name.startsWith('bc') ? 'Too Many Requests' : undefined) });
    const store = new Store(null);
    const bot = new BlitzBot({ token: TOKEN, site: 'https://blitz.example', store, fetch: tg.f, art: tmpdir(), log: () => undefined });
    await bot.setup();
    const p = store.touch('42', 'Аня', 'ru', 0);
    p.stickers = ['blunder'];
    p.pack = ['blunder', 'lure'];

    await bot.stickers('42');

    expect(bot.packName('42')).toBe('bc42_by_BlitzClubBot');
    expect(p.pack).toEqual(['blunder', 'lure']);
    expect(tg.calls.some((c) => c.method === 'createNewStickerSet')).toBe(false);
  });

  it('старый пак без ссылки на бота переименовывается при запуске', async () => {
    const tg = fakeTg({ pack: ['😱', '♟'] });
    const art = mkdtempSync(join(tmpdir(), 'blitz-art-'));
    const store = new Store(null);
    const p = store.touch('42', 'Очень-очень длинный ник шахматиста из клуба', 'en', 0);
    p.stickers = ['blunder', 'lure'];
    p.pack = ['blunder', 'lure'];
    p.packArt = STICKER_ART;
    const bot = new BlitzBot({ token: TOKEN, site: 'https://blitz.example', store, fetch: tg.f, art });
    await bot.setup();
    await new Promise((r) => setTimeout(r, 20));
    const set = tg.calls.find((c) => c.method === 'setStickerSetTitle')!.body as { name: string; title: string };
    expect(set.name).toBe('bc42_by_BlitzClubBot');
    expect(set.title.endsWith(' · Blitz Club @BlitzClubBot')).toBe(true);
    expect([...set.title].length).toBeLessThanOrEqual(64);
    expect(p.packTitle).toBe(set.title);
  });

  it('набор статусов без BLITZ_BADGES_OWNER: владелец — первый игрок, написавший боту', async () => {
    const tg = fakeTg({ noSet: true });
    const art = mkdtempSync(join(tmpdir(), 'blitz-art-'));
    mkdirSync(join(art, 'badges'));
    for (const b of BADGES) writeFileSync(join(art, 'badges', `${b.id}.png`), Buffer.from([137, 80, 78, 71]));
    const store = new Store(null);
    store.touch('555', 'Поздний', 'ru', 2000).chat = true;
    store.touch('111', 'Первый', 'ru', 1000).chat = true;
    store.touch('99', 'Без чата', 'ru', 10);
    const bot = new BlitzBot({ token: TOKEN, site: 'https://blitz.example', store, fetch: tg.f, art, log: () => undefined });
    expect(bot.badgesOwner()).toBe('111');
    await bot.setup();
    const create = tg.calls.find((c) => c.method === 'createNewStickerSet')!.body as FormData;
    expect(create.get('user_id')).toBe('111');
  });

  it('набор статусов собирается сам, если его нет и задан владелец', async () => {
    const tg = fakeTg({ noSet: true });
    const art = mkdtempSync(join(tmpdir(), 'blitz-art-'));
    mkdirSync(join(art, 'badges'));
    for (const b of BADGES) writeFileSync(join(art, 'badges', `${b.id}.png`), Buffer.from([137, 80, 78, 71]));
    const bot = new BlitzBot({ token: TOKEN, site: 'https://blitz.example', store: new Store(null), fetch: tg.f, art, owner: '777', log: () => undefined });
    await bot.setup();
    const create = tg.calls.find((c) => c.method === 'createNewStickerSet')!.body as FormData;
    expect(create.get('sticker_type')).toBe('custom_emoji');
    expect(create.get('user_id')).toBe('777');
  });

  it('сбои бота — в трекер ошибок (кроме «заблокировал бота»), счётчики для метрик', async () => {
    const got: string[] = [];
    let fail = 'Bad Request: message is too long';
    const f = (async (url: string) => {
      const method = String(url).split('/').pop()!;
      if (method === 'sendMessage') return new Response(JSON.stringify({ ok: false, description: fail }));
      if (method === 'getWebhookInfo') return new Response(JSON.stringify({ ok: true, result: { url: 'https://blitz.test/tg/hook', pending_update_count: 3 } }));
      return new Response(JSON.stringify({ ok: true, result: { username: 'BlitzClubBot' } }));
    }) as unknown as typeof fetch;
    const bot = new BlitzBot({ token: TOKEN, site: 'https://blitz.test', store: new Store(null), fetch: f, log: () => undefined, onError: (_e, where) => got.push(where) });
    await bot.onUpdate(msg('/help'));
    expect(got).toEqual(['бот › ответ не ушёл']);
    fail = 'Forbidden: bot was blocked by the user';
    await bot.onUpdate({ ...msg('/play'), message: { ...msg('/play').message, chat: { id: 43, type: 'private' } } });
    expect(got).toHaveLength(1);
    expect(bot.stats).toMatchObject({ updates: 2, api_errors: 2 });
    expect(await bot.status()).toMatchObject({ webhook: true, pending: 3 });
  });
});

it('inline без кода даёт уникальную ссылку общего стола', async () => {
  const tg = fakeTg();
  const bot = new BlitzBot({ token: TOKEN, site: 'https://blitz.example', store: new Store(null), fetch: tg.f });
  await bot.setup();
  const link = async (id: string) => {
    await bot.onUpdate({ inline_query: { id, query: '', from: { id: 42, language_code: 'ru' } } });
    const answer = tg.calls.at(-1)!.body as { results: { reply_markup: { inline_keyboard: { url: string }[][] } }[] };
    return answer.results[0].reply_markup.inline_keyboard[0][0].url;
  };
  const first = await link('q1');
  expect(first).toMatch(/^https:\/\/t\.me\/BlitzClubBot\?startapp=i_[a-f0-9]{24}$/);
  expect(await link('q2')).not.toBe(first);
});

it('приз выдаёт бот Блица только по действующему одноразовому номеру, поздравление уходит от него же', async () => {
  const calls: string[] = [];
  let available = true;
  const bot = new BlitzBot({ token: TOKEN, site: 'https://blitz.example', store: new Store(null),
    fetch: async (url, init) => {
      if (String(url) === 'http://127.0.0.1:8080/internal/premiere/claim') {
        if (!available) return new Response(null, { status: 404 });
        available = false;
        return Response.json({ tg: 15, months: 12, stars: 2500, text: 'приз', message: 'ура' });
      }
      const method = String(url).split('/').pop()!;
      calls.push(method);
      if (method === 'giftPremiumSubscription') expect(JSON.parse(String(init?.body))).toEqual({
        user_id: 15, month_count: 12, star_count: 2500, text: 'приз',
      });
      return Response.json({ ok: true, result: method === 'getMyStarBalance' ? { amount: 5500 } : true });
    },
  });
  expect(await bot.prizeBalance()).toBe(5500);
  expect(await bot.sendPrize('bad')).toBe(false);
  expect(await bot.sendPrize('a'.repeat(48))).toBe(true);
  expect(await bot.sendPrize('a'.repeat(48))).toBe(false);
  expect(calls).toEqual(['getMyStarBalance', 'giftPremiumSubscription', 'sendMessage']);
});
