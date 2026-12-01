import { DICTS, LANGS } from '@kto/game-core';
import type { Lang } from '@kto/game-core';
import { LANG_KEY } from '../lib/lang';
import { getAudio } from '../game/audio';
import { openBotChat, setTelegramBack } from '../lib/telegram';
import { TG_APP } from '../lib/env';
import { track } from '../lib/analytics';

/**
 * Верхняя панель всех экранов: «← Назад» слева и шестерёнка справа.
 * Шестерёнка открывает лист настроек: язык, звук и «Как играть».
 * Без фреймворка — одна реализация для страниц React, песочницы и экрана игры.
 */
export const SOUND_KEY = 'kto:sound';
export const MUSIC_KEY = 'kto:music';

export function musicEnabled(): boolean {
  try {
    const m = localStorage.getItem(MUSIC_KEY);
    return m ? m !== 'off' : soundEnabled();
  } catch {
    return true;
  }
}

/**
 * «Без насилия» — личная настройка устройства (по умолчанию выкл.): кровь, тела и оружие в игре и клипе
 * сменяются «пуфом», замах в ночи Майами — пустыми руками. Меняет только вид, правила те же.
 */
export const MILD_KEY = 'kto:mild';

export function mildOn(): boolean {
  try {
    return localStorage.getItem(MILD_KEY) === 'on';
  } catch {
    return false;
  }
}

export function soundEnabled(): boolean {
  try {
    return localStorage.getItem(SOUND_KEY) !== 'off';
  } catch {
    return true;
  }
}

function saveSound(on: boolean): void {
  try {
    localStorage.setItem(SOUND_KEY, on ? 'on' : 'off');
  } catch {
    /* приватный режим */
  }
}

export interface TopBarOptions {
  lang: Lang;
  /** Нет — переключателя языка в листе нет (например, посреди матча). */
  onLang?: (l: Lang) => void;
  /** Звуки игры (эффекты) вкл/выкл. Хранение настройки — в getAudio(). */
  onSound?: (on: boolean) => void;
  /** Музыка вкл/выкл. */
  onMusic?: (on: boolean) => void;
  /** Нет — кнопки «Назад» нет. */
  onBack?: () => void;
  /** Пункт «Выйти в меню» в листе (в игре). */
  onExit?: () => void;
  /** Показать только шестерёнку, без полосы (поверх игры). */
  floating?: boolean;
  /** Скрыть шестерёнку (в игре её роль играет кнопка на холсте). */
  noGear?: boolean;
  /** «Как играть» — открыть пробный дубль поверх страницы (лобби); без него — ссылка на /learn, в игре — нет. */
  onHowTo?: () => void;
  /** Квадратная кнопка «Поделиться» рядом с шестерёнкой (только главная). Вызывается из click — свежий жест. */
  onShare?: () => void;
  /** Квадратная кнопка Telegram (бумажный самолётик) слева от «Поделиться»: открыть игру в Telegram (главная на сайте). */
  onTelegram?: () => void;
  /**
   * Комната: где играет музыка дубля (выбирает режиссёр в условиях лобби). Гость при «только
   * у режиссёра» или «ни у кого» может вернуть музыку себе (onOwn) — только на своём телефоне.
   */
  roomMusic?: { mode: RoomMusicMode; director: boolean; own: boolean; onOwn?: (on: boolean) => void };
}

export type RoomMusicMode = 'host' | 'all' | 'none';

export interface TopBar {
  update(o: Partial<TopBarOptions>): void;
  openSettings(section?: 'rules'): void;
  destroy(): void;
}

/** Пиксельная шестерёнка 12×12. */
const GEAR_ROWS = [
  '.....##.....',
  '..#..##..#..',
  '.##########.',
  '..########..',
  '..###..###..',
  '####....####',
  '####....####',
  '..###..###..',
  '..########..',
  '.##########.',
  '..#..##..#..',
  '.....##.....',
];
const GEAR = `<svg viewBox="0 0 12 12" width="24" height="24" aria-hidden="true" shape-rendering="crispEdges" fill="currentColor">${GEAR_ROWS.flatMap(
  (r, y) => [...r].map((c, x) => (c === '#' ? `<rect x="${x}" y="${y}" width="1" height="1"/>` : '')),
).join('')}</svg>`;

