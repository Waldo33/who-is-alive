// Из apps/server запустить node --import tsx ../../tools/audit/blitz-cost.mjs
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { Store } from '../../apps/blitz-server/src/store.ts';
import { profileOf } from '../../apps/blitz-server/src/results.ts';
import { dayOf } from '../../packages/blitz-core/src/index.ts';

function median(fn) {
  fn();
  const values = Array.from({ length: 11 }, () => {
    const start = performance.now();
    fn();
    return performance.now() - start;
  });
  return Number(values.sort((a, b) => a - b)[5].toFixed(2));
}
const dir = mkdtempSync(join(tmpdir(), 'blitz-bench-'));
try {
  const store = new Store(dir);
  const now = Date.UTC(2026, 11, 13, 12);
  for (const n of [1000, 10000, 30000]) {
    store.atomic(() => {
      for (let i = 1; i <= n; i++) {
        const id = String(i);
        store.touch(id, 'guest', 'ru', now).daily = { day: dayOf(now), ms: (i * 7919) % 100000, wrongs: 0 };
        store.addDaily(dayOf(now), id, { ms: (i * 7919) % 100000, wrongs: 0, nick: 'guest' });
      }
    });
    const commitMs = median(() => store.atomic(() => { store.player('1').games++; }));
    const profileMs = median(() => profileOf(store.player('1'), store, now));
    console.log({ n, bytes: statSync(join(dir, 'blitz.sqlite')).size, commitMs, profileMs });
  }
  store.close();
} finally {
  rmSync(dir, { recursive: true, force: true });
}
