import { PAL } from '@kto/assets';

/**
 * «Хрюна» внутри Telegram (бот Dunesty → Mini App). Вне Telegram всё здесь — пустые вызовы,
 * скрипт Telegram грузится только внутри него. Что даёт:
 *  - цвета шапки и фона как у игры, развернуть, не сворачивать свайпом вниз (свайпы — это игра);
 *  - параметр запуска: `r_КОД` — сразу в комнату (ссылка t.me/<бот>?startapp=r_КОД), `friends` — новая комната;
 *  - «Позвать друзей» — родным окном выбора чата (t.me/share/url) со ссылкой на бота t.me/<бот>?start=r_КОД:
 *    бот ответит кнопкой «Войти в комнату» (apps/hryuna-server/src/bot.ts).
 */
interface TgWebApp {
  initData: string;
  initDataUnsafe: { start_param?: string };
  isVersionAtLeast(v: string): boolean;
  ready(): void;
  expand(): void;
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
