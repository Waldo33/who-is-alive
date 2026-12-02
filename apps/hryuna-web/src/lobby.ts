import { HRY_DICTS, hfmt } from '@kto/hryuna-core';
import { _draw } from './art';
import { ensureCss, esc, menuMusic } from './menu';
import type { HLang } from './menu';
import { botName } from './net';
import type { LobbyState, ResultView } from './net';
import { shareInTelegram } from './tg';

/**
 * Лобби комнаты «С друзьями» — по образцу лобби Массовки (код крупно, «Позвать», список, «Начать»):
 * своё имя и клан, кто уже пришёл, пустые места займут боты. Начинает хозяин.
 */
export interface LobbyOptions {
  lang: HLang;
  nick: string;
  clan: number;
  onMe(nick: string, clan: number): void;
  /** coop — вместе против ботов. */
  onStart(coop: boolean): void;
  onBack(): void;
}

export interface LobbyView {
  update(l: LobbyState): void;
  link(up: boolean): void;
  error(code: string): void;
  result(r: ResultView): void;
  destroy(): void;
}

const NICK_KEY = 'hry:nick';
const CLAN_KEY = 'hry:clan';

export function savedMe(lang: HLang): { nick: string; clan: number } {
  let nick = '';
  let clan = 0;
  try {
    nick = localStorage.getItem(NICK_KEY) ?? '';
    clan = Number(localStorage.getItem(CLAN_KEY)) || 0;
  } catch {
    /* приватный режим */
  }
  if (!nick) nick = (lang === 'ru' ? 'Поросёнок ' : 'Piggy ') + (100 + Math.floor(Math.random() * 900));
  return { nick, clan: Math.max(0, Math.min(3, clan)) };
}

let pigs: string[] | null = null;
const pigOf = (clan: number) => (pigs ??= [0, 1, 2, 3].map((c) => _draw.unit('fork', c, 0).toDataURL()))[clan];

export function mountLobby(el: HTMLElement, o: LobbyOptions): LobbyView {
  ensureCss();
  ensureLobbyCss();
  menuMusic();
  const m = HRY_DICTS[o.lang].menu;
  const clans = HRY_DICTS[o.lang].clans;
  let st: LobbyState | null = null;
  let nick = o.nick;
  let clan = o.clan;
  let note = '';
  let res: ResultView | null = null;
  const root = document.createElement('main');
  root.className = 'hry-home hry-lobby';
  el.appendChild(root);

  const render = () => {
    const host = st && st.you === st.host;
    root.innerHTML = `
      <div class="hry-bar left"><button type="button" class="hry-back">&lt; ${esc(m.back)}</button></div>
      <div class="hry-roomcode"><small>${esc(m.room)}</small><b>${esc(st?.code ?? '····')}</b></div>
      <button type="button" class="btn alt small" data-invite ${st ? '' : 'disabled'}>${esc(m.invite)}</button>
      <div class="hry-me">
        <label><span>${esc(m.name)}</span><input class="hry-name" maxlength="14" value="${esc(nick)}" autocomplete="off"></label>
        <div class="hry-clans" role="group">${clans
          .map(
            (c, i) =>
              `<button type="button" data-clan="${i}" aria-pressed="${i === clan}" title="${esc(c.name)}"><img src="${pigOf(i)}" alt=""><span>${esc(c.name)}</span></button>`,
          )
          .join('')}</div>
        <p class="hry-clan-desc">${esc(clans[clan].desc)}</p>
      </div>
      <ul class="hry-seats">${[0, 1, 2, 3]
        .map((i) => {
          const s = st?.seats[i];
          if (!s) return `<li class="bot"><i style="background:#3a4466"></i><span>${esc(m.botsFill)}</span></li>`;
          const tags = [i === st!.host ? m.host : '', s.online ? '' : m.offline].filter(Boolean).join(', ');
          return `<li${i === st!.you ? ' class="you"' : ''}><img src="${pigOf(s.clan)}" alt=""><span>${esc(s.nick)}</span>${tags ? `<small>${esc(tags)}</small>` : ''}</li>`;
        })
        .join('')}</ul>
      ${
        res
          ? `<div class="hry-res"><h2>${esc(m.lastMatch)}: ${esc(res.winner >= 0 ? hfmt(m.winner, { nick: res.rows[res.winner]?.nick ?? '' }) : m.draw)}</h2><ul>${res.rows
              .map(
                (r, i) =>
                  `<li${i === res!.winner ? ' class="win"' : r.alive ? '' : ' class="out"'}><img src="${pigOf(r.clan)}" alt=""><span>${esc(r.nick)}</span><small>${esc(hfmt(m.resLine, { k: r.killed, h: r.harv }))}</small></li>`,
              )
              .join('')}</ul></div>`
          : ''
      }
      ${
        host
          ? `<div class="hry-modes"><button type="button" class="btn" data-start="ffa">${esc(m.ffa)}</button><button type="button" class="btn" data-start="coop">${esc(m.coop)}</button></div>`
          : `<p class="tag">${esc(st ? m.waitHost : m.link)}</p>`
      }
      ${note ? `<p class="hry-err" role="status">${esc(note)}</p>` : ''}`;
    root.querySelector('.hry-back')!.addEventListener('click', o.onBack);
    root.querySelectorAll<HTMLButtonElement>('[data-start]').forEach((b) => b.addEventListener('click', () => o.onStart(b.dataset.start === 'coop')));
    root.querySelector('[data-invite]')?.addEventListener('click', () => void invite());
    const inp = root.querySelector<HTMLInputElement>('.hry-name')!;
    inp.addEventListener('change', () => {
      nick = inp.value.trim().slice(0, 14) || nick;
      save();
    });
    root.querySelectorAll<HTMLButtonElement>('[data-clan]').forEach((b) =>
      b.addEventListener('click', () => {
        clan = Number(b.dataset.clan);
        save();
        render();
      }),
    );
  };

  const save = () => {
    try {
      localStorage.setItem(NICK_KEY, nick);
      localStorage.setItem(CLAN_KEY, String(clan));
    } catch {
      /* приватный режим */
    }
    o.onMe(nick, clan);
  };

  // ссылка на комнату: из свежего нажатия (системное «Поделиться» на iPhone иначе не откроется)
  const invite = async () => {
    if (!st) return;
    // внутри Telegram — окно выбора чата со ссылкой на бота (он ответит кнопкой «Войти в комнату»)
    if (shareInTelegram(st.code, botName(), m.inviteText)) return;
    const url = `${location.origin}/?r=${st.code}`;
    try {
      if (navigator.share) return await navigator.share({ title: HRY_DICTS[o.lang].title, url });
    } catch {
      /* отменили — пусть копирует */
    }
    try {
      await navigator.clipboard.writeText(url);
      note = m.copied;
    } catch {
      note = url;
    }
    render();
  };

  render();
  return {
    update(l) {
      st = l;
      note = '';
      // своё имя и клан с сервера (после чистки имени) — в поля
      const me = l.seats[l.you];
      if (me) {
        nick = me.nick;
        clan = me.clan;
      }
      render();
    },
    link(up) {
      note = up ? '' : m.link;
      render();
    },
    result(r) {
      res = r;
      render();
    },
    error(code) {
      note = m.errors[code as keyof typeof m.errors] ?? m.errors.bad_msg;
      render();
    },
    destroy() {
      root.remove();
    },
  };
}

