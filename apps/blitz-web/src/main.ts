import { App } from './app';
import { watchErrors } from './errors';
import { AVATAR, COVER_H, COVER_W, OG_H, OG_W, SPLASH, drawAvatar, drawCover, drawSplash, toSvg } from './botart';
import { drawResultCard } from './card';
import { canvas } from './gfx';
import { DICTS } from './locale';
import { BADGE, BADGE_IDS, drawBadge, stickerImage } from './stickers';
import { STICKERS } from '@kto/blitz-core';
import type { Puzzle } from '@kto/blitz-core';
import { FPS, Short } from './short';
import { Warm } from './warm';
import { Yt } from './yt';
import type { YtTopic } from './yt';
import { initFont } from './font';
import { Gfx } from './gfx';
import { pickLang } from './locale';
import { REPLAY_FPS, Replay, wavBase64 } from './replay';
import type { ReplayIn } from './replay';
import { Net, wsUrl } from './net';
import { bootTelegram, initData, sourceTag, tgLang } from './tg';

/**
 * Вход «Блиц-клуба»: шрифт → Telegram → экран → связь. Вне Telegram — экран «Открыть в Telegram»;
 * локально (localhost) — `?dev&name=Аня` входит без Telegram (сервер пускает так только без ключа бота).
 */
async function main(): Promise<void> {
  watchErrors();
  const root = document.getElementById('app')!;
  await Promise.race([document.fonts.load("8px 'Press Start 2P'", 'АБВЁ abc 123'), new Promise((r) => setTimeout(r, 1500))]);
  initFont();
  if (new URLSearchParams(location.search).has('art')) return renderArt();
  if (new URLSearchParams(location.search).has('short')) return renderShort(root);
  if (new URLSearchParams(location.search).has('cards')) return renderCards();
  if (new URLSearchParams(location.search).has('replay')) return renderReplay(root);
  const tg = await bootTelegram();
  const q = new URLSearchParams(location.search);
  const local = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  const dev = local && q.has('dev');
  const lang = pickLang(q.get('lang') ?? tgLang() ?? navigator.language);
  const gx = new Gfx(root);
  let devId = '';
  if (dev) {
    try {
      devId = q.get('id') ?? sessionStorage.getItem('blitz:dev') ?? String(Math.floor(Math.random() * 1e9));
      sessionStorage.setItem('blitz:dev', devId);
    } catch {
      devId = String(Math.floor(Math.random() * 1e9));
    }
  }
  const net = new Net(wsUrl(), () => ({ t: 'hello', coach: true, init: dev ? `dev:${devId}:${q.get('name') ?? 'Dev'}` : initData(), lang, src: sourceTag() }));
  const app = new App(gx, net, lang);
  (window as unknown as { __blitz: App }).__blitz = app;
  if (tg || dev) net.connect();
  else app.go('outside');

  // касания: координаты холста; без зума двойным тапом и щипком
  const c = gx.c;
  const pt = (e: PointerEvent) => gx.toLocal(e.clientX, e.clientY);
  c.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    c.setPointerCapture?.(e.pointerId);
    const p = pt(e);
    app.down(p.x, p.y);
  });
  c.addEventListener('pointermove', (e) => {
    const p = pt(e);
    app.moveTo(p.x, p.y);
  });
  c.addEventListener('pointerup', (e) => {
    const p = pt(e);
    app.up(p.x, p.y);
  });
  c.addEventListener('pointercancel', () => (app.ui.pressed = null));
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  document.addEventListener('dblclick', (e) => e.preventDefault());

  const loop = (t: number) => {
    app.frame(t);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  // пинг раз в 10 с — держать соединение (сервер сам меряет круг своим ping)
  setInterval(() => net.send({ t: 'ping', n: Date.now() % 1e9 }), 10_000);
}

/** `?cards` — проверить глазами картинки результата (вызов, ответ, задачник) на двух языках: window.__cards. */
function renderCards(): void {
  const out: Record<string, string> = {};
  for (const lang of ['ru', 'en'] as const) {
    const t = DICTS[lang];
    out[`${lang}-challenge`] = drawResultCard({ t: 'runDone', kind: 'challenge', ms: 42_130, wrongs: 1, place: 1, of: 1, code: 'AbC123' }, 'Аня', t, 'BlitzClubBot').toDataURL('image/png');
    out[`${lang}-answer`] = drawResultCard({ t: 'runDone', kind: 'challenge', ms: 31_200, wrongs: 0, place: 1, of: 2, vs: { nick: 'Аня', ms: 42_130 }, vsCode: 'AbC123' }, 'Гроссмейстер', t, 'BlitzClubBot').toDataURL('image/png');
    out[`${lang}-daily`] = drawResultCard({ t: 'runDone', kind: 'daily', ms: 58_400, wrongs: 2, place: 3, of: 57 }, 'Женя', t, 'BlitzClubBot').toDataURL('image/png');
  }
  (window as unknown as { __cards: Record<string, string> }).__cards = out;
}

