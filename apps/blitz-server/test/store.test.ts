import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { applyEvent } from '../src/results';
import { newPlayer, Store } from '../src/store';
import { verifyImport } from '../src/verify-import';

const now = Date.UTC(2026, 11, 13, 12);
let dir: string;
const stores: Store[] = [];
function open() {
  const store = new Store(dir);
  stores.push(store);
  return store;
}
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'blitz-ledger-')); });
afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  rmSync(dir, { recursive: true, force: true });
});

it('переносит профиль, вызовы и таблицу дня один раз, не трогает исходник', () => {
  const p = newPlayer('1', 'A', 'ru', now);
  const rec = { code: 'ABCDEF', owner: '1', nick: 'A', ids: ['abc'], times: [12], ms: 12, wrongs: 0, at: now, tries: {} };
  const raw = JSON.stringify({ players: { 1: p }, daily: { 1: { 1: { ms: 12, wrongs: 0, nick: 'A' } } }, challenges: { ABCDEF: rec } });
  writeFileSync(join(dir, 'blitz.json'), raw);
  const old = open();
  expect(old.player('1')).toEqual(p);
  expect(old.dailyRows(1)).toEqual([{ id: '1', ms: 12, wrongs: 0, nick: 'A' }]);
  expect(old.challenge('ABCDEF', now)).toEqual(rec);
  const next = open();
  next.atomic(() => applyEvent(next.player('1')!, 'daily', now));
  old.flush();
  expect(open().pmEntrants(1)).toEqual([{ tg: 1, tickets: 1 }]);
  expect(readFileSync(join(dir, 'blitz.json'), 'utf8')).toBe(raw);
});

it.each(['{', '{}', '{"players":{"1":{}},"daily":{},"challenges":{}}'])('не заменяет битый снимок %s', (raw) => {
  const file = join(dir, 'blitz.json');
  writeFileSync(file, raw);
  expect(open).toThrow(/blitz.json/);
  expect(readFileSync(file, 'utf8')).toBe(raw);
});

it('при исчезновении базы не переигрывает миграцию с нуля', () => {
  new Store(dir).close();
  rmSync(join(dir, 'blitz.sqlite'));
  expect(open).toThrow(/blitz.sqlite/);
});

it('выход старого процесса и запоздалый ответ бота сохраняют новые билеты', () => {
  const old = open();
  old.touch('1', 'A', 'ru', now);
  const before = { ...old.player('1')! };
  const next = open();
  applyEvent(next.player('1')!, 'daily', now);
  next.flush();
  before.pack = ['lure'];
  old.savePack(before);
  old.flush();
  expect(open().player('1')).toMatchObject({ pm: { tickets: 1 }, pack: ['lure'] });
});

it('сбой после записи дня откатывает и день, и билеты', () => {
  const store = open();
  store.touch('1', 'A', 'ru', now);
  expect(() => store.atomic(() => {
    applyEvent(store.player('1')!, 'daily', now);
    store.addDaily(1, '1', { nick: 'A', ms: 12, wrongs: 0 });
    throw Error('abort');
  })).toThrow('abort');
  expect(store.dailyRows(1)).toEqual([]);
  expect(store.player('1')?.pm).toBeUndefined();
});

it('одна квитанция на всю партию, повтор после commit не начисляет очки', () => {
  const a = open();
  for (const id of ['1', '2']) a.touch(id, 'A', 'ru', now);
  const b = open();
  const apply = (s: Store, crash = false) => s.recordMatch('game1', ['1', '2'], () => {
    s.player('1')!.matches++;
    if (crash) throw Error('abort');
    s.player('2')!.matches++;
    return [1, 2];
  });
  expect(() => apply(a, true)).toThrow('abort');
  expect(b.player('1')!.matches).toBe(0);
  expect(apply(a)).toEqual({ fresh: true, data: [1, 2] });
  expect(apply(b)).toEqual({ fresh: false, data: [1, 2] });
  expect(open().allPlayers().map((p) => p.matches)).toEqual([1, 1]);
  expect(() => b.recordMatch('game1', ['3'], () => {})).toThrow(/Несовпадение/);
});

