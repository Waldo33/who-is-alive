import { botFromEnv } from './bot';
import { makeServer, VERSION } from './server';

/**
 * Запуск: HRY_PORT (по умолчанию 8190), только 127.0.0.1. На сервере — синий/зелёный (служба hryuna@blue :8191,
 * hryuna@green :8192, HRY_COLOR): новая версия встаёт рядом, старая по POST /internal/drain отдаёт лобби
 * соседу, доигрывает матчи и выходит сама (infra/hryuna/site.sh).
 */
const port = Number(process.env.HRY_PORT) || 8190;
// Telegram-бот (есть ключ HRYUNA_BOT_TOKEN): вебхук и профиль; не вышло — ещё раз через минуту, до 10 раз
const bot = botFromEnv();
if (bot) {
  let tries = 0;
  const up = () =>
    void bot.setup().then(
      () => console.log(`бот @${bot.username}: вебхук и профиль на месте`),
      (e: unknown) => {
        console.log(`бот: настройка не удалась: ${String((e as Error).message ?? e).slice(0, 200)}`);
        if (++tries < 10) setTimeout(up, 60_000).unref();
      },
    );
  up();
}
const server = makeServer({
  bot,
  onDrained: () => {
    console.log('выкладка: матчи доиграны, лобби у соседа — выхожу');
    void server.close().then(() => process.exit(0));
  },
});
if (bot) {
  // живая карточка «Собрать комнату»: состав, бой и итог — в самом сообщении в чате
  server.rooms.onCard = (c) => bot.roomCard(c);
  // напоминание о задании дня — раз в 5 минут проверить окно; первый раз через 5 минут после старта,
  // когда прежний экземпляр уже уходит (уходящий не напоминает — иначе двое напишут одно и то же)
  setInterval(() => {
    if (!server.draining) void bot.remindTick().then((n) => n && console.log(`бот: напоминаний о задании дня — ${n}`)).catch(() => console.error("Не удалось сохранить очередь напоминаний"));
  }, 5 * 60_000).unref();
}
server.http.listen(port, '127.0.0.1', () => console.log(`hryuna-server ${VERSION} ${process.env.HRY_COLOR ?? ''} :${port}`));
// раз в минуту — самый долгий шаг матча (журнал; потом — метрики и тревога, этап 4)
setInterval(() => {
  if (server.rooms.slowest > 50) console.log(`долгий шаг матча: ${server.rooms.slowest.toFixed(1)} мс`);
  server.rooms.slowest = 0;
}, 60_000).unref();
// служба останавливается по SIGTERM: дать дописать ответы и выйти
process.on('SIGTERM', () => void server.close().then(() => process.exit(0)));
