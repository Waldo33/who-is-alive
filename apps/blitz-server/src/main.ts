import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Bank, fromRows } from '@kto/blitz-core';
import type { BankRow } from '@kto/blitz-core';
import { botFromEnv } from './bot';
import { makeServer, VERSION } from './server';
import { Store } from './store';

/**
 * Запуск: BLITZ_PORT (по умолчанию 8290), только 127.0.0.1. На сервере — синий/зелёный (blitz@blue :8291,
 * blitz@green :8292): новая версия встаёт рядом, старая по POST /internal/drain отдаёт лобби соседу,
 * доигрывает матчи (итоги пишет через соседа — один учёт) и выходит сама (infra/blitz/site.sh).
 */
const port = Number(process.env.BLITZ_PORT) || 8290;
const bankFile = [process.env.BLITZ_BANK, join(process.cwd(), 'bank.json'), join(process.cwd(), '../../packages/blitz-core/data/bank.json')].find((p) => p && existsSync(p));
if (!bankFile) {
  console.error('нет банка задач (BLITZ_BANK или ./bank.json)');
  process.exit(1);
}
const bank = new Bank(fromRows(JSON.parse(readFileSync(bankFile, 'utf8')) as BankRow[]));
const store = new Store(process.env.STATE_DIRECTORY ?? join(process.cwd(), '.state'));
const bot = botFromEnv(store);
if (bot) {
  let tries = 0;
  const up = () =>
    void bot.setup().then(
      () => console.log(`бот @${bot.username}: вебхук и профиль на месте, статусов: ${Object.keys(bot.emoji).length}`),
      (e: unknown) => {
        console.log(`бот: настройка не удалась: ${String((e as Error).message ?? e).slice(0, 200)}`);
        if (++tries < 10) setTimeout(up, 60_000).unref();
      },
    );
  up();
}
const server = makeServer({
  bank,
  store,
  token: process.env.BLITZ_BOT_TOKEN ?? '',
  devAuth: process.env.BLITZ_DEV_AUTH === '1',
  bot,
  onDrained: () => {
    console.log('выкладка: матчи доиграны — выхожу');
    void server.close().then(() => process.exit(0));
  },
});
if (bot) {
  setInterval(() => {
    if (!server.draining) void bot.remindTick().then((n) => n && console.log(`бот: напоминаний о серии — ${n}`));
  }, 5 * 60_000).unref();
}
server.http.listen(port, '127.0.0.1', () => console.log(`blitz-server ${VERSION} ${process.env.BLITZ_COLOR ?? ''} :${port}, задач: ${bank.size}`));
setInterval(() => {
  if (server.rooms.slowest > 50) console.log(`долгий шаг: ${server.rooms.slowest.toFixed(1)} мс`);
  server.rooms.slowest = 0;
}, 60_000).unref();
process.on('SIGTERM', () => void server.close().then(() => process.exit(0)));
