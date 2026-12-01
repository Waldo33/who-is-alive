import { createServer } from 'node:http';
import type { IncomingMessage, Server } from 'node:http';
import { WebSocketServer } from 'ws';
import type { WebSocket } from 'ws';
import { ClientMsg, cleanNick, toCmd } from './proto';
import type { ServerMsg } from './proto';
import { Room, Rooms } from './room';
import type { Conn } from './room';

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
  close(): Promise<void>;
}

/** Адрес игрока — из X-Forwarded-For, который ставит Caddy (сервер слушает только 127.0.0.1). */
function ipOf(req: IncomingMessage): string {
  const xff = req.headers['x-forwarded-for'];
  const first = (Array.isArray(xff) ? xff[0] : xff)?.split(',')[0]?.trim();
  return first || req.socket.remoteAddress || '-';
}

export function makeServer(opts: { maxPlayers?: number; tick?: boolean } = {}): HryServer {
  const rooms = new Rooms(opts.maxPlayers ?? MAX_PLAYERS);
  const perIp = new Map<string, number>();
  const http = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://local');
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'GET' && url.pathname === '/health') {
      res.end(JSON.stringify({ ok: true, version: VERSION, players: rooms.players, rooms: rooms.rooms.size }));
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
          const r = m.code ? rooms.get(m.code) : rooms.create();
          if (!r) return err(m.code ? 'no_room' : 'full');
          // место за возвращающимся уже числится — лимит считаем только для новых
          const back = !!m.seat && r.seats.some((x) => x.key === m.seat);
          if (!back && m.code && rooms.players >= rooms.maxPlayers) return err('full');
          const res = r.join(conn, cleanNick(m.nick, '?'), m.clan, m.seat);
          if (typeof res === 'string') return err(res);
          room = r;
          return;
        }
        case 'start': {
          const e = room ? room.start(conn) : 'no_room';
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
  return {
    http,
    rooms,
    close: () =>
      new Promise<void>((resolve) => {
        rooms.stop();
        for (const c of wss.clients) c.terminate();
        wss.close();
        http.close(() => resolve());
      }),
  };
}
