import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, Server } from 'node:http';
import { randomInt } from 'node:crypto';
import { WebSocketServer } from 'ws';
import type { RawData, WebSocket } from 'ws';
import { PM_ENTRY, Rng, isMate1, dailySet, dayOf, newPm, pmFriend, pmFriendReady, pmPhase } from '@kto/blitz-core';
import type { Bank, ServerMsg } from '@kto/blitz-core';
import { CARD_ID, CARD_MAX_BYTES, Cards, isJpeg } from './cards';
import { REPLAY_ID, Replays, metaOf, sendFile } from './replays';
import type { ReplayMeta } from './replays';
import { cleanNick, devUser, tgNick, rudeNick, verifyInitData } from './auth';
import { funnelMetrics, markBack, sourceOf } from './funnel';

/** Смен ника в сутки. */
const NICK_PER_DAY = 5;
import type { TgUser } from './auth';
import { ErrorBook, oneLine } from './errors';
import { ClientMsg } from './proto';
import { applyEvent, applyMatch, dailyBoard, profileOf } from './results';
import { Room, Rooms } from './room';
import type { Conn } from './room';
import { Run, challengeSet } from './runs';
import type { PlayerRec, Store } from './store';

/**
 * Игровой сервер «Блиц-клуба» — отдельная служба (как Хрюна), с Массовкой не делит ничего, кроме машины.
 * Слушает 127.0.0.1, снаружи — Caddy (blitz.benobody.app). HTTP: /health, /tg/hook (бот), /v1/errors (ошибки
 * с телефонов), /internal/*; изнутри машины (сторож и метрики через туннель из Нидерландов) — /metrics,
 * /tg/status, GET /internal/errors.
 * WebSocket /ws: первым сообщением — hello с initData Telegram, без него ничего не работает.
 */
export const VERSION = process.env.BLITZ_VERSION ?? 'dev';
export const MAX_PLAYERS = Number(process.env.BLITZ_MAX_PLAYERS) || 200;

/**
 * Потолок памяти своей службы (MemoryMax в infra/blitz/site.sh) — из cgroup v2: /proc/self/cgroup даёт путь
 * службы, /sys/fs/cgroup/<путь>/memory.max — лимит. Нет лимита или не Linux — 0 (сторож берёт 512 МБ).
 */
export function memoryLimit(read: (p: string) => string = (p) => readFileSync(p, 'utf8')): number {
  try {
    const path = /^0::(\/[^\s]*)$/m.exec(read('/proc/self/cgroup'))?.[1];
    if (!path || path.includes('..')) return 0;
    const v = read(`/sys/fs/cgroup${path}/memory.max`).trim();
    return /^\d+$/.test(v) ? Number(v) : 0;
  } catch {
    return 0;
  }
}
const MEMORY_LIMIT = memoryLimit();
/**
 * Соединений с одного адреса. За одним адресом бывают тысячи людей (мобильные операторы, VPN, вайфай кафе) —
 * это грубая страховка от ботов, как у Массовки (CONNS_PER_IP = 200, docs/infra-plan.md › этап 4). Войти без
 * подписи Telegram всё равно нельзя, а общий потолок — BLITZ_MAX_PLAYERS. Было 8: при всплеске девятый игрок
 * одного оператора получил бы отказ (docs/blitz.md › Взлёт).
 */
export const PER_IP = 200;
/** Сообщений в секунду: больше — выбрасываем, втрое больше — закрываем. */
const MSG_PER_SEC = 20;
/** Готовых карточек shareMessage — не больше 10 в минуту на игрока (каждая — запрос к Telegram). */
const SHARE_PER_MIN = 10;
/** Картинок результата с одного адреса в минуту (POST /v1/card — до 600 КБ каждая). */
const CARDS_PER_MIN = 10;
/** «Видео партии» — не больше стольких роликов на игрока в час. */
const REPLAYS_PER_HOUR = 12;
/** Отчётов об ошибках с одного адреса в минуту (POST /v1/errors — без входа, кто угодно). */
const ERRORS_PER_MIN = 10;
/** Сколько ждать, пока доиграются матчи (матч — до ~10 минут). */
export const DRAIN_MAX_MS = 15 * 60_000;

/** Бот — то, что серверу нужно от него (bot.ts); в тестах — подделка. */
export interface BotLike {
  prizeBalance?(): Promise<number>;
  sendPrize?(id: string): Promise<boolean>;
  username: string;
  emoji: Record<string, string>;
  packName(uid: string): string;
  verify(secret: unknown): boolean;
  onUpdate(u: unknown): Promise<void>;
  /** Проверить пак игрока и выдать новые стикеры. */
  stickers(uid: string): Promise<void> | void;
  /** Владельцу вызова — результат друга. */
  challengeDone(owner: string, nick: string, ms: number, ownerMs: number): void;
  /** Готовая карточка «Позвать»/«Вызов» для WebApp.shareMessage. */
  prepare?(uid: string, query: string, lang: 'ru' | 'en'): Promise<string | null>;
  /** Готовое сообщение с картинкой результата (карточка из cards.ts). */
  preparePhoto?(uid: string, query: string, lang: 'ru' | 'en', card: string): Promise<string | null>;
  /** Готовое сообщение с «Видео партии» (replays.ts): подпись — из meta сервера. */
  prepareVideo?(uid: string, id: string, meta: ReplayMeta): Promise<string | null>;
  /** Вебхук на месте и очередь Telegram — сторожу (GET /tg/status). */
  status?(): Promise<Record<string, unknown>>;
  /** Счётчики для /metrics. */
  stats?: Record<string, number>;
}

/** Счётчики с запуска процесса — для /metrics (сбрасываются выкладкой; в Grafana — increase). */
export interface Stats {
  logins: number;
  matchesPeople: number;
  matchesAi: number;
  matchSeats: number;
  daily: number;
  challengesNew: number;
  challengesReplies: number;
  rejected: number;
  /** Готовых сообщений с «Видео партии» (кнопка «Отправить»). */
  replaysShared: number;
  /** Новые игроки по источнику (воронка, funnel.ts). */
  newBySrc: Record<string, number>;
}

export interface BlitzServer {
  http: Server;
  rooms: Rooms;
  runs: Map<string, Run>;
  draining: boolean;
  stats: Stats;
  errors: ErrorBook;
  close(): Promise<void>;
}