/** Пиксельный значок «Поделиться» 12×12: стрелка вверх из коробки. */
const SHARE_ROWS = [
  '.....##.....',
  '....####....',
  '...######...',
  '..##.##.##..',
  '.....##.....',
  '.##..##..##.',
  '.##..##..##.',
  '.##..##..##.',
  '.##......##.',
  '.##########.',
  '.##########.',
  '............',
];
const SHARE = `<svg viewBox="0 0 12 12" width="24" height="24" aria-hidden="true" shape-rendering="crispEdges" fill="currentColor">${SHARE_ROWS.flatMap(
  (r, y) => [...r].map((c, x) => (c === '#' ? `<rect x="${x}" y="${y}" width="1" height="1"/>` : '')),
).join('')}</svg>`;

/** Пиксельный бумажный самолётик Telegram 12×12. */
const PLANE_ROWS = [
  '............',
  '...........#',
  '........###.',
  '......#####.',
  '....####.##.',
  '.######.##..',
  '.#####.###..',
  '..###.####..',
  '....#####...',
  '......###...',
  '.......#....',
  '............',
];
const PLANE = `<svg viewBox="0 0 12 12" width="24" height="24" aria-hidden="true" shape-rendering="crispEdges" fill="currentColor">${PLANE_ROWS.flatMap(
  (r, y) => [...r].map((c, x) => (c === '#' ? `<rect x="${x}" y="${y}" width="1" height="1"/>` : '')),
).join('')}</svg>`;

/** Поддержка — бот игры: /start support открывает обращение (apps/server/src/bot.ts › onSupport). */
const SUPPORT_URL = `https://t.me/${(TG_APP || 'be_nobody_bot/play').split('/')[0]}?start=support`;

