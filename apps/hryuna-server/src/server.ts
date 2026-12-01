import { createServer } from 'node:http';
import type { Server } from 'node:http';

/**
 * Игровой сервер «Хрюны» — отдельный процесс и отдельная служба, с Массовкой (apps/server) не делит
 * ничего, кроме машины. Слушает только 127.0.0.1: снаружи к нему ведёт Caddy (dunesty.benobody.app).
 * Пока заготовка: проверка жизни. Дальше — комнаты, матч на сервере и туман (docs/hryuna.md › План).
 */
export const VERSION = process.env.HRY_VERSION ?? 'dev';
/**
 * Сколько игроков сразу (решение владельца: на старте минимальные лимиты — 12 человек, 3 матча по 4).
 * Служба при этом ограничена MemoryMax=256M и CPUQuota=50% (docs/hryuna.md › Устройство).
 */
export const MAX_PLAYERS = Number(process.env.HRY_MAX_PLAYERS) || 12;

export function makeServer(): Server {
  return createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://local');
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'GET' && url.pathname === '/health') {
      res.end(JSON.stringify({ ok: true, version: VERSION }));
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ error: 'not_found' }));
  });
}
