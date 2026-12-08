import { randomBytes } from 'node:crypto';
import { createReadStream, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import type { ReplayData } from '@kto/blitz-core';

/**
 * «Видео партии»: сервер просит монтажную (replay-worker.ts, служба blitz-replay) смонтировать ролик из данных
 * партии и отдаёт готовый файл Telegram и телефону по адресу /replay/<id>.mp4 (обложка — .jpg). Папка общая у
 * синего и зелёного (STATE_DIRECTORY/replays): ролик живёт 2 суток. Рядом — <id>.json: чей ролик и цифры для
 * подписи бота (считает сервер, не телефон).
 */
export const REPLAY_ID = /^[A-Za-z0-9_-]{16}$/;
export const REPLAY_TTL = 2 * 24 * 3600_000;
/** Больше — старые удаляются (на случай всплеска; ролик ~1,5 МБ → до ~3 ГБ). */
export const REPLAY_LIMIT = 2000;
/** Сколько ждать монтажную. */
const WAIT_MS = 120_000;

export type ReplayState = 'none' | 'making' | 'ready' | 'failed';

/** Что знает бот о ролике (подпись и право делиться). */
export interface ReplayMeta {
  owner: string;
  nick: string;
  place: number;
  /** Счёт героя и лучший соперник: «7:5». */
  score: string;
  /** Самый быстрый ход в ролике, мс. */
  fastest: number;
  lang: 'ru' | 'en';
}

/** Задача монтажной: данные партии, язык, тема доски игрока, имя бота для призыва. */
export interface ReplayJob extends ReplayData {
  lang: 'ru' | 'en';
  bot: string;
  theme: string;
}

export interface ReplayStats {
  asked: number;
  made: number;
  failed: number;
  lastMs: number;
}

/** Место и счёт героя за столом — для подписи. */
export function metaOf(owner: string, d: ReplayData, lang: 'ru' | 'en'): ReplayMeta {
  const me = d.scores[d.hero] ?? 0;
  const place = 1 + d.scores.filter((s, i) => i !== d.hero && s > me).length;
  const best = Math.max(0, ...d.scores.filter((_, i) => i !== d.hero));
  return {
    owner,
    nick: d.players[d.hero]?.nick ?? '',
    place: d.winner === d.hero ? 1 : Math.max(2, place),
    score: `${me}:${best}`,
    fastest: Math.min(...d.moments.map((m) => m.ms)),
    lang,
  };
}

export class Replays {
  readonly stats: ReplayStats = { asked: 0, made: 0, failed: 0, lastMs: 0 };
  private states = new Map<string, { state: ReplayState; done: Promise<ReplayState> }>();

  /**
   * dir — папка роликов (null — без файлов, тесты), worker — адрес монтажной (`http://127.0.0.1:8293`);
   * нет монтажной — роликов нет (кнопки у игрока не будет).
   */
  constructor(
    readonly dir: string | null,
    readonly worker: string | null,
    private readonly now: () => number = Date.now,
    private readonly post: (url: string, body: string) => Promise<{ ok: boolean; ms?: number }> = defaultPost,
  ) {
    if (dir) mkdirSync(dir, { recursive: true });
  }

  get on(): boolean {
    return !!this.worker && !!this.dir;
  }

  /** Поставить ролик на монтаж; ответ — id (готовность — `done(id)`). */
  request(meta: ReplayMeta, job: ReplayJob): string {
    const id = randomBytes(12).toString('base64url');
    this.stats.asked++;
    writeFileSync(join(this.dir!, `${id}.json`), JSON.stringify(meta));
    const done = this.post(`${this.worker}/render`, JSON.stringify({ id, input: job })).then(
      (r) => {
        if (!r.ok) throw new Error('render_failed');
        this.stats.made++;
        this.stats.lastMs = r.ms ?? 0;
        return 'ready' as const;
      },
      () => 'failed' as const,
    ).catch(() => 'failed' as const);
    const rec = { state: 'making' as ReplayState, done };
    this.states.set(id, rec);
    void done.then((s) => {
      rec.state = s;
      if (s === 'failed') this.stats.failed++;
      // память — не дольше суток (файлы чистит prune)
      setTimeout(() => this.states.delete(id), 24 * 3600_000).unref?.();
    });
    this.prune();
    return id;
  }

  state(id: string): ReplayState {
    return this.states.get(id)?.state ?? (this.file(id, 'mp4') ? 'ready' : 'none');
  }

  done(id: string): Promise<ReplayState> {
    return this.states.get(id)?.done ?? Promise.resolve(this.state(id));
  }

  /** Чей ролик и подпись — из файла рядом (ролик мог смонтироваться у соседнего экземпляра). */
  meta(id: string): ReplayMeta | null {
    if (!this.dir || !REPLAY_ID.test(id)) return null;
    try {
      const f = join(this.dir, `${id}.json`);
      if (this.now() - statSync(f).mtimeMs >= REPLAY_TTL) return null;
      return JSON.parse(readFileSync(f, 'utf8')) as ReplayMeta;
    } catch {
      return null;
    }
  }

  /** Путь к готовому файлу (живому) или null. */
  file(id: string, ext: 'mp4' | 'jpg'): { path: string; size: number } | null {
    if (!this.dir || !REPLAY_ID.test(id)) return null;
    try {
      const path = join(this.dir, `${id}.${ext}`);
      const st = statSync(path);
      if (this.now() - st.mtimeMs >= REPLAY_TTL) return null;
      return { path, size: st.size };
    } catch {
      return null;
    }
  }

  /** Убрать устаревшие и лишние (самые старые). */
  prune(): void {
    if (!this.dir) return;
    const t = this.now();
    try {
      const files = readdirSync(this.dir)
        .filter((f) => /\.(mp4|jpg|json)$/.test(f) || /\.tmp-/.test(f))
        .map((f) => ({ f, at: statSync(join(this.dir!, f)).mtimeMs }))
        .sort((a, b) => a.at - b.at);
      const mp4s = files.filter((x) => x.f.endsWith('.mp4')).length;
      let extra = Math.max(0, mp4s - REPLAY_LIMIT);
      for (const x of files) {
        const old = t - x.at >= REPLAY_TTL || (/\.tmp-/.test(x.f) && t - x.at > 3600_000);
        const drop = old || (extra > 0 && x.f.endsWith('.mp4'));
        if (!drop) continue;
        if (!old) extra--;
        const base = x.f.replace(/\.(mp4|jpg|json)$/, '');
        for (const ext of old ? [''] : ['.mp4', '.jpg', '.json']) rmSync(join(this.dir, old ? x.f : base + ext), { force: true });
      }
    } catch {
      /* соседний экземпляр уже убрал */
    }
  }
}

async function defaultPost(url: string, body: string): Promise<{ ok: boolean; ms?: number }> {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: AbortSignal.timeout(WAIT_MS) });
  const j = (await r.json().catch(() => ({}))) as { ok?: boolean; ms?: number };
  return { ok: r.ok && !!j.ok, ms: j.ms };
}

/** Отдать файл с поддержкой Range (видео на iPhone и Telegram просят кусками). */
export function sendFile(req: IncomingMessage, res: ServerResponse, f: { path: string; size: number }, type: string): void {
  res.setHeader('Content-Type', type);
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.setHeader('Accept-Ranges', 'bytes');
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  let start = 0;
  let end = f.size - 1;
  if (m && (m[1] || m[2])) {
    if (m[1]) {
      start = Number(m[1]);
      if (m[2]) end = Math.min(end, Number(m[2]));
    } else start = Math.max(0, f.size - Number(m[2]));
    if (start > end || start >= f.size) {
      res.statusCode = 416;
      res.setHeader('Content-Range', `bytes */${f.size}`);
      res.end();
      return;
    }
    res.statusCode = 206;
    res.setHeader('Content-Range', `bytes ${start}-${end}/${f.size}`);
  } else res.statusCode = 200;
  res.setHeader('Content-Length', end - start + 1);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  const st = createReadStream(f.path, { start, end });
  st.on('error', () => res.destroy());
  st.pipe(res);
}
