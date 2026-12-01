import { makeServer, VERSION } from './server';

/** Запуск: HRY_PORT (по умолчанию 8090), только 127.0.0.1. */
const port = Number(process.env.HRY_PORT) || 8090;
const server = makeServer();
server.listen(port, '127.0.0.1', () => console.log(`hryuna-server ${VERSION} :${port}`));
// служба останавливается по SIGTERM: дать дописать ответы и выйти
process.on('SIGTERM', () => server.close(() => process.exit(0)));
