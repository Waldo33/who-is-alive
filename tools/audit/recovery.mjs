// Локальные проверки инвариантов. Из apps/server запустить node --import tsx ../../tools/audit/recovery.mjs.
// Никаких внешних запросов. Все файлы создаются во временной папке.
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { Store } from '../../apps/blitz-server/src/store.ts';
import { applyEvent } from '../../apps/blitz-server/src/results.ts';
import { Subs } from '../../apps/hryuna-server/src/subs.ts';
import { Shop, localLedger, TelegramRefusal } from '../../apps/server/src/shop.ts';
import { MemoryStore } from '../../apps/server/src/store.ts';
import { silentLogger } from '../../apps/server/src/log.ts';

function check(label, actual, expected) {
  const ok = isDeepStrictEqual(actual, expected);
  console.log(ok ? 'OK' : 'FAIL', label, JSON.stringify({ actual, expected }));
  if (!ok) process.exitCode = 1;
}

const dir = mkdtempSync(join(tmpdir(), 'wia-audit-'));
try {
  const now = Date.UTC(2026, 11, 13, 12);
  const old = new Store(dir);
  old.touch('1', 'A', 'ru', now);
  old.flush();
  const next = new Store(dir);
  next.reload();
  applyEvent(next.player('1'), 'daily', now);
  next.flush();
  const tickets = new Store(dir).player('1').pm.tickets;
  if (tickets < 1) throw Error('Нет контрольного начисления');
  old.flush(); // drainStep и close завершающего работу процесса
  check('Билеты после завершения старой версии', new Store(dir).player('1').pm?.tickets ?? 0, tickets);

  const file = join(dir, 'blitz.json');
  writeFileSync(file, '{"players":');
  let refused = false;
  try {
    const broken = new Store(dir);
    broken.touch('2', 'B', 'ru', now);
    broken.flush();
  } catch {
    refused = true;
  }
  check('Защита повреждённого файла', refused && readFileSync(file, 'utf8') === '{"players":', true);

  const subs = new Subs(dir);
  subs.add(1, 'ru', '2026-12-12');
  subs.add(2, 'ru', '2026-12-12');
  const today = '2026-12-13';
  subs.due(today);
  subs.mark(1, today);
  subs.remove(2); // второй пользователь заблокировал бота
  subs.flush();
  check('Повторная очередь напоминаний', new Subs(dir).due(today).map(([id]) => id), []);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

const store = new MemoryStore();
let unavailable = true;
const shop = new Shop({
  ledger: localLedger(store), log: silentLogger, username: async () => 'test_bot',
  channel: '', stickersDir: '',
  api: async (method) => {
    if (method === 'refundStarPayment' && unavailable) throw new TelegramRefusal('rate limit');
    return true;
  },
});
const paid = (id) => shop.paid({ from: { id, first_name: 'A' }, successful_payment: {
  currency: 'XTR', total_amount: 1, invoice_payload: 'test:' + id, telegram_payment_charge_id: 'charge_' + id,
} });
await paid(1);
const first = await shop.refund('charge_1');
unavailable = false;
const retry = await shop.refund('charge_1');
check('Повтор возврата после временной ошибки', [first.status, retry.status], [502, 200]);
await paid(2);
const second = await shop.refund('charge_2');
if (second.status !== 200 || (await store.shopUser(2)).items.includes('test')) throw Error('Не прошёл контрольный возврат');
await paid(2);
check('Право на вещь после возврата и повтора исходного события', (await store.shopUser(2)).items.includes('test'), false);

// Первый вызов прошёл у поставщика, но ответ потерян. Повтор оператора
// не должен автоматически отправлять тот же платный подарок.
const draw = { list: [{ tg: 3, tickets: 5 }], winners: [3], round: 1, digest: 'example', frozenAt: 1 };
let attempts = 0;
const gifts = new Shop({
  ledger: { ...localLedger(store), premiereDraw: async () => globalThis.structuredClone(draw),
    premiereDrawSave: async (_, rec) => { Object.assign(draw, rec); return true; } },
  log: silentLogger, username: async () => 'test_bot', channel: '', stickersDir: '',
  api: async (method) => {
    if (method === 'giftPremiumSubscription' && ++attempts === 1) throw Error('response lost');
    return true;
  },
});
for (const t of [1, 2]) await gifts.premiereAdmin({ action: 'gift' }, t);
check('Платные запросы при неизвестном результате выдачи Premium', attempts, 1);
