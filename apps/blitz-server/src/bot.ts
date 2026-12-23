import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BADGES, STICKER_ART, dayOf, packOrder, stickerDef, streakAtRisk } from '@kto/blitz-core';
import { BOT_TEXT, fmtMs } from './bot-text';
import type { BotLang } from './bot-text';
import type { ReplayMeta } from './replays';
import { channelMembership, type BotLike } from './server';
import { GiftTest, TelegramRejection, type Checkout, type Receipt } from './gift-test';
import type { PlayerRec, Store } from './store';

/**
 * Telegram-бот «Блиц-клуба» — свой (не бот Массовки), живёт в процессе сервера Блиц-клуба.
 * Вебхук: https://<сайт>/tg/hook (подпись — secret_token, выводится из ключа: синий и зелёный знают один).
 * Умеет: /start (кнопка игры; r_КОД — стол друзей, c_КОД — вызов, s_метка — источник для воронки), /play, /friends, /daily, /stickers, /help;
 * inline-режим (карточки «Позвать» и «Вызов»), вечернее напоминание о серии, личный стикерпак
 * (картинки рисует код: `pnpm --filter blitz-web stickers` → apps/blitz-server/stickers), набор эмодзи
 * для статусов (custom emoji, setEmojiStatus — на телефоне). Ключ — BLITZ_BOT_TOKEN, в журнал не пишется.
 */
export interface BotOptions {
  token: string;
  /** Адрес сайта без косой черты: https://blitz.benobody.app */
  site: string;
  store: Store;
  /** Папка с картинками стикеров и статусов (<id>.png, badges/<id>.png). */
  art?: string;
  /** Telegram id владельца набора эмодзи статусов (createNewStickerSet требует живого человека). */
  owner?: string;
  log?: (msg: string) => void;
  /** Сбой бота — в трекер ошибок сервера (сторож пишет в чат тревог про новые). */
  onError?: (e: unknown, where: string) => void;
  fetch?: typeof fetch;
  now?: () => number;
}

interface TgFrom {
  id: number;
  first_name?: string;
  language_code?: string;
  is_bot?: boolean;
}
interface TgUpdate {
  message?: { message_id: number; chat: { id: number; type: string }; from?: TgFrom; text?: string; successful_payment?: Receipt };
  pre_checkout_query?: Checkout;
  inline_query?: { id: string; query: string; from: TgFrom };
}

interface PackSticker {
  file_id: string;
  emoji?: string;
}

const bare = (emoji?: string) => (emoji ?? '').replace(/\uFE0F/g, '');

/** По одному месту на награду. Все четыре серии идут с 🔥, поэтому важен порядок. */
function matchPack(want: string[], stickers: PackSticker[]) {
  const found = new Map<string, PackSticker>();
  const rest = new Set(stickers);
  for (const id of want) {
    for (const emoji of [stickerDef(id)?.emoji, EMOJI_V1[id]]) {
      if (!emoji) continue;
      const item = stickers.find(s => rest.has(s) && bare(s.emoji) === bare(emoji));
      if (!item) continue;
      found.set(id, item);
      rest.delete(item);
      break;
    }
  }
  return { found, rest };
}

type Button = { text: string; web_app: { url: string } } | { text: string; url: string };

/** Напоминание о серии — с 19:00 по Москве (16 UTC) до 22:00. */
export const REMIND_FROM_UTC = 16;
const REMIND_TO_UTC = 19;
const PER_CHAT = 5;
const WINDOW_MS = 10_000;
const PACK_CHECK_MS = 60_000;
const PACK_RETRIES = 2;
const packGone = (e: unknown) => /STICKERSET_INVALID/i.test(String(e));

export function botLang(code: string | undefined): BotLang {
  const c = code?.toLowerCase() ?? '';
  return c.startsWith('ru') || c === 'uk' || c === 'be' || c === 'kk' ? 'ru' : 'en';
}