/** Подписку проверяет тот же бот Массовки, который проводит жеребьёвку. */
export type MembershipResult = boolean | null | 'organizer';
export async function channelMembership(id: number, transport: typeof fetch = fetch): Promise<MembershipResult> {
  const res = await transport('http://127.0.0.1:8080/internal/tg/membership', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id }),
    signal: AbortSignal.timeout(5000), redirect: 'error',
  });
  if (!res.ok) return null;
  const { subscribed, organizer } = await res.json() as { subscribed?: unknown; organizer?: unknown };
  if (organizer === true) return 'organizer';
  return typeof subscribed === 'boolean' ? subscribed : null;
}

export interface ServerOpts {
  membership?: (id: number) => Promise<MembershipResult>;
  bank: Bank;
  store: Store;
  /** Ключ бота: им проверяем initData. */
  token: string;
  /** BLITZ_DEV_AUTH=1 — вход без Telegram, только если ключа нет. */
  devAuth?: boolean;
  bot?: BotLike | null;
  tick?: boolean;
  maxPlayers?: number;
  onDrained?: () => void;
  now?: () => number;
  errors?: ErrorBook;
  /** Картинки результата для Telegram; нет — в памяти. */
  cards?: Cards;
  /** «Видео партии»; нет — роликов нет. */
  replays?: Replays;
}

/** Внутренние маршруты — только изнутри машины и не через Caddy (он ставит X-Forwarded-For). */
export function internal(req: IncomingMessage): boolean {
  const a = req.socket.remoteAddress ?? '';
  return (a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1') && !req.headers['x-forwarded-for'];
}

/**
 * Изнутри машины, в том числе через внутренний вход Caddy :8279 (туннель из Нидерландов: Caddy ставит
 * X-Forwarded-For 127.0.0.1). Только для чтения (метрики, состояние бота, список ошибок); снаружи Caddy
 * ставит в X-Forwarded-For адрес игрока, подделать его нельзя.
 */
export function local(req: IncomingMessage): boolean {
  const loop = (x: string) => x === '127.0.0.1' || x === '::1' || x === '::ffff:127.0.0.1';
  if (!loop(req.socket.remoteAddress ?? '')) return false;
  const xff = req.headers['x-forwarded-for'];
  const first = (Array.isArray(xff) ? xff[0] : xff)?.split(',')[0]?.trim();
  return !first || loop(first);
}

function ipOf(req: IncomingMessage): string {
  const xff = req.headers['x-forwarded-for'];
  const first = (Array.isArray(xff) ? xff[0] : xff)?.split(',')[0]?.trim();
  return first || req.socket.remoteAddress || '-';
}

/** Тело запроса как есть, не больше max байт. */
function raw(req: IncomingMessage, max: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const parts: Buffer[] = [];
    // лишнее дочитываем впустую, чтобы успеть ответить 413 (снаружи тело и так режет Caddy)
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size <= max) parts.push(c);
    });
    req.on('end', () => (size > max ? reject(new Error('too_big')) : resolve(Buffer.concat(parts))));
    req.on('error', reject);
  });
}

function body(req: IncomingMessage, max = 64 * 1024): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const parts: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > max) {
        reject(new Error('too_big'));
        req.destroy();
      } else parts.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(parts).toString('utf8') || 'null'));
      } catch {
        reject(new Error('bad_json'));
      }
    });
    req.on('error', reject);
  });
}