export function mountTopBar(parent: HTMLElement, init: TopBarOptions): TopBar {
  ensureTopBarCss();
  let o: TopBarOptions = { ...init };
  const bar = document.createElement('div');
  bar.className = 'kto-topbar' + (o.floating ? ' floating' : '');
  bar.innerHTML = `<button type="button" class="kto-back"></button><button type="button" class="kto-tg">${PLANE}</button><button type="button" class="kto-share">${SHARE}</button><button type="button" class="kto-gear">${GEAR}</button>`;
  const sheet = document.createElement('div');
  sheet.className = 'kto-sheet';
  sheet.hidden = true;
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-modal', 'true');
  parent.appendChild(bar);
  document.body.appendChild(sheet);
  const back = bar.querySelector<HTMLButtonElement>('.kto-back')!;
  const gear = bar.querySelector<HTMLButtonElement>('.kto-gear')!;
  const share = bar.querySelector<HTMLButtonElement>('.kto-share')!;
  const tgBtn = bar.querySelector<HTMLButtonElement>('.kto-tg')!;
  // не пускать касания к игре под панелью и листом
  for (const el of [bar, sheet]) for (const ev of ['pointerdown', 'pointerup', 'touchstart', 'touchend']) el.addEventListener(ev, (e) => e.stopPropagation());

  /** Строка «Музыка в дубле» у гостя: вернуть музыку себе (режиссёр выбирает в условиях лобби). */
  const roomMusicRow = (): string => {
    const t = DICTS[o.lang];
    const rm = o.roomMusic;
    if (!rm || rm.director) return '';
    if (rm.mode === 'all' || !rm.onOwn || !musicEnabled()) return '';
    return `<div class="kto-set rm"><span>${t.ui.roomMusic}</span><div class="kto-seg" role="group" aria-label="${t.ui.roomMusic}">
      <button type="button" data-own-music="off" aria-pressed="${!rm.own}">${rm.mode === 'none' ? t.ui.roomMusicNone : t.ui.roomMusicDirector}</button>
      <button type="button" data-own-music="on" aria-pressed="${rm.own}">${rm.mode === 'none' ? t.ui.roomMusicMine : t.ui.roomMusicMineToo}</button>
    </div></div>`;
  };

  const render = () => {
    const t = DICTS[o.lang];
    back.hidden = !o.onBack;
    // в Telegram «Назад» — родной кнопкой в шапке Telegram (наша спрятана стилем html.tg)
    setTelegramBack(o.onBack ? () => o.onBack?.() : null);
    back.textContent = `< ${t.ui.back}`; // стрелки «←» нет в пиксельном шрифте
    gear.hidden = !!o.noGear;
    gear.setAttribute('aria-label', t.ui.settings);
    share.hidden = !o.onShare;
    share.setAttribute('aria-label', t.lobby.shareGame);
    tgBtn.hidden = !o.onTelegram;
    tgBtn.setAttribute('aria-label', t.start.playTelegram);
    if (sheet.hidden) return;
    const on = soundEnabled();
    const mus = musicEnabled();
    const mild = mildOn();
    sheet.setAttribute('aria-label', t.ui.settings);
    sheet.innerHTML = `
      <div class="kto-sheet-box">
        <h2>${t.ui.settings}</h2>
        ${
          o.onLang
            ? `<div class="kto-set"><span>${t.ui.language}</span><div class="kto-seg" role="group" aria-label="${t.ui.language}">
                ${LANGS.map((l) => `<button type="button" data-lang="${l}" aria-pressed="${l === o.lang}">${l.toUpperCase()}</button>`).join('')}
               </div></div>`
            : ''
        }
        <div class="kto-set"><span>${t.ui.music}</span><div class="kto-seg" role="group" aria-label="${t.ui.music}">
          <button type="button" data-music="on" aria-pressed="${mus}">${t.ui.on}</button>
          <button type="button" data-music="off" aria-pressed="${!mus}">${t.ui.off}</button>
        </div></div>
        ${roomMusicRow()}

        <div class="kto-set"><span>${t.ui.sfx}</span><div class="kto-seg" role="group" aria-label="${t.ui.sfx}">
          <button type="button" data-sound="on" aria-pressed="${on}">${t.ui.on}</button>
          <button type="button" data-sound="off" aria-pressed="${!on}">${t.ui.off}</button>
        </div></div>
        <div class="kto-set"><span>${t.ui.mild}</span><div class="kto-seg" role="group" aria-label="${t.ui.mild}">
          <button type="button" data-mild="on" aria-pressed="${mild}">${t.ui.on}</button>
          <button type="button" data-mild="off" aria-pressed="${!mild}">${t.ui.off}</button>
        </div></div>
        ${
          o.onExit || location.pathname === '/learn'
            ? ''
            : o.onHowTo
              ? `<button type="button" class="kto-learn" data-howto>${t.ui.howTo}</button>`
              : `<a class="kto-learn" href="/learn">${t.ui.howTo}</a>`
        }
        <div class="kto-sheet-actions">
          <p class="kto-credit"><a class="kto-support" href="${SUPPORT_URL}" target="_blank" rel="noopener">${t.ui.support}</a><br>${t.ui.author} · <a href="https://t.me/waldente" target="_blank" rel="noopener">@waldente</a></p>
          ${o.onExit ? `<button type="button" class="kto-sheet-exit">${t.ui.exit}</button>` : ''}
          <button type="button" class="kto-sheet-close">${t.ui.close}</button>
        </div>
      </div>`;
    sheet.querySelector<HTMLButtonElement>('[data-howto]')?.addEventListener('click', () => {
      close();
      o.onHowTo?.();
    });
    sheet.querySelectorAll<HTMLButtonElement>('[data-lang]').forEach((b) =>
      b.addEventListener('click', () => {
        const l = b.dataset.lang as Lang;
        try {
          localStorage.setItem(LANG_KEY, l);
        } catch {
          /* приватный режим */
        }
        o.lang = l;
        o.onLang?.(l);
        render();
      }),
    );
    sheet.querySelectorAll<HTMLButtonElement>('[data-sound]').forEach((b) =>
      b.addEventListener('click', () => {
        const v = b.dataset.sound === 'on';
        if (v !== soundEnabled()) track('sound_toggle', { what: 'sfx', on: v });
        saveSound(v);
        getAudio().setSfxEnabled(v);
        o.onSound?.(v);
        render();
      }),
    );
    sheet.querySelectorAll<HTMLButtonElement>('[data-mild]').forEach((b) =>
      b.addEventListener('click', () => {
        try {
          localStorage.setItem(MILD_KEY, b.dataset.mild === 'on' ? 'on' : 'off');
        } catch {
          /* приватный режим */
        }
        render();
      }),
    );
    sheet.querySelectorAll<HTMLButtonElement>('[data-music]').forEach((b) =>
      b.addEventListener('click', () => {
        const v = b.dataset.music === 'on';
        if (v !== musicEnabled()) track('sound_toggle', { what: 'music', on: v });
        getAudio().setMusicEnabled(v);
        o.onMusic?.(v);
        render();
      }),
    );
    sheet.querySelectorAll<HTMLButtonElement>('[data-own-music]').forEach((b) =>
      b.addEventListener('click', () => {
        const on = b.dataset.ownMusic === 'on';
        if (on !== o.roomMusic?.own) track('sound_toggle', { what: 'own_music', on });
        o.roomMusic?.onOwn?.(on);
      }),
    );
    // «Поддержка» — чат с ботом, команда /support (тот же чат поддержки, что у /paysupport); в Telegram игра закрывается, иначе чат остаётся под ней
    sheet.querySelector<HTMLAnchorElement>('.kto-support')?.addEventListener('click', (e) => {
      track('support_open');
      e.preventDefault();
      openBotChat(SUPPORT_URL);
    });
    sheet.querySelector('.kto-sheet-close')!.addEventListener('click', close);
    sheet.querySelector('.kto-sheet-exit')?.addEventListener('click', () => {
      close();
      o.onExit?.();
    });
  };

  let openedAt = 0;
  const open = (section?: 'rules') => {
    openedAt = performance.now();
    sheet.hidden = false;
    render();
    (sheet.querySelector('.kto-sheet-close') as HTMLButtonElement | null)?.focus();
    if (section === 'rules') sheet.querySelector('#kto-howto')?.scrollIntoView({ block: 'start' });
  };
  const close = () => {
    sheet.hidden = true;
    sheet.innerHTML = '';
    gear.focus();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !sheet.hidden) close();
  };
  sheet.addEventListener('click', (e) => {
    // тот же палец, что открыл лист (с холста игры), не должен сразу его закрыть
    if (e.target === sheet && performance.now() - openedAt > 400) close();
  });
  document.addEventListener('keydown', onKey);
  back.addEventListener('click', () => o.onBack?.());
  gear.addEventListener('click', () => open());
  share.addEventListener('click', () => o.onShare?.());
  tgBtn.addEventListener('click', () => o.onTelegram?.());
  render();

  return {
    update(p) {
      o = { ...o, ...p };
      render();
    },
    openSettings: open,
    destroy() {
      setTelegramBack(null);
      document.removeEventListener('keydown', onKey);
      bar.remove();
      sheet.remove();
    },
  };
}

