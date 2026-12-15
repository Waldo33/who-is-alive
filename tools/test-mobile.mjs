// pnpm test:browser собирает локальные клиенты и запускает два независимых телефона.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import { GameServer } from '../apps/server/src/server.ts';
import { silentLogger } from '../apps/server/src/log.ts';
import { makeServer } from '../apps/hryuna-server/src/server.ts';
import { makeServer as makeBlitz } from '../apps/blitz-server/src/server.ts';
import { Store } from '../apps/blitz-server/src/store.ts';
import { bank } from '../apps/blitz-server/test/helpers.ts';

const requireWeb = createRequire(new URL('../apps/blitz-web/package.json', import.meta.url));
const { chromium, webkit } = requireWeb('playwright-core');
const site = 'http://127.0.0.1:3168';
const host = '127.0.0.1';
const game = new GameServer({ authSecret: 'local-browser-test'.repeat(2), log: silentLogger, speed: 8 });
const hry = makeServer();
const store = new Store(null);
const blitz = makeBlitz({ token: '', devAuth: true, store, bank: bank() });
async function serve(server, dir, port = 0) {
  const [handler] = server.http.listeners('request');
  server.http.off('request', handler);
  server.http.on('request', (req, res) => {
    const path = req.url.split('?')[0];
    if (path !== '/' && !/^\/app-[a-f0-9]+\.js$/.test(path)) return handler(req, res);
    res.setHeader('content-type', path === '/' ? 'text/html; charset=utf-8' : 'text/javascript');
    res.end(readFileSync(dir + (path === '/' ? '/index.html' : path)));
  });
  await new Promise((ok, fail) => server.http.once('error', fail).listen(port, host, ok));
  return 'http://127.0.0.1:' + server.http.address().port;
}

async function blitzTap(page, id) {
  const [x, y] = await page.evaluate((id) => {
    const app = globalThis.__blitz;
    const c = globalThis.document.querySelector('canvas');
    const box = c.getBoundingClientRect();
    const b = app.ui.btns.find((b) => b.id === id) ?? { ...app.board.sqXY(id), w: 43, h: 43 };
    return [box.left + (b.x + b.w / 2) * box.width / c.width, box.top + (b.y + b.h / 2) * box.height / c.height];
  }, id);
  await page.touchscreen.tap(x, y);
}

