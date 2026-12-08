import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Вход в «Блиц-клуб» — только через Telegram (решение владельца: не анонимно). Mini App присылает
 * `initData`; подпись проверяем ключом бота по правилам Telegram:
 * secret = HMAC_SHA256("WebAppData", token), hash = HMAC_SHA256(secret, строки key=value по алфавиту через \n).
 * https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 */
export interface TgUser {
  /** Telegram id строкой — ключ игрока в учёте. */
  id: string;
  name: string;
  lang: string;
  username?: string;
  /** Параметр запуска (`startapp`): r_КОД, c_КОД. */
  start?: string;
  /** Метка источника из `startapp=s_<метка>` (funnel.ts) — подписана Telegram вместе с initData. */
  src?: string;
}

/** initData старше суток не принимаем: украденную строку нельзя крутить вечно. */
export const INIT_MAX_AGE_S = 24 * 3600;

export function verifyInitData(init: string, token: string, nowSec: number, maxAge = INIT_MAX_AGE_S): TgUser | null {
  if (!token || !init || init.length > 4096) return null;
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(init);
  } catch {
    return null;
  }
  const hash = params.get('hash');
  if (!hash || !/^[0-9a-f]{64}$/.test(hash)) return null;
  const pairs: string[] = [];
  for (const [k, v] of params) if (k !== 'hash') pairs.push(`${k}=${v}`);
  pairs.sort();
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  const want = createHmac('sha256', secret).update(pairs.join('\n')).digest();
  const got = Buffer.from(hash, 'hex');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  const date = Number(params.get('auth_date'));
  if (!Number.isFinite(date) || nowSec - date > maxAge || date - nowSec > 300) return null;
  let u: { id?: unknown; first_name?: unknown; last_name?: unknown; username?: unknown; language_code?: unknown };
  try {
    u = JSON.parse(params.get('user') ?? 'null') as typeof u;
  } catch {
    return null;
  }
  if (!u || typeof u.id !== 'number' || !Number.isSafeInteger(u.id) || u.id <= 0) return null;
  const name = [u.first_name, u.last_name].filter((x) => typeof x === 'string' && x).join(' ');
  const start = params.get('start_param') ?? undefined;
  return {
    id: String(u.id),
    name: name || (typeof u.username === 'string' ? u.username : '') || 'Игрок',
    lang: typeof u.language_code === 'string' ? u.language_code.slice(0, 8) : 'en',
    username: typeof u.username === 'string' ? u.username.slice(0, 64) : undefined,
    start: start && /^[a-z]_[A-Za-z0-9]{4,16}$/.test(start) ? start : undefined,
    src: start ? /^s_([a-z0-9]{1,16})$/i.exec(start)?.[1]?.toLowerCase() : undefined,
  };
}

/** Подписать initData (тесты и локальная разработка — тем же ключом, что проверяет сервер). */
export function signInitData(fields: Record<string, string>, token: string): string {
  const pairs = Object.entries(fields)
    .map(([k, v]) => `${k}=${v}`)
    .sort();
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  const hash = createHmac('sha256', secret).update(pairs.join('\n')).digest('hex');
  const p = new URLSearchParams(fields);
  p.set('hash', hash);
  return p.toString();
}

/**
 * Разработка без Telegram: `BLITZ_DEV_AUTH=1` и НЕТ ключа бота — тогда `dev:<id>:<имя>` пускает.
 * На проде ключ бота есть всегда, и обход выключен сам (проверяет test/auth.test.ts).
 */
export function devUser(init: string, env: { devAuth: boolean; token: string }): TgUser | null {
  if (!env.devAuth || env.token) return null;
  const m = /^dev:(\d{1,12}):(.{1,32})$/.exec(init);
  return m ? { id: `dev${m[1]}`, name: m[2], lang: 'ru' } : null;
}

/** Имя для стола: без управляющих и невидимых символов, ссылок и @, до 16 знаков. */
export function cleanNick(s: string, fallback: string): string {
  const t = s
    .normalize('NFC')
    .replace(/[\p{C}\p{Zl}\p{Zp}\u200B-\u200F\u2060-\u206F\uFEFF]/gu, '')
    .replace(/@/g, '')
    .replace(/https?:\/\/\S*/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 16)
    .trim();
  return t || fallback;
}

/** Имя из Telegram для стола — только первое слово («Анна Мария Петрова» → «Анна»): длинные имена не влезают. */
export function tgNick(s: string, fallback: string): string {
  const t = cleanNick(s, '');
  return t.split(' ').find((w) => /[\p{L}\p{N}]/u.test(w)) ?? (t || fallback);
}

/** Грубые корни — ник с ними не принимаем (видят соперники и таблица дня). Сравнение без пробелов и точек. */
const RUDE = ['хуй', 'хуе', 'хуё', 'хуя', 'пизд', 'ебат', 'ебан', 'ёбан', 'ебл', 'бля', 'сука', 'мудак', 'мудил', 'гандон', 'пидор', 'пидар', 'шлюх', 'fuck', 'shit', 'cunt', 'bitch', 'nigg', 'fag', 'whore'];

export function rudeNick(s: string): boolean {
  const t = s
    .toLowerCase()
    .replace(/[\s._\-*]/g, '')
    .replace(/0/g, 'o')
    .replace(/[@4]/g, 'a')
    .replace(/3/g, 'e')
    .replace(/1/g, 'i')
    .replace(/[xх]y[йиеёя]/g, (w) => 'ху' + w.slice(2));
  return RUDE.some((r) => t.includes(r));
}