/** Экранировать для parse_mode HTML (имена в сообщениях). */
export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export class BlitzBot implements BotLike {
  readonly hookSecret: string;
  username = '';
  /** Статус → custom_emoji_id (после того, как набор собран). */
  emoji: Record<string, string> = {};
  private readonly f: typeof fetch;
  private readonly now: () => number;
  private readonly testGift: GiftTest;
  private readonly sent = new Map<number, number[]>();
  /** Очередь выдачи стикеров (по одному игроку за раз — у Telegram жёсткие лимиты). */
  private readonly queue = new Map<string, Promise<void>>();
  private packTail = Promise.resolve();
  private readonly packChecked = new Map<string, number>();
  /** Счётчики для /metrics (blitz_bot_<имя>_total). */
  readonly stats = { updates: 0, api_calls: 0, api_errors: 0, reminders: 0, packs: 0, pack_duplicates: 0, pack_audits: 0, pack_errors: 0 };

  constructor(private readonly o: BotOptions) {
    this.f = o.fetch ?? fetch;
    this.now = o.now ?? Date.now;
    this.testGift = new GiftTest(o.store, this.api.bind(this),
      async id => (await channelMembership(id, this.f)) === 'organizer', this.now);
    this.hookSecret = createHash('sha256').update('blitz-hook:' + o.token).digest('hex').slice(0, 48);
  }

  private log(m: string): void {
    (this.o.log ?? console.log)(m);
  }

  /** Сбой: в журнал и в трекер ошибок. Игрок заблокировал бота — не сбой. */
  private fail(what: string, e: unknown): void {
    const msg = String((e as Error)?.message ?? e);
    this.log(`бот: ${what}: ${msg.slice(0, 200)}`);
    if (!/blocked|deactivated|user not found|chat not found/i.test(msg)) this.o.onError?.(e, `бот › ${what}`);
  }

  async api<T = unknown>(method: string, body: Record<string, unknown> | FormData = {}, timeout = 20_000): Promise<T> {
    this.stats.api_calls++;
    const form = body instanceof FormData;
    const r = await this.f(`https://api.telegram.org/bot${this.o.token}/${method}`, {
      method: 'POST',
      headers: form ? undefined : { 'Content-Type': 'application/json' },
      body: form ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    });
    const j = (await r.json().catch(() => null)) as { ok?: boolean; result?: T; description?: string; error_code?: number } | null;
    // в ошибке — только метод и ответ Telegram, адрес с ключом наружу не уходит
    if (!j?.ok) {
      this.stats.api_errors++;
      if (method === 'sendGift' && j?.ok === false && j.error_code === r.status && [400, 403].includes(r.status)) {
        throw new TelegramRejection('sendGift rejected');
      }
      throw new Error(`${method}: ${j?.description ?? r.status}`);
    }
    return j.result as T;
  }

  async prizeBalance(): Promise<number> {
    const { amount } = await this.api<{ amount: number }>('getMyStarBalance');
    if (!Number.isSafeInteger(amount)) throw new Error('no_balance');
    return amount;
  }

  /** Ни адресат, ни стоимость не берутся из входящего запроса. Только один вызов Telegram. */
  async sendPrize(id: string): Promise<boolean> {
    if (!/^[0-9a-f]{48}$/.test(id)) return false;
    const r = await this.f('http://127.0.0.1:8080/internal/premiere/claim', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }),
      signal: AbortSignal.timeout(5000), redirect: 'error',
    });
    if (!r.ok) return false;
    const p = await r.json() as { tg: number; months: number; stars: number; text: string; message: string };
    if (!Number.isSafeInteger(p.tg) || p.tg <= 0 ||
        !((p.months === 12 && p.stars === 2500) || (p.months === 6 && p.stars === 1500))) return false;
    const sent = await this.api('giftPremiumSubscription', {
      user_id: p.tg, month_count: p.months, star_count: p.stars, text: p.text,
    });
    if (sent !== true) return false;
    // Доставка отдельного поздравления не влияет на результат оплаты.
    void this.api('sendMessage', { chat_id: p.tg, text: p.message }).catch(() => undefined);
    return true;
  }

  verify(header: unknown): boolean {
    const h = Buffer.from(typeof header === 'string' ? header : '');
    const s = Buffer.from(this.hookSecret);
    return h.length === s.length && timingSafeEqual(h, s);
  }

  /** Адрес игры: параметр запуска — как startapp у ссылки t.me. */
  url(start?: string): string {
    const q = new URLSearchParams({ src: 'tg' });
    if (start) q.set('start', start);
    return `${this.o.site}/?${q.toString()}`;
  }

  /** Ссылка, которая открывает игру в Telegram (главный Mini App бота). */
  link(start?: string): string {
    return this.username ? `https://t.me/${this.username}?startapp=${start ?? 'play'}` : this.url(start);
  }

  /** Сторожу: вебхук на месте, очередь Telegram не растёт, последняя ошибка доставки. */
  async status(): Promise<Record<string, unknown>> {
    const w = await this.api<{ url?: string; pending_update_count?: number; last_error_date?: number; last_error_message?: string }>('getWebhookInfo');
    return {
      bot: this.username || null,
      webhook: w.url === `${this.o.site}/tg/hook`,
      pending: w.pending_update_count ?? 0,
      lastError: w.last_error_message ?? null,
      lastErrorAt: w.last_error_date ? new Date(w.last_error_date * 1000).toISOString() : null,
      queue: this.queue.size,
    };
  }

  packName(uid: string): string {
    const version = this.o.store.player(uid)?.packVersion ?? 1;
    return `bc${uid.replace(/\D/g, '')}${version > 1 ? `_${version}` : ''}_by_${this.username}`;
  }

  async setup(): Promise<void> {
    const me = await this.api<{ username: string }>('getMe');
    this.username = me.username;
    await this.api('setWebhook', { url: `${this.o.site}/tg/hook`, secret_token: this.hookSecret, allowed_updates: ['message', 'inline_query', 'pre_checkout_query'] });
    const soft = async (what: string, fn: () => Promise<unknown>) => {
      try {
        await fn();
      } catch (e) {
        this.fail(`${what} не вышло`, e);
      }
    };
    for (const lang of ['en', 'ru'] as const) {
      const p = BOT_TEXT[lang];
      const language_code = lang === 'en' ? undefined : lang;
      await soft('name', async () => {
        const cur = await this.api<{ name: string }>('getMyName', { language_code });
        if (cur.name !== p.name) await this.api('setMyName', { name: p.name, language_code });
      });
      await soft('description', async () => {
        const cur = await this.api<{ description: string }>('getMyDescription', { language_code });
        if (cur.description !== p.description) await this.api('setMyDescription', { description: p.description, language_code });
      });
      await soft('short', async () => {
        const cur = await this.api<{ short_description: string }>('getMyShortDescription', { language_code });
        if (cur.short_description !== p.short) await this.api('setMyShortDescription', { short_description: p.short, language_code });
      });
      await soft('commands', () => this.api('setMyCommands', { commands: p.commands, language_code }));
    }
    await soft('menu', () => this.api('setChatMenuButton', { menu_button: { type: 'web_app', text: BOT_TEXT.ru.menu, web_app: { url: this.url() } } }));
    await soft('статусы', () => this.setupEmoji());
    if (this.o.art) void this.auditPacks().catch((e) => {
      this.stats.pack_errors++;
      this.fail('сверка стикерпаков не завершена', e);
    });
  }

  /** По одному набору, чтобы фоновые проверки не задерживали выдачу всем игрокам. */
  private async auditPacks(): Promise<void> {
    for (const rec of this.o.store.allPlayers()) {
      if (!rec.pack?.length || (rec.packAudited && rec.packTitle === this.packTitle(rec) && rec.packArt === STICKER_ART)) continue;
      await this.stickers(rec.id, false, true);
    }
    this.stats.pack_audits++;
  }

  /** Название пака: ник, клуб и @бот — по названию видно, где взять такой же. До 64 знаков. */
  packTitle(rec: { nick: string; lang: string }): string {
    const club = botLang(rec.lang) === 'ru' ? 'Блиц-клуб' : 'Blitz Club';
    const tail = ` · ${club} @${this.username}`;
    return [...rec.nick].slice(0, Math.max(4, 64 - tail.length)).join('') + tail;
  }

  private allow(chat: number): boolean {
    const t = this.now();
    const xs = (this.sent.get(chat) ?? []).filter((x) => x > t - WINDOW_MS);
    if (xs.length >= PER_CHAT) return false;
    xs.push(t);
    this.sent.set(chat, xs);
    if (this.sent.size > 5000) for (const [k, v] of this.sent) if (!v.some((x) => x > t - WINDOW_MS)) this.sent.delete(k);
    return true;
  }

  private async say(chat: number | string, text: string, rows: Button[][] = []): Promise<void> {
    await this.api('sendMessage', { chat_id: chat, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true }, reply_markup: rows.length ? { inline_keyboard: rows } : undefined });
  }

  private emojiBusy = false;

  async onUpdate(raw: unknown): Promise<void> {
    this.stats.updates++;
    const u = raw as TgUpdate;
    const receipt = u?.message?.successful_payment;
    if (receipt) {
      const m = u.message!;
      if (m.chat.type === 'private' && m.from && m.chat.id === m.from.id && !m.from.is_bot) {
        await this.testGift.paid(m.from.id, receipt);
      }
      return;
    }
    try {
      if (u?.pre_checkout_query) return await this.testGift.checkout(u.pre_checkout_query);
      if (u?.inline_query) return await this.onInline(u.inline_query);
      const msg = u?.message;
      const text = typeof msg?.text === 'string' ? msg.text : '';
      if (!msg || !text.startsWith('/') || msg.from?.is_bot || !msg.from) return;
      const [head, ...rest] = text.trim().split(/\s+/);
      const [cmd, at] = head.slice(1).split('@');
      if (at && this.username && at.toLowerCase() !== this.username.toLowerCase()) return;
      if (!this.allow(msg.chat.id)) return;
      const lang = botLang(msg.from.language_code);
      const t = BOT_TEXT[lang];
      const priv = msg.chat.type === 'private';
      const btn = (label: string, start?: string): Button => (priv ? { text: label, web_app: { url: this.url(start) } } : { text: label, url: this.link(start) });
      const uid = String(msg.from.id);
      if (cmd === 'testgift' || cmd === 'paysupport' || cmd === 'terms' || (cmd === 'start' && rest[0] === 'testgift')) {
        if (priv && msg.chat.id === msg.from.id) await this.testGift.command(msg.from.id, cmd === 'paysupport' ? 'support' : cmd === 'terms' ? 'terms' : 'invoice');
        return;
      }
      if (priv) {
        // бот может писать этому игроку: напоминания и стикеры
        const rec = this.o.store.player(uid);
        if (rec && !rec.chat) {
          rec.chat = true;
          this.o.store.save();
        }
        // набора значков ещё нет (не было владельца) — собрать, как только кто-то начал чат с ботом
        if (!Object.keys(this.emoji).length && !this.emojiBusy) {
          this.emojiBusy = true;
          void this.setupEmoji()
            .catch((e) => this.fail('статусы не собраны', e))
            .finally(() => (this.emojiBusy = false));
        }
      }
      const arg = rest.join(' ');
      switch (cmd.toLowerCase()) {
        case 'start': {
          const room = /^r_([A-Z]{4})$/.exec(arg)?.[1];
          const ch = /^c_([A-Za-z0-9]{6})$/.exec(arg)?.[1];
          if (room) return await this.say(msg.chat.id, t.invite(room), [[btn(t.join, `r_${room}`)]]);
          if (ch) {
            const c = this.o.store.challenge(ch, this.now());
            if (c) return await this.say(msg.chat.id, t.challenge(esc(c.nick), fmtMs(c.ms, lang)), [[btn(t.accept, `c_${ch}`)]]);
          }
          // метка источника (t.me/<бот>?start=s_shorts) — дальше в кнопку игры, сервер запишет её новичку (funnel.ts)
          const src = /^s_[a-z0-9]{1,16}$/i.test(arg) ? arg.toLowerCase() : undefined;
          return await this.say(msg.chat.id, t.start, [[btn(t.play, src)], [btn(t.friends, 'friends')]]);
        }
        case 'play':
          if (!priv) return await this.say(msg.chat.id, t.inlineText, [[{ text: t.join, url: this.tableLink() }]]);
          return await this.say(msg.chat.id, t.start, [[btn(t.play)]]);
        case 'friends':
          if (!priv) return await this.say(msg.chat.id, t.inlineText, [[{ text: t.join, url: this.tableLink() }]]);
          return await this.say(msg.chat.id, t.inlineText, [[btn(t.friends, 'friends')]]);
        case 'daily':
          return await this.say(msg.chat.id, t.inlineDesc, [[btn(t.play, 'daily')]]);
        case 'stickers': {
          await this.stickers(uid, false);
          const rec = this.o.store.player(uid);
          if (!rec?.pack?.length) return await this.say(msg.chat.id, t.noPack, [[btn(t.play)]]);
          return await this.say(msg.chat.id, t.stickers(rec.pack.length - 1), [[{ text: t.addPack, url: `https://t.me/addstickers/${this.packName(uid)}` }]]);
        }
        case 'help':
          return await this.say(msg.chat.id, t.help, [[btn(t.play)]]);
      }
    } catch (e) {
      this.fail('ответ не ушёл', e);
    }
  }

  // У каждой карточки свой ключ. Сам стол появляется лишь при первом входе.
  private tableLink(): string {
    return this.link('i_' + randomBytes(12).toString('hex'));
  }

  /** Карточки «Позвать» и «Вызов»: «c_КОД» — вызов, «r_КОД» — стол; в конце — общая «Играть». */
  private cards(query: string, lang: 'ru' | 'en', withPlay = true): Record<string, unknown>[] {
    const t = BOT_TEXT[lang];
    const results: Record<string, unknown>[] = [];
    const ch = /^c_([A-Za-z0-9]{6})$/.exec(query.trim())?.[1];
    const room = /^r_([A-Z]{4})$/.exec(query.trim())?.[1];
    const c = ch ? this.o.store.challenge(ch, this.now()) : undefined;
    if (c)
      results.push({
        type: 'article',
        id: `c_${ch}`,
        title: t.accept,
        description: t.challenge(c.nick, fmtMs(c.ms, lang)),
        input_message_content: { message_text: t.challenge(esc(c.nick), fmtMs(c.ms, lang)), parse_mode: 'HTML' },
        reply_markup: { inline_keyboard: [[{ text: t.accept, url: this.link(`c_${ch}`) }]] },
      });
    if (room)
      results.push({
        type: 'article',
        id: `r_${room}`,
        title: t.join,
        description: t.invite(room).replace(/<\/?b>/g, ''),
        input_message_content: { message_text: t.invite(room), parse_mode: 'HTML' },
        reply_markup: { inline_keyboard: [[{ text: t.join, url: this.link(`r_${room}`) }]] },
      });
    if (withPlay)
      results.push({
        type: 'article',
        id: 'play',
        title: t.inlineTitle,
        description: t.inlineDesc,
        input_message_content: {
          message_text: t.inlineText,
          parse_mode: 'HTML',
        },
        reply_markup: {
          inline_keyboard: [[{ text: t.join, url: this.tableLink() }]],
        },
      });
    return results;
  }

  /** Inline: «@бот» в любом чате — карточка «Позвать»; «@бот c_КОД» — карточка вызова; «r_КОД» — стол. */
  private async onInline(q: { id: string; query: string; from: TgFrom }): Promise<void> {
    const results = this.cards(q.query, botLang(q.from.language_code));
    await this.api('answerInlineQuery', {
      inline_query_id: q.id,
      results,
      cache_time: 0,
      is_personal: true,
    });
  }

  /**
   * Готовое сообщение для WebApp.shareMessage (Bot API 8.0): игрок выбирает чат, а игра остаётся открытой —
   * switchInlineQuery сворачивал её в чат, и хост терял стол. Null — карточки нет (стол или вызов не найден).
   */
  async prepare(uid: string, query: string, lang: 'ru' | 'en'): Promise<string | null> {
    const [result] = this.cards(query, lang, false);
    if (!result) return null;
    const r = await this.api<{ id: string }>('savePreparedInlineMessage', {
      user_id: Number(uid),
      result,
      allow_user_chats: true,
      allow_group_chats: true,
      allow_channel_chats: true,
    });
    return r.id;
  }

  /**
   * Готовое сообщение с картинкой результата (InlineQueryResultPhoto) для shareMessage: «c_КОД» — свой вызов или
   * свой ответ на чужой, «d» — свой Задачник дня. Подпись и цифры — из учёта, не с телефона; кнопка ведёт в игру
   * (тот же вызов — любой в чате может принять его; задачник). Null — показать нечего.
   */
  async preparePhoto(uid: string, query: string, lang: 'ru' | 'en', card: string): Promise<string | null> {
    const t = BOT_TEXT[lang];
    const photo = `${this.o.site}/card/${card}.jpg`;
    const now = this.now();
    const rec = this.o.store.player(uid);
    if (!rec) return null;
    let caption = '';
    let button: Button;
    const ch = /^c_([A-Za-z0-9]{6})$/.exec(query)?.[1];
    if (ch) {
      const c = this.o.store.challenge(ch, now);
      if (!c) return null;
      const mine = c.tries[uid];
      if (c.owner === uid) caption = t.challenge(esc(c.nick), fmtMs(c.ms, lang));
      else if (mine !== undefined) caption = t.challengeCard(esc(rec.nick), fmtMs(mine, lang), esc(c.nick), fmtMs(c.ms, lang));
      else return null;
      button = { text: t.accept, url: this.link(`c_${ch}`) };
    } else if (query === 'd') {
      const day = dayOf(now);
      if (rec.daily?.day !== day) return null;
      const rows = this.o.store.dailyRows(day);
      caption = t.dailyCard(esc(rec.nick), fmtMs(rec.daily.ms, lang), rows.findIndex((r) => r.id === uid) + 1, rows.length);
      button = { text: t.solve, url: this.link('daily') };
    } else return null;
    const r = await this.api<{ id: string }>('savePreparedInlineMessage', {
      user_id: Number(uid),
      result: { type: 'photo', id: query, photo_url: photo, thumbnail_url: photo, caption, parse_mode: 'HTML', reply_markup: { inline_keyboard: [[button]] } },
      allow_user_chats: true,
      allow_group_chats: true,
      allow_channel_chats: true,
    });
    return r.id;
  }

  /**
   * «Видео партии» в чат: готовое сообщение с видео (InlineQueryResultVideo) для WebApp.shareMessage. Видео и
   * обложку Telegram забирает по ссылке с нашего сервера; подпись и цифры — из meta сервера; кнопка — в игру
   * с меткой replay (воронка).
   */
  async prepareVideo(uid: string, id: string, meta: ReplayMeta): Promise<string | null> {
    if (meta.owner !== uid) return null;
    const lang = meta.lang;
    const t = BOT_TEXT[lang];
    const video = `${this.o.site}/replay/${id}.mp4`;
    const r = await this.api<{ id: string }>('savePreparedInlineMessage', {
      user_id: Number(uid),
      result: {
        type: 'video',
        id: `v_${id}`,
        video_url: video,
        mime_type: 'video/mp4',
        thumbnail_url: `${this.o.site}/replay/${id}.jpg`,
        title: t.name,
        caption: t.replayCard(esc(meta.nick), meta.place, meta.score, fmtMs(meta.fastest, lang)),
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[{ text: t.play, url: this.link('s_replay') }]] },
      },
      allow_user_chats: true,
      allow_group_chats: true,
      allow_channel_chats: true,
    });
    return r.id;
  }

  /** Владельцу вызова — чем кончилось у друга. */
  challengeDone(owner: string, nick: string, ms: number, ownerMs: number): void {
    const rec = this.o.store.player(owner);
    if (!rec?.chat) return;
    const lang = botLang(rec.lang);
    const t = BOT_TEXT[lang];
    void this.say(owner, t.challengeDone(esc(nick), fmtMs(ms, lang), fmtMs(ownerMs, lang), ms >= ownerMs), [[{ text: t.play, web_app: { url: this.url('challenge') } }]]).catch(() => undefined);
  }

  /** Вечером — тем, у кого серия под угрозой (вчера играл, сегодня ещё нет). Раз в день. */
  async remindTick(): Promise<number> {
    const now = this.now();
    const h = new Date(now).getUTCHours();
    if (h < REMIND_FROM_UTC || h >= REMIND_TO_UTC) return 0;
    const day = dayOf(now);
    let n = 0;
    for (const rec of this.o.store.allPlayers()) {
      if (!rec.chat || rec.reminded === day || !streakAtRisk(rec.streak, day)) continue;
      const claimed = this.o.store.atomic(() => {
        const p = this.o.store.player(rec.id);
        if (!p?.chat || p.reminded === day || !streakAtRisk(p.streak, day)) return false;
        p.reminded = day;
        return true;
      });
      if (!claimed) continue;
      const t = BOT_TEXT[botLang(rec.lang)];
      try {
        await this.say(rec.id, t.remind(rec.streak.days), [[{ text: t.play, web_app: { url: this.url('daily') } }]]);
        n++;
        this.stats.reminders++;
      } catch (e) {
        // заблокировал бота — больше не пишем
        if (/blocked|deactivated|not found/i.test(String((e as Error).message))) {
          this.o.store.atomic(() => {
            const p = this.o.store.player(rec.id);
            if (p) p.chat = false;
          });
        }
      }
    }
    return n;
  }

  /** Проверка и выдача идут через одну очередь, в том числе из игры и по /stickers. */
  async stickers(uid: string, notify = true, background = false): Promise<void> {
    if (!this.o.art || !this.username || !this.o.store.player(uid)?.stickers.length) return;
    const pending = this.queue.get(uid);
    if (pending) return pending;
    const run = this.packTail.then(async () => {
      try {
        let count: number | undefined;
        do {
          count = this.o.store.player(uid)?.stickers.length;
          await this.syncPack(uid, notify, background);
          this.stats.packs++;
        } while (count !== this.o.store.player(uid)?.stickers.length);
      } catch (e) {
        this.stats.pack_errors++;
        this.fail('стикерпак не обновлён', e);
      }
    }).finally(() => {
      this.queue.delete(uid);
    });
    this.queue.set(uid, run);
    this.packTail = run;
    return run;
  }

  /** Картинка: сначала на языке игрока (art/<ru|en>/<id>.png), иначе общая (art/<sub>/<id>.png). */
  private file(id: string, sub = '', lang?: BotLang): Blob | null {
    for (const p of [lang ? join(this.o.art ?? '', lang, `${id}.png`) : '', join(this.o.art ?? '', sub, `${id}.png`)])
      if (p && existsSync(p)) return new Blob([readFileSync(p)], { type: 'image/png' });
    return null;
  }

  /** Восстановить удалённый пак из наград игрока, даже если Telegram ещё отдаёт его из кэша. */
  async syncPack(uid: string, notify = true, background = false): Promise<number> {
    const player = this.o.store.player(uid);
    if (!player?.stickers.length) return 0;
    // Пока ждём Telegram, снимок не должен попадать в транзакции других игроков.
    const rec = { ...player };
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.syncPackOnce(rec, notify);
      } catch (e) {
        if (!packGone(e)) throw e;
        // Удалённый самим игроком набор восстанавливаем только по обычному запросу.
        if (background) return 0;
        this.packChecked.delete(this.packName(uid));
        rec.pack = undefined;
        rec.packAudited = false;
        rec.packTitle = undefined;
        rec.packArt = undefined;
        rec.packVersion = (rec.packVersion ?? 1) + 1;
        this.o.store.savePack(rec);
        if (attempt === PACK_RETRIES) throw e;
      }
    }
  }

  private async syncPackOnce(rec: PlayerRec, notify: boolean): Promise<number> {
    const uid = rec.id;
    const want = packOrder(new Set(rec.stickers));
    const have = new Set(rec.pack);
    const name = this.packName(uid);
    const title = this.packTitle(rec);
    const lang = botLang(rec.lang);
    const input = (id: string, k: string) => ({ sticker: `attach://${k}`, format: 'static', emoji_list: [stickerDef(id)?.emoji ?? '♟'] });
    const check = async () => {
      const set = await this.retry(() => this.api<{ name: string; sticker_type?: string; stickers: PackSticker[] }>('getStickerSet', { name }));
      if (set.name.toLowerCase() !== name.toLowerCase() || (set.sticker_type && set.sticker_type !== 'regular')) throw new Error('Telegram вернул другой набор');
      const { found, rest } = matchPack(want, set.stickers);
      // Не трогаем чужие рисунки и позиции с неясным идентификатором.
      const keep = new Set([...found.values()].map(s => s.file_id));
      const known = new Set([...found.keys()].flatMap(id => [bare(stickerDef(id)?.emoji), bare(EMOJI_V1[id])]));
      known.delete('');
      const extra = [...rest].filter(s => s.file_id && !keep.has(s.file_id) && known.has(bare(s.emoji)));
      const redraw = (rec.packArt ?? 1) < STICKER_ART;
      const fires = new Map([...found].filter(([, s]) => bare(s.emoji) === '🔥'));
      // При лишнем огоньке первые N могут быть одной и той же серией. До удаления
      // восстанавливаем все заработанные варианты на оставляемых местах.
      if (redraw) await this.redrawPack(rec, name, found, lang, input);
      else if (fires.size > 1 && extra.some(s => bare(s.emoji) === '🔥')) {
        await this.redrawPack(rec, name, fires, lang, input);
      }
      for (const sticker of new Set(extra.map(s => s.file_id))) {
        await this.retry(() => this.api('deleteStickerFromSet', { sticker }));
        this.stats.pack_duplicates++;
      }
      rec.packAudited = true;
      // Telegram мог принять файл до обрыва связи. Его повторная загрузка создаёт копию.
      for (const id of found.keys()) have.add(id);
      if (rec.packTitle !== title) {
        await this.api('setStickerSetTitle', { name, title });
        rec.packTitle = title;
      }
      rec.pack = want.filter(id => have.has(id));
      this.o.store.savePack(rec);
      if (this.packChecked.size >= 10_000) this.packChecked.clear();
      this.packChecked.set(name, this.now());
    };
    // Перед изменением состава сверяемся даже в течение минуты после предыдущей проверки.
    if (have.size && (want.some(id => !have.has(id)) || rec.packTitle !== title ||
        this.now() - (this.packChecked.get(name) ?? -Infinity) >= PACK_CHECK_MS)) await check();
    const missing = new Map<string, Blob>();
    for (const id of want) {
      if (have.has(id)) continue;
      const file = this.file(id, '', lang);
      if (file) missing.set(id, file);
    }
    if (!missing.size) return 0;
    let added = 0;
    if (!have.size) {
      const form = new FormData();
      const list = [...missing.keys()].slice(0, 50);
      list.forEach((id, i) => form.append(`s${i}`, missing.get(id)!, `${id}.png`));
      form.append('user_id', uid);
      form.append('name', name);
      form.append('title', title);
      form.append('stickers', JSON.stringify(list.map((id, i) => input(id, `s${i}`))));
      try {
        await this.api('createNewStickerSet', form);
        for (const id of list) have.add(id);
        rec.pack = list;
        rec.packAudited = true;
        rec.packTitle = title;
        rec.packArt = STICKER_ART;
        this.o.store.savePack(rec);
        added = list.filter((id) => id !== 'lure').length;
      } catch (e) {
        if (!/already occupied|SHORT_NAME_OCCUPIED/i.test(String(e))) throw e;
        // Процесс мог создать набор до остановки, не успев записать его на диск.
        await check();
      }
    }
    const pending = [...missing].filter(([id]) => !have.has(id));
    for (const [id, file] of pending) {
      const form = new FormData();
      form.append('s', file, `${id}.png`);
      form.append('user_id', uid);
      form.append('name', name);
      form.append('sticker', JSON.stringify(input(id, 's')));
      await this.api('addStickerToSet', form);
      have.add(id);
      rec.pack = want.filter(key => have.has(key));
      this.o.store.savePack(rec);
      if (id !== 'lure') added++;
    }
    if (pending.length) {
      // приманка «Собери свой пак!» — всегда последняя
      const set = await this.api<{ stickers: PackSticker[] }>('getStickerSet', { name });
      const lure = set.stickers.find((s) => bare(s.emoji) === bare(stickerDef('lure')!.emoji));
      if (lure) await this.api('setStickerPositionInSet', { sticker: lure.file_id, position: set.stickers.length - 1 });
      rec.packTitle ??= title;
      rec.packArt ??= STICKER_ART;
    }
    rec.pack = want.filter((id) => have.has(id));
    this.packChecked.set(name, this.now());
    this.o.store.savePack(rec);
    if (notify && rec.chat && added > 0) {
      const t = BOT_TEXT[lang];
      await this.say(uid, t.stickers(added), [[{ text: t.addPack, url: `https://t.me/addstickers/${name}` }]]).catch(() => undefined);
    }
    return added;
  }

  /** Обновляем рисунки на тех же местах, в том числе после частичной замены. */
  private async redrawPack(rec: PlayerRec, name: string, found: Map<string, PackSticker>, lang: BotLang, input: (id: string, k: string) => object): Promise<void> {
    const uid = rec.id;
    for (const [id, sticker] of found) {
      const b = this.file(id, '', lang);
      if (!b) throw new Error(`Нет рисунка стикера ${id}`);
      const form = new FormData();
      form.append('s', b, `${id}.png`);
      form.append('user_id', uid);
      form.append('name', name);
      form.append('old_sticker', sticker.file_id);
      form.append('sticker', JSON.stringify(input(id, 's')));
      await this.retry(() => this.api('replaceStickerInSet', form));
    }
    rec.packArt = STICKER_ART;
    this.o.store.savePack(rec);
  }

  /** Telegram попросил подождать (Too Many Requests: retry after N) — подождать и повторить один раз. */
  private async retry<T>(f: () => Promise<T>): Promise<T> {
    try {
      return await f();
    } catch (e) {
      const s = /retry after (\d+)/i.exec(String((e as Error).message));
      if (!s) throw e;
      await new Promise((r) => setTimeout(r, Math.min(60, Number(s[1])) * 1000 + 200));
      return f();
    }
  }

  /**
   * Владелец набора значков: BLITZ_BADGES_OWNER, а без него — самый первый игрок, который написал боту
   * (у нового бота это его создатель). Telegram собирает набор только от имени человека, начавшего чат с ботом.
   */
  badgesOwner(): string | undefined {
    if (this.o.owner) return this.o.owner;
    let best: { id: string; created: number } | undefined;
    for (const rec of this.o.store.allPlayers()) if (rec.chat && /^\d{3,15}$/.test(rec.id) && (!best || rec.created < best.created)) best = rec;
    return best?.id;
  }

  /** Набор эмодзи для статусов: есть — прочитать id, нет — собрать из badges/<id>.png (нужен владелец). */
  async setupEmoji(): Promise<void> {
    const name = `blitz_badges_by_${this.username}`;
    const read = async () => {
      const set = await this.api<{ stickers: { custom_emoji_id?: string }[] }>('getStickerSet', { name });
      // порядок набора = порядок BADGES
      set.stickers.forEach((s, i) => {
        if (s.custom_emoji_id && BADGES[i]) this.emoji[BADGES[i].id] = s.custom_emoji_id;
      });
    };
    try {
      await read();
      return;
    } catch {
      /* набора ещё нет */
    }
    const owner = this.badgesOwner();
    if (!owner || !this.o.art) return;
    const form = new FormData();
    const list = BADGES.filter((b) => this.file(b.id, 'badges'));
    list.forEach((b, i) => form.append(`b${i}`, this.file(b.id, 'badges')!, `${b.id}.png`));
    form.append('user_id', owner);
    form.append('name', name);
    form.append('title', `Blitz Club @${this.username}`);
    form.append('sticker_type', 'custom_emoji');
    form.append('stickers', JSON.stringify(list.map((b, i) => ({ sticker: `attach://b${i}`, format: 'static', emoji_list: [b.emoji] }))));
    await this.api('createNewStickerSet', form);
    await read();
  }
}

