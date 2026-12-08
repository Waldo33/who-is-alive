import { afterEach, describe, expect, it } from 'vitest';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync, utimesSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ReplayData } from '@kto/blitz-core';
import { REPLAY_TTL, Replays, metaOf, sendFile } from '../src/replays';

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'blitz-replays-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const data: ReplayData = {
  hero: 1,
  players: [
    { nick: 'Аня', rating: 1200 },
    { nick: 'Боря', rating: 1300 },
  ],
  target: 7,
  scores: [5, 7],
  winner: 1,
  rating0: 1300,
  rating: 1318,
  moments: [
    { n: 2, kind: 'mate', puzzles: 'aaaaa', ms: 2400, bonus: false, before: [1, 1] } as never,
    { n: 5, kind: 'mate', puzzles: 'bbbbb', ms: 900, bonus: true, before: [4, 4] } as never,
  ],
  hook: 1,
} as unknown as ReplayData;

const job = { ...data, lang: 'ru' as const, bot: 'blitz_bot', theme: 'club' };

describe('«Видео партии»: учёт роликов', () => {
  it('подпись считает сервер: место, счёт против лучшего соперника, самый быстрый ход', () => {
    expect(metaOf('42', data, 'ru')).toEqual({ owner: '42', nick: 'Боря', place: 1, score: '7:5', fastest: 900, lang: 'ru' });
    expect(metaOf('7', { ...data, hero: 0 }, 'en')).toMatchObject({ nick: 'Аня', place: 2, score: '5:7' });
  });

  it('монтажная ответила — ready, файл отдаётся; упала — failed; чужой id и мусор — ничего', async () => {
    const dir = tmp();
    let ok = true;
    const r = new Replays(dir, 'http://127.0.0.1:1', Date.now, async () => {
      if (ok) {
        // монтажная кладёт файлы сама
        return { ok: true, ms: 5000 };
      }
      throw new Error('нет связи');
    });
    const id = r.request(metaOf('42', data, 'ru'), job);
    expect(r.state(id)).toBe('making');
    writeFileSync(join(dir, `${id}.mp4`), 'x'.repeat(100));
    expect(await r.done(id)).toBe('ready');
    expect(r.state(id)).toBe('ready');
    expect(r.meta(id)?.owner).toBe('42');
    expect(r.file(id, 'mp4')?.size).toBe(100);
    expect(r.stats).toMatchObject({ asked: 1, made: 1, failed: 0, lastMs: 5000 });
    ok = false;
    const bad = r.request(metaOf('42', data, 'ru'), job);
    expect(await r.done(bad)).toBe('failed');
    await new Promise((res) => setTimeout(res, 0));
    expect(r.stats.failed).toBe(1);
    for (const x of ['../etc/passwd', 'short', `${id}/../x`, '']) {
      expect(r.file(x, 'mp4')).toBeNull();
      expect(r.meta(x)).toBeNull();
    }
  });

  it('без монтажной — выключено; через двое суток ролик и подпись пропадают', () => {
    expect(new Replays(tmp(), null).on).toBe(false);
    expect(new Replays(null, 'http://127.0.0.1:1').on).toBe(false);
    const dir = tmp();
    let now = Date.now();
    const r = new Replays(dir, 'http://127.0.0.1:1', () => now, async () => ({ ok: true }));
    const id = r.request(metaOf('42', data, 'ru'), job);
    writeFileSync(join(dir, `${id}.mp4`), 'x');
    expect(r.file(id, 'mp4')).not.toBeNull();
    now += REPLAY_TTL + 1000;
    expect(r.file(id, 'mp4')).toBeNull();
    expect(r.meta(id)).toBeNull();
    r.prune();
    expect(existsSync(join(dir, `${id}.mp4`))).toBe(false);
    expect(existsSync(join(dir, `${id}.json`))).toBe(false);
  });

  it('prune: недоделанные куски старше часа убираются, свежие — нет', () => {
    const dir = tmp();
    const r = new Replays(dir, 'http://127.0.0.1:1');
    writeFileSync(join(dir, 'AAAAAAAAAAAAAAAA.mp4.tmp-1'), 'x');
    writeFileSync(join(dir, 'BBBBBBBBBBBBBBBB.mp4.tmp-2'), 'x');
    const old = (Date.now() - 2 * 3600_000) / 1000;
    utimesSync(join(dir, 'AAAAAAAAAAAAAAAA.mp4.tmp-1'), old, old);
    r.prune();
    expect(existsSync(join(dir, 'AAAAAAAAAAAAAAAA.mp4.tmp-1'))).toBe(false);
    expect(existsSync(join(dir, 'BBBBBBBBBBBBBBBB.mp4.tmp-2'))).toBe(true);
  });

  it('файл отдаётся кусками (Range): iPhone и Telegram просят видео частями', async () => {
    const dir = tmp();
    const path = join(dir, 'v.mp4');
    writeFileSync(path, '0123456789');
    const srv = createServer((req, res) => sendFile(req, res, { path, size: 10 }, 'video/mp4'));
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const port = (srv.address() as AddressInfo).port;
    const get = (method: string, range?: string) =>
      new Promise<{ code: number; body: string; h: Record<string, unknown> }>((resolve, reject) => {
        const q = request({ host: '127.0.0.1', port, method, path: '/', headers: range ? { range } : {} }, (res) => {
          let b = '';
          res.on('data', (c: Buffer) => (b += c.toString()));
          res.on('end', () => resolve({ code: res.statusCode ?? 0, body: b, h: res.headers }));
        });
        q.on('error', reject);
        q.end();
      });
    try {
      expect(await get('GET')).toMatchObject({ code: 200, body: '0123456789' });
      expect(await get('GET', 'bytes=2-4')).toMatchObject({ code: 206, body: '234', h: { 'content-range': 'bytes 2-4/10' } });
      expect(await get('GET', 'bytes=7-')).toMatchObject({ code: 206, body: '789' });
      expect(await get('GET', 'bytes=-3')).toMatchObject({ code: 206, body: '789' });
      expect(await get('GET', 'bytes=0-1')).toMatchObject({ code: 206, body: '01' });
      expect((await get('GET', 'bytes=20-30')).code).toBe(416);
      expect(await get('HEAD')).toMatchObject({ code: 200, body: '', h: { 'content-length': '10' } });
    } finally {
      srv.close();
    }
  });
});
