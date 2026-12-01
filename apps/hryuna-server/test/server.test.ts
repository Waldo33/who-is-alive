import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import { makeServer } from '../src/server';
import type { HryServer } from '../src/server';
import type { ServerMsg } from '../src/proto';

/** Телефон для теста: копит сообщения, умеет ждать нужное. */
class Phone {
  ws: WebSocket;
  got: ServerMsg[] = [];
  private waiters: (() => void)[] = [];
  constructor(url: string) {
    this.ws = new WebSocket(url);
    this.ws.on('message', (d) => {
      this.got.push(JSON.parse(String(d)) as ServerMsg);
      for (const w of this.waiters.splice(0)) w();
    });
  }
  open(): Promise<void> {
    return new Promise((r) => this.ws.once('open', () => r()));
  }
  send(m: unknown): void {
    this.ws.send(JSON.stringify(m));
  }
  async wait<T extends ServerMsg['t']>(t: T, pred: (m: Extract<ServerMsg, { t: T }>) => boolean = () => true, ms = 5000): Promise<Extract<ServerMsg, { t: T }>> {
    const end = Date.now() + ms;
    for (;;) {
      const m = this.got.find((x) => x.t === t && pred(x as Extract<ServerMsg, { t: T }>));
      if (m) {
        this.got.splice(this.got.indexOf(m), 1);
        return m as Extract<ServerMsg, { t: T }>;
      }
      if (Date.now() > end) throw new Error(`не дождались ${t}`);
      await new Promise<void>((r) => {
        this.waiters.push(r);
        setTimeout(r, 50);
      });
    }
  }
  close(): void {
    this.ws.close();
  }
}

function setup(maxPlayers = 12) {
  let server: HryServer;
  let ws = '';
  let base = '';
  beforeAll(async () => {
    server = makeServer({ maxPlayers });
    await new Promise<void>((r) => server.http.listen(0, '127.0.0.1', r));
    const port = (server.http.address() as AddressInfo).port;
    base = `http://127.0.0.1:${port}`;
    ws = `ws://127.0.0.1:${port}/ws`;
  });
  afterAll(() => server.close());
  return { phone: async () => {
    const p = new Phone(ws);
    await p.open();
    return p;
  }, base: () => base };
}

describe('hryuna-server: HTTP', () => {
  const s = setup();
  it('отвечает на проверку жизни', async () => {
    const r = await fetch(s.base() + '/health');
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true, players: 0 });
  });

  it('на чужие пути — 404 без подробностей', async () => {
    const r = await fetch(s.base() + '/internal/anything');
    expect(r.status).toBe(404);
    expect(await r.json()).toEqual({ error: 'not_found' });
  });
});