export const TOPBAR_CSS = `
html.tg .kto-back{display:none!important}
.kto-topbar-host{position:fixed;top:0;left:0;right:0;z-index:20;height:0}
.kto-topbar{position:absolute;top:0;left:0;right:0;z-index:20;display:flex;justify-content:space-between;align-items:center;
  padding:calc(8px + var(--sat, env(safe-area-inset-top))) calc(8px + env(safe-area-inset-right)) 0 calc(8px + env(safe-area-inset-left));pointer-events:none}
.kto-topbar button{pointer-events:auto;font:inherit;font-family:var(--font-pixel,'Press Start 2P'),monospace;font-size:10px;min-height:44px;min-width:44px;
  border:0;border-radius:0;background:#262b44;color:#ead4aa;box-shadow:0 0 0 2px #181425,0 3px 0 #181425;cursor:pointer;padding:0 12px;
  display:inline-flex;align-items:center;justify-content:center;gap:6px}
.kto-topbar button[hidden]{display:none}
.kto-topbar .kto-gear,.kto-topbar .kto-share{margin-left:auto;padding:0;width:44px;color:#c0cbdc}
.kto-topbar .kto-share:not([hidden])+.kto-gear{margin-left:12px}
.kto-topbar .kto-tg{margin-left:auto;padding:0;width:44px;background:#0099db;color:#fff}
.kto-topbar .kto-tg:not([hidden])+.kto-share{margin-left:12px}
.kto-topbar .kto-tg:not([hidden])+.kto-share[hidden]+.kto-gear{margin-left:12px}
.kto-topbar button:active{transform:translateY(2px);box-shadow:0 0 0 2px #181425}
.kto-topbar button:focus-visible{outline:2px solid #fee761;outline-offset:2px}
.kto-sheet{position:fixed;inset:0;z-index:60;background:rgba(24,20,37,.86);display:flex;align-items:flex-end;justify-content:center;
  font-family:var(--font-pixel,'Press Start 2P'),monospace;touch-action:manipulation}
.kto-sheet[hidden]{display:none}
.kto-sheet-box{width:100%;max-width:440px;max-height:88dvh;overflow:auto;background:#262b44;color:#ead4aa;
  box-shadow:0 0 0 2px #181425,0 0 0 4px #5a6988;padding:20px 16px calc(20px + var(--sab, env(safe-area-inset-bottom)));margin:0 8px}
.kto-sheet h2{font-size:13px;color:#fee761;margin:0 0 18px;font-weight:normal}
.kto-sheet h3{font-size:11px;color:#fee761;margin:0 0 12px;font-weight:normal}
.kto-set{display:flex;justify-content:space-between;align-items:center;gap:12px;font-size:10px;margin-bottom:14px}
.kto-seg{display:flex;box-shadow:0 0 0 2px #181425}
.kto-seg button{font:inherit;font-size:10px;min-width:56px;min-height:44px;border:0;border-radius:0;background:#181425;color:#5a6988;cursor:pointer}
.kto-seg button[aria-pressed="true"]{background:#feae34;color:#181425}
.kto-set.rm span{flex:1 1 0;min-width:0;line-height:1.5}
.kto-set.rm .kto-seg button{min-width:0;padding:0 8px;font-size:9px}
.kto-seg button:focus-visible,.kto-sheet-actions button:focus-visible{outline:2px solid #fee761;outline-offset:2px}
.kto-howto{margin-top:20px;border-top:2px solid #181425;padding-top:16px}
.kto-howto ul{margin:0;padding:0 0 0 14px;font-size:9px;line-height:1.9;color:#c0cbdc}
.kto-howto li{margin-bottom:8px}
.kto-learn{display:flex;width:100%;border:0;font:inherit;cursor:pointer;align-items:center;justify-content:center;min-height:48px;margin:8px 0 16px;background:#2ce8f5;color:#181425;
  font-size:10px;text-decoration:none;box-shadow:0 4px 0 #0095e9,0 0 0 2px #181425}
.kto-learn:focus-visible{outline:2px solid #fee761;outline-offset:2px}
.kto-howto b{color:#ead4aa;font-weight:normal}
.kto-sheet-actions{display:flex;gap:10px;justify-content:flex-end;align-items:flex-end;margin-top:16px;flex-wrap:wrap}
.kto-sheet-actions button{font:inherit;font-size:11px;min-height:48px;padding:0 16px;border:0;border-radius:0;cursor:pointer;
  background:#feae34;color:#181425;box-shadow:0 4px 0 #be4a2f,0 0 0 2px #181425}
.kto-sheet-actions .kto-sheet-exit{background:#181425;color:#ead4aa;box-shadow:0 0 0 2px #5a6988}
.kto-credit{margin:0 auto 0 0;align-self:center;font-size:8px;line-height:1.6;color:#8b9bb4;text-align:left}
.kto-credit a{color:#8b9bb4;text-decoration:none;display:inline-flex;align-items:center;min-height:44px;padding:0 0 0 8px}
.kto-credit a.kto-support{color:#2ce8f5;font-size:10px;padding:0;min-height:32px;text-decoration:underline;text-underline-offset:3px}
/* низкий экран (SE внутри Telegram): лист помещается без прокрутки — сжимаем отступы, не кнопки */
@media (max-height:540px){
  .kto-sheet-box{padding-top:12px;padding-bottom:calc(10px + var(--sab, env(safe-area-inset-bottom)))}
  .kto-sheet h2{margin-bottom:8px}
  .kto-set{margin-bottom:6px}
  .kto-learn{margin:2px 0 6px;min-height:44px}
  .kto-sheet-actions{margin-top:4px}
}
`;

let cssAdded = false;
export function ensureTopBarCss(): void {
  if (cssAdded || typeof document === 'undefined') return;
  cssAdded = true;
  const s = document.createElement('style');
  s.textContent = TOPBAR_CSS;
  document.head.appendChild(s);
}
