import { afterEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { request } from 'node:http';
import WebSocket from 'ws';
import type { ServerMsg } from '@kto/blitz-core';
import { signInitData } from '../src/auth';
import { makeServer, memoryLimit, PER_IP } from '../src/server';
import type { BlitzServer, MembershipResult } from '../src/server';
import { Store } from '../src/store';
import { Replays } from '../src/replays';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bank } from './helpers';

const TOKEN = '123456:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
let srv: BlitzServer | null = null;

async function up(o: { membership?: (id: number) => Promise<MembershipResult>; token?: string; devAuth?: boolean; now?: () => number } = {}) {
  const store = new Store(null);
  srv = makeServer({ bank: bank(), store, membership: o.membership, token: o.token ?? TOKEN, devAuth: o.devAuth, now: o.now });
  await new Promise<void>((r) => srv!.http.listen(0, '127.0.0.1', r));
  const port = (srv.http.address() as AddressInfo).port;
  return { store, port };
}

afterEach(async () => {
  await srv?.close();
  srv = null;
});

interface Client {
  ws: WebSocket;
  got: ServerMsg[];
  send(m: unknown): void;
  wait<T extends ServerMsg['t']>(t: T, ms?: number): Promise<Extract<ServerMsg, { t: T }>>;
}

function client(port: number, headers: Record<string, string> = {}): Promise<Client> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers });
  const got: ServerMsg[] = [];
  const waiters: { t: string; res: (m: ServerMsg) => void }[] = [];
  ws.on('message', (d) => {
    const m = JSON.parse(String(d)) as ServerMsg;
    got.push(m);
    for (const w of waiters.filter((x) => x.t === m.t)) {
      waiters.splice(waiters.indexOf(w), 1);
      w.res(m);
    }
  });
  const c: Client = {
    ws,
    got,
    send: (m) => ws.send(JSON.stringify(m)),
    wait: (t, ms = 8000) =>
      new Promise((res, rej) => {
        const had = got.find((m) => m.t === t);
        if (had) {
          got.splice(got.indexOf(had), 1);
          return res(had as never);
        }
        const timer = setTimeout(() => rej(new Error(`нет ${t}`)), ms);
        waiters.push({ t, res: (m) => (clearTimeout(timer), got.splice(got.indexOf(m), 1), res(m as never)) });
      }),
  };
  return new Promise((res, rej) => {
    ws.on('open', () => res(c));
    ws.on('error', rej);
  });
}

const init = (id: number, name: string, start?: string, at = Date.now()) =>
  signInitData({ auth_date: String(Math.floor(at / 1000)), user: JSON.stringify({ id, first_name: name, language_code: 'ru' }), ...(start ? { start_param: start } : {}) }, TOKEN);

