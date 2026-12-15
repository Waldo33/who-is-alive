import { describe, expect, it, vi } from 'vitest';
import type { MyResult } from '@kto/blitz-core';
import { MAX_LAG_COMP, Room, Rooms } from '../src/room';
import { bank, fakeConn } from './helpers';

const joiner = (uid: string, rating = 700) => ({ uid, nick: uid, rating, games: 0, lang: 'ru' });
const hooks = (ends: number[] = []) => ({ bank: bank(), end: (_r: Room, m: { players: unknown[] }) => (ends.push(1), m.players.map(() => null as MyResult | null)) });

/** Прокрутить время стола до первой доски. */
function toShow(r: Room, t0: number): number {
  let t = t0;
  for (let i = 0; i < 100 && r.match?.round?.lanes.get(0)?.shown !== true; i++) r.tick((t += 100));
  return t;
}

describe('стол', () => {
  it('друзья по коду: хост, настройки, старт; пятому места нет', () => {
    const r = new Room('ABCD', hooks());
    const cs = [fakeConn(), fakeConn(), fakeConn(), fakeConn(), fakeConn()];
    cs.slice(0, 4).forEach((c, i) => expect(r.join(c, joiner(`u${i}`))).toBeNull());
    expect(r.join(cs[4], joiner('u4'))).toBe('full');
    expect(r.set(cs[1], { target: 5 })).toBe('not_host');
    expect(r.set(cs[0], { target: 5, handicap: false })).toBeNull();
    expect(cs[2].of('lobby').at(-1)).toMatchObject({ code: 'ABCD', you: 2, host: 0, settings: { target: 5, handicap: false } });
    expect(r.start(cs[1], false, 0)).toBe('not_host');
    expect(r.start(cs[0], false, 0)).toBeNull();
    expect(cs[3].of('start')[0]).toMatchObject({ slot: 3, target: 5 });
    expect(r.join(fakeConn(), joiner('late'))).toBe('started');
  });

  it('один человек — стол добивается ИИ', () => {
    const r = new Room('ABCD', hooks());
    const c = fakeConn();
    r.join(c, joiner('a'));
    r.start(c, false, 0);
    expect(r.seats).toHaveLength(4);
    expect(r.seats.filter((s) => s.ai)).toHaveLength(3);
    expect(c.of('start')[0].players.map((p) => p.ai)).toEqual([false, true, true, true]);
  });

  it('доска и ответы — только своему телефону; решение — только после раунда', () => {
    const r = new Room('ABCD', hooks());
    const a = fakeConn();
    const b = fakeConn();
    r.join(a, joiner('a'));
    r.join(b, joiner('b'));
    r.set(a, { handicap: false });
    r.start(a, false, 0);
    const t = toShow(r, 0);
    const pz = r.match!.round!.puzzles[0];
    const shows = a.of('show');
    expect(shows).toHaveLength(1);
    // в показе нет ни одного хода решения
    for (const mv of pz.moves.slice(1)) expect(JSON.stringify(a.got)).not.toContain(`"${mv}"`);
    // b решает
    const sol = pz.moves.filter((_, i) => i % 2 === 1);
    for (const mv of sol) r.move(b, mv, t + 4000);
    if (sol.length > 1) expect(a.of('reply')).toHaveLength(0);
    const won = a.of('won')[0];
    expect(won).toMatchObject({ slot: 1 });
    expect(won.solution).toEqual(pz.moves.slice(1));
  });

  it('поправка на пинг — не больше 150 мс', () => {
    const r = new Room('ABCD', hooks());
    const a = fakeConn();
    r.join(a, joiner('a'));
    r.start(a, false, 0);
    const t = toShow(r, 0);
    a.rtt = 5000;
    const sol = r.match!.round!.puzzles[0].moves.filter((_, i) => i % 2 === 1);
    for (const mv of sol) r.move(a, mv, t + 6000);
    const won = a.of('won')[0];
    if (won?.slot === 0) expect(won.ms).toBeGreaterThanOrEqual(6000 - (t - r.match!.round!.at) - MAX_LAG_COMP - 100);
  });

  it('матч против ИИ доигрывается, итоги пишутся один раз, «Ещё» — сразу новый матч', () => {
    const ends: number[] = [];
    const r = new Room('ABCD', hooks(ends));
    r.solo = true;
    const c = fakeConn();
    r.seats.push({ uid: 'a', nick: 'a', ai: false, rating: 700, games: 0, conn: c, reactAt: 0 });
    r.start(c, true, 0, true);
    let t = 0;
    while (r.phase === 'match' && t < 30 * 60_000) r.tick((t += 250));
    expect(r.phase).toBe('done');
    expect(ends).toHaveLength(1);
    expect(c.of('end')).toHaveLength(1);
    expect(r.again(c, t)).toBeNull();
    expect(r.phase).toBe('match');
    expect(c.of('start')).toHaveLength(2);
  });

  it('вернулся после обрыва — снова за своим местом и видит доску', () => {
    const r = new Room('ABCD', hooks());
    const a = fakeConn();
    const b = fakeConn();
    r.join(a, joiner('a'));
    r.join(b, joiner('b'));
    r.start(a, false, 0);
    toShow(r, 0);
    r.drop(a);
    const a2 = fakeConn();
    expect(r.join(a2, joiner('a'))).toBeNull();
    expect(a2.of('start')[0].slot).toBe(0);
    expect(a2.of('show')).toHaveLength(1);
  });

  it('лобби: ушедший (хост позвал друга, Telegram свернул игру) держит место 10 минут, хост через минуту передаёт стол', () => {
    const r = new Room('ABCD', hooks());
    const a = fakeConn();
    const b = fakeConn();
    r.join(a, joiner('a'));
    const t0 = Date.now();
    r.drop(a);
    expect(r.seats).toHaveLength(1);
    expect(r.join(b, joiner('b'))).toBeNull();
    expect(b.of('lobby').at(-1)).toMatchObject({
      host: 0,
      seats: [{ online: false }, { online: true }],
    });
    r.tick(t0 + 30_000);
    expect(r.host).toBe(0);
    // хост вернулся — на своё место и снова хост
    const a2 = fakeConn();
    expect(r.join(a2, joiner('a'))).toBeNull();
    expect(a2.of('lobby').at(-1)).toMatchObject({ you: 0, host: 0 });
    // ушёл надолго: через минуту стол у друга, через 10 — место свободно
    r.drop(a2);
    r.tick(Date.now() + 61_000);
    expect(r.host).toBe(1);
    r.tick(Date.now() + 11 * 60_000);
    expect(r.seats.map((s) => s.uid)).toEqual(['b']);
    expect(r.host).toBe(0);
    // «Выйти» — сразу со стола
    r.drop(b, true);
    expect(r.seats).toHaveLength(0);
  });

  it('пустое лобби живёт 10 минут, потом убирается', () => {
    const rs = new Rooms(hooks());
    const r = rs.create('ru')!;
    const a = fakeConn();
    r.join(a, joiner('a'));
    r.drop(a);
    rs.tick(Date.now() + 5 * 60_000);
    expect(rs.get(r.code)).toBe(r);
    rs.tick(Date.now() + 11 * 60_000);
    expect(rs.get(r.code)).toBeUndefined();
  });

  it('реакции — не чаще раза в секунду', () => {
    const r = new Room('ABCD', hooks());
    const a = fakeConn();
    r.join(a, joiner('a'));
    r.react(a, 1, 1000);
    r.react(a, 2, 1500);
    r.react(a, 99, 3000);
    expect(a.of('react')).toEqual([{ t: 'react', slot: 0, r: 1 }]);
  });

  it('коды столов разные, пустой стол убирается', () => {
    const rs = new Rooms(hooks(), 50);
    const codes = new Set(Array.from({ length: 50 }, () => rs.create('ru')!.code));
    expect(codes.size).toBe(50);
    expect(rs.create('ru')).toBeNull();
    for (const code of codes) {
      const room = rs.get(code)!;
      room.emptySince = 1;
    }
    rs.tick(10 * 60_000);
    expect(rs.rooms.size).toBe(0);
  });

  it('«Видео партии»: только после конца партии, только своим взятым раундам, до трёх ходов; у ИИ — нет', () => {
    const r = new Room('ABCD', hooks());
    r.solo = true;
    const c = fakeConn();
    r.seats.push({ uid: 'a', nick: 'Аня', ai: false, rating: 700, games: 0, conn: c, reactAt: 0 });
    r.start(c, true, 0, true);
    let t = 0;
    let checked = false;
    while (r.phase === 'match' && t < 30 * 60_000) {
      r.tick((t += 250));
      const rd = r.match?.round;
      const lane = rd?.lanes.get(0);
      if (rd && lane?.shown && !rd.over && !lane.out && t - rd.at > 1500) {
        // человек решает свою задачу: ходы решения (ответы соперника делает сервер)
        const pz = rd.puzzles[lane.idx];
        for (const mv of pz.moves.filter((_, i) => i % 2 === 1)) r.move(c, mv, t);
      }
      if (!checked && (r.wins.get(0)?.length ?? 0) > 0) {
        // посреди партии ролика нет: решения ещё идущих раундов не должны утечь
        expect(r.replayData(0)).toBeNull();
        checked = true;
      }
    }
    expect(r.phase).toBe('done');
    const d = r.replayData(0)!;
    expect(d.hero).toBe(0);
    expect(d.moments.length).toBeGreaterThan(0);
    expect(d.moments.length).toBeLessThanOrEqual(3);
    expect(d.moments.map((m) => m.n)).toEqual([...d.moments.map((m) => m.n)].sort((a, b) => a - b));
    expect(Math.min(...d.moments.map((m) => m.ms))).toBe(d.moments[d.hook].ms);
    // счёт до раунда — меньше итогового, герой — первым в составе
    for (const m of d.moments) expect(m.before[0]).toBeLessThan(d.scores[0]);
    expect(d.players[0].nick).toBe('Аня');
    expect(r.replayData(1)).toBeNull();
    // новый матч — старые взятые раунды забыты
    r.again(c, t);
    expect(r.wins.size).toBe(0);
    expect(r.replayData(0)).toBeNull();
  });
});

