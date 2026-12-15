// Проверка импорта закрытой копии. В журнал выводятся только агрегаты.
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { Store } from '../../apps/blitz-server/src/store.ts';
import { PM_ENTRY } from '../../packages/blitz-core/src/index.ts';

const dir = mkdtempSync(join(tmpdir(), 'blitz-import-'));
try {
  const file = join(dir, 'blitz.json');
  copyFileSync(process.argv[2], file);
  new Store(dir).close();
  const store = new Store(dir);
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'));
    const players = store.allPlayers();
    const equal = (before, after, label) => {
      if (!isDeepStrictEqual(before, after)) throw Error('Расхождение при переносе: ' + label);
    };
    equal(data.players, Object.fromEntries(players.map((p) => [p.id, p])), 'профили');
    for (const [day, rows] of Object.entries(data.daily)) {
      equal(rows, Object.fromEntries(store.dailyRows(Number(day)).map(({ id, ...row }) => [id, row])), 'таблица дня');
    }
    equal(Object.keys(data.challenges).length, store.challengeCount, 'число вызовов');
    for (const [code, c] of Object.entries(data.challenges)) equal(c, store.challenge(code, c.at), 'вызов');
    const eligible = Object.values(data.players).filter((p) => /^\d{1,15}$/.test(p.id) && p.pm?.tickets >= PM_ENTRY)
      .map((p) => ({ tg: Number(p.id), tickets: p.pm.tickets })).sort((a, b) => a.tg - b.tg);
    equal(eligible, store.pmEntrants(PM_ENTRY), 'участники розыгрыша');
    console.log({ profiles: players.length, eligible: eligible.length, tickets: players.reduce((n, p) => n + (p.pm?.tickets ?? 0), 0), challenges: store.challengeCount });
  } finally { store.close(); }
} finally { rmSync(dir, { recursive: true, force: true }); }