const web = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-H', host, '-p', '3168'], {
  cwd: '../web', stdio: 'inherit',
});
try {
  await game.listen(3169, host);
  // В продакшене /ws, /health и статика находятся на одном origin.
  const farm = await serve(hry, '../hryuna-web/dist');
  const chess = await serve(blitz, '../blitz-web/dist', 8290);
  for (let i = 0; i < 80; i++) {
    if (web.exitCode !== null) throw Error('Next exited');
    if (await globalThis.fetch(site).then((r) => r.ok, () => false)) break;
    await wait(250);
  }
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch({ executablePath: engine === chromium ? process.env.TEST_CHROMIUM : process.env.TEST_WEBKIT });
    const pages = [];
    const errors = [];
    try {
      for (const [width, height] of [[320, 568], [390, 844]]) {
        const page = await browser.newPage({ viewport: { width, height }, hasTouch: true, isMobile: true, locale: 'ru-RU', serviceWorkers: 'block' });
        pages.push(page);
        page.setDefaultTimeout(15000);
        page.on('pageerror', (err) => errors.push(err.message));
        page.on('response', (r) => {
          if (r.status() < 500) return;
          const path = new URL(r.url()).pathname;
          // Предложение войти в Telegram работает без ключа бота в локальном режиме.
          if (r.status() === 503 && path.startsWith('/tg/')) return;
          errors.push(r.status() + ' ' + path);
        });
        await page.addInitScript(() => globalThis.localStorage.setItem('kto:tutorial', '1'));
        await page.route('**/*', (route) => {
          const u = new URL(route.request().url());
          if (u.hostname !== host) return route.abort();
          return route.continue();
        });
      }
      const [a, b] = pages;
      const id = engine === chromium ? '1' : '2';
      store.touch('dev' + id, 'Dev', 'ru', Date.now()).warmed = true;
      await a.goto(chess + '/?dev&id=' + id);
      await a.waitForFunction(() => globalThis.__blitz?.ui.btns.some((b) => b.id === 'play'));
      await blitzTap(a, 'play');
      await a.waitForFunction(() => globalThis.__blitz.board.mode === 'move');
      const table = [...blitz.rooms.rooms.values()].find((r) => r.humans[0]?.uid === 'dev' + id);
      table.match.cfg.target = 1;
      const move = table.match.round.puzzles[0].moves[1];
      await blitzTap(a, move.slice(0, 2));
      await blitzTap(a, move.slice(2, 4));
      await a.waitForFunction(() => globalThis.__blitz.screen === 'result');
      const result = await a.evaluate(() => globalThis.__blitz.result.mine);
      assert.ok(result);
      await a.reload();
      await a.waitForFunction(() => globalThis.__blitz?.ui.btns.some((b) => b.id === 'again'));
      assert.deepEqual(await a.evaluate(() => globalThis.__blitz.result.mine), result);
      assert.equal(store.player('dev' + id).matches, 1);
      await blitzTap(a, 'again');
      await a.waitForFunction(() => globalThis.__blitz.screen === 'match');
      console.log(engine.name(), 'Блиц — ход, повторное открытие итога и реванш');

      await a.goto(site + '/?lang=ru');
      await a.locator('.home-actions button.btn').tap();
      await a.waitForURL('**/r/*');
      await a.evaluate(() => globalThis.history.replaceState(null, '', '?dev'));
      await b.goto(a.url());
      const room = game.rooms.get(new URL(a.url()).pathname.split('/').pop().toUpperCase());
      Object.assign(room.settings, { maxRounds: 3, roundSec: 60 });
      const ready = b.locator('.lobby-dock button[aria-pressed]');
      await ready.waitFor();
      if (await ready.getAttribute('aria-pressed') === 'false') await ready.tap();
      await a.getByRole('button', { name: 'Мотор!' }).tap();
      for (const p of pages) await p.locator('.game-stage canvas').waitFor();
      await b.reload();
      await b.locator('.game-stage canvas').waitFor();
      await a.waitForFunction(() => globalThis.__kto?.game.scene.getScene('game')?.buttons?.some((btn) => btn.id === 'rematch' && btn.visible()), undefined, { timeout: 90000 });
      await b.waitForFunction(() => globalThis.__kto?.game.scene.getScene('game')?.sim?.phase === 'match_end');
      for (const p of pages) await p.getByRole('button', { name: 'Позже' }).tap();
      const [x, y] = await a.evaluate(() => {
        const g = globalThis.__kto.game;
        const btn = g.scene.getScene('game').buttons.find((b) => b.id === 'rematch');
        const rect = g.canvas.getBoundingClientRect();
        return [rect.left + (btn.x + btn.w / 2) * g.scale.zoom, rect.top + (btn.y + btn.h / 2) * g.scale.zoom];
      });
      await a.touchscreen.tap(x, y);
      await ready.waitFor();
      if (await ready.getAttribute('aria-pressed') === 'false') await ready.tap();
      await a.getByRole('button', { name: 'Мотор!' }).tap();
      for (const p of pages) await p.locator('.game-stage canvas').waitFor();
      console.log(engine.name(), 'Массовка — комната, старт, возврат, итог и реванш');
      await a.goto(farm + '/?friends=1');
      await a.waitForFunction(() => globalThis.location.search.startsWith('?r='));
      await b.goto(a.url());
      await a.waitForFunction(() => globalThis.document.querySelectorAll('.hry-seats li:not(.bot)').length === 2);
      await a.locator('[data-start="coop"]').tap();
      for (const p of pages) await p.locator('#app canvas').waitFor();
      const seat = await b.evaluate(() => globalThis.sessionStorage.getItem('hry:seat'));
      assert.ok(seat);
      await b.reload();
      await b.locator('#app canvas').waitFor();
      assert.equal(await b.evaluate(() => globalThis.sessionStorage.getItem('hry:seat')), seat);
      const match = hry.rooms.get(new URL(a.url()).searchParams.get('r')).G;
      // Завершаем через штатный лимит времени, не подменяя кадры или результат.
      match.cfg.settings.limit = match.time + 1;
      for (const p of pages) {
        await p.waitForFunction(() => globalThis.__hry?.ended);
        const box = await p.locator('#app canvas').boundingBox();
        await p.touchscreen.tap(box.x + box.width * 52 / 180, box.y + box.height * 206 / 320);
        await p.locator('.hry-seats').waitFor();
      }
      await a.locator('[data-start="coop"]').tap();
      for (const p of pages) await p.locator('#app canvas').waitFor();
      assert.deepEqual(errors, []);
      console.log(engine.name(), 'Хрюна — кооператив, возврат, итог и реванш');
    } catch (e) {
      for (const p of pages) console.error(p.url(), (await p.locator('body').innerText()).slice(0, 500));
      console.error(errors, await pages[0].evaluate(() => {
        const a = globalThis.__blitz;
        return a && [a.screen, a.ui.btns.map((b) => b.id), a.board.mode];
      }));
      throw e;
    } finally { await browser.close(); }
  }
} finally {
  web.kill();
  await blitz.close();
  store.close();
  await hry.close();
  await game.close();
}
