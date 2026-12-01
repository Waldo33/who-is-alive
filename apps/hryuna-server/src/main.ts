import { makeServer, VERSION } from './server';

/** Запуск: HRY_PORT (по умолчанию 8090), только 127.0.0.1. */
const port = Number(process.env.HRY_PORT) || 8090;
const server = makeServer();
server.http.listen(port, '127.0.0.1', () => console.log(`hryuna-server ${VERSION} :${port}`));
// раз в минуту — самый долгий шаг матча (журнал; потом — метрики и тревога, этап 4)
setInterval(() => {
  if (server.rooms.slowest > 50) console.log(`долгий шаг матча: ${server.rooms.slowest.toFixed(1)} мс`);
  server.rooms.slowest = 0;
}, 60_000).unref();
// служба останавливается по SIGTERM: дать дописать ответы и выйти
process.on('SIGTERM', () => void server.close().then(() => process.exit(0)));