it('до старта видно только условие, после победы бота можно дорешать без изменения счёта', () => {
  const r = new Room('ABCD', hooks());
  r.solo = true;
  const c = fakeConn();
  c.coach = true;
  r.join(c, joiner('a'));
  r.start(c, true, 0, true);
  r.tick(1500);
  expect(c.of('round')[0].brief).toMatchObject({ n: 1, mate: true });
  expect(c.of('round')[0].brief).not.toHaveProperty('fen');
  expect(c.of('show')).toHaveLength(0);
  r.move(c, 'a1a8', 1700);
  r.tick(3500);
  expect(c.of('show')).toHaveLength(1);
  const m = r.match!;
  expect([...m.round!.ai.values()].every(t => t < 0 || t >= 25000)).toBe(true);
  m.round!.ai.set(1, 25000);
  r.tick(10500);
  expect(c.of('hint')).toHaveLength(1);
  r.tick(28500);
  expect(c.of('won')[0].review?.moves).toContain('a1a8');
  r.resume(c, 2, 29000);
  r.tick(90000);
  expect(m.rounds).toBe(1);
  r.move(c, 'a1a8', 90100);
  expect(m.players.map(p => p.score)).toEqual([0, 1, 0, 0]);
  r.resume(c, 1, 90200);
  r.tick(90200);
  expect(m.rounds).toBe(2);
  expect(c.of('show')).toHaveLength(1);
});

