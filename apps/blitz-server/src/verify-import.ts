import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { PM_ENTRY } from '@kto/blitz-core';
import { snapshot, Store } from './store';

/** Дважды открываем пробную базу. В результат и ошибки не попадают данные игроков. */
export function verifyImport(raw: Buffer) {
  const dir = mkdtempSync(join(tmpdir(), 'blitz-import-'));
  try {
    const file = join(dir, 'blitz.json');
    writeFileSync(file, raw, { mode: 0o600 });
    const data = snapshot(file);
    if (!Object.keys(data.players).length) throw Error('Нет профилей');
    new Store(dir).close();
    const store = new Store(dir);
    try {
      const players = store.allPlayers();
      const equal = (before: unknown, after: unknown, label: string) => {
        if (!isDeepStrictEqual(before, after)) throw Error('Расхождение при переносе: ' + label);
      };
      equal(data.players, Object.fromEntries(players.map((p) => [p.id, p])), 'профили');
      for (const [day, rows] of Object.entries(data.daily)) {
        equal(rows, Object.fromEntries(store.dailyRows(Number(day)).map(({ id, ...row }) => [id, row])), 'таблица дня');
      }
      equal(Object.keys(data.challenges).length, store.challengeCount, 'число вызовов');
      for (const [code, c] of Object.entries(data.challenges)) equal(c, store.challenge(code, c.at), 'вызов');
      const eligible = Object.values(data.players).filter((p) => /^\d{1,15}$/.test(p.id) && (p.pm?.tickets ?? 0) >= PM_ENTRY)
        .map((p) => ({ tg: Number(p.id), tickets: p.pm!.tickets })).sort((a, b) => a.tg - b.tg);
      equal(eligible, store.pmEntrants(PM_ENTRY), 'участники розыгрыша');
      return { profiles: players.length, eligible: eligible.length, tickets: players.reduce((n, p) => n + (p.pm?.tickets ?? 0), 0), challenges: store.challengeCount };
    } finally { store.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
