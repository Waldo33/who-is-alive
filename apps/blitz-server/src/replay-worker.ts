import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isBoardId } from '../../blitz-web/src/replay';
import type { ReplayIn } from '../../blitz-web/src/replay';
import { renderReplay } from './replay-render';
import { REPLAY_ID } from './replays';

/**
 * Монтажная «Видео партии» — отдельная служба blitz-replay (infra/blitz/site.sh): свои лимиты процессора и
 * памяти, чтобы монтаж не тормозил столы. Только 127.0.0.1. Сервер Блиц-клуба шлёт `POST /render {id, input}`,
 * ответ — когда ролик лёг в папку (`<id>.mp4`, `<id>.jpg`). По одному ролику за раз, очередь — до QUEUE_MAX.
 *   BLITZ_REPLAY_PORT (8293), BLITZ_REPLAY_DIR (папка роликов), BLITZ_FONTS (шрифт; по умолчанию ./fonts рядом).
 *   node blitz-replay.mjs --selftest — смонтировать пробный ролик и выйти (выкладка проверяет им службу).
 */
const QUEUE_MAX = 20;
/** Дольше — ролик не нужен (игрок ушёл с итогов). */
const JOB_TIMEOUT = 90_000;

const here = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.BLITZ_REPLAY_PORT) || 8293;
const dir = process.env.BLITZ_REPLAY_DIR ?? join(process.cwd(), '.state', 'replays');
const fonts = process.env.BLITZ_FONTS ?? join(here, 'fonts');
const tmp = process.env.TMPDIR ?? tmpdir();
mkdirSync(dir, { recursive: true });

let busy = false;
const queue: { id: string; input: ReplayIn; res: ServerResponse; at: number }[] = [];
let made = 0;
let failed = 0;
let lastMs = 0;

function reply(res: ServerResponse, code: number, body: unknown): void {
  if (res.writableEnded) return;
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function next(): Promise<void> {
  if (busy) return;
  const job = queue.shift();
  if (!job) return;
  busy = true;
  try {
    if (Date.now() - job.at > JOB_TIMEOUT) throw new Error('timeout');
    const r = await renderReplay(job.input, join(dir, job.id), { fonts, tmp });
    made++;
    lastMs = r.ms;
    console.log(`replay_made ${JSON.stringify({ id: job.id, ms: r.ms, bytes: r.bytes, sec: Math.round(r.duration / 100) / 10 })}`);
    reply(job.res, 200, { ok: true, ms: r.ms, bytes: r.bytes });
  } catch (e) {
    failed++;
    const msg = String((e as Error)?.message ?? e).slice(0, 300);
    console.log(`replay_failed ${JSON.stringify({ id: job.id, error: msg })}`);
    reply(job.res, 500, { error: 'render_failed' });
  } finally {
    busy = false;
    void next();
  }
}

/** Форма задачи — от своего сервера, но проверяем: в монтажную не должно попасть ничего лишнего. */
function valid(b: unknown): b is { id: string; input: ReplayIn } {
  const o = b as { id?: unknown; input?: Partial<ReplayIn> };
  const i = o?.input;
  return (
    typeof o?.id === 'string' &&
    REPLAY_ID.test(o.id) &&
    !!i &&
    (i.lang === 'ru' || i.lang === 'en') &&
    typeof i.theme === 'string' &&
    typeof i.bot === 'string' &&
    /^[A-Za-z0-9_]{0,32}$/.test(i.bot) &&
    Array.isArray(i.players) &&
    i.players.length >= 1 &&
    i.players.length <= 4 &&
    Array.isArray(i.moments) &&
    i.moments.length >= 1 &&
    i.moments.length <= 3
  );
}

function body(req: IncomingMessage): Promise<unknown> {
  return new Promise((ok, fail) => {
    let s = '';
    req.on('data', (d: Buffer) => {
      s += String(d);
      if (s.length > 256 * 1024) {
        req.destroy();
        fail(new Error('too_big'));
      }
    });
    req.on('end', () => {
      try {
        ok(JSON.parse(s));
      } catch (e) {
        fail(e);
      }
    });
    req.on('error', fail);
  });
}

async function selftest(): Promise<void> {
  const { selftestInput } = await import('./replay-selftest');
  const t0 = Date.now();
  const r = await renderReplay(selftestInput(), join(dir, 'selftest'), { fonts, tmp });
  console.log(JSON.stringify({ ok: existsSync(join(dir, 'selftest.mp4')), ms: r.ms, wall: Date.now() - t0, bytes: r.bytes }));
}

if (process.argv.includes('--selftest')) {
  selftest().then(
    () => process.exit(0),
    (e: unknown) => {
      console.error('selftest:', e);
      process.exit(1);
    },
  );
} else {
  const http = createServer((req, res) => {
    // только изнутри машины и не через Caddy
    const a = req.socket.remoteAddress ?? '';
    if (!(a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1') || req.headers['x-forwarded-for']) return reply(res, 404, { error: 'not_found' });
    if (req.method === 'GET' && req.url === '/health') return reply(res, 200, { ok: true, busy, queue: queue.length, made, failed, lastMs });
    if (req.method === 'POST' && req.url === '/render') {
      body(req).then(
        (b) => {
          if (!valid(b)) return reply(res, 400, { error: 'bad_job' });
          // тема доски пришла с телефона: незнакомая — клубная
          if (!isBoardId(b.input.theme)) b.input.theme = 'club';
          if (queue.length >= QUEUE_MAX) return reply(res, 503, { error: 'busy' });
          queue.push({ id: b.id, input: b.input, res, at: Date.now() });
          void next();
        },
        () => reply(res, 400, { error: 'bad_job' }),
      );
      return;
    }
    reply(res, 404, { error: 'not_found' });
  });
  http.requestTimeout = 0;
  http.listen(port, '127.0.0.1', () => console.log(`blitz-replay :${port}, папка ${dir}`));
  process.on('SIGTERM', () => process.exit(0));
}