describe('hryuna-server: матч на сервере', () => {
  const s = setup();

  it('двое в комнате, остальные — боты; кадры только своего поля зрения; приказ доходит', async () => {
    const a = await s.phone();
    a.send({ t: 'join', nick: 'Аня‮', clan: 0 });
    const seatA = await a.wait('seat');
    const lob = await a.wait('lobby');
    expect(lob.seats[0].nick).toBe('Аня');
    const b = await s.phone();
    b.send({ t: 'join', code: seatA.code, nick: 'Боря', clan: 2 });
    await b.wait('lobby', (m) => m.seats.length === 2);
    b.send({ t: 'start' });
    expect((await b.wait('error')).error).toBe('not_host');
    a.send({ t: 'start' });
    const sa = await a.wait('start');
    const sb = await b.wait('start');
    expect(sa.slot).not.toBe(sb.slot);
    expect(sa.players.filter((p) => p.bot).length).toBe(2);
    const f0 = await a.wait('f', (f) => f.up.length > 0);
    const mine = f0.up.filter((r) => r[3] === sa.slot);
    expect(mine.length).toBe(5);
    // в начале соседей не видно: все записи — свои (волков и Матёрого ещё нет)
    expect(f0.up.every((r) => r[3] === sa.slot)).toBe(true);
    expect(f0.me?.credits).toBe(1500);
    // приказ: идти вилами на 3 клетки вправо
    const fork = mine.find((r) => r[0] === 0 && r[2] === 1)!;
    a.send({ t: 'cmd', c: { t: 'move', ids: [fork[1]], x: fork[4] + (fork[4] < 1500 ? 96 : -96), y: fork[5] } });
    // чужим юнитом командовать нельзя: тихо игнорируется ядром
    const other = (await b.wait('f', (f) => f.up.length > 0)).up.find((r) => r[3] === sb.slot)!;
    a.send({ t: 'cmd', c: { t: 'move', ids: [other[1]], x: 100, y: 100 } });
    const moved = await a.wait('f', (f) => f.up.some((r) => r[1] === fork[1] && r[4] !== fork[4]));
    expect(moved.tick).toBeGreaterThan(f0.tick);
    await new Promise((r) => setTimeout(r, 600));
    const bNow = b.got.filter((m) => m.t === 'f').flatMap((f) => (f as { up: number[][] }).up).filter((r) => r[1] === other[1]);
    for (const r of bNow) expect(r[4]).toBe(other[4]);
    // у чужих построек в кадрах нет очереди и прогресса (только у своих)
    for (const m of a.got) if (m.t === 'f') for (const r of m.up) if (r[0] === 1 && r[3] !== sa.slot) expect(r.length).toBe(10);
    a.close();
    b.close();
  }, 20000);

  it('плохие сообщения — отказ без подробностей, лишние — выбрасываются', async () => {
    const a = await s.phone();
    a.send({ t: 'join', nick: 'x', clan: 9 });
    expect((await a.wait('error')).error).toBe('bad_msg');
    a.ws.send('{не json');
    expect((await a.wait('error')).error).toBe('bad_msg');
    a.send({ t: 'cmd', c: { t: 'move', ids: [1], x: 1e9, y: 0 } });
    expect((await a.wait('error')).error).toBe('bad_msg');
    a.close();
  });

  it('обрыв и возвращение по ключу места: снова start и полный кадр', async () => {
    const a = await s.phone();
    a.send({ t: 'join', nick: 'Аня', clan: 1 });
    const seat = await a.wait('seat');
    a.send({ t: 'start' });
    const st = await a.wait('start');
    await a.wait('f', (f) => f.up.length > 0);
    a.close();
    await new Promise((r) => setTimeout(r, 300));
    const a2 = await s.phone();
    a2.send({ t: 'join', code: seat.code, seat: seat.seat, nick: 'Аня', clan: 1 });
    const st2 = await a2.wait('start');
    expect(st2.slot).toBe(st.slot);
    expect(st2.seed).toBe(st.seed);
    const f = await a2.wait('f', (x) => x.up.length > 0);
    expect(f.up.filter((r) => r[3] === st.slot).length).toBeGreaterThanOrEqual(5);
    expect(f.me).toBeDefined();
    a2.close();
  }, 15000);
});

describe('hryuna-server: лимит игроков', () => {
  const s = setup(2);
  it('третьему — «все места заняты»', async () => {
    const a = await s.phone();
    a.send({ t: 'join', nick: 'a', clan: 0 });
    const seat = await a.wait('seat');
    const b = await s.phone();
    b.send({ t: 'join', code: seat.code, nick: 'b', clan: 1 });
    await b.wait('seat');
    const c = await s.phone();
    c.send({ t: 'join', nick: 'c', clan: 2 });
    expect((await c.wait('error')).error).toBe('full');
    const d = await s.phone();
    d.send({ t: 'join', code: seat.code, nick: 'd', clan: 2 });
    expect((await d.wait('error')).error).toBe('full');
    for (const p of [a, b, c, d]) p.close();
  });
});