it('в production пустой каталог требует явной инициализации, изменённый источник блокирует запуск', () => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('BLITZ_INIT', '0');
  try {
    expect(open).toThrow(/BLITZ_INIT/);
    vi.stubEnv('BLITZ_INIT', '1');
    open().touch('1', 'A', 'ru', now);
    writeFileSync(join(dir, 'blitz.json'), '{"players":{},"daily":{},"challenges":{}}');
    expect(open).toThrow(/изменён/);
  } finally { vi.unstubAllEnvs(); }
});

it('остановка соседнего процесса до commit и после него не теряет и не удваивает итог', () => {
  const parent = open();
  parent.touch('1', 'A', 'ru', now);
  const worker = (stage: string) => {
    const child = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', `
      import { Store } from './src/store.ts';
      const db = new Store(process.argv[1]);
      db.recordMatch('crash', ['1'], () => {
        db.player('1').matches++;
        db.addDaily(1, '1', { nick: 'A', ms: 10, wrongs: 0 });
        if (process.argv[2] === 'before') process.exit(41);
        return ['ok'];
      });
      process.exit(42);
    `, dir, stage], { encoding: 'utf8', timeout: 10000 });
    expect(child.status, child.stderr).toBe(stage === 'before' ? 41 : 42);
  };
  worker('before');
  expect(parent.dailyRows(1)).toEqual([]);
  expect(parent.player('1')!.matches).toBe(0);
  worker('after');
  expect(parent.recordMatch('crash', ['1'], () => { throw Error('double'); })).toEqual({ fresh: false, data: ['ok'] });
  expect(parent.player('1')!.matches).toBe(1);
  expect(parent.dailyRows(1)).toHaveLength(1);
}, 25000);

it('пропавшую таблицу не заменяет пустой', () => {
  new Store(dir).close();
  const db = new DatabaseSync(join(dir, 'blitz.sqlite'));
  db.exec('drop table players');
  db.close();
  expect(open).toThrow(/схема/);
});

it('место при равном времени совпадает с порядком в таблице', () => {
  const store = open();
  for (const id of ['3', '2', '1']) store.addDaily(1, id, { ms: id === '1' ? 5 : 10, nick: 'A', wrongs: 0 });
  for (const [i, row] of store.dailyRows(1).entries()) expect(store.dailyPlace(1, row.id)).toEqual({ place: i + 1, of: 3 });
  expect(store.dailyPlace(1, '4')).toEqual({ place: 0, of: 3 });
});

it('ответ о старом наборе не отменяет замену и проверку нового', () => {
  const a = open();
  const old = { ...a.touch('42', 'Аня', 'ru', now), pack: ['lure'] };
  const b = open();
  b.savePack({ ...b.player('42')!, packVersion: 2, pack: ['blunder', 'lure'], packAudited: true });
  a.savePack(old);
  expect(open().player('42')).toMatchObject({ packVersion: 2, pack: ['blunder', 'lure'], packAudited: true });
});

it('сверяет перенос на отдельной копии и возвращает только агрегаты', () => {
  const a = newPlayer('12345', 'Закрыто', 'ru', now);
  const b = newPlayer('67890', 'Имя', 'ru', now);
  applyEvent(a, 'daily', now);
  a.pm!.tickets = 5;
  const raw = Buffer.from(JSON.stringify({
    players: { [a.id]: a, [b.id]: b },
    daily: { 1: { [a.id]: { ms: 12, wrongs: 0, nick: a.nick } } },
    challenges: { ABC: { code: 'ABC', owner: a.id, nick: a.nick, ids: ['abc'], times: [12], ms: 12, wrongs: 0, at: now, tries: {} } },
  }));
  expect(verifyImport(raw)).toEqual({ profiles: 2, eligible: 1, tickets: 5, challenges: 1 });
  expect(() => verifyImport(Buffer.from('{"players":{},"daily":{},"challenges":{}}'))).toThrow('Нет профилей');
  expect(() => verifyImport(Buffer.from('{"players":{"12345":{}}}'))).toThrow('Некорректный blitz.json');
});
