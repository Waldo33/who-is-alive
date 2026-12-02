import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { dailyPick, hfmt, HRY_DICTS } from '@kto/hryuna-core';
import { BOT_TEXT } from './bot-text';
import type { BotLang } from './bot-text';
import type { CardState } from './room';
import { Subs } from './subs';

/**
 * Telegram-бот «Хрюны» (Dunesty) — свой, отдельный от бота Массовки, живёт в процессе сервера Хрюны.
 * Вебхук: https://<сайт>/tg/hook (Caddy ведёт к активному экземпляру), подпись — заголовок secret_token.
 * Что умеет: /start (с кнопками «Играть» и «С друзьями»), /start r_КОД — приглашение в комнату, /friends, /help.
 * Профиль на двух языках ставит сам при старте (английский — для всех, русский — language_code ru);
 * аватар, картинку описания и главный Mini App ставит владелец в @BotFather (docs/hryuna.md › Бот).
 * Ключ — HRYUNA_BOT_TOKEN (GitHub Secrets → /etc/hryuna/secrets.env), в журнал не пишется.
 */
export interface BotOptions {
  token: string;
  /** Адрес сайта без косой черты в конце: https://dunesty.benobody.app */
  site: string;
  log?: (msg: string) => void;
  /** Для тестов — подмена сети. */
  fetch?: typeof fetch;
  now?: () => number;
  /** Подписки на напоминания (по умолчанию — файл в папке службы). */
  subs?: Subs;
  /** Пауза между правками одной живой карточки (мс). */
  cardDelay?: number;
}

interface TgUser {
  id: number;
  language_code?: string;
  is_bot?: boolean;
}
interface TgMessage {
  message_id: number;
  chat: { id: number; type: string };
  from?: TgUser;
  text?: string;
}
export interface TgUpdate {
  update_id: number;
  message?: TgMessage;
  inline_query?: { id: string; query: string; from: TgUser };
  /** Карточку из inline-режима отправили в чат (включает владелец: @BotFather → Inline Feedback). */
  chosen_inline_result?: { result_id: string; inline_message_id?: string; from: TgUser };
  callback_query?: { id: string; from: TgUser; data?: string; message?: TgMessage };
}

type Button = { text: string; web_app: { url: string } } | { text: string; url: string } | { text: string; callback_data: string };

/** Живая карточка «Собрать комнату» в чате. */
interface Card {
  id: string;
  lang: BotLang;
  at: number;
  text: string;
  next: CardState | null;
  timer: ReturnType<typeof setTimeout> | null;
}
/** Карточек помним не больше и не дольше (одна компания — одна карточка на вечер). */
const CARDS_MAX = 2000;
const CARD_TTL_MS = 12 * 3600_000;
/** Напоминание о задании дня — с этого часа UTC (18:00 по Москве) до конца окна. */
export const REMIND_FROM_UTC = 15;
const REMIND_TO_UTC = 21;

/** Имя в карточку: без ссылок, @упоминаний и разметки — только буквы, цифры, пробел и . _ - */
export function cardNick(raw: string): string {
  return [...raw.replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/\s+/g, ' ').trim()].slice(0, 14).join('') || '?';
}

/** Ответов в один чат за 10 секунд: дальше молчим (кто-то жмёт /start без остановки). */
const PER_CHAT = 5;
const WINDOW_MS = 10_000;

export function botLang(code: string | undefined): BotLang {
  return code?.toLowerCase().startsWith('ru') || code === 'uk' || code === 'be' || code === 'kk' ? 'ru' : 'en';
}

export class HryBot {
  readonly hookSecret: string;
  readonly hookUrl: string;
  /** Имя бота (getMe) — для ссылок-приглашений t.me/<имя>?start=r_КОД; пусто, пока не узнали. */
  username = '';
  private readonly f: typeof fetch;
  private readonly now: () => number;
  private readonly sent = new Map<number, number[]>();
  private readonly cards = new Map<string, Card>();
  readonly subs: Subs;
  private reminding = false;

  constructor(private readonly o: BotOptions) {
    this.f = o.fetch ?? fetch;
    this.now = o.now ?? Date.now;
    this.subs = o.subs ?? new Subs();
    // секрет вебхука выводится из ключа: оба экземпляра (синий и зелёный) знают один и тот же
    this.hookSecret = createHash('sha256').update('hry-hook:' + o.token).digest('hex').slice(0, 48);
    this.hookUrl = `${o.site}/tg/hook`;
  }

  private log(msg: string): void {
    (this.o.log ?? console.log)(msg);
  }

