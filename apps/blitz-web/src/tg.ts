import { PAL } from '@kto/assets';

/**
 * «Блиц-клуб» внутри Telegram (бот → Mini App). Вход только через Telegram: initData уходит на сервер,
 * тот проверяет подпись ключом бота. Вне Telegram игра показывает «Открыть в Telegram» (кроме ?dev локально).
 * Что ещё даёт: во весь экран, цвета шапки, параметр запуска (r_КОД — стол, c_КОД — вызов, daily, friends),
 * вибрация, «Поделиться» окном выбора чата, статус-эмодзи (setEmojiStatus, Bot API 8.0), родная «Назад».
 */
interface Insets {
  top: number;
  bottom: number;
}

interface TgWebApp {
  initData: string;
  initDataUnsafe: { start_param?: string; user?: { language_code?: string } };
  platform: string;
  safeAreaInset?: Insets;
  contentSafeAreaInset?: Insets;
  isVersionAtLeast(v: string): boolean;
  ready(): void;
  expand(): void;
  requestFullscreen?(): void;
  lockOrientation?(): void;
  onEvent(e: string, cb: (...a: unknown[]) => void): void;
  offEvent?(e: string, cb: (...a: unknown[]) => void): void;
  disableVerticalSwipes?(): void;
  enableClosingConfirmation?(): void;
  disableClosingConfirmation?(): void;
  setHeaderColor(c: string): void;
  setBackgroundColor(c: string): void;
  setBottomBarColor?(c: string): void;
  openTelegramLink(url: string): void;
  shareMessage?(id: string, cb?: (sent: boolean) => void): void;
  shareToStory?(url: string, params?: { text?: string }): void;
  downloadFile?(params: { url: string; file_name: string }, cb?: (ok: boolean) => void): void;
  setEmojiStatus?(id: string, params: Record<string, unknown>, cb?: (ok: boolean) => void): void;
  HapticFeedback?: { impactOccurred(s: string): void; notificationOccurred(s: string): void };
  BackButton?: { show(): void; hide(): void; onClick(cb: () => void): void; offClick(cb: () => void): void };
}

const SDK = 'https://telegram.org/js/telegram-web-app.js';
const FLAG = 'blitz:tg';
let app: TgWebApp | null = null;
let booting: Promise<TgWebApp | null> | null = null;

export function inTelegram(): boolean {
  try {
    if (/tgWebAppData|tgWebAppPlatform/.test(location.hash) || 'TelegramWebviewProxy' in window) sessionStorage.setItem(FLAG, '1');
    return sessionStorage.getItem(FLAG) === '1';
  } catch {
    return /tgWebAppData/.test(location.hash);
  }
}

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
        w.setBottomBarColor?.(PAL.ink);
        if (w.isVersionAtLeast('7.7')) w.disableVerticalSwipes?.();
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

function insets(): void {
  const a = app;
  if (!a) return;
  const s = a.safeAreaInset ?? { top: 0, bottom: 0 };
  const c = a.contentSafeAreaInset ?? { top: 0, bottom: 0 };
  const st = document.documentElement.style;
  st.setProperty('--tg-top', `${(s.top || 0) + (c.top || 0)}px`);
  st.setProperty('--tg-bottom', `${(s.bottom || 0) + (c.bottom || 0)}px`);
  window.dispatchEvent(new Event('resize'));
}

export const tg = () => app;
export const initData = () => app?.initData ?? '';
export const tgLang = () => app?.initDataUnsafe.user?.language_code ?? null;

/** Параметр запуска: из SDK, из адреса Mini App или из кнопки бота (?start=). */
export function startParam(): string | null {
  const q = new URLSearchParams(location.search);
  const p = app?.initDataUnsafe.start_param || q.get('tgWebAppStartParam') || q.get('start') || q.get('startapp');
  return p && /^[A-Za-z0-9_]{1,64}$/.test(p) ? p : null;
}

/**
 * Метка источника для воронки (сервер — funnel.ts): `startapp=s_<метка>` / кнопка бота `?start=s_<метка>`,
 * сайт `?src=<метка>`. Кнопки бота сами ставят `?src=tg` — это «пришёл из чата с ботом» (bot).
 */