const CSS = `
.hry-lobby{justify-content:flex-start;gap:14px;padding-top:calc(64px + max(env(safe-area-inset-top),var(--tg-top,0px)));overflow-y:auto}
.hry-bar.left{justify-content:flex-start}
.hry-back{font:inherit;font-size:10px;min-height:44px;padding:0 12px;border:0;border-radius:0;background:#262b44;color:#ead4aa;box-shadow:0 0 0 2px #181425,0 3px 0 #181425;cursor:pointer}
.hry-roomcode{display:flex;flex-direction:column;gap:6px;align-items:center}
.hry-roomcode small{font-size:9px;color:#8b9bb4}
.hry-roomcode b{font-size:26px;font-weight:normal;color:#fee761;letter-spacing:2px;text-shadow:3px 3px 0 #be4a2f}
.hry-me{width:min(320px,92vw);background:#262b44;padding:12px;box-shadow:0 0 0 2px #181425;display:flex;flex-direction:column;gap:10px;text-align:left}
.hry-me label{display:flex;align-items:center;gap:10px;font-size:10px}
.hry-name{flex:1;min-width:0;font:inherit;font-size:16px;background:#181425;color:#fee761;border:2px solid #3a4466;border-radius:0;padding:8px}
.hry-clans{display:grid;grid-template-columns:repeat(4,1fr);gap:6px}
.hry-clans button{font:inherit;font-size:7px;line-height:1.4;color:#c0cbdc;background:#181425;border:0;border-radius:0;padding:6px 2px;min-height:56px;display:flex;flex-direction:column;align-items:center;gap:4px;cursor:pointer}
.hry-clans button[aria-pressed="true"]{box-shadow:inset 0 0 0 2px #feae34;color:#fee761}
.hry-clans img,.hry-seats img{image-rendering:pixelated;width:32px;height:auto}
.hry-clan-desc{font-size:8px!important;color:#8b9bb4!important;margin:0}
.hry-seats{list-style:none;margin:0;padding:12px;width:min(320px,92vw);background:#262b44;box-shadow:0 0 0 2px #181425;display:flex;flex-direction:column;gap:6px;text-align:left}
.hry-seats li{display:flex;align-items:center;gap:10px;min-height:32px;font-size:10px}
.hry-seats li.you span{color:#fee761}
.hry-seats li.bot{color:#5a6988;font-size:8px}
.hry-seats li i{width:32px;height:8px;display:block}
.hry-seats small{margin-left:auto;font-size:8px;color:#8b9bb4}
.hry-res{width:min(320px,92vw);background:#262b44;padding:12px;box-shadow:0 0 0 2px #181425,0 0 0 4px #68386c;text-align:left}
.hry-res h2{font-size:9px;font-weight:normal;color:#fee761;margin:0 0 8px;line-height:1.6}
.hry-res ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px}
.hry-res li{display:flex;align-items:center;gap:8px;font-size:9px}
.hry-res li.win span{color:#fee761}
.hry-res li.out{opacity:.55}
.hry-res img{image-rendering:pixelated;width:24px}
.hry-res small{margin-left:auto;font-size:7px;color:#8b9bb4}
.hry-lobby .btn{width:min(280px,82vw)}
.hry-lobby .hry-modes{width:min(280px,82vw)}
.hry-lobby .hry-modes .btn{width:auto;min-width:0}
@media (max-height:620px){.hry-lobby{gap:8px;padding-top:calc(56px + max(env(safe-area-inset-top),var(--tg-top,0px)))}.hry-roomcode b{font-size:20px}.hry-clans button{min-height:48px}.hry-seats{padding:8px;gap:2px}.hry-seats li{min-height:26px}.hry-lobby .hry-modes .btn{min-height:40px;padding:6px 4px}}
`;
let lobbyCss = false;
function ensureLobbyCss(): void {
  if (lobbyCss) return;
  lobbyCss = true;
  const s = document.createElement('style');
  s.textContent = CSS;
  document.head.appendChild(s);
}