/** Эмодзи стикеров первых рисунков (до «Стикеров 2.0», STICKER_ART = 1) — по ним бот узнаёт стикер в старом паке. */
const EMOJI_V1: Record<string, string> = {
  blunder: '😱',
  mate: '👑',
  planned: '😎',
  knight: '🐴',
  promo: '🎉',
  passant: '🤯',
  pigeon: '🐦',
  flag: '⏰',
  bolt: '⚡',
  tilt: '🙃',
  draw: '🤝',
  streak3: '🔥',
  streak7: '🔥',
  streak14: '🔥',
  streak30: '🔥',
  plan: '✅',
  lure: '♟',
};

export function botFromEnv(store: Store, onError?: (e: unknown, where: string) => void): BlitzBot | null {
  const token = process.env.BLITZ_BOT_TOKEN ?? '';
  if (!/^\d{5,15}:[A-Za-z0-9_-]{30,64}$/.test(token)) return null;
  return new BlitzBot({
    token,
    site: process.env.BLITZ_SITE ?? 'https://blitz.benobody.app',
    store,
    art: process.env.BLITZ_ART ?? join(process.cwd(), 'stickers'),
    owner: /^\d{3,15}$/.test(process.env.BLITZ_BADGES_OWNER ?? '') ? process.env.BLITZ_BADGES_OWNER : undefined,
    onError,
  });
}
