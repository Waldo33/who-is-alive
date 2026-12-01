import { PAL } from '@kto/assets';

/**
 * «Хрюна» внутри Telegram (бот Dunesty → Mini App). Вне Telegram всё здесь — пустые вызовы,
 * скрипт Telegram грузится только внутри него. Что даёт:
 *  - цвета шапки и фона как у игры, во весь экран (8.0) с отступом под кнопки Telegram, не сворачивать свайпом вниз;
 *  - параметр запуска: `r_КОД` — сразу в комнату (ссылка t.me/<бот>?startapp=r_КОД), `friends` — новая комната;
 *  - «Позвать друзей» — родным окном выбора чата (t.me/share/url) со ссылкой на бота t.me/<бот>?start=r_КОД:
 *    бот ответит кнопкой «Войти в комнату» (apps/hryuna-server/src/bot.ts).
 */
interface Insets {
  top: number;
  bottom: number;
}

interface TgWebApp {
  initData: string;
  initDataUnsafe: { start_param?: string };
  platform: string;
  safeAreaInset?: Insets;
  contentSafeAreaInset?: Insets;
  isVersionAtLeast(v: string): boolean;
  ready(): void;
  expand(): void;
  requestFullscreen?(): void;
  lockOrientation?(): void;
  onEvent(e: string, cb: () => void): void;
  disableVerticalSwipes?(): void;
  setHeaderColor(c: string): void;
  setBackgroundColor(c: string): void;
  openTelegramLink(url: string): void;
}

const SDK = 'https://telegram.org/js/telegram-web-app.js';
const FLAG = 'hry:tg';
let app: TgWebApp | null = null;
let booting: Promise<TgWebApp | null> | null = null;

/** Открыто ли внутри Telegram: Telegram кладёт параметры в адрес (#tgWebAppData…), помним до закрытия вкладки. */
export function inTelegram(): boolean {
  try {
    if (/tgWebAppData|tgWebAppPlatform/.test(location.hash) || 'TelegramWebviewProxy' in window) sessionStorage.setItem(FLAG, '1');
    return sessionStorage.getItem(FLAG) === '1';
  } catch {
    return /tgWebAppData/.test(location.hash);
  }
}

/** Загрузить SDK и настроить окно (один раз, не дольше 3 секунд). Вне Telegram — null. */
export function bootTelegram(): Promise<TgWebApp | null> {
  if (booting) return booting;
  if (!inTelegram()) return (booting = Promise.resolve(null));
  booting = new Promise((resolve) => {
    const done = () => {
      const w = (window as unknown as { Telegram?: { WebApp?: TgWebApp } }).Telegram?.WebApp ?? null;
      if (!w?.initData) return resolve(null);
      app = w;
      try {
        w.ready();
        w.expand();
        w.setHeaderColor(PAL.ink);
        w.setBackgroundColor(PAL.ink);
        if (w.isVersionAtLeast('7.7')) w.disableVerticalSwipes?.();
        // на телефоне — во весь экран (Bot API 8.0) и только вертикально; кнопки Telegram сверху — поверх игры,
        // поэтому отступ сверху — его безопасная зона (--tg-top), а не только выреза экрана
        if (w.isVersionAtLeast('8.0') && /^(ios|android)/.test(w.platform)) {
          w.requestFullscreen?.();
          w.lockOrientation?.();
        }
        insets();
        for (const e of ['safeAreaChanged', 'contentSafeAreaChanged', 'fullscreenChanged', 'viewportChanged']) w.onEvent(e, insets);
      } catch {
        /* старый Telegram — как есть */
      }
      resolve(w);
    };
    const s = document.createElement('script');
    s.src = SDK;
    s.async = true;
    s.onload = done;
    s.onerror = () => resolve(null);
    document.head.appendChild(s);
    setTimeout(() => resolve(app), 3000);
  });
  return booting;
}

/** Безопасная зона Telegram (во весь экран сверху — его кнопки) → CSS --tg-top / --tg-bottom. */
function insets(): void {
  const a = app;
  if (!a) return;
  const s = a.safeAreaInset ?? { top: 0, bottom: 0 };
  const c = a.contentSafeAreaInset ?? { top: 0, bottom: 0 };
  const st = document.documentElement.style;
  st.setProperty('--tg-top', `${(s.top || 0) + (c.top || 0)}px`);
  st.setProperty('--tg-bottom', `${(s.bottom || 0) + (c.bottom || 0)}px`);
  // Phaser подстраивает холст по resize окна
  window.dispatchEvent(new Event('resize'));
}

/** Параметр запуска: из SDK или из адреса (tgWebAppStartParam — известен ещё до загрузки SDK). */
export function startParam(): string | null {
  const p = app?.initDataUnsafe.start_param ?? new URLSearchParams(location.search).get('tgWebAppStartParam');
  return p && /^[A-Za-z0-9_]{1,64}$/.test(p) ? p : null;
}

/** Позвать в комнату из Telegram: окно выбора чата. false — не в Telegram (или нет имени бота): звать как на сайте. */
export function shareInTelegram(code: string, bot: string | undefined, text: string): boolean {
  if (!app || !bot || !/^[A-Za-z0-9_]{5,32}$/.test(bot)) return false;
  const link = `https://t.me/${bot}?start=r_${code}`;
  try {
    app.openTelegramLink(`https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`);
    return true;
  } catch {
    return false;
  }
}
