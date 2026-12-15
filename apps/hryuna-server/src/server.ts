import { createServer } from 'node:http';
import type { IncomingMessage, Server } from 'node:http';
import { WebSocketServer } from 'ws';
import type { WebSocket } from 'ws';
import { ClientMsg, cleanNick, toCmd } from './proto';
import type { ServerMsg } from './proto';
import type { HryBot } from './bot';
import { Room, Rooms } from './room';
import type { Conn, RoomDump } from './room';

/**
 * Игровой сервер «Хрюны» — отдельный процесс и отдельная служба, с Массовкой (apps/server) не делит
 * ничего, кроме машины. Слушает только 127.0.0.1: снаружи к нему ведёт Caddy (dunesty.benobody.app).
 * HTTP: /health. WebSocket /ws: комната, матч на сервере, кадры поля зрения (proto.ts, room.ts).
 */
export const VERSION = process.env.HRY_VERSION ?? 'dev';
/**
 * Сколько игроков сразу (решение владельца: на старте минимальные лимиты — 12 человек, 3 матча по 4).
 * Служба при этом ограничена MemoryMax=256M и CPUQuota=50% (docs/hryuna.md › Устройство).
 */
export const MAX_PLAYERS = Number(process.env.HRY_MAX_PLAYERS) || 12;
/** Соединений с одного адреса (семья за одним роутером — да, тысяча вкладок — нет). */
const PER_IP = 8;
/** Сообщений в секунду от телефона: больше — лишние выбрасываем, втрое больше — закрываем. */
const MSG_PER_SEC = 30;

export interface HryServer {
  http: Server;
  rooms: Rooms;
  /** Выкладка: сосед принял новые соединения, этот доигрывает матчи и уходит (onDrained). */
  draining: boolean;
  close(): Promise<void>;
}

