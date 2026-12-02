import { HRY_DICTS, hfmt } from '@kto/hryuna-core';
import type { UnitKind } from '@kto/hryuna-core';
import { _draw, UNIT_FRAMES } from './art';
import { HRY_MENU_MUSIC } from './music';
import { CLAN_WEEK_BONUS, LADDER_N, dailyState, levelOf, loadProgress, weekClan } from './progress';
import type { SoloMode } from './progress';
import { getAudio } from './sound/audio';

/**
 * Главное меню «Хрюны» — как главная Массовки (apps/web/src/app/HomeClient.tsx, ui/topbar.ts): та же
 * вёрстка и стиль (полосатый фон, жёлтый заголовок с тенью, оранжевая кнопка, шестерёнка с листом
 * настроек), но своя копия без React и без кода Массовки — Хрюну можно вынести целиком.
 */
export type HLang = 'ru' | 'en';
const LANG_KEY = 'hry:lang';

export function pickLang(): HLang {
  const q = new URLSearchParams(location.search).get('lang');
  if (q === 'ru' || q === 'en') return q;
  try {
    const s = localStorage.getItem(LANG_KEY);
    if (s === 'ru' || s === 'en') return s;
  } catch {
    /* приватный режим */
  }
  return /^(ru|uk|be|kk)/i.test(navigator.language) ? 'ru' : 'en';
}

export interface MenuOptions {
  lang: HLang;
  /** «Играть» с ботами: обычный матч, быстрый бой или испытание. */
  onPlay: (lang: HLang, mode?: SoloMode) => void;
  /** «С друзьями»: новая комната (code нет) или вход по коду. Нет — кнопка серая «скоро». */
  onFriends?: (lang: HLang, code?: string) => void;
  /** Ошибка с прошлого раза (нет комнаты, все места заняты) — показать под кнопками. */
  error?: string;
}

/** Пиксельная шестерёнка 12×12 — та же, что у Массовки. */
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
export const GEAR = `<svg viewBox="0 0 12 12" width="24" height="24" aria-hidden="true" shape-rendering="crispEdges" fill="currentColor">${GEAR_ROWS.flatMap(
  (r, y) => [...r].map((c, x) => (c === '#' ? `<rect x="${x}" y="${y}" width="1" height="1"/>` : '')),
).join('')}</svg>`;

/** Ряд на главной: поросята всех кланов и волк в конце (свой — первый, в «Играть» он и пойдёт). */
const CROWD: [UnitKind, number][] = [
  ['fork', 0],
  ['harv', 1],
  ['sling', 2],
  ['fork', 3],
  ['boar', 0],
  ['cycle', 1],
  ['wolf', -1],
];

let frames: string[][] | null = null;
export function crowdFrames(): string[][] {
  frames ??= CROWD.map(([k, o]) => UNIT_FRAMES.map((f) => _draw.unit(k, o, f).toDataURL()));
  return frames;
}

export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** Показать меню в el; вернёт «убрать». */
/** Музыка меню и лобби (заиграет с первым касанием — так требует iOS). */
export function menuMusic(): void {
  const a = getAudio();
  a.setSong(HRY_MENU_MUSIC);
  a.setIntensity(0);
  a.music(true);
}