export function sourceTag(): string | undefined {
  const s = /^s_([a-z0-9]{1,16})$/i.exec(startParam() ?? '')?.[1];
  if (s) return s.toLowerCase();
  const q = new URLSearchParams(location.search).get('src')?.toLowerCase();
  if (q === 'tg') return 'bot';
  return q && /^[a-z0-9]{1,16}$/.test(q) ? q : undefined;
}

export function haptic(kind: 'light' | 'heavy' | 'success' | 'error' | 'warning'): void {
  try {
    if (kind === 'light' || kind === 'heavy') app?.HapticFeedback?.impactOccurred(kind);
    else app?.HapticFeedback?.notificationOccurred(kind);
  } catch {
    /* нет вибрации */
  }
}

/** Можно ли делиться готовой карточкой (Bot API 8.0): выбор чата поверх игры, игра не закрывается. */
export function canShareCard(): boolean {
  return !!app?.shareMessage && app.isVersionAtLeast('8.0');
}

/** Показать выбор чата для готовой карточки (id — от сервера: savePreparedInlineMessage). */
export function shareCard(id: string): boolean {
  try {
    app!.shareMessage!(id);
    return true;
  } catch {
    return false;
  }
}

/** Можно ли выложить в сторис (Bot API 7.8). */
export function canStory(): boolean {
  return !!app?.shareToStory && app.isVersionAtLeast('7.8');
}

/** Сторис с видео или картинкой по ссылке (https), подпись — до 200 знаков (кнопка-ссылка в сторис — только Premium). */
export function shareStory(url: string, text: string): boolean {
  try {
    app!.shareToStory!(url, { text: text.slice(0, 200) });
    return true;
  } catch {
    return false;
  }
}

/** Можно ли сохранить файл на телефон (Bot API 8.0). */
export function canDownload(): boolean {
  return !!app?.downloadFile && app.isVersionAtLeast('8.0');
}

/** Сохранить файл на телефон: Telegram спрашивает сам и качает по ссылке. */
export function downloadFile(url: string, name: string): boolean {
  try {
    app!.downloadFile!({ url, file_name: name });
    return true;
  } catch {
    return false;
  }
}

/**
 * Запасной путь (старый Telegram, бот не ответил): окно выбора чата со ссылкой «startapp=r_КОД» / «c_КОД».
 * Раньше здесь был switchInlineQuery — он сворачивал игру в чат, и хост терял стол.
 */
export function share(query: string, bot: string | undefined, text: string): boolean {
  if (!app || !bot || !/^[A-Za-z0-9_]{5,32}$/.test(bot)) return false;
  try {
    const link = `https://t.me/${bot}?startapp=${query}`;
    app.openTelegramLink(`https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`);
    return true;
  } catch {
    return false;
  }
}

export function onResume(cb: () => void): void {
  // При возврате из канала Telegram и браузер могут сообщить об этом одновременно.
  let timer: number | undefined;
  const resume = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(cb, 100);
  };
  app?.onEvent('activated', resume);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) resume();
  });
}

export function openLink(url: string): void {
  if (app && /^https:\/\/t\.me\//.test(url)) app.openTelegramLink(url);
  else window.open(url, '_blank', 'noopener');
}

/** Поставить эмодзи-статус (нужен Premium; Telegram сам спросит разрешение). */
export function setStatus(customEmojiId: string): Promise<boolean> {
  return new Promise((resolve) => {
    if (!app?.setEmojiStatus || !app.isVersionAtLeast('8.0')) return resolve(false);
    try {
      app.setEmojiStatus(customEmojiId, {}, (ok) => resolve(!!ok));
    } catch {
      resolve(false);
    }
  });
}

/** Родная кнопка «Назад» Telegram: показать с обработчиком или спрятать (null). */
let backCb: (() => void) | null = null;
export function backButton(cb: (() => void) | null): void {
  const b = app?.BackButton;
  if (!b) return;
  if (backCb) b.offClick(backCb);
  backCb = cb;
  if (cb) {
    b.onClick(cb);
    b.show();
  } else b.hide();
}

/** Во время партии — спросить перед закрытием (свайп вниз закрыл бы игру посреди раунда). */
export function guardClose(on: boolean): void {
  try {
    if (on) app?.enableClosingConfirmation?.();
    else app?.disableClosingConfirmation?.();
  } catch {
    /* старый Telegram */
  }
}