describe('hryuna-server: выкладка без обрыва (синий/зелёный)', () => {
  it('drain: лобби переезжает к соседу, телефоны переподключаются и находят свои места; без матчей — уходит', async () => {
    let drained = false;
    const blue = makeServer({ onDrained: () => (drained = true) });
    const green = makeServer();
    await new Promise<void>((r) => blue.http.listen(0, '127.0.0.1', r));
    await new Promise<void>((r) => green.http.listen(0, '127.0.0.1', r));
    const bp = (blue.http.address() as AddressInfo).port;
    const gp = (green.http.address() as AddressInfo).port;
    const a = new Phone(`ws://127.0.0.1:${bp}/ws`);
    await a.open();
    a.send({ t: 'join', nick: 'Аня', clan: 0 });
    const seat = await a.wait('seat');
    await a.wait('lobby');
    // снаружи (через Caddy, с X-Forwarded-For) внутренние маршруты не открываются
    const ext = await fetch(`http://127.0.0.1:${bp}/internal/drain`, { method: 'POST', headers: { 'X-Forwarded-For': '1.2.3.4' }, body: '{}' });
    expect(ext.status).toBe(404);
    const r = await fetch(`http://127.0.0.1:${bp}/internal/drain`, { method: 'POST', body: JSON.stringify({ to: `http://127.0.0.1:${gp}` }) });
    expect(r.status).toBe(200);
    await a.wait('move');
    expect(green.rooms.get(seat.code)?.seats[0].nick).toBe('Аня');
    // телефон переподключается к новому экземпляру с ключом места
    const a2 = new Phone(`ws://127.0.0.1:${gp}/ws`);
    await a2.open();
    a2.send({ t: 'join', code: seat.code, seat: seat.seat, nick: 'Аня', clan: 0 });
    const lob = await a2.wait('lobby');
    expect(lob.seats.map((s) => s.nick)).toEqual(['Аня']);
    expect(lob.you).toBe(0);
    // на уходящем новых комнат нет — «переезжай»
    const late = new Phone(`ws://127.0.0.1:${bp}/ws`);
    await late.open();
    late.send({ t: 'join', nick: 'x', clan: 1 });
    await late.wait('move');
    await new Promise((res) => setTimeout(res, 1200));
    expect(drained).toBe(true);
    for (const p of [a, a2, late]) p.close();
    await blue.close();
    await green.close();
  });

  it('drain: идущий матч доигрывается на старом экземпляре', async () => {
    let drained = false;
    const blue = makeServer({ onDrained: () => (drained = true) });
    await new Promise<void>((r) => blue.http.listen(0, '127.0.0.1', r));
    const bp = (blue.http.address() as AddressInfo).port;
    const a = new Phone(`ws://127.0.0.1:${bp}/ws`);
    await a.open();
    a.send({ t: 'join', nick: 'Аня', clan: 0 });
    await a.wait('seat');
    a.send({ t: 'start' });
    await a.wait('start');
    const r = await fetch(`http://127.0.0.1:${bp}/internal/drain`, { method: 'POST', body: JSON.stringify({ to: 'http://127.0.0.1:19999' }) });
    expect(await r.json()).toMatchObject({ ok: true, playing: 1 });
    const f1 = await a.wait('f');
    await new Promise((res) => setTimeout(res, 1200));
    const f2 = await a.wait('f', (f) => f.tick > f1.tick + 10);
    expect(f2.tick).toBeGreaterThan(f1.tick);
    expect(drained).toBe(false);
    a.close();
    await blue.close();
  });
});

describe('hryuna-server: карточка «Собрать комнату» из Telegram', () => {
  const s = setup();
  it('все с одной меткой — в одну комнату; другая метка — другая комната; кривая метка — отказ', async () => {
    const a = await s.phone();
    a.send({ t: 'join', nick: 'А', clan: 0, tag: 'abcDEF123456' });
    const sa = await a.wait('seat');
    const b = await s.phone();
    b.send({ t: 'join', nick: 'Б', clan: 1, tag: 'abcDEF123456' });
    const sb = await b.wait('seat');
    expect(sb.code).toBe(sa.code);
    await a.wait('lobby', (m) => m.seats.length === 2);
    const c = await s.phone();
    c.send({ t: 'join', nick: 'В', clan: 2, tag: 'zzzZZZ999999' });
    expect((await c.wait('seat')).code).not.toBe(sa.code);
    const d = await s.phone();
    d.send({ t: 'join', nick: 'Г', clan: 3, tag: '../../x' });
    expect((await d.wait('error')).error).toBe('bad_msg');
    // матч начался — опоздавший по той же карточке попадает в новую комнату с этой меткой, а не в «started»
    a.send({ t: 'start' });
    await a.wait('start');
    const e = await s.phone();
    e.send({ t: 'join', nick: 'Д', clan: 0, tag: 'abcDEF123456' });
    const se = await e.wait('seat');
    expect(se.code).not.toBe(sa.code);
    const f = await s.phone();
    f.send({ t: 'join', nick: 'Е', clan: 1, tag: 'abcDEF123456' });
    expect((await f.wait('seat')).code).toBe(se.code);
    for (const p of [a, b, c, d, e, f]) p.close();
  });
});