/** Внутренние маршруты — только изнутри машины и не через Caddy (он ставит X-Forwarded-For). */
function internal(req: IncomingMessage): boolean {
  const a = req.socket.remoteAddress ?? '';
  return (a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1') && !req.headers['x-forwarded-for'];
}

function body(req: IncomingMessage, max = 256 * 1024): Promise<unknown> {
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

/** Сколько ждать, пока доиграются матчи, при выкладке (матч — до ~25 минут). */
export const DRAIN_MAX_MS = 30 * 60_000;

/** Адрес игрока — из X-Forwarded-For, который ставит Caddy (сервер слушает только 127.0.0.1). */
function ipOf(req: IncomingMessage): string {
  const xff = req.headers['x-forwarded-for'];
  const first = (Array.isArray(xff) ? xff[0] : xff)?.split(',')[0]?.trim();
  return first || req.socket.remoteAddress || '-';
}

export function makeServer(opts: { maxPlayers?: number; tick?: boolean; onDrained?: () => void; bot?: HryBot | null } = {}): HryServer {
  const rooms = new Rooms(opts.maxPlayers ?? MAX_PLAYERS);
  const perIp = new Map<string, number>();
  let drainTimer: ReturnType<typeof setInterval> | null = null;
  const self: HryServer = {
    http: null as unknown as Server,
    rooms,
    draining: false,
    close: () => Promise.resolve(),
  };
  /** Раз в секунду: лобби — к соседу, матчи доигрываются; всё переехало — выйти. */
  const drainStep = async (to: string, until: number) => {
    for (const r of [...rooms.rooms.values()]) {
      if (r.playing || !r.humans) continue;
      try {
        const res = await fetch(`${to}/internal/import`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify([r.dump()]) });
        if (!res.ok) continue;
      } catch {
        continue;
      }
      r.moveOut();
      rooms.rooms.delete(r.code);
    }
    const playing = [...rooms.rooms.values()].some((r) => r.playing);
    if (!playing || Date.now() > until) {
      if (drainTimer) clearInterval(drainTimer);
      drainTimer = null;
      opts.onDrained?.();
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
      // bot — имя Telegram-бота: клиент внутри Telegram зовёт друзей ссылкой t.me/<бот>?start=r_КОД
      const bot = opts.bot?.username || undefined;
      return send(200, { ok: true, version: VERSION, players: rooms.players, rooms: rooms.rooms.size, draining: self.draining, bot });
    }
    // вебхук Telegram (Caddy: /tg/hook → сюда); чужие запросы без подписи — 404, как будто бота нет
    if (req.method === 'POST' && url.pathname === '/tg/hook' && opts.bot?.verify(req.headers['x-telegram-bot-api-secret-token'])) {
      const bot = opts.bot;
      void body(req, 64 * 1024).then(
        (u) => {
          void bot.onUpdate(u as never).then(
            () => send(200, { ok: true }),
            () => send(503, { error: 'update_failed' }),
          );
        },
        () => send(400, { error: 'bad_msg' }),
      );
      return;
    }
    if (req.method === 'POST' && url.pathname.startsWith('/internal/') && internal(req)) {
      void body(req).then(
        (j) => {
          if (url.pathname === '/internal/import') {
            if (!Array.isArray(j)) return send(400, { error: 'bad_msg' });
            return send(200, { ok: true, n: rooms.load(j as RoomDump[]) });
          }
          if (url.pathname === '/internal/drain') {
            const to = (j as { to?: unknown } | null)?.to;
            if (typeof to !== 'string' || !/^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(to)) return send(400, { error: 'bad_msg' });
            if (!self.draining) {
              self.draining = true;
              const until = Date.now() + DRAIN_MAX_MS;
              drainTimer = setInterval(() => void drainStep(to, until), 1000);
              void drainStep(to, until);
            }
            return send(200, { ok: true, playing: [...rooms.rooms.values()].filter((r) => r.playing).length });
          }
          send(404, { error: 'not_found' });
        },
        () => send(400, { error: 'bad_msg' }),
      );
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ error: 'not_found' }));
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  http.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://local');
    const ip = ipOf(req);
    if (url.pathname !== '/ws' || (perIp.get(ip) ?? 0) >= PER_IP) {
      socket.end('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n');
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => onConn(ws, ip));
  });

  function onConn(ws: WebSocket, ip: string): void {
    perIp.set(ip, (perIp.get(ip) ?? 0) + 1);
    let room: Room | null = null;
    let sec = 0;
    let count = 0;
    const conn: Conn = {
      send: (m: ServerMsg) => {
        // медленный телефон: не копить кадры в памяти сервера — пропустит, следующий кадр догонит
        if (ws.readyState === ws.OPEN && (m.t !== 'f' || ws.bufferedAmount < 256 * 1024)) ws.send(JSON.stringify(m));
      },
      close: () => ws.close(4000, 'replaced'),
    };
    const err = (error: string) => conn.send({ t: 'error', error });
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
      switch (m.t) {
        case 'ping':
          return conn.send({ t: 'pong', n: m.n });
        case 'join': {
          if (room) room.drop(conn);
          // по коду; по метке карточки из Telegram — в её комнату (или новую с этой меткой); иначе — новая
          let r = m.code ? rooms.get(m.code) : self.draining ? undefined : m.tag ? rooms.tagged(m.tag) : undefined;
          const fresh = !r && !m.code && !self.draining;
          if (fresh) {
            r = rooms.create() ?? undefined;
            if (r && m.tag) r.tag = m.tag;
          }
          // уходящий экземпляр: комнаты уже у соседа — переподключиться к /ws
          if (!r && self.draining) return conn.send({ t: 'move' });
          if (!r) return err(m.code ? 'no_room' : 'full');
          // место за возвращающимся уже числится — лимит считаем только для новых
          const back = !!m.seat && r.seats.some((x) => x.key === m.seat);
          if (!back && !fresh && rooms.players >= rooms.maxPlayers) return err('full');
          const res = r.join(conn, cleanNick(m.nick, '?'), m.clan, m.seat);
          if (typeof res === 'string') return err(res);
          room = r;
          return;
        }
        case 'start': {
          const e = room ? room.start(conn, !!m.coop) : 'no_room';
          if (e) err(e);
          return;
        }
        case 'me':
          room?.setMe(conn, cleanNick(m.nick, '?'), m.clan);
          return;
        case 'cmd':
          room?.cmd(conn, toCmd(m.c));
          return;
      }
    });
    ws.on('close', () => {
      room?.drop(conn);
      room = null;
      const n = (perIp.get(ip) ?? 1) - 1;
      if (n > 0) perIp.set(ip, n);
      else perIp.delete(ip);
    });
    ws.on('error', () => undefined);
  }

  if (opts.tick !== false) rooms.run();
  self.http = http;
  self.close = () =>
      new Promise<void>((resolve) => {
        if (drainTimer) clearInterval(drainTimer);
        rooms.stop();
        for (const c of wss.clients) c.terminate();
        wss.close();
        http.close(() => resolve());
      });
  return self;
}
