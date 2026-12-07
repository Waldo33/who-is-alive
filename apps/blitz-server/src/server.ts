import { createServer } from 'node:http';
import type { IncomingMessage, Server } from 'node:http';
import { randomInt } from 'node:crypto';
import { WebSocketServer } from 'ws';
import type { WebSocket } from 'ws';
import { dailySet, dayOf } from '@kto/blitz-core';
import type { Bank, MatchSummary, MyResult, ServerMsg } from '@kto/blitz-core';
import { cleanNick, devUser, tgNick, rudeNick, verifyInitData } from './auth';

/** Смен ника в сутки. */
const NICK_PER_DAY = 5;
import type { TgUser } from './auth';
import { ClientMsg } from './proto';
import { applyEvent, applyMatch, profileOf } from './results';
import { Room, Rooms } from './room';
import type { Conn } from './room';
import { Run, challengeSet } from './runs';
import type { Store } from './store';

/**
 * Игровой сервер «Блиц-клуба» — отдельная служба (как Хрюна), с Массовкой не делит ничего, кроме машины.
 * Слушает 127.0.0.1, снаружи — Caddy (blitz.benobody.app). HTTP: /health, /tg/hook (бот), /internal/*.
 * WebSocket /ws: первым сообщением — hello с initData Telegram, без него ничего не работает.
 */
export const VERSION = process.env.BLITZ_VERSION ?? 'dev';
export const MAX_PLAYERS = Number(process.env.BLITZ_MAX_PLAYERS) || 200;
/** Соединений с одного адреса. */
const PER_IP = 8;
/** Сообщений в секунду: больше — выбрасываем, втрое больше — закрываем. */
const MSG_PER_SEC = 20;
/** Готовых карточек shareMessage — не больше 10 в минуту на игрока (каждая — запрос к Telegram). */
const SHARE_PER_MIN = 10;
/** Сколько ждать, пока доиграются матчи (матч — до ~10 минут). */
export const DRAIN_MAX_MS = 15 * 60_000;

/** Бот — то, что серверу нужно от него (bot.ts); в тестах — подделка. */
export interface BotLike {
  username: string;
  emoji: Record<string, string>;
  packName(uid: string): string;
  verify(secret: unknown): boolean;
  onUpdate(u: unknown): Promise<void>;
  /** Выдать новые стикеры в пак игрока. */
  stickers(uid: string): void;
  /** Владельцу вызова — результат друга. */
  challengeDone(owner: string, nick: string, ms: number, ownerMs: number): void;
  /** Готовая карточка «Позвать»/«Вызов» для WebApp.shareMessage. */
  prepare?(uid: string, query: string, lang: 'ru' | 'en'): Promise<string | null>;
}

export interface BlitzServer {
  http: Server;
  rooms: Rooms;
  runs: Map<string, Run>;
  draining: boolean;
  close(): Promise<void>;
}

export interface ServerOpts {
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
}

