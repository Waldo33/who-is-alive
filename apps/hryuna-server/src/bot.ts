import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { BOT_TEXT } from './bot-text';
import type { BotLang } from './bot-text';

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
}

type Button = { text: string; web_app: { url: string } } | { text: string; url: string };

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

  constructor(private readonly o: BotOptions) {
    this.f = o.fetch ?? fetch;
    this.now = o.now ?? Date.now;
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
    await this.api('setWebhook', { url: this.hookUrl, secret_token: this.hookSecret, allowed_updates: ['message', 'inline_query'], drop_pending_updates: false });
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
        else reply = { text: t.start, rows: [[btn(t.startButtons[0]), btn(t.startButtons[1], { friends: '1' })]] };
        break;
      }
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
        reply_markup: { inline_keyboard: reply.rows },
      });
    } catch (e) {
      // без чата и имени: только что не так (логи публичны через журнал Actions)
      this.log(`бот: ответ не ушёл: ${String((e as Error).message ?? e).slice(0, 200)}`);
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