export function mountMenu(el: HTMLElement, opts: MenuOptions): () => void {
  ensureCss();
  menuMusic();
  let lang = opts.lang;
  const root = document.createElement('main');
  root.className = 'hry-home';
  const sheet = document.createElement('div');
  sheet.className = 'hry-sheet';
  sheet.hidden = true;
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-modal', 'true');
  el.append(root, sheet);
  const imgs: HTMLImageElement[] = [];
  let codeOpen = false;

  const render = () => {
    const d = HRY_DICTS[lang];
    const m = d.menu;
    document.documentElement.lang = lang;
    document.title = d.title;
    root.innerHTML = `
      <div class="hry-bar"><button type="button" class="hry-gear" aria-label="${esc(m.settings)}">${GEAR}</button></div>
      <div class="hry-crowd" aria-hidden="true"></div>
      <h1>${esc(d.title)}</h1>
      <p class="tag">${esc(m.tagline)}</p>
      ${progressHtml(lang)}
      <div class="hry-actions">
        <button type="button" class="btn" data-play>${esc(m.play)}</button>
        <div class="hry-modes">
          <button type="button" class="btn alt small" data-mode="quick">${esc(m.quick)}</button>
          <button type="button" class="btn alt small" data-mode="ladder">${esc(ladderLabel(lang))}</button>
        </div>
        ${
          opts.onFriends
            ? `<button type="button" class="btn alt" data-friends>${esc(m.friends)}</button>`
            : `<button type="button" class="btn alt" disabled>${esc(m.friends)} <small>${esc(m.soon)}</small></button>`
        }
      </div>
      ${
        opts.onFriends
          ? codeOpen
            ? `<form class="hry-code"><input class="hry-code-in" maxlength="4" autocapitalize="characters" autocomplete="off" inputmode="text" placeholder="ABCD" aria-label="${esc(m.room)}"><button class="btn small" disabled>${esc(m.join)}</button></form>`
            : `<button type="button" class="link" data-code>${esc(m.haveCode)}</button>`
          : ''
      }
      <button type="button" class="link" data-howto>${esc(m.howTo)}</button>
      ${opts.error ? `<p class="hry-err" role="alert">${esc(m.errors[opts.error as keyof typeof m.errors] ?? m.errors.bad_msg)}</p>` : ''}`;
    const crowd = root.querySelector('.hry-crowd')!;
    imgs.length = 0;
    crowdFrames().forEach((fr, i) => {
      const img = new Image();
      img.src = fr[0];
      img.dataset.i = String(i);
      img.onload = () => {
        img.style.width = `${img.naturalWidth * 2}px`;
        img.style.height = `${img.naturalHeight * 2}px`;
      };
      crowd.appendChild(img);
      imgs.push(img);
    });
    root.querySelector('[data-play]')!.addEventListener('click', () => opts.onPlay(lang));
    root.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => b.addEventListener('click', () => opts.onPlay(lang, b.dataset.mode as SoloMode)));
    root.querySelector('[data-friends]')?.addEventListener('click', () => opts.onFriends?.(lang));
    root.querySelector('[data-code]')?.addEventListener('click', () => {
      codeOpen = true;
      render();
      root.querySelector<HTMLInputElement>('.hry-code-in')?.focus();
    });
    const form = root.querySelector<HTMLFormElement>('.hry-code');
    if (form) {
      const inp = form.querySelector('input')!;
      const btn = form.querySelector('button')!;
      inp.addEventListener('input', () => {
        inp.value = inp.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
        btn.disabled = inp.value.length !== 4;
      });
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        if (inp.value.length === 4) opts.onFriends?.(lang, inp.value);
      });
    }
    root.querySelector('.hry-gear')!.addEventListener('click', () => openSheet(false));
    root.querySelector('[data-howto]')!.addEventListener('click', () => openSheet(true));
  };

  const renderSheet = (rules: boolean) => {
    const m = HRY_DICTS[lang].menu;
    const a = getAudio();
    const seg = (name: string, label: string, on: boolean) =>
      `<div class="hry-set"><span>${esc(label)}</span><div class="hry-seg" role="group" aria-label="${esc(label)}">
        <button type="button" data-${name}="on" aria-pressed="${on}">${esc(m.on)}</button>
        <button type="button" data-${name}="off" aria-pressed="${!on}">${esc(m.off)}</button>
      </div></div>`;
    sheet.setAttribute('aria-label', m.settings);
    sheet.innerHTML = `<div class="hry-sheet-box">
      <h2>${esc(rules ? m.howTo : m.settings)}</h2>
      ${rules ? `<ul class="hry-rules">${m.rules.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}
      <div class="hry-set"${rules ? ' hidden' : ''}><span>${esc(m.language)}</span><div class="hry-seg" role="group" aria-label="${esc(m.language)}">
        ${(['ru', 'en'] as const).map((l) => `<button type="button" data-lang="${l}" aria-pressed="${l === lang}">${l.toUpperCase()}</button>`).join('')}
      </div></div>
      ${rules ? '' : seg('music', m.music, a.musicOn) + seg('sfx', m.sfx, a.enabled)}
      ${rules ? '' : `<button type="button" class="hry-learn" data-rules>${esc(m.howTo)}</button>`}
      <div class="hry-sheet-actions">
        <p class="hry-credit">@waldente</p>
        <button type="button" class="hry-close">${esc(m.close)}</button>
      </div>
    </div>`;
    sheet.querySelectorAll<HTMLButtonElement>('[data-lang]').forEach((b) =>
      b.addEventListener('click', () => {
        lang = b.dataset.lang as HLang;
        try {
          localStorage.setItem(LANG_KEY, lang);
        } catch {
          /* приватный режим */
        }
        render();
        renderSheet(rules);
      }),
    );
    sheet.querySelectorAll<HTMLButtonElement>('[data-music]').forEach((b) =>
      b.addEventListener('click', () => {
        a.setMusicEnabled(b.dataset.music === 'on');
        renderSheet(rules);
      }),
    );
    sheet.querySelectorAll<HTMLButtonElement>('[data-sfx]').forEach((b) =>
      b.addEventListener('click', () => {
        const on = b.dataset.sfx === 'on';
        a.setSfxEnabled(on);
        if (on) a.play('click');
        renderSheet(rules);
      }),
    );
    sheet.querySelector('[data-rules]')?.addEventListener('click', () => renderSheet(true));
    sheet.querySelector('.hry-close')!.addEventListener('click', closeSheet);
  };

  let openedAt = 0;
  const openSheet = (rules: boolean) => {
    openedAt = performance.now();
    sheet.hidden = false;
    renderSheet(rules);
    sheet.querySelector<HTMLButtonElement>('.hry-close')?.focus();
  };
  const closeSheet = () => {
    sheet.hidden = true;
    sheet.innerHTML = '';
  };
  sheet.addEventListener('click', (e) => {
    if (e.target === sheet && performance.now() - openedAt > 400) closeSheet();
  });
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !sheet.hidden) closeSheet();
  };
  document.addEventListener('keydown', onKey);

  // поросята переминаются: кадры ходьбы по очереди, у каждого свой сдвиг
  let tick = 0;
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const timer = reduce
    ? null
    : window.setInterval(() => {
        tick++;
        const fr = crowdFrames();
        for (const img of imgs) {
          const i = Number(img.dataset.i);
          img.src = fr[i][(tick + i) % fr[i].length];
        }
      }, 220);

  render();
  return () => {
    if (timer !== null) window.clearInterval(timer);
    document.removeEventListener('keydown', onKey);
    root.remove();
    sheet.remove();
  };
}

function ladderLabel(lang: HLang): string {
  const m = HRY_DICTS[lang].menu;
  const n = loadProgress().ladder;
  return n >= LADDER_N ? m.ladderDone : hfmt(m.ladder, { n: n + 1 });
}

/** Слава (уровень и полоса до следующего) и задание дня — под заголовком меню. */
function progressHtml(lang: HLang): string {
  const d = HRY_DICTS[lang];
  const p = loadProgress();
  const lv = levelOf(p.glory);
  const w = lv.to > lv.from ? Math.round(((p.glory - lv.from) / (lv.to - lv.from)) * 100) : 100;
  const t = dailyState(p);
  const task = hfmt(d.dailies[t.id], { n: t.n });
  return `<div class="hry-prog">
    <div class="hry-lv"><span>${esc(hfmt(d.menu.level, { n: lv.n, t: d.titles[lv.n - 1] }))}</span><b><i style="width:${w}%"></i></b></div>
    <p class="hry-daily${t.done ? ' done' : ''}">${esc(d.menu.daily)}: ${esc(task)} · ${t.done ? esc(d.menu.dailyDone) : `${t.p}/${t.n}`}</p>
    <p class="hry-daily">${esc(hfmt(d.menu.clanWeek, { clan: d.clans[weekClan(p.day)].name, n: CLAN_WEEK_BONUS }))}</p>
  </div>`;
}

/** Стили главной Массовки (globals.css › .home, .btn, .link; topbar.ts › лист настроек) — своя копия. */
const CSS = `
.hry-home{--sat:max(env(safe-area-inset-top),var(--tg-top,0px));--sab:max(env(safe-area-inset-bottom),var(--tg-bottom,0px));position:fixed;inset:0;overflow:hidden;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:22px;
  padding:calc(24px + var(--sat)) 20px calc(24px + var(--sab));text-align:center;color:#ead4aa;font-family:'Press Start 2P',monospace;
  background:#181425 repeating-linear-gradient(0deg,#181425 0 6px,#3e2731 6px 7px);-webkit-user-select:none;user-select:none;-webkit-tap-highlight-color:transparent}
.hry-home h1{font-size:clamp(22px,7vw,40px);line-height:1.35;margin:0;color:#fee761;max-width:12ch;font-weight:normal;text-shadow:3px 3px 0 #be4a2f,6px 6px 0 #181425}
.hry-home p{margin:0;font-size:10px;line-height:1.9;color:#c0cbdc;max-width:36ch}
.hry-home .tag{color:#f6757a}
.hry-bar{position:absolute;top:0;left:0;right:0;display:flex;justify-content:flex-end;padding:calc(8px + var(--sat)) calc(8px + env(safe-area-inset-right)) 0 8px}
.hry-gear{font:inherit;width:44px;height:44px;border:0;border-radius:0;background:#262b44;color:#c0cbdc;box-shadow:0 0 0 2px #181425,0 3px 0 #181425;cursor:pointer;
  display:inline-flex;align-items:center;justify-content:center;padding:0}
.hry-gear:active{transform:translateY(2px);box-shadow:0 0 0 2px #181425}
.hry-crowd{display:flex;align-items:flex-end;gap:4px;min-height:48px}
.hry-crowd img{display:block;image-rendering:pixelated}
.hry-actions{display:flex;flex-direction:column;align-items:stretch;gap:14px;width:min(280px,82vw)}
.hry-home .btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:56px;padding:16px 22px;font:inherit;font-size:12px;color:#181425;
  background:#feae34;border:0;border-radius:0;cursor:pointer;box-shadow:0 4px 0 #be4a2f,0 0 0 2px #181425}
.hry-home .btn:active{transform:translateY(3px);box-shadow:0 1px 0 #be4a2f,0 0 0 2px #181425}
.hry-home .btn.alt{background:#262b44;color:#ead4aa;box-shadow:inset 0 0 0 2px #feae34,0 4px 0 #181425}
.hry-home .btn:disabled{background:#262b44;color:#5a6988;box-shadow:0 0 0 2px #181425;cursor:default;transform:none}
.hry-home .btn small{font-size:8px;color:#8b9bb4}
.hry-home .btn:focus-visible,.hry-home .link:focus-visible,.hry-gear:focus-visible{outline:2px solid #fee761;outline-offset:3px}
.hry-home .link{font:inherit;font-size:10px;color:#ead4aa;background:none;border:0;padding:12px;text-decoration:underline;text-underline-offset:4px;cursor:pointer;min-height:44px}
@media (max-height:620px){.hry-home{gap:14px}.hry-actions{gap:8px}.hry-home .btn{min-height:46px;padding-top:12px;padding-bottom:12px}}
@media (prefers-reduced-motion:reduce){.hry-home .btn:active{transform:none}}
.hry-sheet{position:fixed;inset:0;z-index:60;background:rgba(24,20,37,.86);display:flex;align-items:flex-end;justify-content:center;font-family:'Press Start 2P',monospace;touch-action:manipulation}
.hry-sheet[hidden]{display:none}
.hry-sheet-box{width:100%;max-width:440px;max-height:88dvh;overflow:auto;background:#262b44;color:#ead4aa;
  box-shadow:0 0 0 2px #181425,0 0 0 4px #5a6988;padding:20px 16px calc(20px + max(env(safe-area-inset-bottom),var(--tg-bottom,0px)));margin:0 8px}
.hry-sheet h2{font-size:13px;color:#fee761;margin:0 0 18px;font-weight:normal}
.hry-sheet h3{font-size:11px;color:#fee761;margin:0 0 12px;font-weight:normal}
.hry-set{display:flex;justify-content:space-between;align-items:center;gap:12px;font-size:10px;margin-bottom:14px}
.hry-seg{display:flex;box-shadow:0 0 0 2px #181425}
.hry-seg button{font:inherit;font-size:10px;min-width:56px;min-height:44px;border:0;border-radius:0;background:#181425;color:#5a6988;cursor:pointer}
.hry-seg button[aria-pressed="true"]{background:#feae34;color:#181425}
.hry-set[hidden]{display:none}
.hry-rules{margin:0;padding:0 0 0 14px;font-size:9px;line-height:1.9;color:#c0cbdc}
.hry-rules li{margin-bottom:8px}
.hry-learn{display:flex;width:100%;border:0;font:inherit;cursor:pointer;align-items:center;justify-content:center;min-height:48px;margin:8px 0 16px;background:#2ce8f5;color:#181425;
  font-size:10px;box-shadow:0 4px 0 #0095e9,0 0 0 2px #181425}
.hry-sheet-actions{display:flex;gap:10px;justify-content:flex-end;align-items:center;margin-top:16px}
.hry-sheet-actions button{font:inherit;font-size:11px;min-height:48px;padding:0 16px;border:0;border-radius:0;cursor:pointer;background:#feae34;color:#181425;box-shadow:0 4px 0 #be4a2f,0 0 0 2px #181425}
.hry-seg button:focus-visible,.hry-sheet-actions button:focus-visible,.hry-learn:focus-visible{outline:2px solid #fee761;outline-offset:2px}
.hry-code{display:flex;gap:8px;align-items:stretch}
.hry-code-in{font:inherit;font-size:18px;width:7ch;text-align:center;letter-spacing:4px;text-transform:uppercase;background:#262b44;color:#fee761;border:2px solid #3a4466;border-radius:0;padding:10px}
.hry-home .btn.small{min-height:48px;padding:12px 16px;font-size:11px}
.hry-err{color:#f6757a!important}
.hry-modes{display:flex;gap:10px}
.hry-home .hry-modes .btn{flex:1;min-height:44px;padding:10px 6px;font-size:9px;line-height:1.5}
.hry-prog{display:flex;flex-direction:column;align-items:center;gap:8px;width:min(280px,82vw)}
.hry-lv{display:flex;align-items:center;gap:10px;width:100%;font-size:9px;color:#fee761}
.hry-lv span{white-space:nowrap}
.hry-lv b{flex:1;height:8px;background:#262b44;box-shadow:0 0 0 2px #181425;display:block}
.hry-lv i{display:block;height:100%;background:#feae34}
.hry-home .hry-daily{font-size:8px;line-height:1.7;color:#8b9bb4}
.hry-home .hry-daily.done{color:#63c74d}
.hry-credit{margin:0 auto 0 0;font-size:8px;color:#8b9bb4}
@media (max-height:540px){.hry-sheet-box{padding-top:12px}.hry-sheet h2{margin-bottom:8px}.hry-set{margin-bottom:6px}.hry-learn{margin:2px 0 6px;min-height:44px}.hry-sheet-actions{margin-top:4px}}
`;

let cssAdded = false;
export function ensureCss(): void {
  if (cssAdded) return;
  cssAdded = true;
  const s = document.createElement('style');
  s.textContent = CSS;
  document.head.appendChild(s);
}