it('за общим столом дорешивание не задерживает следующий раунд', () => {
  const r = new Room('ABCD', hooks());
  const c = fakeConn();
  c.coach = true;
  r.join(c, joiner('a'));
  r.join(fakeConn(), joiner('b'));
  r.start(c, false, 0);
  const t = toShow(r, 0);
  r.tick(t + 30000);
  expect(c.of('timeout')[0].review).toBeUndefined();
  r.tick(t + 31000);
  expect(c.of('round')).toHaveLength(2);
});

it('при сбое фиксации итог остаётся в работе и не отправляется раньше записи', () => {
  const ids: string[] = [];
  const room = new Room('ABCD', { bank: bank(), end: (r) => {
    ids.push(r.matchId);
    if (ids.length === 1) throw Error('busy');
    return [null];
  } });
  const a = fakeConn();
  room.solo = true;
  room.join(a, joiner('a'));
  room.start(a, true, 0, true);
  for (let t = 0; t < 1800000 && !ids.length; t += 250) room.tick(t);
  expect(ids).toHaveLength(1);
  expect(room.phase).toBe('match');
  expect(a.of('end')).toHaveLength(0);
  room.drop(a, true);
  expect(room.saving).toBe(true);
  room.join(a, joiner('a'));
  vi.useFakeTimers();
  try {
    vi.advanceTimersByTime(1100);
    room.tick(1800000);
    expect(ids).toEqual([room.matchId, room.matchId]);
    expect(a.of('end')).toHaveLength(1);
    room.drop(a);
    expect(room.canRestore('a')).toBe(true);
    expect(room.canRestore('stranger')).toBe(false);
    const back = fakeConn();
    room.join(back, joiner('a'));
    expect(back.of('end')).toEqual(a.of('end'));
    expect(ids).toHaveLength(2);
    room.drop(back, true);
    expect(room.canRestore('a')).toBe(false);
  } finally { vi.useRealTimers(); }
});
