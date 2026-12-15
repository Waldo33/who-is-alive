import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Bank, fromRows } from '@kto/blitz-core';
import type { BankRow } from '@kto/blitz-core';
import { botFromEnv } from './bot';
import { ErrorBook, oneLine } from './errors';
import { Cards } from './cards';
import { Replays } from './replays';
import { makeServer, VERSION } from './server';
import { verifyImport } from './verify-import';
import { Store } from './store';

/**
 * Запуск: BLITZ_PORT (по умолчанию 8290), только 127.0.0.1. На сервере — синий/зелёный (blitz@blue :8291,
 * blitz@green :8292): новая версия встаёт рядом, старая по POST /internal/drain отдаёт лобби соседу,
 * доигрывает матчи (итоги пишет одной транзакцией в общую SQLite) и выходит сама (infra/blitz/site.sh).
 */
// Проверка закрытой копии на машине выкладки без сети, бота и доступа к рабочей БД.
if (process.argv[2] === '--verify-import') {
  try {
    console.log(verifyImport(readFileSync(0)));
  } catch {
    console.error('Проверка импорта Блица не прошла');
    process.exit(1);
  }
  process.exit(0);
}
const port = Number(process.env.BLITZ_PORT) || 8290;
const bankFile = [process.env.BLITZ_BANK, join(process.cwd(), 'bank.json'), join(process.cwd(), '../../packages/blitz-core/data/bank.json')].find((p) => p && existsSync(p));
if (!bankFile) {
  console.error('нет банка задач (BLITZ_BANK или ./bank.json)');
  process.exit(1);
}
const bank = new Bank(fromRows(JSON.parse(readFileSync(bankFile, 'utf8')) as BankRow[]));
const stateDir = process.env.STATE_DIRECTORY ?? join(process.cwd(), '.state');
const store = new Store(stateDir);
const errors = new ErrorBook(VERSION);

// падение процесса: записать причину файлом (память пропадёт), systemd поднимет снова, а новый процесс
// отдаст её сторожу как ошибку «crash» — так в чат тревог приходит и то, что уронило сервер
const crashFile = join(stateDir, `crash-${process.env.BLITZ_COLOR ?? 'dev'}.json`);
try {
  const c = JSON.parse(readFileSync(crashFile, 'utf8')) as { message?: string; stack?: string };
  const e = new Error(String(c.message ?? 'падение'));
  e.stack = String(c.stack ?? '');
  errors.capture('crash', e);
  console.log(`прошлый запуск упал: ${oneLine(String(c.message), 300)}`);
  rmSync(crashFile, { force: true });
} catch {
  /* не падал */
}
const crash = (e: unknown) => {
  console.error('падение:', e);
  try {
    writeFileSync(crashFile, JSON.stringify({ message: String((e as Error)?.message ?? e), stack: String((e as Error)?.stack ?? '') }));
  } catch {
    /* некуда записать — останется журнал */
  }
  process.exit(1);
};
process.on('uncaughtException', crash);
process.on('unhandledRejection', crash);

const bot = botFromEnv(store, (e, where) => void errors.capture('bot', e, where));
if (bot) {
  let tries = 0;
  const up = () =>
    void bot.setup().then(
      () => console.log(`бот @${bot.username}: вебхук и профиль на месте, статусов: ${Object.keys(bot.emoji).length}`),
      (e: unknown) => {
        console.log(`бот: настройка не удалась: ${String((e as Error).message ?? e).slice(0, 200)}`);
        errors.capture('bot', e, 'бот › настройка');
        if (++tries < 10) setTimeout(up, 60_000).unref();
      },
    );
  up();
}
const replays = new Replays(join(stateDir, 'replays'), /^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.BLITZ_REPLAY ?? '') ? process.env.BLITZ_REPLAY! : null);
setInterval(() => replays.prune(), 3600_000).unref();
const server = makeServer({
  bank,
  store,
  token: process.env.BLITZ_BOT_TOKEN ?? '',
  devAuth: process.env.BLITZ_DEV_AUTH === '1',
  bot,
  errors,
  cards: new Cards(join(stateDir, 'cards')),
  // «Видео партии»: монтажная — отдельная служба blitz-replay (BLITZ_REPLAY=http://127.0.0.1:8293); нет — роликов нет
  replays,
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