/**
 * `?art` — картинки для Telegram (scripts/art.mjs): стикеры 512×512 на двух языках и значки статусов 100×100,
 * целым увеличением без сглаживания. Кладёт data:URL в window.__art.
 */
function renderArt(): void {
  const up = (src: HTMLCanvasElement, k: number) => {
    const { c, g } = canvas(src.width * k, src.height * k);
    g.drawImage(src, 0, 0, c.width, c.height);
    return c.toDataURL('image/png');
  };
  const out: Record<string, string> = {};
  for (const lang of ['ru', 'en'] as const)
    for (const s of STICKERS) {
      out[`${lang}/${s.id}`] = stickerImage(s.id, DICTS[lang]).toDataURL('image/png');
    }
  for (const id of BADGE_IDS) {
    const { c, g } = canvas(BADGE, BADGE);
    drawBadge(g, id);
    out[`badges/${id}`] = up(c, 2);
  }
  const av = canvas(AVATAR, AVATAR);
  drawAvatar(av.g);
  out['bot/avatar'] = up(av.c, 4);
  for (const lang of ['ru', 'en'] as const) {
    const cv = canvas(COVER_W, COVER_H);
    drawCover(cv.g, DICTS[lang].big.title, lang === 'ru' ? 'Шахматные задачи наперегонки' : 'Chess puzzles at speed');
    out[`bot/cover-${lang}`] = up(cv.c, 2);
  }
  // превью ссылки на сайт (og:image) — едет с сайтом из apps/blitz-web/public
  const og = canvas(OG_W, OG_H);
  drawCover(og.g, DICTS.ru.big.title, 'Шахматные задачи наперегонки', OG_W, OG_H);
  out['web/og'] = up(og.c, 3);
  const sp = canvas(SPLASH, SPLASH);
  drawSplash(sp.g);
  out['bot/splash'] = up(sp.c, 8);
  out['bot/splash-svg'] = 'data:image/svg+xml;base64,' + btoa(toSvg(sp.g, SPLASH, SPLASH));
  (window as unknown as { __art: Record<string, string> }).__art = out;
}

/**
 * `?short` — ролики (scripts/short.mjs): ролик дня или «Прогрей аккаунт» (`kind: 'warm'`): задачу, язык, бота и номер дня скрипт кладёт в window.__shortIn,
 * страница отдаёт window.__short — кадры по одному (PNG 360×640), звук (WAV) и тексты для публикации.
 */
function renderShort(root: HTMLElement): void {
  const w = window as unknown as { __shortIn: ShortIn; __short: unknown };
  const inp = w.__shortIn;
  const s = inp.kind === 'yt' ? new Yt(root, inp.topic ?? 'mate1', inp.puzzle, DICTS[inp.lang], inp.bot) : inp.kind === 'warm' ? new Warm(root, inp.puzzles ?? [], DICTS[inp.lang], inp.bot) : new Short(root, inp.puzzle, DICTS[inp.lang], inp.bot, inp.dayN);
  w.__short = {
    frames: s.frames,
    fps: FPS,
    w: s.gx.c.width,
    h: s.gx.c.height,
    meta: s.meta(inp.links),
    frame: (i: number) => {
      s.frame(i);
      return s.gx.c.toDataURL('image/png');
    },
    wav: async () => wavBase64(await s.sound()),
  };
}

interface ShortIn {
  /** short — ролик дня (по умолчанию), warm — «Прогрей свой аккаунт» для TikTok (три задачи). */
  kind?: 'short' | 'warm' | 'yt';
  /** Для yt: мат в 1, мат в 2 или вилка (src/yt.ts). */
  topic?: YtTopic;
  puzzle: Puzzle;
  puzzles?: Puzzle[];
  lang: 'ru' | 'en';
  bot: string;
  dayN: number;
  links: { shorts: string; tiktok: string };
}

void main();

/**
 * `?replay` — повтор партии (прототип, scripts/replay.mjs): данные партии скрипт кладёт в window.__replayIn,
 * страница отдаёт window.__replay — кадры по одному (PNG 360×640) и звук (WAV).
 */
function renderReplay(root: HTMLElement): void {
  const w = window as unknown as { __replayIn: ReplayIn; __replay: unknown };
  const inp = w.__replayIn;
  const s = new Replay(root, inp);
  w.__replay = {
    frames: s.frames,
    fps: REPLAY_FPS,
    w: s.gx.c.width,
    h: s.gx.c.height,
    frame: (i: number) => {
      s.frame(i);
      return s.gx.c.toDataURL('image/png');
    },
    wav: async () => wavBase64(await s.sound()),
  };
}