  async api<T = unknown>(method: string, body: Record<string, unknown> = {}): Promise<T> {
    const r = await this.f(`https://api.telegram.org/bot${this.o.token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const j = (await r.json().catch(() => null)) as { ok?: boolean; result?: T; description?: string } | null;
    // в ошибке — только метод и ответ Telegram (адрес с ключом наружу не уходит)
    if (!j?.ok) throw new Error(`${method}: ${j?.description ?? r.status}`);
    return j.result as T;
  }

  /** Подпись вебхука: заголовок X-Telegram-Bot-Api-Secret-Token. */
  verify(header: string | string[] | undefined): boolean {
    const h = Buffer.from(typeof header === 'string' ? header : '');
    const s = Buffer.from(this.hookSecret);
    return h.length === s.length && timingSafeEqual(h, s);
  }

  /** Вебхук, имя и профиль на двух языках. Профиль меняем, только если отличается (Telegram ограничивает частоту). */
  async setup(): Promise<void> {
    const me = await this.api<{ username: string }>('getMe');
    this.username = me.username;
    await this.api('setWebhook', { url: this.hookUrl, secret_token: this.hookSecret, allowed_updates: ['message', 'inline_query', 'chosen_inline_result', 'callback_query'], drop_pending_updates: false });
    const soft = async (what: string, fn: () => Promise<unknown>) => {
      try {
        await fn();
      } catch (e) {
        this.log(`бот: профиль (${what}) не обновлён: ${String((e as Error).message ?? e).slice(0, 200)}`);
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
    // кнопка меню одна на все языки
    await soft('menu', () => this.api('setChatMenuButton', { menu_button: { type: 'web_app', text: BOT_TEXT.ru.menu, web_app: { url: this.url() } } }));
  }

  /** Адрес игры для кнопок: метка src=tg (аналитика) и что открыть. */
  url(q: Record<string, string> = {}): string {
    return `${this.o.site}/?${new URLSearchParams({ src: 'tg', ...q }).toString()}`;
  }

  /** Не чаще PER_CHAT ответов за 10 секунд в один чат. */
  private allow(chat: number): boolean {
    const t = this.now();
    const xs = (this.sent.get(chat) ?? []).filter((x) => x > t - WINDOW_MS);
    if (xs.length >= PER_CHAT) {
      this.sent.set(chat, xs);
      return false;
    }
    xs.push(t);
    this.sent.set(chat, xs);
    if (this.sent.size > 5000) for (const [k, v] of this.sent) if (!v.some((x) => x > t - WINDOW_MS)) this.sent.delete(k);
    return true;
  }

  /** Одно обновление от Telegram. Ошибки не бросает — вебхук всегда отвечает 200. */
  async onUpdate(u: TgUpdate): Promise<void> {
    if (u?.inline_query) return this.onInline(u.inline_query);
    if (u?.chosen_inline_result) return this.onChosen(u.chosen_inline_result);
    if (u?.callback_query) return this.onButton(u.callback_query);
    const msg = u?.message;
    const text = typeof msg?.text === 'string' ? msg.text : '';
    if (!msg || !text.startsWith('/') || msg.from?.is_bot) return;
    // /start@ИмяБота r_КОД — в группах команда приходит с именем бота
    const [head, ...rest] = text.trim().split(/\s+/);
    const [cmd, at] = head.slice(1).split('@');
    if (at && this.username && at.toLowerCase() !== this.username.toLowerCase()) return;
    const arg = rest.join(' ');
    const t = BOT_TEXT[botLang(msg.from?.language_code)];
    const priv = msg.chat.type === 'private';
    // в группах кнопка web_app не разрешена — там ссылка на бота (откроет личный чат с кнопкой)
    const btn = (label: string, q: Record<string, string> = {}): Button =>
      priv ? { text: label, web_app: { url: this.url(q) } } : { text: label, url: this.username ? `https://t.me/${this.username}?start=${q.r ? `r_${q.r}` : 'play'}` : this.url(q) };
    let reply: { text: string; rows: Button[][] } | null = null;
    switch (cmd.toLowerCase()) {
      case 'start': {
        const code = /^r_([A-Za-z]{4})$/.exec(arg)?.[1]?.toUpperCase();
        const tag = /^g_([A-Za-z0-9]{8,16})$/.exec(arg)?.[1];
        if (code) reply = { text: t.invite, rows: [[btn(t.inviteButton, { r: code })]] };
        else if (tag) reply = { text: t.lobbyText, rows: [[btn(t.inviteButton, { g: tag })]] };
        else
          reply = {
            text: t.start,
            rows: [[btn(t.startButtons[0]), btn(t.startButtons[1], { friends: '1' })], ...(priv && !this.subs.has(msg.chat.id) ? [[{ text: t.remindButton, callback_data: 'remind' }]] : [])],
          };
        break;
      }
      case 'remind':
        if (!priv) return;
        reply = { text: this.subs.add(msg.chat.id, botLang(msg.from?.language_code), this.day()) ? t.remindOn : t.remindFull, rows: [] };
        break;
      case 'stop':
        if (!priv) return;
        this.subs.remove(msg.chat.id);
        reply = { text: t.remindOff, rows: [] };
        break;
      case 'friends':
        reply = { text: t.friends, rows: [[btn(t.startButtons[1], { friends: '1' })]] };
        break;
      case 'help':
        reply = { text: t.help, rows: [[btn(t.startButtons[0])]] };
        break;
    }
    if (!reply || !this.allow(msg.chat.id)) return;
    try {
      await this.api('sendMessage', {
        chat_id: msg.chat.id,
        text: reply.text,
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
        ...(reply.rows.length ? { reply_markup: { inline_keyboard: reply.rows } } : {}),
      });
    } catch (e) {
      // без чата и имени: только что не так (логи публичны через журнал Actions)
      this.log(`бот: ответ не ушёл: ${String((e as Error).message ?? e).slice(0, 200)}`);
    }
  }
  /** Сегодня по UTC (YYYY-MM-DD) — день задания для напоминаний. */
  private day(t = this.now()): string {
    return new Date(t).toISOString().slice(0, 10);
  }

  /** Кнопка «🔔 Напоминать» под приветствием. */
  private async onButton(q: NonNullable<TgUpdate['callback_query']>): Promise<void> {
    const t = BOT_TEXT[botLang(q.from?.language_code)];
    const chat = q.message?.chat;
    let note = '';
    if (q.data === 'remind' && chat?.type === 'private' && chat.id === q.from.id) {
      note = this.subs.add(chat.id, botLang(q.from.language_code), this.day()) ? t.remindOn : t.remindFull;
    }
    try {
      await this.api('answerCallbackQuery', { callback_query_id: q.id, text: note || undefined, show_alert: !!note });
    } catch (e) {
      this.log(`бот: кнопка не ответила: ${String((e as Error).message ?? e).slice(0, 200)}`);
    }
  }

  /**
   * Раз в день, с 18:00 по Москве: подписавшимся — новое задание дня с кнопкой «Играть».
   * Звать раз в несколько минут (main.ts); уходящий при выкладке экземпляр не зовёт. Заблокировал бота — отписан.
   */
  async remindTick(): Promise<number> {
    const t = this.now();
    const h = new Date(t).getUTCHours();
    if (this.reminding || h < REMIND_FROM_UTC || h >= REMIND_TO_UTC) return 0;
    this.reminding = true;
    const today = this.day(t);
    const task = dailyPick(today);
    let n = 0;
    try {
      for (const [chat, sub] of this.subs.due(today)) {
        const tx = BOT_TEXT[sub.lang];
        const text = tx.remind.replace('{task}', hfmt(HRY_DICTS[sub.lang].dailies[task.id], { n: task.n }));
        try {
          await this.api('sendMessage', {
            chat_id: chat,
            text,
            parse_mode: 'HTML',
            link_preview_options: { is_disabled: true },
            reply_markup: { inline_keyboard: [[{ text: tx.startButtons[0], web_app: { url: this.url({ from: 'remind' }) } }]] },
          });
          n++;
        } catch (e) {
          const m = String((e as Error).message ?? e);
          // бот заблокирован или чата нет — больше не пишем
          if (/blocked|deactivated|not found|kicked/i.test(m)) {
            this.subs.remove(chat);
            continue;
          }
          this.log(`бот: напоминание не ушло: ${m.slice(0, 200)}`);
        }
        this.subs.mark(chat, today);
        if (n % 50 === 0) this.subs.flush();
        // Telegram: не больше ~30 сообщений в секунду
        await new Promise((r) => setTimeout(r, 40));
      }
    } finally {
      this.subs.flush();
      this.reminding = false;
    }
    return n;
  }

  /** Карточку «Собрать комнату» отправили в чат: запомнить её, чтобы показывать там состав и итог. */
  private onChosen(c: NonNullable<TgUpdate['chosen_inline_result']>): void {
    const tag = /^lobby-([A-Za-z0-9]{8,16})$/.exec(c.result_id)?.[1];
    if (!tag || !c.inline_message_id) return;
    const t = this.now();
    if (this.cards.size >= CARDS_MAX) for (const [k, v] of this.cards) if (t - v.at > CARD_TTL_MS || this.cards.size >= CARDS_MAX) this.cards.delete(k);
    this.cards.set(tag, { id: c.inline_message_id, lang: botLang(c.from?.language_code), at: t, text: '', next: null, timer: null });
  }

  /** Текст живой карточки по состоянию комнаты. */
  cardText(s: CardState, lang: BotLang): string {
    const t = BOT_TEXT[lang];
    const esc = (x: string) => cardNick(x);
    const nicks = s.nicks.map(esc).join(', ');
    const n = String(s.nicks.length);
    if (s.playing) return t.cardPlay.replace('{nicks}', s.nicks.length < 4 ? `${nicks}, ${t.cardBots}` : nicks);
    if (s.winner === undefined) return t.cardLobby.replace('{n}', n).replace('{nicks}', nicks);
    const w = s.winner;
    const head = w ? t.cardWin.replace('{winner}', w.bot ? t.cardBot.replace('{clan}', HRY_DICTS[lang].clans[w.clan]?.name ?? '?') : esc(w.nick)) : t.cardDraw;
    return head + (s.nicks.length ? t.cardAgain.replace('{n}', n).replace('{nicks}', nicks) : t.cardEmpty);
  }

  /**
   * Комната с меткой поменялась: обновить карточку в чате (не чаще раза в cardDelay — Telegram ограничивает
   * правки, а лобби дёргается от каждого входа). Карточки нет (feedback выключен) — ничего.
   */
  roomCard(s: CardState): void {
    const c = this.cards.get(s.tag);
    if (!c) return;
    c.next = s;
    c.at = this.now();
    if (c.timer) return;
    c.timer = setTimeout(() => void this.flushCard(s.tag), this.o.cardDelay ?? 2500);
  }

  private async flushCard(tag: string): Promise<void> {
    const c = this.cards.get(tag);
    if (!c) return;
    c.timer = null;
    const s = c.next;
    c.next = null;
    if (!s) return;
    const text = this.cardText(s, c.lang);
    if (text === c.text) return;
    c.text = text;
    try {
      await this.api('editMessageText', {
        inline_message_id: c.id,
        text,
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
        reply_markup: { inline_keyboard: [[{ text: BOT_TEXT[c.lang].inviteButton, url: this.app(`g_${tag}`) }]] },
      });
    } catch (e) {
      const m = String((e as Error).message ?? e);
      if (!/not modified/i.test(m)) this.log(`бот: карточка не обновилась: ${m.slice(0, 200)}`);
    }
  }

  /** Ссылка, открывающая игру прямо в Telegram (главный Mini App бота) с параметром запуска. */
  private app(start: string): string {
    return this.username ? `https://t.me/${this.username}?startapp=${start}` : this.url();
  }

  /**
   * Inline-режим (@бот в любом чате, как у Массовки): «Собрать комнату» — карточка со своей меткой, все, кто
   * нажал «Войти», попадают в одну комнату; набран код — карточка этой комнаты; «Позвать в Хрюну» — просто игра.
   * В инлайн-сообщениях кнопки Mini App запрещены — кнопки-ссылки t.me/<бот>?startapp=… (нужен главный Mini App).
   */
  private async onInline(q: NonNullable<TgUpdate['inline_query']>): Promise<void> {
    const t = BOT_TEXT[botLang(q.from?.language_code)];
    const query = typeof q.query === 'string' ? q.query.trim() : '';
    const code = /^[A-Za-z]{4}$/.test(query) ? query.toUpperCase() : '';
    const tag = randomBytes(9).toString('base64').replace(/[^A-Za-z0-9]/g, '').slice(0, 12).padEnd(12, '0');
    const card = (id: string, title: string, description: string, text: string, button: string, start: string) => ({
      type: 'article',
      id,
      title,
      description,
      input_message_content: { message_text: text, parse_mode: 'HTML', link_preview_options: { is_disabled: true } },
      reply_markup: { inline_keyboard: [[{ text: button, url: this.app(start) }]] },
    });
    const results = [
      ...(code ? [card(`room-${code}`, t.roomTitle.replace('{code}', code), t.roomDesc, t.invite, t.inviteButton, `r_${code}`)] : []),
      card(`lobby-${tag}`, t.lobbyTitle, t.lobbyDesc, t.lobbyText, t.inviteButton, `g_${tag}`),
      card('play', t.playTitle, t.playDesc, t.playText, t.playButton, 'play'),
    ];
    try {
      await this.api('answerInlineQuery', {
        inline_query_id: q.id,
        results,
        // у каждой «Собрать комнату» своя метка — без кэша, иначе две компании попадут в одну комнату
        cache_time: 0,
        is_personal: true,
        button: { text: t.openApp, web_app: { url: this.url() } },
      });
    } catch (e) {
      this.log(`бот: inline не ответил: ${String((e as Error).message ?? e).slice(0, 200)}`);
    }
  }
}

/** Бот из окружения: нет ключа — нет бота (локально и в тестах). */
export function botFromEnv(env = process.env): HryBot | null {
  const token = env.HRYUNA_BOT_TOKEN?.trim();
  if (!token || !/^\d+:[\w-]{20,}$/.test(token)) return null;
  return new HryBot({ token, site: (env.HRY_SITE ?? 'https://dunesty.benobody.app').replace(/\/+$/, '') });
}