const CH_ABC = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function makeServer(o: ServerOpts): BlitzServer {
  const now = o.now ?? Date.now;
  const { store, bank } = o;
  let drainTo = '';
  const errors = o.errors ?? new ErrorBook(VERSION, now);
  const cards = o.cards ?? new Cards(null, now);
  const replays = o.replays ?? new Replays(null, null, now);
  const stats: Stats = { logins: 0, matchesPeople: 0, matchesAi: 0, matchSeats: 0, daily: 0, challengesNew: 0, challengesReplies: 0, rejected: 0, replaysShared: 0, newBySrc: {} };
  /** Ошибка сервера: в трекер и в журнал (первый случай группы и дальше каждый сотый — без потока строк). */
  const fail = (what: string, e: unknown) => {
    const g = errors.capture('server', e);
    if (!g || g.n === 1 || g.n % 100 === 0) console.log(`${what} (${g?.n ?? '?'}): ${oneLine(String((e as Error)?.stack ?? e), 600)}`);
  };
  const self: BlitzServer = {
    http: null as unknown as Server,
    rooms: null as unknown as Rooms,
    runs: new Map(),
    draining: false,
    stats,
    errors,
    close: () => Promise.resolve(),
  };
  /** «Новогодний розыгрыш»: приведённый сыграл свои 3 раза — засчитать друга тому, кто привёл (один раз). */
  const pmFriendCheck = (rec: PlayerRec, t: number) => {
    const by = rec.pm?.refBy;
    if (!rec.pm || !by || !pmFriendReady(rec.pm)) return;
    rec.pm = { ...rec.pm, refPaid: true };
    const host = store.player(by);
    if (host) host.pm = pmFriend(host.pm, t).s;
    store.save();
  };
  /** Кто привёл новичка: хозяин стола `r_КОД` или автор вызова `c_КОД` из параметра запуска. */
  const refOf = (start: string | undefined, t: number): string | undefined => {
    const r = /^r_([A-Z]{4})$/.exec(start ?? '')?.[1];
    const table = /^i_([a-f0-9]{24})$/.exec(start ?? '')?.[1];
    if (r || table) {
      const room = r ? rooms.get(r) : rooms.byInlineKey(table!);
      const h = room?.seats[room.host];
      return h && !h.ai ? h.uid : undefined;
    }
    const c = /^c_([A-Za-z0-9]{6})$/.exec(start ?? '')?.[1];
    return c ? store.challenge(c, t)?.owner : undefined;
  };
  const rooms = new Rooms({
    bank,
    error: (e) => fail('ошибка в шаге стола', e),
    // воронка: первая партия новичка (и против ИИ, и с друзьями)
    started: (room: Room) => {
      const t = now();
      store.atomic(() => {
        for (const seat of room.humans) {
          const f = store.player(seat.uid)?.fun;
          if (f?.done && !f.second) f.second = t;
          if (f && !f.start) f.start = t;
        }
      });
    },
    end: (room: Room, m) => {
      const t = now();
      const reqs = room.seats.map((s, i) =>
        s.ai
          ? null
          : {
              uid: s.uid,
              summary: m.summary(i),
              start: { puzzleRating: s.puzzleRating ?? s.rating, games: s.games },
              rivals: room.seats.filter((x, k) => k !== i && !x.ai).map((x) => ({ id: x.uid, nick: x.nick, won: m.winner === room.seats.indexOf(x) })),
            },
      );
      const { fresh, data } = store.recordMatch(room.matchId, reqs, () => reqs.map((r) => {
        if (!r) return null;
        const rec = store.player(r.uid);
        if (!rec) throw new Error('Нет участника матча');
        const result = applyMatch(rec, r.summary, t, r.rivals, r.start);
        pmFriendCheck(rec, t);
        return { result, games: rec.games, puzzleRating: rec.puzzleRating };
      }));
      if (fresh) {
        const people = room.humans.length;
        if (people > 1) stats.matchesPeople++;
        else stats.matchesAi++;
        stats.matchSeats += people;
        setTimeout(() => {
          reqs.forEach((r, i) => {
            if (!r) return;
            if (data[i]?.result.stickers.length) o.bot?.stickers(r.uid);
            const c = users.get(r.uid);
            if (c) me(c, r.uid);
          });
        }, 50);
      }
      return data.map((saved, i) => {
        if (!saved) return null;
        const player = m.players[i];
        player.rating = saved.result.rating;
        player.games = saved.games;
        player.puzzleRating = saved.puzzleRating ?? player.puzzleRating;
        return saved.result;
      });
    },
  });
  self.rooms = rooms;
  const runs = self.runs;
  const users = new Map<string, Conn>();
  const perIp = new Map<string, number>();
  let drainTimer: ReturnType<typeof setInterval> | null = null;

  /** Забеги, переданные соседу (или передаются сейчас). */
  const handing = new Set<string>();
  const drainStep = (until: number) => {
    // лобби — к соседу (телефон переподключится и войдёт заново); матчи доигрываются
    for (const r of [...rooms.rooms.values()]) if (r.phase !== 'match') r.moveOut();
    for (const [uid, c] of users) if (roomOf.get(c)?.phase !== 'match' && !runs.has(uid)) c.send({ t: 'move' });
    // забеги: сначала передать соседу (задача, время, штрафы), потом переподключить телефон;
    // сосед не принял — доигрывает здесь, как матч
    for (const [uid, run] of runs) {
      if (handing.has(uid)) continue;
      handing.add(uid);
      void fetch(`${drainTo}/internal/run`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uid, run: run.snap(Date.now()) }) })
        .then((r) => {
          if (!r.ok || runs.get(uid) !== run) return;
          runs.delete(uid);
          users.get(uid)?.send({ t: 'move' });
        })
        .catch(() => undefined);
    }
    const playing = [...rooms.rooms.values()].some((r) => r.phase === 'match') || [...runs.keys()].some((u) => users.has(u));
    if (!playing || (Date.now() > until && ![...rooms.rooms.values()].some((r) => r.saving))) {
      if (drainTimer) clearInterval(drainTimer);
      drainTimer = null;
      store.flush();
      o.onDrained?.();
    }
  };

  const http = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://local');
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    const send = (code: number, j: unknown) => {
      res.statusCode = code;
      res.end(JSON.stringify(j));
    };
    // локальная разработка (сайт на :3140, сервер на :8290): картинке результата нужен CORS
    if (o.devAuth && !o.token) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Headers', 'x-init, content-type');
      if (req.method === 'OPTIONS') return send(204, {});
    }
    if (req.method === 'GET' && url.pathname === '/health') {
      return send(200, { ok: true, storage: 'sqlite-v1', version: VERSION, players: users.size, rooms: rooms.rooms.size, draining: self.draining, bot: o.bot?.username || undefined, bank: bank.size });
    }
    // метрики, состояние бота, список ошибок — только изнутри машины (сторож и VictoriaMetrics через туннель)
    if (req.method === 'GET' && url.pathname === '/metrics' && local(req)) {
      res.setHeader('Content-Type', 'text/plain; version=0.0.4');
      res.statusCode = 200;
      return res.end(metrics());
    }
    if (req.method === 'GET' && url.pathname === '/tg/status' && local(req)) {
      if (!o.bot?.status) return send(200, { bot: null });
      void o.bot.status().then(
        (j) => send(200, j),
        (e: unknown) => send(200, { bot: o.bot?.username ?? null, webhook: false, lastError: oneLine(String((e as Error)?.message ?? e), 200) }),
      );
      return;
    }
    if (req.method === 'GET' && url.pathname === '/internal/errors' && local(req)) {
      const since = Number(url.searchParams.get('since')) || 0;
      return send(200, { version: VERSION, now: now(), groups: errors.list(since) });
    }
    // ошибки JS с телефонов (apps/blitz-web/src/errors.ts): без входа, поэтому с лимитом по адресу,
    // текст — чужой: в журнал одной строкой и в счётчик, в чат тревог — только частота
    if (req.method === 'POST' && url.pathname === '/v1/errors') {
      const ip = ipOf(req);
      if (!errRate.hit(ip, now())) return send(429, { error: 'rate_limited' });
      void body(req, 4096).then(
        (j) => {
          const r = (j ?? {}) as { m?: unknown; at?: unknown; v?: unknown };
          const msg = typeof r.m === 'string' ? oneLine(r.m, 300) : '';
          if (!msg) return send(400, { error: 'bad_msg' });
          const at = typeof r.at === 'string' ? oneLine(r.at, 160) : '';
          const v = typeof r.v === 'string' && /^[0-9a-f]{4,40}$/.test(r.v) ? r.v : '';
          const g = errors.capture('web', new Error(msg), at || 'телефон');
          console.log(`client_error ${JSON.stringify({ error: msg, at, fp: g?.fp ?? '', build: v })}`);
          send(200, { ok: true });
        },
        () => send(400, { error: 'bad_msg' }),
      );
      return;
    }
    // «Видео партии» и обложка — Telegram и телефон берут по ссылке (адрес случайный, живёт 2 суток; Range — для iPhone)
    const replayPath = /^\/replay\/([A-Za-z0-9_-]{16})\.(mp4|jpg)$/.exec(url.pathname);
    if ((req.method === 'GET' || req.method === 'HEAD') && replayPath && REPLAY_ID.test(replayPath[1])) {
      const ext = replayPath[2] as 'mp4' | 'jpg';
      const f = replays.file(replayPath[1], ext);
      if (!f) return send(404, { error: 'not_found' });
      return sendFile(req, res, f, ext === 'mp4' ? 'video/mp4' : 'image/jpeg');
    }
    // картинка результата — Telegram забирает её по ссылке из сообщения (адрес случайный, живёт 2 суток)
    const cardPath = /^\/card\/([A-Za-z0-9_-]{16})\.jpg$/.exec(url.pathname);
    if (req.method === 'GET' && cardPath && CARD_ID.test(cardPath[1])) {
      const buf = cards.get(cardPath[1]);
      if (!buf) return send(404, { error: 'not_found' });
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.statusCode = 200;
      return res.end(buf);
    }
    if (req.method === 'POST' && url.pathname === '/v1/membership') {
      const t = now();
      const init = req.headers['x-init'];
      const user = typeof init === 'string' && verifyInitData(init, o.token, Math.floor(t / 1000));
      if (!user) return send(401, { error: 'auth' });
      if (pmPhase(t) !== 'on') return send(200, { subscribed: null });
      if (!membershipRate.hit(user.id, t)) return send(429, { error: 'rate_limited' });
      return void (o.membership ?? channelMembership)(Number(user.id)).then(
        (subscribed) => send(200, subscribed === 'organizer' ? { subscribed: null, organizer: true } : { subscribed }),
        () => send(200, { subscribed: null }),
      );
    }
    // картинка результата с телефона → готовое сообщение с фото для shareMessage. Вход — initData в заголовке;
    // делиться можно только своим (свой вызов, свой ответ на вызов, свой задачник), подпись считает бот из учёта
    if (req.method === 'POST' && url.pathname === '/v1/card') {
      const ip = ipOf(req);
      const t = now();
      if (!cardRate.hit(ip, t)) return send(429, { error: 'rate_limited' });
      const init = req.headers['x-init'];
      const user = typeof init === 'string' ? (verifyInitData(init, o.token, Math.floor(t / 1000)) ?? devUser(init, { devAuth: !!o.devAuth, token: o.token })) : null;
      const rec = user ? store.player(user.id) : undefined;
      if (!user || !rec) return send(401, { error: 'auth' });
      const q = url.searchParams.get('q') ?? '';
      const ch = /^c_([A-Za-z0-9]{6})$/.exec(q)?.[1];
      const c = ch ? store.challenge(ch, t) : undefined;
      const mine = ch ? !!c && (c.owner === user.id || c.tries[user.id] !== undefined) : q === 'd' && rec.daily?.day === dayOf(t);
      if (!mine) return send(403, { error: 'not_yours' });
      const bot = o.bot;
      void raw(req, CARD_MAX_BYTES).then(
        (buf) => {
          if (!isJpeg(buf)) return send(400, { error: 'bad_image' });
          // нет бота или делится слишком часто — телефон пойдёт старым путём (ссылка без картинки)
          if (!bot?.preparePhoto || !shareRate.hit(user.id, t)) return send(200, { id: null });
          const id = cards.put(buf);
          return bot.preparePhoto!(user.id, q, rec.lang === 'en' ? 'en' : 'ru', id).then(
            (pid) => send(200, { id: pid }),
            (e: unknown) => {
              errors.capture('bot', e, 'бот › карточка');
              send(200, { id: null });
            },
          );
        },
        () => send(413, { error: 'too_big' }),
      );
      return;
    }
    if (req.method === 'POST' && url.pathname === '/tg/hook' && o.bot?.verify(req.headers['x-telegram-bot-api-secret-token'])) {
      const bot = o.bot;
      void body(req).then(
        (u) => {
          // Подтверждаем чек только после записи. Telegram повторит доставку при сбое SQLite.
          if ((u as { message?: { successful_payment?: unknown } } | null)?.message?.successful_payment) {
            void bot.onUpdate(u).then(() => send(200, { ok: true }), () => send(503, { error: 'receipt' }));
          } else {
            send(200, { ok: true });
            void bot.onUpdate(u);
          }
        },
        () => send(400, { error: 'bad_msg' }),
      );
      return;
    }
    if (req.method === 'POST' && url.pathname.startsWith('/internal/') && internal(req)) {
      void body(req).then(
        (j) => {
          if (url.pathname === '/internal/drain') {
            const to = (j as { to?: unknown } | null)?.to;
            if (typeof to !== 'string' || !/^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(to)) return send(400, { error: 'bad_msg' });
            if (!self.draining) {
              self.draining = true;
              drainTo = to;
              store.flush();
              const until = Date.now() + DRAIN_MAX_MS;
              drainTimer = setInterval(() => drainStep(until), 1000);
              drainStep(until);
            }
            return send(200, { ok: true, playing: [...rooms.rooms.values()].filter((r) => r.phase === 'match').length });
          }
          if (url.pathname === '/internal/run') {
            // забег от уходящего соседа: игрок переподключится сюда и продолжит с той же задачи
            const a = j as { uid?: unknown; run?: unknown } | null;
            const run = a && typeof a.uid === 'string' && a.uid.length <= 64 ? Run.fromSnap(a.run, bank, Date.now()) : null;
            if (!a || !run) return send(400, { error: 'bad_msg' });
            runs.set(a.uid as string, run);
            return send(200, { ok: true });
          }
          if (url.pathname === '/internal/premiere/balance' && o.bot?.prizeBalance) {
            void o.bot.prizeBalance().then((amount) => send(200, { amount }), () => send(502, { error: 'no_balance' }));
            return;
          }
          if (url.pathname === '/internal/premiere/send' && o.bot?.sendPrize) {
            const id = (j as { id?: unknown } | null)?.id;
            if (typeof id !== 'string' || !/^[0-9a-f]{48}$/.test(id)) return send(400, { error: 'bad_msg' });
            void o.bot.sendPrize(id).then((sent) => send(200, { sent }), () => send(502, { error: 'unconfirmed' }));
            return;
          }
          if (url.pathname === '/internal/premiere') {
            // участники розыгрыша для жеребьёвки (её ведёт сервер Массовки, apps/server/src/shop.ts › premiereAdmin)
            return send(200, { list: store.pmEntrants(PM_ENTRY) });
          }
          if (url.pathname === '/internal/reload') {
            store.reload();
            return send(200, { ok: true });
          }
          send(404, { error: 'not_found' });
        },
        () => send(400, { error: 'bad_msg' }),
      );
      return;
    }
    send(404, { error: 'not_found' });
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 8192 });
  http.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://local');
    const ip = ipOf(req);
    if (url.pathname !== '/ws' || (perIp.get(ip) ?? 0) >= PER_IP || users.size >= (o.maxPlayers ?? MAX_PLAYERS)) {
      stats.rejected++;
      socket.end('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n');
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => onConn(ws, ip));
  });

  const roomOf = new Map<Conn, Room>();

  /** Окно «не больше N за минуту» по ключу (игрок или адрес). */
  const perMinute = (limit: number) => {
    const seen = new Map<string, number[]>();
    return {
      hit(key: string, t: number): boolean {
        const a = (seen.get(key) ?? []).filter((x) => t - x < 60_000);
        if (a.length >= limit) return false;
        a.push(t);
        seen.set(key, a);
        if (seen.size > 10_000) seen.clear();
        return true;
      },
    };
  };
  const errRate = perMinute(ERRORS_PER_MIN);
  const membershipRate = perMinute(12);
  const cardRate = perMinute(CARDS_PER_MIN);
  /** Роликов на игрока в час (монтаж — секунды процессора). */
  const replayHits = new Map<string, number[]>();
  const replayRate = {
    hit(uid: string, t: number): boolean {
      const a = (replayHits.get(uid) ?? []).filter((x) => t - x < 3600_000);
      if (a.length >= REPLAYS_PER_HOUR) return false;
      a.push(t);
      replayHits.set(uid, a);
      if (replayHits.size > 10_000) replayHits.clear();
      return true;
    },
  };

  /** Метрики в формате Prometheus: сейчас (онлайн, столы), с запуска (счётчики), по учёту (игроки за день). */
  const metrics = (): string => {
    const t = now();
    const day = dayOf(t);
    let registered = 0;
    let new24 = 0;
    let today = 0;
    let week = 0;
    let streak3 = 0;
    let chats = 0;
    for (const p of store.allPlayers()) {
      registered++;
      if (t - p.created < 24 * 3600_000) new24++;
      if (p.streak.last === day) today++;
      if (p.streak.last > day - 7) week++;
      if (p.streak.days >= 3 && p.streak.last >= day - 1) streak3++;
      if (p.chat) chats++;
    }
    let playing = 0;
    for (const r of rooms.rooms.values()) if (r.phase === 'match') playing++;
    const peak = rooms.peak;
    rooms.peak = 0;
    const mem = process.memoryUsage();
    const color = /^(blue|green)$/.test(process.env.BLITZ_COLOR ?? '') ? process.env.BLITZ_COLOR : 'dev';
    const l = [
      `blitz_info{version="${VERSION.replace(/[^0-9a-zA-Z._-]/g, '')}",color="${color}"} 1`,
      `blitz_players_online ${users.size}`,
      `blitz_players_limit ${o.maxPlayers ?? MAX_PLAYERS}`,
      `blitz_rooms ${rooms.rooms.size}`,
      `blitz_rooms_limit ${rooms.maxRooms}`,
      `blitz_rooms_playing ${playing}`,
      `blitz_runs_active ${runs.size}`,
      `blitz_draining ${self.draining ? 1 : 0}`,
      `blitz_step_ms_max ${peak.toFixed(3)}`,
      `blitz_logins_total ${stats.logins}`,
      `blitz_matches_total{with="people"} ${stats.matchesPeople}`,
      `blitz_matches_total{with="ai"} ${stats.matchesAi}`,
      `blitz_match_seats_total ${stats.matchSeats}`,
      `blitz_daily_runs_total ${stats.daily}`,
      `blitz_challenges_total{kind="new"} ${stats.challengesNew}`,
      `blitz_challenges_total{kind="reply"} ${stats.challengesReplies}`,
      `blitz_ws_rejected_total ${stats.rejected}`,
      `blitz_replays_total{state="asked"} ${replays.stats.asked}`,
      `blitz_replays_total{state="made"} ${replays.stats.made}`,
      `blitz_replays_total{state="failed"} ${replays.stats.failed}`,
      `blitz_replays_total{state="shared"} ${stats.replaysShared}`,
      `blitz_replay_last_ms ${replays.stats.lastMs}`,
      ...Object.entries(stats.newBySrc).map(([k, v]) => `blitz_new_players_total{src="${k}"} ${v}`),
      ...funnelMetrics(store.allPlayers(), t),
      ...Object.entries(errors.total).map(([k, v]) => `blitz_errors_total{source="${k}"} ${v}`),
      `blitz_error_groups ${errors.groups.size}`,
      `blitz_players_registered ${registered}`,
      `blitz_players_new_24h ${new24}`,
      `blitz_players_active_today ${today}`,
      `blitz_players_active_7d ${week}`,
      `blitz_players_streak3 ${streak3}`,
      `blitz_bot_chats ${chats}`,
      `blitz_daily_today ${store.dailyRows(day).length}`,
      `blitz_challenges_open ${store.challengeCount}`,
      ...Object.entries(o.bot?.stats ?? {}).map(([k, v]) => `blitz_bot_${k.replace(/[^a-z_]/g, '')}_total ${v}`),
      `blitz_memory_rss_bytes ${mem.rss}`,
      `blitz_memory_heap_bytes ${mem.heapUsed}`,
      `blitz_memory_limit_bytes ${MEMORY_LIMIT}`,
      `blitz_uptime_seconds ${Math.round(process.uptime())}`,
    ];
    return l.join('\n') + '\n';
  };

  const shares = new Map<string, number[]>();
  const shareRate = {
    hit(uid: string, t: number): boolean {
      const a = (shares.get(uid) ?? []).filter((x) => t - x < 60_000);
      if (a.length >= SHARE_PER_MIN) return false;
      a.push(t);
      shares.set(uid, a);
      if (shares.size > 10_000) shares.clear();
      return true;
    },
  };

  const me = (c: Conn, uid: string) => {
    const rec = store.player(uid);
    if (!rec) return;
    const bot = o.bot?.username || undefined;
    c.send({
      t: 'me',
      p: profileOf(rec, store, now()),
      bot,
      emoji: o.bot?.emoji,
      pack: rec.pack?.length && bot ? o.bot?.packName(uid) : undefined,
      packRefresh: !!bot,
    });
  };

  /** Задания дня по забегу: без ошибок (Задачник), быстрее 60 с (вызов), задача быстрее 5 с. true — выданы стикеры. */
  const runEvents = (rec: PlayerRec, run: Run, t: number, pm: { n: number }): boolean => {
    const ids: string[] = [];
    if (run.kind === 'daily' && run.wrongs === 0) ids.push('dailyClean');
    if (run.kind === 'challenge' && run.total <= 60_000) ids.push('challenge60');
    if (run.times.some((x) => x > 0 && x <= 5000)) ids.push('fast5');
    let got = false;
    for (const id of ids) {
      const ev = applyEvent(rec, id, t);
      pm.n += ev.pmGain;
      got = ev.stickers.length > 0 || got;
    }
    return got;
  };

  /** Забег кончился: записать и ответить. */
  const runDone = (c: Conn, uid: string, run: Run) => {
    const after: (() => void)[] = [];
    const send = (msg: ServerMsg) => after.push(() => c.send(msg));
    store.atomic(() => {
      const rec = store.player(uid);
      if (!rec) throw new Error('Нет участника забега');
      const t = now();
      // билеты розыгрыша за этот забег (Задачник, план дня, серия)
      const pm = { n: 0 };
      const pmGain = () => (pm.n ? { pmGain: pm.n } : {});
      if (run.kind === 'daily') {
        const day = dayOf(t);
        if (rec.daily?.day === day) {
          const rows = store.dailyRows(day);
          send({ t: 'runDone', kind: 'daily', ms: rec.daily.ms, wrongs: rec.daily.wrongs, place: rows.findIndex((r) => r.id === uid) + 1, of: rows.length });
          send({ t: 'board', ...dailyBoard(rec, store, t) });
          return;
        }
        stats.daily++;
        rec.daily = { day, ms: run.total, wrongs: run.wrongs };
        store.addDaily(day, uid, { ms: run.total, wrongs: run.wrongs, nick: rec.nick });
        const ev = applyEvent(rec, 'daily', t);
        pm.n += ev.pmGain;
        if (runEvents(rec, run, t, pm) || ev.stickers.length) after.push(() => o.bot?.stickers(uid));
        const rows = store.dailyRows(day);
        send({ t: 'runDone', kind: 'daily', ms: run.total, wrongs: run.wrongs, place: rows.findIndex((r) => r.id === uid) + 1, of: rows.length, ...pmGain() });
        send({ t: 'board', ...dailyBoard(rec, store, t) });
      } else if (!run.code) {
        stats.challengesNew++;
        let code = '';
        do {
          code = '';
          for (let k = 0; k < 6; k++) code += CH_ABC[randomInt(CH_ABC.length)];
        } while (store.challenge(code, t));
        store.addChallenge({ code, owner: uid, nick: rec.nick, ids: run.puzzles.map((p) => p.id), times: run.times, ms: run.total, wrongs: run.wrongs, at: t, tries: {} });
        const ev = applyEvent(rec, 'challenge', t);
        pm.n += ev.pmGain;
        if (runEvents(rec, run, t, pm) || ev.stickers.length) after.push(() => o.bot?.stickers(uid));
        send({ t: 'runDone', kind: 'challenge', ms: run.total, wrongs: run.wrongs, place: 1, of: 1, code, ...pmGain() });
      } else {
        const ch = store.recordTry(run.code, uid, run.total, t);
        if (ch) {
          stats.challengesReplies++;
          const owner = store.player(ch.owner);
          const iWon = run.total < ch.ms;
          const mark = (a: typeof rec, b: { id: string; nick: string }, won: boolean, lost: boolean) => {
            const x = (a.rivals[b.id] ??= { nick: b.nick, me: 0, them: 0, at: t });
            x.at = t;
            if (won) x.me++;
            if (lost) x.them++;
          };
          mark(rec, { id: ch.owner, nick: ch.nick }, iWon, !iWon);
          if (owner) mark(owner, { id: uid, nick: rec.nick }, !iWon, iWon);
          const ev = applyEvent(rec, 'challenge', t);
          pm.n += ev.pmGain;
          const evWin = iWon ? applyEvent(rec, 'challengeWin', t) : null;
          pm.n += evWin?.pmGain ?? 0;
          const won = !!evWin?.stickers.length;
          if (runEvents(rec, run, t, pm) || won || ev.stickers.length) after.push(() => o.bot?.stickers(uid));
          store.save();
          after.push(() => o.bot?.challengeDone(ch.owner, rec.nick, run.total, ch.ms));
          const all = [ch.ms, ...Object.values(ch.tries)].sort((a, b) => a - b);
          send({ t: 'runDone', kind: 'challenge', ms: run.total, wrongs: run.wrongs, place: all.indexOf(run.total) + 1, of: all.length, vs: { nick: ch.nick, ms: ch.ms }, vsCode: ch.code, ...pmGain() });
        }
      }
      pmFriendCheck(rec, t);
    });
    runs.delete(uid);
    for (const notify of after) notify();
    me(c, uid);
  };

  function onConn(ws: WebSocket, ip: string): void {
    perIp.set(ip, (perIp.get(ip) ?? 0) + 1);
    const practiced = new Set<string>();
    let user: TgUser | null = null;
    let sec = 0;
    let count = 0;
    let pingAt = 0;
    const conn: Conn = {
      rtt: 0,
      send: (m: ServerMsg) => {
        if (ws.readyState === ws.OPEN && ws.bufferedAmount < 256 * 1024) ws.send(JSON.stringify(m));
      },
      close: () => ws.close(4000, 'replaced'),
    };
    // круг до телефона меряет сервер (ping/pong WebSocket), а не слова телефона
    const pinger = setInterval(() => {
      pingAt = Date.now();
      if (ws.readyState === ws.OPEN) ws.ping();
    }, 5000);
    ws.on('pong', () => {
      if (pingAt) conn.rtt = Math.min(2000, Date.now() - pingAt);
    });
    const err = (error: string) => conn.send({ t: 'error', error });
    const leaveRoom = (leave: boolean) => {
      const r = roomOf.get(conn);
      if (r) r.drop(conn, leave);
      roomOf.delete(conn);
    };
    const enter = (r: Room, uid: string) => {
      const rec = store.player(uid)!;
      const e = r.join(conn, { uid, nick: rec.nick, rating: rec.rating, puzzleRating: rec.puzzleRating, games: rec.games, lang: rec.lang });
      if (e) return err(e);
      roomOf.set(conn, r);
    };
    const onMsg = (data: RawData, isBinary: boolean) => {
      const s = Math.floor(Date.now() / 1000);
      if (s !== sec) {
        sec = s;
        count = 0;
      }
      if (++count > MSG_PER_SEC * 3) return ws.close(4008, 'flood');
      if (count > MSG_PER_SEC || isBinary) return;
      let raw: unknown;
      try {
        raw = JSON.parse(String(data));
      } catch {
        return err('bad_msg');
      }
      const p = ClientMsg.safeParse(raw);
      if (!p.success) return err('bad_msg');
      const m = p.data;
      const t = now();
      if (m.t === 'ping') return conn.send({ t: 'pong', n: m.n });
      if (m.t === 'hello') {
        if (user) return;
        conn.coach = m.coach;
        user = verifyInitData(m.init, o.token, Math.floor(t / 1000)) ?? devUser(m.init, { devAuth: !!o.devAuth, token: o.token });
        if (!user) {
          err('auth');
          return ws.close(4001, 'auth');
        }
        const lang = m.lang ?? (/^(ru|uk|be|kk)/.test(user.lang) ? 'ru' : 'en');
        const logged = user;
        store.atomic(() => {
          const fresh = !store.player(logged.id);
          const rec = store.touch(logged.id, tgNick(logged.name, lang === 'ru' ? 'Игрок' : 'Player'), lang, t);
          stats.logins++;
          // воронка: новичок — откуда пришёл; старый — вернулся ли назавтра / через неделю
          if (fresh) {
            const src = sourceOf(logged.src ? `s_${logged.src}` : logged.start, m.src);
            rec.fun = { src };
            stats.newBySrc[src] = (stats.newBySrc[src] ?? 0) + 1;
            // розыгрыш: новичка привёл хозяин стола или автор вызова из ссылки (подписана Telegram)
            const by = refOf(logged.start, t);
            if (by && by !== logged.id) rec.pm = { ...newPm(), refBy: by };
          } else markBack(rec, t);
        });
        // второй телефон того же игрока выбивает первый
        users.get(user.id)?.close();
        users.set(user.id, conn);
        me(conn, user.id);
        // вернуться к столу или забегу после обрыва
        for (const r of rooms.rooms.values())
          if (r.seats.some((x) => x.uid === user!.id) && (r.phase === 'match' || (r.phase === 'lobby' && !r.solo))) {
            enter(r, user.id);
            break;
          }
        const run = runs.get(user.id);
        if (run) conn.send(run.msg(t));
        else if (!roomOf.has(conn) && !user.start) {
          const uid = user.id;
          const result = [...rooms.rooms.values()].find((r) => r.canRestore(uid));
          if (result) enter(result, uid);
        }
        return;
      }
      if (!user) return err('auth');
      const uid = user.id;
      const rec = store.player(uid);
      if (!rec) return err('auth');
      const room = roomOf.get(conn);
      const lang = rec.lang === 'en' ? 'en' : 'ru';
      if (self.draining && ['play', 'create', 'join', 'daily', 'challenge'].includes(m.t)) return conn.send({ t: 'move' });
      switch (m.t) {
        case 'share': {
          if (m.q.startsWith('v_')) {
            // «Видео партии» — только своё; подпись и цифры — из meta сервера
            const id = m.q.slice(2);
            const meta = replays.meta(id);
            const bot = o.bot;
            if (!meta || meta.owner !== uid || replays.state(id) !== 'ready' || !bot?.prepareVideo || !shareRate.hit(uid, t)) return conn.send({ t: 'prepared', q: m.q, id: null });
            stats.replaysShared++;
            void bot.prepareVideo(uid, id, meta).then(
              (pid) => conn.send({ t: 'prepared', q: m.q, id: pid }),
              () => conn.send({ t: 'prepared', q: m.q, id: null }),
            );
            return;
          }
          // карточка — только своего стола или своего вызова; ответ — id готового сообщения или пусто (запасной путь)
          const mine = m.q.startsWith('r_') ? room?.code === m.q.slice(2) : store.challenge(m.q.slice(2), t)?.owner === uid;
          const bot = o.bot;
          if (!mine || !bot?.prepare || !shareRate.hit(uid, t)) return conn.send({ t: 'prepared', q: m.q, id: null });
          void bot.prepare(uid, m.q, lang).then(
            (id) => conn.send({ t: 'prepared', q: m.q, id }),
            () => conn.send({ t: 'prepared', q: m.q, id: null }),
          );
          return;
        }
        case 'replay': {
          // «Видео партии»: только своя последняя партия этого стола, данные — из матча на сервере, один ролик
          // на игрока за партию; тема доски — с телефона (незнакомую монтажная заменит клубной)
          const r = room;
          const slot = r ? r.slotOf(conn) : -1;
          if (!r || slot < 0 || !replays.on) return conn.send({ t: 'replay', state: 'none' });
          const watch = (id: string) =>
            void replays.done(id).then((st) => {
              const c = users.get(uid);
              if (st !== 'making') c?.send({ t: 'replay', state: st, id });
            });
          const have = r.replays.get(slot);
          if (have) {
            const st = replays.state(have);
            conn.send({ t: 'replay', state: st, id: have });
            if (st === 'making') watch(have);
            return;
          }
          const data = r.replayData(slot);
          if (!data || !replayRate.hit(uid, t)) return conn.send({ t: 'replay', state: 'none' });
          const id = replays.request(metaOf(uid, data, lang), { ...data, lang, bot: o.bot?.username ?? '', theme: m.board });
          r.replays.set(slot, id);
          conn.send({ t: 'replay', state: 'making', id });
          watch(id);
          return;
        }
        case 'nick': {
          // свой ник: без ссылок, @ и невидимых символов (cleanNick), без мата; смен — не больше 5 в сутки
          const day = dayOf(t);
          const nd = rec.nickDay?.day === day ? rec.nickDay : { day, n: 0 };
          if (nd.n >= NICK_PER_DAY) return err('nick_limit');
          const raw = m.nick.trim();
          const tgName = tgNick(user.name, lang === 'ru' ? 'Игрок' : 'Player');
          const nick = raw ? cleanNick(raw, '') : '';
          if (raw && (!nick || rudeNick(nick))) return err('nick_bad');
          rec.ownNick = nick || undefined;
          rec.nick = nick || tgName;
          rec.nickDay = { day, n: nd.n + 1 };
          store.save();
          return me(conn, uid);
        }
        case 'practice': {
          if (room || runs.has(uid)) return err('started');
          if (practiced.size >= 100) practiced.clear();
          const puzzle = bank.pick(m.lesson ? 450 : rec.puzzleRating ?? rec.rating, new Rng(randomInt(2 ** 31)), practiced, m.lesson ? isMate1 : undefined);
          practiced.add(puzzle.id);
          return conn.send({ t: 'practice', puzzle });
        }
        case 'learned':
          // Клиентские события влияют только на обучение и воронку, никогда на результат.
          if (m.stage === 'warm') rec.warmed = true;
          if (rec.fun) rec.fun[m.stage] ??= t;
          store.save();
          return;
        case 'resume':
          return room?.resume(conn, m.n, t);
        case 'play': {
          leaveRoom(true);
          runs.delete(uid);
          const r = rooms.create(lang);
          if (!r) return err('full');
          r.solo = true;
          // из карточки задания дня («Реши 2 вилки») — сразу стол с этой темой
          if (m.theme) r.settings.theme = m.theme;
          enter(r, uid);
          const level = m.theme ? 2 : rec.training ?? Math.min(2, rec.matches);
          r.start(conn, true, t, level === 0, level === 1);
          return;
        }
        case 'create': {
          const r = rooms.create(lang, m.table);
          if (!r) return err('full');
          if (room === r) {
            if (r.phase === 'lobby') r.lobby();
            return;
          }
          if (m.table && r.phase !== 'lobby') return err('started');
          leaveRoom(true);
          runs.delete(uid);
          return enter(r, uid);
        }
        case 'join': {
          const r = rooms.get(m.code);
          if (!r) return err('no_room');
          if (room !== r) leaveRoom(true);
          return enter(r, uid);
        }
        case 'set': {
          const e = room ? room.set(conn, m.settings) : 'no_room';
          if (e) err(e);
          return;
        }
        case 'start': {
          const e = room ? room.start(conn, !!m.ai, t) : 'no_room';
          if (e) err(e);
          return;
        }
        case 'move': {
          const run = runs.get(uid);
          if (run) {
            const tt = t - Math.min(150, conn.rtt / 2);
            for (const x of run.move(m.uci, tt)) conn.send(x);
            if (run.done) runDone(conn, uid, run);
            return;
          }
          room?.move(conn, m.uci, t);
          return;
        }
        case 'chip':
          room?.chip(conn, t);
          return;
        case 'react':
          room?.react(conn, m.r, t);
          return;
        case 'again': {
          const e = room ? room.again(conn, t, room.settings.theme === 'mix' ? rec.training ?? Math.min(2, rec.matches) : 2) : 'no_room';
          if (e) err(e);
          return;
        }
        case 'leave':
          leaveRoom(true);
          runs.delete(uid);
          me(conn, uid);
          return;
        case 'stickers':
          void Promise.resolve(o.bot?.stickers(uid)).then(
            () => {
              if (users.get(uid) === conn) me(conn, uid);
            },
            (e: unknown) => fail('не удалось проверить стикерпак', e),
          );
          return;
        case 'daily': {
          leaveRoom(true);
          const day = dayOf(t);
          if (rec.daily?.day === day) return err('daily_done');
          let run = runs.get(uid);
          if (!run || run.kind !== 'daily') {
            run = new Run('daily', dailySet(bank, day), t, undefined, undefined, conn.coach);
            runs.set(uid, run);
          }
          conn.send(run.msg(t));
          return;
        }
        case 'board':
          return conn.send({ t: 'board', ...dailyBoard(rec, store, t) });
        case 'challenge': {
          leaveRoom(true);
          if (m.code) {
            const ch = store.challenge(m.code, t);
            if (!ch) return err('no_challenge');
            if (ch.owner === uid) return err('own_challenge');
            if (ch.tries[uid] !== undefined) return err('challenge_done');
            const ps = ch.ids.map((id) => bank.get(id)).filter((x) => !!x);
            if (ps.length !== ch.ids.length) return err('no_challenge');
            const run = new Run('challenge', ps, t, ch.times, ch.code, conn.coach);
            runs.set(uid, run);
            conn.send(run.msg(t));
            return;
          }
          const run = new Run('challenge', challengeSet(bank, rec.puzzleRating ?? rec.rating, randomInt(2 ** 31)), t, undefined, undefined, conn.coach);
          runs.set(uid, run);
          conn.send(run.msg(t));
          return;
        }
      }
    };
    // ошибка в разборе одного сообщения не роняет весь сервер (раньше — падение и обрыв всех партий):
    // в трекер ошибок, телефону — ничего (сообщение просто не сработало)
    ws.on('message', (data, isBinary) => {
      try {
        onMsg(data, isBinary);
      } catch (e) {
        fail('ошибка в сообщении игрока', e);
      }
    });
    ws.on('close', () => {
      clearInterval(pinger);
      leaveRoom(false);
      if (user && users.get(user.id) === conn) users.delete(user.id);
      const n = (perIp.get(ip) ?? 1) - 1;
      if (n > 0) perIp.set(ip, n);
      else perIp.delete(ip);
    });
    ws.on('error', () => undefined);
  }

  // забеги: минута на задачу — дальше штраф и следующая
  const runTick = () => {
    const t = now();
    for (const [uid, run] of runs) {
      try {
        const msgs = run.tick(t);
        if (!msgs.length) continue;
        const c = users.get(uid);
        for (const x of msgs) c?.send(x);
        if (run.done) {
          if (c) runDone(c, uid, run);
          else runs.delete(uid);
        }
      } catch (e) {
        // сломанный забег — убрать, остальные идут дальше
        runs.delete(uid);
        fail('ошибка в забеге', e);
      }
    }
  };
  const runTimer = o.tick !== false ? setInterval(runTick, 250) : null;
  if (o.tick !== false) rooms.run();
  self.http = http;
  self.close = () =>
    new Promise<void>((resolve) => {
      if (drainTimer) clearInterval(drainTimer);
      if (runTimer) clearInterval(runTimer);
      rooms.stop();
      store.flush();
      for (const c of wss.clients) c.terminate();
      wss.close();
      http.close(() => resolve());
    });
  return self;
}