function http(port: number, method: string, path: string, headers: Record<string, string> = {}, body = ''): Promise<{ code: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      let b = '';
      res.on('data', (c: Buffer) => (b += c.toString()));
      res.on('end', () => resolve({ code: res.statusCode ?? 0, body: b }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

describe('сервер Блиц-клуба', () => {
  it('без входа через Telegram ничего не работает; чужая подпись — отказ и закрытие', async () => {
    const { port } = await up();
    const c = await client(port);
    c.send({ t: 'play' });
    expect((await c.wait('error')).error).toBe('auth');
    c.send({ t: 'hello', init: init(1, 'Аня').replace(/hash=[0-9a-f]+/, 'hash=' + '0'.repeat(64)) });
    expect((await c.wait('error')).error).toBe('auth');
    await new Promise((r) => c.ws.on('close', r));
  });

  it('вход для разработки не работает, если ключ бота задан', async () => {
    const { port } = await up({ devAuth: true });
    const c = await client(port);
    c.send({ t: 'hello', init: 'dev:1:Аня' });
    expect((await c.wait('error')).error).toBe('auth');
  });

  it('вход → профиль; «Играть» — стол против трёх ИИ и доска', async () => {
    const { port, store } = await up();
    const c = await client(port);
    c.send({ t: 'hello', init: init(7, 'Аня') });
    const me = await c.wait('me');
    expect(me.p).toMatchObject({ nick: 'Аня', rating: 700, newbie: true });
    expect(store.player('7')).toBeTruthy();
    c.send({ t: 'play' });
    const st = await c.wait('start');
    expect(st.newbie).toBe(true);
    expect(st.players.filter((p) => p.ai)).toHaveLength(3);
    const show = await c.wait('show');
    expect(show.view.fen).toMatch(/ [wb] /);
  });

  it('«Играть» из карточки задания: стол с темой; чужая тема — отказ', async () => {
    const { port } = await up();
    const c = await client(port);
    c.send({ t: 'hello', init: init(8, 'Боря') });
    await c.wait('me');
    c.send({ t: 'play', theme: 'nope' } as never);
    expect((await c.wait('error')).error).toBe('bad_msg');
    c.send({ t: 'play', theme: 'fork' });
    const st = await c.wait('start');
    expect(st.in).toBeGreaterThan(0);
    expect(st.pauseMs).toBeGreaterThan(0);
    expect((await c.wait('show')).view.fen).toMatch(/ [wb] /);
  });

  it('«Позвать»: карточка shareMessage только своего стола; без бота — пусто (запасной путь)', async () => {
    const { port } = await up();
    const a = await client(port);
    a.send({ t: 'hello', init: init(1, 'Аня') });
    await a.wait('me');
    a.send({ t: 'create' });
    const lob = await a.wait('lobby');
    a.send({ t: 'share', q: `r_${lob.code}` });
    expect(await a.wait('prepared')).toMatchObject({
      q: `r_${lob.code}`,
      id: null,
    });
    a.send({ t: 'share', q: 'r_<script>' });
    expect((await a.wait('error')).error).toBe('bad_msg');
  });

  it('«Позвать» через бота: чужой стол — отказ, свой — id карточки; хост вернулся — снова за столом', async () => {
    const asked: string[] = [];
    const store = new Store(null);
    const bot = {
      username: 'blitz_test_bot',
      emoji: {},
      packName: () => 'x',
      verify: () => false,
      onUpdate: async () => undefined,
      stickers: () => undefined,
      challengeDone: () => undefined,
      prepare: async (_uid: string, q: string) => (asked.push(q), 'PREP1'),
    };
    srv = makeServer({ bank: bank(), store, token: TOKEN, bot });
    await new Promise<void>((r) => srv!.http.listen(0, '127.0.0.1', r));
    const port = (srv.http.address() as AddressInfo).port;
    const a = await client(port);
    const b = await client(port);
    a.send({ t: 'hello', init: init(1, 'Аня') });
    b.send({ t: 'hello', init: init(2, 'Боря') });
    await a.wait('me');
    await b.wait('me');
    a.send({ t: 'create' });
    const lob = await a.wait('lobby');
    b.send({ t: 'share', q: `r_${lob.code}` });
    expect((await b.wait('prepared')).id).toBeNull();
    a.send({ t: 'share', q: `r_${lob.code}` });
    expect((await a.wait('prepared')).id).toBe('PREP1');
    expect(asked).toEqual([`r_${lob.code}`]);
    // Telegram свернул игру — стол остаётся; друг садится, хост открывает игру снова и возвращается
    a.ws.close();
    await new Promise((r) => setTimeout(r, 100));
    b.send({ t: 'join', code: lob.code });
    expect((await b.wait('lobby')).seats.map((s) => s.nick)).toEqual(['Аня', 'Боря']);
    const a2 = await client(port);
    a2.send({ t: 'hello', init: init(1, 'Аня') });
    expect(await a2.wait('lobby')).toMatchObject({
      code: lob.code,
      you: 0,
      host: 0,
    });
  });

  it('свой ник: чистится, держится при новом входе, мат и перебор — отказ, пустой — имя из Telegram', async () => {
    const { port, store } = await up();
    const c = await client(port);
    c.send({ t: 'hello', init: init(9, 'Аня') });
    await c.wait('me');
    c.send({ t: 'nick', nick: '  Ферзь @club https://x.ru\u200B ' });
    expect((await c.wait('me')).p.nick).toBe('Ферзь club');
    c.send({ t: 'nick', nick: 'Х у й л о' });
    expect((await c.wait('error')).error).toBe('nick_bad');
    c.send({ t: 'nick', nick: 'f.u.c.k' });
    expect((await c.wait('error')).error).toBe('nick_bad');
    c.ws.close();
    // новый вход: Telegram прислал своё имя, но ник игрока остаётся
    const d = await client(port);
    d.send({ t: 'hello', init: init(9, 'Аня') });
    expect((await d.wait('me')).p.nick).toBe('Ферзь club');
    d.send({ t: 'nick', nick: '' });
    expect((await d.wait('me')).p.nick).toBe('Аня');
    expect(store.player('9')?.ownNick).toBeUndefined();
    for (let i = 0; i < 3; i++) {
      d.send({ t: 'nick', nick: `Конь ${i}` });
      await d.wait('me');
    }
    d.send({ t: 'nick', nick: 'Ещё раз' });
    expect((await d.wait('error')).error).toBe('nick_limit');
    expect(store.player('9')?.nick).toBe('Конь 2');
  });

  it('друзья: стол по коду, второй садится, хост начинает', async () => {
    const { port } = await up();
    const a = await client(port);
    const b = await client(port);
    a.send({ t: 'hello', init: init(1, 'Аня') });
    b.send({ t: 'hello', init: init(2, 'Боря') });
    await a.wait('me');
    await b.wait('me');
    a.send({ t: 'create' });
    const lob = await a.wait('lobby');
    b.send({ t: 'join', code: lob.code });
    expect((await b.wait('lobby')).seats.map((s) => s.nick)).toEqual(['Аня', 'Боря']);
    b.send({ t: 'start' });
    expect((await b.wait('error')).error).toBe('not_host');
    a.send({ t: 'start' });
    expect((await b.wait('start')).slot).toBe(1);
    b.send({ t: 'join', code: 'ZZZZ' });
    expect((await b.wait('error')).error).toBe('no_room');
  });

  it('Задачник дня: пять задач, одна попытка в сутки', async () => {
    const { port, store } = await up();
    const c = await client(port);
    c.send({ t: 'hello', init: init(3, 'Вера') });
    await c.wait('me');
    c.send({ t: 'daily' });
    for (let i = 0; i < 5; i++) {
      const run = await c.wait('run');
      expect(run.i).toBe(i);
      const pz = srv!.runs.get('3')!.puzzles[i];
      for (const mv of pz.moves.filter((_, k) => k % 2 === 1)) c.send({ t: 'move', uci: mv });
      if (i === 4) break;
    }
    const done = await c.wait('runDone');
    expect(done).toMatchObject({ kind: 'daily', wrongs: 0, place: 1, of: 1 });
    expect(await c.wait('board')).toMatchObject({ of: 1, top: [{ place: 1, nick: 'Вера', me: true }], friends: [{ place: 1, me: true }] });
    expect(store.player('3')!.streak.days).toBe(1);
    c.send({ t: 'daily' });
    expect((await c.wait('error')).error).toBe('daily_done');
  });

  it('вызов: свой набор → код; друг проходит те же задачи против призрака', async () => {
    const { port, store } = await up();
    const a = await client(port);
    a.send({ t: 'hello', init: init(1, 'Аня') });
    await a.wait('me');
    a.send({ t: 'challenge' });
    for (let i = 0; i < 5; i++) {
      await a.wait('run');
      const pz = srv!.runs.get('1')!.puzzles[i];
      for (const mv of pz.moves.filter((_, k) => k % 2 === 1)) a.send({ t: 'move', uci: mv });
    }
    const mine = await a.wait('runDone');
    expect(mine.code).toMatch(/^[A-Za-z0-9]{6}$/);
    a.send({ t: 'challenge', code: mine.code });
    expect((await a.wait('error')).error).toBe('own_challenge');
    const b = await client(port);
    b.send({ t: 'hello', init: init(2, 'Боря') });
    await b.wait('me');
    b.send({ t: 'challenge', code: mine.code });
    const first = await b.wait('run');
    expect(first.ghost).toHaveLength(5);
    for (let i = 0; i < 5; i++) {
      if (i) await b.wait('run');
      const pz = srv!.runs.get('2')!.puzzles[i];
      for (const mv of pz.moves.filter((_, k) => k % 2 === 1)) b.send({ t: 'move', uci: mv });
    }
    const theirs = await b.wait('runDone');
    expect(theirs.vs).toMatchObject({ nick: 'Аня' });
    expect(theirs.vsCode).toBe(mine.code);
    expect(store.player('2')!.rivals['1']).toBeTruthy();
    expect(store.player('1')!.rivals['2']).toBeTruthy();
  });

  it('розыгрыш: билеты за Задачник, друг по вызову засчитывается автору, список участников — только изнутри', async () => {
    // часы сервера — посреди сезона, но идут
    const shift = Date.parse('2026-12-12T12:00:00+03:00') - Date.now();
    const { port, store } = await up({ now: () => Date.now() + shift });
    const solve = async (c: Client, uid: string, msg: unknown) => {
      c.got.length = 0;
      c.send(msg);
      for (let i = 0; i < 5; i++) {
        await c.wait('run').catch((e: Error) => {
          throw new Error(`${uid} ${JSON.stringify(msg)} #${i}: ${e.message}; есть ${c.got.map((m) => m.t).join(',')}`);
        });
        const pz = srv!.runs.get(uid)!.puzzles[i];
        // ход — и ждём ответ соперника, если задача длиннее
        for (let k = 1; k < pz.moves.length; k += 2) {
          // не чаще лимита сообщений в секунду: лишние сервер молча отбрасывает
          await new Promise((r) => setTimeout(r, 150));
          c.send({ t: 'move', uci: pz.moves[k] });
          if (k + 1 < pz.moves.length) await c.wait('reply');
        }
      }
      return c.wait('runDone');
    };
    const a = await client(port);
    a.send({ t: 'hello', init: init(1, 'Аня', undefined, Date.now() + shift) });
    await a.wait('me');
    const mine = await solve(a, '1', { t: 'challenge' });
    // новичок пришёл по вызову Ани
    const b = await client(port);
    b.send({ t: 'hello', init: init(2, 'Боря', `c_${mine.code}`, Date.now() + shift) });
    expect((await b.wait('me')).p.pm).toMatchObject({ phase: 'on', tickets: 0, entry: 5 });
    expect(store.player('2')!.pm?.refBy).toBe('1');
    await solve(b, '2', { t: 'challenge', code: mine.code });
    const done = await solve(b, '2', { t: 'daily' });
    // Задачник +1 (и ещё план, если он сегодня уже выполнен)
    expect(done.pmGain).toBeGreaterThanOrEqual(1);
    expect(store.player('2')!.pm?.refPaid).toBeFalsy();
    const second = await solve(a, '1', { t: 'challenge' });
    await solve(b, '2', { t: 'challenge', code: second.code });
    expect(store.player('2')!.pm?.refPaid).toBe(true);
    expect(store.player('1')!.pm?.friends).toBe(1);
    // снаружи (через Caddy) список не отдаётся
    expect((await http(port, 'POST', '/internal/premiere', { 'x-forwarded-for': '1.2.3.4' }, '{}')).code).toBe(404);
    store.player('2')!.pm!.tickets = 5;
    const r = await http(port, 'POST', '/internal/premiere', {}, '{}');
    expect(JSON.parse(r.body).list).toEqual([
      ...((store.player('1')!.pm?.tickets ?? 0) >= 5 ? [{ tg: 1, tickets: store.player('1')!.pm!.tickets }] : []),
      { tg: 2, tickets: 5 },
    ]);
  }, 30_000);

  it('выкладка посреди вызова: забег переезжает к соседу — та же задача, время и решённые; мусор — 400', async () => {
    const { port } = await up();
    const old = srv!;
    // сосед — новая версия на другом порту
    const next = makeServer({ bank: bank(), store: new Store(null), token: TOKEN });
    await new Promise<void>((r) => next.http.listen(0, '127.0.0.1', r));
    const port2 = (next.http.address() as AddressInfo).port;
    try {
      const a = await client(port);
      a.send({ t: 'hello', init: init(1, 'Аня') });
      await a.wait('me');
      a.send({ t: 'challenge' });
      await a.wait('run');
      const pz = old.runs.get('1')!.puzzles[0];
      for (const mv of pz.moves.filter((_, k) => k % 2 === 1)) a.send({ t: 'move', uci: mv });
      const second = await a.wait('run');
      expect(second.i).toBe(1);
      expect((await http(port, 'POST', '/internal/drain', {}, JSON.stringify({ to: `http://127.0.0.1:${port2}` }))).code).toBe(200);
      await a.wait('move');
      expect(old.runs.has('1')).toBe(false);
      const b = await client(port2);
      b.send({ t: 'hello', init: init(1, 'Аня') });
      const back = await b.wait('run');
      expect(back.i).toBe(1);
      expect(back.ms).toBeGreaterThanOrEqual(second.ms);
      // ходы принимает сосед: задача решается, дальше третья
      const pz2 = next.runs.get('1')!.puzzles[1];
      for (const mv of pz2.moves.filter((_, k) => k % 2 === 1)) b.send({ t: 'move', uci: mv });
      expect((await b.wait('run')).i).toBe(2);
      // кривой снимок или снаружи — не принимается
      expect((await http(port2, 'POST', '/internal/run', {}, JSON.stringify({ uid: '9', run: { kind: 'challenge', ids: ['x'], i: 0 } }))).code).toBe(400);
      expect((await http(port2, 'POST', '/internal/run', { 'X-Forwarded-For': '1.2.3.4' }, '{}')).code).toBe(404);
      a.ws.close();
      b.ws.close();
    } finally {
      await next.close();
    }
  });

  it('мусор и чужие поля отвергаются; поток сообщений закрывает соединение', async () => {
    const { port } = await up();
    const c = await client(port);
    c.send({ t: 'hello', init: init(1, 'Аня') });
    await c.wait('me');
    c.ws.send('{oops');
    expect((await c.wait('error')).error).toBe('bad_msg');
    c.send({ t: 'move', uci: 'e2e4; drop table' });
    expect((await c.wait('error')).error).toBe('bad_msg');
    c.send({ t: 'join', code: 'abcd' });
    expect((await c.wait('error')).error).toBe('bad_msg');
    const closed = new Promise<number>((r) => c.ws.on('close', (code) => r(code)));
    for (let i = 0; i < 100; i++) c.send({ t: 'ping', n: i });
    expect(await closed).toBe(4008);
  });

  it('внутренние маршруты снаружи (через Caddy) — 404; /health — без личного', async () => {
    const { port } = await up();
    expect((await http(port, 'POST', '/internal/reload', { 'X-Forwarded-For': '1.2.3.4' }, '{}')).code).toBe(404);
    expect((await http(port, 'POST', '/internal/apply', { 'X-Forwarded-For': '1.2.3.4' }, '{}')).code).toBe(404);
    expect((await http(port, 'POST', '/tg/hook', {}, '{}')).code).toBe(404);
    const h = await http(port, 'GET', '/health');
    expect(JSON.parse(h.body)).toMatchObject({ ok: true, bank: 90 });
    // изнутри машины — работает
    expect((await http(port, 'POST', '/internal/reload', {}, '{}')).code).toBe(200);
    expect((await http(port, 'POST', '/internal/drain', {}, JSON.stringify({ to: 'http://evil.example' }))).code).toBe(400);
  });

  it('метрики, состояние бота и список ошибок — только изнутри машины (сторож через туннель), снаружи — 404', async () => {
    const { port } = await up();
    for (const p of ['/metrics', '/tg/status', '/internal/errors']) {
      expect((await http(port, 'GET', p, { 'X-Forwarded-For': '1.2.3.4' })).code).toBe(404);
      // внутренний вход Caddy :8279 ставит X-Forwarded-For 127.0.0.1 — пускаем
      expect((await http(port, 'GET', p, { 'X-Forwarded-For': '127.0.0.1' })).code).toBe(200);
    }
    // поддельный «127.0.0.1» вторым адресом не помогает: смотрим на первый (его ставит Caddy)
    expect((await http(port, 'GET', '/metrics', { 'X-Forwarded-For': '1.2.3.4, 127.0.0.1' })).code).toBe(404);
    // POST /internal/* — по-прежнему только напрямую, без Caddy
    expect((await http(port, 'POST', '/internal/reload', { 'X-Forwarded-For': '127.0.0.1' }, '{}')).code).toBe(404);
    const c = await client(port);
    // id длинный и редкий: короткое «42» встречалось внутри байтов памяти (blitz_memory_rss_bytes 104292352)
    c.send({ t: 'hello', init: init(918273645, 'Аня') });
    await c.wait('me');
    const m = (await http(port, 'GET', '/metrics')).body;
    expect(m).toMatch(/^blitz_players_online 1$/m);
    expect(m).toMatch(/^blitz_logins_total 1$/m);
    expect(m).toMatch(/^blitz_players_registered 1$/m);
    expect(m).toMatch(/^blitz_players_new_24h 1$/m);
    expect(m).toMatch(/^blitz_errors_total\{source="server"\} 0$/m);
    // имён и id игроков в метриках нет
    expect(m).not.toMatch(/918273645|Аня/);
    c.ws.close();
  });

  it('воронка: метка из ссылки (подписана Telegram) или из hello, первая партия — в метриках по источнику', async () => {
    const { port, store } = await up();
    const a = await client(port);
    a.send({ t: 'hello', init: signInitData({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: 51, first_name: 'Аня' }), start_param: 's_shorts' }, TOKEN) });
    await a.wait('me');
    expect(store.player('51')?.fun).toEqual({ src: 'shorts' });
    a.send({ t: 'play' });
    await a.wait('start');
    expect(store.player('51')?.fun?.start).toBeGreaterThan(0);
    // кнопка бота: метка в hello; чужая метка — отказ сообщения целиком
    const b = await client(port);
    b.send({ t: 'hello', init: init(52, 'Боря'), src: 'Bad label!' });
    expect((await b.wait('error')).error).toBe('bad_msg');
    b.send({ t: 'hello', init: init(52, 'Боря'), src: 'tiktok' });
    await b.wait('me');
    expect(store.player('52')?.fun?.src).toBe('tiktok');
    // старый игрок заходит снова — источник не меняется
    const c = await client(port);
    c.send({ t: 'hello', init: init(52, 'Боря'), src: 'threads' });
    await c.wait('me');
    expect(store.player('52')?.fun?.src).toBe('tiktok');
    const m = (await http(port, 'GET', '/metrics')).body;
    expect(m).toMatch(/^blitz_new_players_total\{src="shorts"\} 1$/m);
    expect(m).toMatch(/^blitz_funnel_players\{src="shorts",stage="started",window="7d"\} 1$/m);
    expect(m).toMatch(/^blitz_funnel_players\{src="tiktok",stage="opened",window="1d"\} 1$/m);
    expect(m).toMatch(/^blitz_funnel_players\{src="tiktok",stage="started",window="1d"\} 0$/m);
    a.ws.close();
    c.ws.close();
  });

  it('ошибки с телефонов: в счётчик и группу, с лимитом по адресу; мусор — 400', async () => {
    const { port } = await up();
    const post = (b: unknown, ip = '5.5.5.5') => http(port, 'POST', '/v1/errors', { 'X-Forwarded-For': ip, 'Content-Type': 'application/json' }, JSON.stringify(b));
    expect((await post({ m: 'TypeError: x is undefined\u202e', at: 'app.ts › draw', v: 'abc123' })).code).toBe(200);
    expect((await post({ m: 42 })).code).toBe(400);
    const list = JSON.parse((await http(port, 'GET', '/internal/errors')).body) as { groups: { src: string; title: string; where: string; n: number }[] };
    expect(list.groups).toHaveLength(1);
    expect(list.groups[0]).toMatchObject({ src: 'web', where: 'app.ts › draw', n: 1 });
    // невидимые символы вырезаны
    expect(list.groups[0].title).not.toMatch(/\u202e/);
    for (let i = 0; i < 12; i++) await post({ m: `e${i}` });
    expect((await post({ m: 'ещё' })).code).toBe(429);
    // другой адрес — своё окно
    expect((await post({ m: 'ещё' }, '6.6.6.6')).code).toBe(200);
    expect((await http(port, 'GET', '/metrics')).body).toMatch(/^blitz_errors_total\{source="web"\} 1\d$/m);
  });

  it('ошибка в шаге одного стола не роняет сервер: попадает в трекер, остальные столы идут', async () => {
    const { port } = await up();
    const c = await client(port);
    c.send({ t: 'hello', init: init(7, 'Ира') });
    await c.wait('me');
    const r = srv!.rooms.create('ru')!;
    r.tick = () => {
      throw new Error('сломался стол 17');
    };
    srv!.rooms.tick(Date.now());
    srv!.rooms.tick(Date.now());
    const g = srv!.errors.list();
    expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({ src: 'server', n: 2, title: 'сломался стол 17' });
    // сервер жив
    c.send({ t: 'ping', n: 1 });
    expect((await c.wait('pong')).n).toBe(1);
    c.ws.close();
  });

  it('с одного адреса — до PER_IP соединений (за оператором — многие), сверх — отказ', async () => {
    const { port } = await up();
    // 30 человек одного мобильного оператора — все входят (при лимите 8 девятый получал отказ)
    const many = await Promise.all(Array.from({ length: 30 }, () => client(port, { 'X-Forwarded-For': '9.9.9.9' })));
    expect(many.every((c) => c.ws.readyState === WebSocket.OPEN)).toBe(true);
    const rest = await Promise.all(Array.from({ length: PER_IP - 30 }, () => client(port, { 'X-Forwarded-For': '9.9.9.9' })));
    await expect(client(port, { 'X-Forwarded-For': '9.9.9.9' })).rejects.toThrow();
    // другой адрес — свои соединения
    const other = await client(port, { 'X-Forwarded-For': '8.8.8.8' });
    for (const c of [...many, ...rest, other]) c.ws.close();
  });
});

describe('потолок памяти службы (метрика blitz_memory_limit_bytes)', () => {
  const fs = (files: Record<string, string>) => (p: string) => {
    if (!(p in files)) throw new Error('нет файла');
    return files[p]!;
  };
  it('cgroup v2: путь службы → memory.max', () => {
    const read = fs({ '/proc/self/cgroup': '0::/blitz.slice/blitz@blue.service\n', '/sys/fs/cgroup/blitz.slice/blitz@blue.service/memory.max': '536870912\n' });
    expect(memoryLimit(read)).toBe(536870912);
  });
  it('без лимита (max), без cgroup или странный путь — 0', () => {
    expect(memoryLimit(fs({ '/proc/self/cgroup': '0::/x.service', '/sys/fs/cgroup/x.service/memory.max': 'max' }))).toBe(0);
    expect(memoryLimit(fs({}))).toBe(0);
    expect(memoryLimit(fs({ '/proc/self/cgroup': '0::/../etc', '/sys/fs/cgroup/../etc/memory.max': '1' }))).toBe(0);
  });
});

describe('картинка результата (POST /v1/card)', () => {
  const jpeg = (n = 2000): Blob => {
    const b = Buffer.alloc(n, 7);
    b.set([0xff, 0xd8, 0xff], 0);
    b.set([0xff, 0xd9], n - 2);
    return new Blob([new Uint8Array(b)]);
  };

  it('только своё: чужой вызов и непройденный задачник — 403, без входа — 401; своё — фото у бота, картинка по ссылке', async () => {
    const asked: [string, string, string][] = [];
    const store = new Store(null);
    const bot = {
      username: 'blitz_test_bot',
      emoji: {},
      packName: () => 'x',
      verify: () => false,
      onUpdate: async () => undefined,
      stickers: () => undefined,
      challengeDone: () => undefined,
      preparePhoto: async (uid: string, q: string, _l: string, card: string) => (asked.push([uid, q, card]), 'PHOTO1'),
    };
    srv = makeServer({ bank: bank(), store, token: TOKEN, bot });
    await new Promise<void>((r) => srv!.http.listen(0, '127.0.0.1', r));
    const port = (srv.http.address() as AddressInfo).port;
    const a = await client(port);
    a.send({ t: 'hello', init: init(1, 'Аня') });
    await a.wait('me');
    const b = await client(port);
    b.send({ t: 'hello', init: init(2, 'Боря') });
    await b.wait('me');
    store.addChallenge({ code: 'AbC123', owner: '1', nick: 'Аня', ids: [], times: [], ms: 40_000, wrongs: 0, at: Date.now(), tries: {} });
    const post = (q: string, who: string | null, body: Blob = jpeg()) =>
      fetch(`http://127.0.0.1:${port}/v1/card?q=${q}`, { method: 'POST', headers: who ? { 'x-init': who } : {}, body });
    expect((await post('c_AbC123', null)).status).toBe(401);
    expect((await post('c_AbC123', init(1, 'Аня').replace(/hash=\w+/, 'hash=00'))).status).toBe(401);
    // чужой вызов, который ещё не принят, и задачник, который не пройден
    expect((await post('c_AbC123', init(2, 'Боря'))).status).toBe(403);
    expect((await post('d', init(1, 'Аня'))).status).toBe(403);
    expect((await post('r_ABCD', init(1, 'Аня'))).status).toBe(403);
    // не JPEG — отказ
    expect((await post('c_AbC123', init(1, 'Аня'), new Blob(["<svg/>".repeat(50)]))).status).toBe(400);
    const ok = await post('c_AbC123', init(1, 'Аня'));
    expect(await ok.json()).toEqual({ id: 'PHOTO1' });
    // принявший вызов тоже может поделиться своим ответом
    expect(store.recordTry('AbC123', '2', 30_000, Date.now())?.tries['2']).toBe(30_000);
    expect(store.recordTry('AbC123', '2', 10_000, Date.now())).toBeUndefined();
    expect(await (await post('c_AbC123', init(2, 'Боря'))).json()).toEqual({ id: 'PHOTO1' });
    expect(asked.map((x) => x.slice(0, 2))).toEqual([['1', 'c_AbC123'], ['2', 'c_AbC123']]);
    const img = await fetch(`http://127.0.0.1:${port}/card/${asked[0][2]}.jpg`);
    expect(img.headers.get('content-type')).toBe('image/jpeg');
    expect(Buffer.from(await img.arrayBuffer()).equals(Buffer.from(await jpeg().arrayBuffer()))).toBe(true);
    expect((await fetch(`http://127.0.0.1:${port}/card/AAAAAAAAAAAAAAAA.jpg`)).status).toBe(404);
    expect((await fetch(`http://127.0.0.1:${port}/card/..%2Fblitz.json`)).status).toBe(404);
  });

  it('больше 600 КБ — отказ; больше 10 в минуту с адреса — 429', async () => {
    const { port, store } = await up();
    const a = await client(port);
    a.send({ t: 'hello', init: init(1, 'Аня') });
    await a.wait('me');
    store.addChallenge({ code: 'AbC123', owner: '1', nick: 'Аня', ids: [], times: [], ms: 40_000, wrongs: 0, at: Date.now(), tries: {} });
    const big = await fetch(`http://127.0.0.1:${port}/v1/card?q=c_AbC123`, { method: 'POST', headers: { 'x-init': init(1, 'Аня') }, body: jpeg(700 * 1024) });
    expect(big.status).toBe(413);
    const codes: number[] = [];
    for (let i = 0; i < 10; i++) codes.push((await fetch(`http://127.0.0.1:${port}/v1/card?q=c_AbC123`, { method: 'POST', headers: { 'x-init': init(1, 'Аня') }, body: jpeg() })).status);
    // без бота — 200 и id null (делиться старым путём), одиннадцатый — 429
    expect(codes.slice(0, 9).every((c) => c === 200)).toBe(true);
    expect(codes[9]).toBe(429);
  });
});

describe('«Видео партии»', () => {
  it('делиться — только своим готовым роликом; файл — по строгому адресу; без монтажной — «нет»', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'blitz-srv-replays-'));
    try {
      const replays = new Replays(dir, 'http://127.0.0.1:1', Date.now, async () => ({ ok: true, ms: 1 }));
      const asked: string[] = [];
      const bot = {
        username: 'blitz_test_bot',
        emoji: {},
        packName: () => 'x',
        verify: () => false,
        onUpdate: async () => undefined,
        stickers: () => undefined,
        challengeDone: () => undefined,
        prepareVideo: async (uid: string, id: string) => (asked.push(`${uid}:${id}`), 'VID1'),
      };
      srv = makeServer({ bank: bank(), store: new Store(null), token: TOKEN, bot, replays });
      await new Promise<void>((r) => srv!.http.listen(0, '127.0.0.1', r));
      const port = (srv.http.address() as AddressInfo).port;
      const meta = { owner: '1', nick: 'Аня', place: 1, score: '7:5', fastest: 900, lang: 'ru' as const };
      const id = replays.request(meta, {} as never);
      await replays.done(id);
      writeFileSync(join(dir, `${id}.mp4`), 'video');
      const a = await client(port);
      const b = await client(port);
      a.send({ t: 'hello', init: init(1, 'Аня') });
      b.send({ t: 'hello', init: init(2, 'Боря') });
      await a.wait('me');
      await b.wait('me');
      b.send({ t: 'share', q: `v_${id}` });
      expect((await b.wait('prepared')).id).toBeNull();
      a.send({ t: 'share', q: 'v_AAAAAAAAAAAAAAAA' });
      expect((await a.wait('prepared')).id).toBeNull();
      a.send({ t: 'share', q: `v_${id}` });
      expect((await a.wait('prepared')).id).toBe('VID1');
      expect(asked).toEqual([`1:${id}`]);
      a.send({ t: 'share', q: 'v_../../etc/pass' });
      expect((await a.wait('error')).error).toBe('bad_msg');
      expect(await http(port, 'GET', `/replay/${id}.mp4`)).toMatchObject({ code: 200, body: 'video' });
      expect((await http(port, 'GET', `/replay/${id}.jpg`)).code).toBe(404);
      expect((await http(port, 'GET', `/replay/${id}.json`)).code).toBe(404);
      expect((await http(port, 'GET', '/replay/..%2F..%2Fetc%2Fpasswd.mp4')).code).toBe(404);
      // не за столом — ролика нет
      a.send({ t: 'replay', board: 'club' });
      expect((await a.wait('replay')).state).toBe('none');
      a.send({ t: 'replay', board: '<x>' });
      expect((await a.wait('error')).error).toBe('bad_msg');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

it('подписка проверяется только для владельца подписанного initData', async () => {
  const at = Date.parse('2026-12-12T12:00:00Z');
  const ids: number[] = [];
  const { port } = await up({ now: () => at, membership: async (id) => {
    ids.push(id);
    return id === 999 ? 'organizer' : true;
  } });
  const check = (data: string) => fetch(`http://127.0.0.1:${port}/v1/membership?id=999`, {
    method: 'POST', headers: { 'x-init': data },
  });
  expect((await check('dev:999')).status).toBe(401);
  expect(await (await check(init(12, 'Аня', undefined, at))).json()).toEqual({ subscribed: true });
  expect(await (await check(init(999, 'Организатор', undefined, at))).json()).toEqual({ subscribed: null, organizer: true });
  expect(ids).toEqual([12, 999]);
});

it('разминка отдельна от зачёта, а в активном забеге учебные позиции недоступны', async () => {
  const { port, store } = await up();
  const c = await client(port);
  c.send({ t: 'hello', coach: true, init: init(71, 'Аня') });
  const before = (await c.wait('me')).p;
  const ids = new Set<string>();
  for (let i = 0; i < 3; i++) {
    c.send({ t: 'practice', lesson: true });
    const { puzzle } = await c.wait('practice');
    ids.add(puzzle.id);
    expect(puzzle.themes).toContain('mateIn1');
  }
  expect(ids.size).toBe(3);
  c.send({ t: 'learned', stage: 'warm' });
  c.send({ t: 'learned', stage: 'solo' });
  c.send({ t: 'challenge' });
  const prepare = await c.wait('prepare');
  expect(prepare.brief).not.toHaveProperty('fen');
  expect(store.player('71')).toMatchObject({ matches: 0, warmed: true, rating: before.rating });
  expect(store.player('71')?.fun?.solo).toBeTruthy();
  c.send({ t: 'practice' });
  expect((await c.wait('error')).error).toBe('started');
  c.ws.close();
});

it('первый клик по inline-карточке создаёт стол, второй сажает за тот же стол', async () => {
  const { port } = await up();
  const table = '0123456789abcdef01234567';
  const open = async (id: number, key: string) => {
    const c = await client(port);
    c.send({ t: 'hello', init: init(id, 'Игрок', 'i_' + key) });
    await c.wait('me');
    c.send({ t: 'create', table: key });
    return { c, lobby: await c.wait('lobby') };
  };
  const first = await open(301, table);
  const second = await open(302, table);
  expect(second.lobby.code).toBe(first.lobby.code);
  expect(second.lobby.seats).toHaveLength(2);
  const third = await open(303, 'a'.repeat(24));
  expect(third.lobby.code).not.toBe(first.lobby.code);
  first.c.send({ t: 'start' });
  expect((await second.c.wait('start')).players).toHaveLength(2);
  for (const p of [first, second, third]) p.c.ws.close();
});