/** Внутренние маршруты — только изнутри машины и не через Caddy (он ставит X-Forwarded-For). */
export function internal(req: IncomingMessage): boolean {
  const a = req.socket.remoteAddress ?? '';
  return (a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1') && !req.headers['x-forwarded-for'];
}

function ipOf(req: IncomingMessage): string {
  const xff = req.headers['x-forwarded-for'];
  const first = (Array.isArray(xff) ? xff[0] : xff)?.split(',')[0]?.trim();
  return first || req.socket.remoteAddress || '-';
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

interface ApplyReq {
  uid: string;
  summary: MatchSummary;
  rivals: { id: string; nick: string; won: boolean }[];
  now: number;
}

export function makeServer(o: ServerOpts): BlitzServer {
  const now = o.now ?? Date.now;
  const { store, bank } = o;
  let drainTo = '';
  const self: BlitzServer = { http: null as unknown as Server, rooms: null as unknown as Rooms, runs: new Map(), draining: false, close: () => Promise.resolve() };
  /** Итоги одного игрока: у себя или (уходящий экземпляр) у соседа. */
  const applyOne = (a: ApplyReq): MyResult | null => {
    const rec = store.player(a.uid);
    if (!rec) return null;
    const res = applyMatch(rec, a.summary, a.now, a.rivals);
    store.save();
    if (res.stickers.length) o.bot?.stickers(a.uid);
    return res;
  };
  const rooms = new Rooms({
    bank,
    end: (room: Room, m) => {
      const t = now();
      const reqs = room.seats.map((s, i) =>
        s.ai
          ? null
          : {
              uid: s.uid,
              summary: m.summary(i),
              rivals: room.seats.filter((x, k) => k !== i && !x.ai).map((x) => ({ id: x.uid, nick: x.nick, won: m.winner === room.seats.indexOf(x) })),
              now: t,
            },
      );
      // профиль после партии — каждому, кто в сети (рейтинг, стикеры, план на меню)
      setTimeout(() => {
        for (const r of reqs) {
          const c = r && users.get(r.uid);
          if (c && r) me(c, r.uid);
        }
      }, 50);
      if (!self.draining || !drainTo) return reqs.map((r) => (r ? applyOne(r) : null));
      return Promise.all(
        reqs.map((r) =>
          r
            ? fetch(`${drainTo}/internal/apply`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(r) }).then(
                (x) => (x.ok ? (x.json() as Promise<MyResult>) : null),
                () => null,
              )
            : null,
        ),
      );
    },
  });
  self.rooms = rooms;
  const runs = self.runs;
  const users = new Map<string, Conn>();
  const perIp = new Map<string, number>();
  let drainTimer: ReturnType<typeof setInterval> | null = null;

  const drainStep = (until: number) => {
    // лобби и забеги — к соседу (телефон переподключится и войдёт заново); матчи доигрываются
    for (const r of [...rooms.rooms.values()]) if (r.phase !== 'match') r.moveOut();
    for (const c of users.values()) if (!roomOf.get(c) || roomOf.get(c)!.phase !== 'match') c.send({ t: 'move' });
    const playing = [...rooms.rooms.values()].some((r) => r.phase === 'match');
    if (!playing || Date.now() > until) {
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
    if (req.method === 'GET' && url.pathname === '/health') {
      return send(200, { ok: true, version: VERSION, players: users.size, rooms: rooms.rooms.size, draining: self.draining, bot: o.bot?.username || undefined, bank: bank.size });
    }
    if (req.method === 'POST' && url.pathname === '/tg/hook' && o.bot?.verify(req.headers['x-telegram-bot-api-secret-token'])) {
      const bot = o.bot;
      void body(req).then(
        (u) => {
          send(200, { ok: true });
          void bot.onUpdate(u);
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
              // сосед перечитывает учёт: всё, что было здесь, — теперь у него
              void fetch(`${to}/internal/reload`, { method: 'POST', body: '{}' }).catch(() => undefined);
              const until = Date.now() + DRAIN_MAX_MS;
              drainTimer = setInterval(() => drainStep(until), 1000);
              drainStep(until);
            }
            return send(200, { ok: true, playing: [...rooms.rooms.values()].filter((r) => r.phase === 'match').length });
          }
          if (url.pathname === '/internal/reload') {
            store.reload(new Set(users.keys()));
            return send(200, { ok: true });
          }
          if (url.pathname === '/internal/apply') {
            const a = j as ApplyReq;
            if (!a || typeof a.uid !== 'string' || !a.summary || !Array.isArray(a.rivals)) return send(400, { error: 'bad_msg' });
            return send(200, applyOne(a));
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
      socket.end('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n');
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => onConn(ws, ip));
  });

  const roomOf = new Map<Conn, Room>();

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
    if (rec) c.send({ t: 'me', p: profileOf(rec, store, now()), bot: o.bot?.username || undefined, emoji: o.bot?.emoji, pack: rec.pack?.length && o.bot ? o.bot.packName(uid) : undefined });
  };

  /** Забег кончился: записать и ответить. */
  const runDone = (c: Conn, uid: string, run: Run) => {
    runs.delete(uid);
    const rec = store.player(uid);
    if (!rec) return;
    const t = now();
    if (run.kind === 'daily') {
      const day = dayOf(t);
      rec.daily = { day, ms: run.total, wrongs: run.wrongs };
      store.addDaily(day, uid, { ms: run.total, wrongs: run.wrongs, nick: rec.nick });
      const ev = applyEvent(rec, 'daily', t);
      if (ev.stickers.length) o.bot?.stickers(uid);
      const rows = store.dailyRows(day);
      c.send({ t: 'runDone', kind: 'daily', ms: run.total, wrongs: run.wrongs, place: rows.findIndex((r) => r.id === uid) + 1, of: rows.length });
    } else if (!run.code) {
      let code = '';
      for (let k = 0; k < 6; k++) code += CH_ABC[randomInt(CH_ABC.length)];
      store.addChallenge({ code, owner: uid, nick: rec.nick, ids: run.puzzles.map((p) => p.id), times: run.times, ms: run.total, wrongs: run.wrongs, at: t, tries: {} });
      const ev = applyEvent(rec, 'challenge', t);
      if (ev.stickers.length) o.bot?.stickers(uid);
      c.send({ t: 'runDone', kind: 'challenge', ms: run.total, wrongs: run.wrongs, place: 1, of: 1, code });
    } else {
      const ch = store.challenge(run.code, t);
      if (ch) {
        ch.tries[uid] = run.total;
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
        if (ev.stickers.length) o.bot?.stickers(uid);
        store.save();
        o.bot?.challengeDone(ch.owner, rec.nick, run.total, ch.ms);
        const all = [ch.ms, ...Object.values(ch.tries)].sort((a, b) => a - b);
        c.send({ t: 'runDone', kind: 'challenge', ms: run.total, wrongs: run.wrongs, place: all.indexOf(run.total) + 1, of: all.length, vs: { nick: ch.nick, ms: ch.ms } });
      }
    }
    me(c, uid);
  };

  function onConn(ws: WebSocket, ip: string): void {
    perIp.set(ip, (perIp.get(ip) ?? 0) + 1);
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
      const e = r.join(conn, { uid, nick: rec.nick, rating: rec.rating, games: rec.games, lang: rec.lang });
      if (e) return err(e);
      roomOf.set(conn, r);
    };
    ws.on('message', (data, isBinary) => {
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
        user = verifyInitData(m.init, o.token, Math.floor(t / 1000)) ?? devUser(m.init, { devAuth: !!o.devAuth, token: o.token });
        if (!user) {
          err('auth');
          return ws.close(4001, 'auth');
        }
        const lang = m.lang ?? (/^(ru|uk|be|kk)/.test(user.lang) ? 'ru' : 'en');
        store.touch(user.id, tgNick(user.name, lang === 'ru' ? 'Игрок' : 'Player'), lang, t);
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
        case 'play': {
          leaveRoom(true);
          runs.delete(uid);
          const r = rooms.create(lang);
          if (!r) return err('full');
          r.solo = true;
          // из карточки задания дня («Реши 2 вилки») — сразу стол с этой темой
          if (m.theme) r.settings.theme = m.theme;
          enter(r, uid);
          r.start(conn, true, t, rec.matches === 0);
          return;
        }
        case 'create': {
          leaveRoom(true);
          const r = rooms.create(lang);
          if (!r) return err('full');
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
        case 'react':
          room?.react(conn, m.r, t);
          return;
        case 'again': {
          const e = room ? room.again(conn, t) : 'no_room';
          if (e) err(e);
          return;
        }
        case 'leave':
          leaveRoom(true);
          runs.delete(uid);
          me(conn, uid);
          return;
        case 'daily': {
          leaveRoom(true);
          const day = dayOf(t);
          if (rec.daily?.day === day) return err('daily_done');
          let run = runs.get(uid);
          if (!run || run.kind !== 'daily') {
            run = new Run('daily', dailySet(bank, day), t);
            runs.set(uid, run);
          }
          conn.send(run.msg(t));
          return;
        }
        case 'challenge': {
          leaveRoom(true);
          if (m.code) {
            const ch = store.challenge(m.code, t);
            if (!ch) return err('no_challenge');
            if (ch.owner === uid) return err('own_challenge');
            if (ch.tries[uid] !== undefined) return err('challenge_done');
            const ps = ch.ids.map((id) => bank.get(id)).filter((x) => !!x);
            if (ps.length !== ch.ids.length) return err('no_challenge');
            const run = new Run('challenge', ps, t, ch.times, ch.code);
            runs.set(uid, run);
            conn.send(run.msg(t));
            return;
          }
          const run = new Run('challenge', challengeSet(bank, rec.rating, randomInt(2 ** 31)), t);
          runs.set(uid, run);
          conn.send(run.msg(t));
          return;
        }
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
      const msgs = run.tick(t);
      if (!msgs.length) continue;
      const c = users.get(uid);
      for (const x of msgs) c?.send(x);
      if (run.done) {
        if (c) runDone(c, uid, run);
        else runs.delete(uid);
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
