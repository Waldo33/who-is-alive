import { mountLobby, savedMe } from './lobby';
import type { LobbyView } from './lobby';
import { mountMenu, pickLang } from './menu';
import type { HLang } from './menu';
import { HryNet, serverUp } from './net';
import type { LobbyState, ResultView } from './net';
import type { NetMatch } from './scene';
import type { SoloMode } from './progress';
import { hryInitFromUrl, mountHryuna } from './shell';
import { bootTelegram, startParam } from './tg';

/**
 * Точка входа клиента «Хрюны»: и сайт (dunesty.benobody.app), и однофайловое превью.
 * Главное меню → «Играть» (с ботами в телефоне) или «С друзьями» (лобби и матч на сервере) →
 * «Меню» в итогах — обратно. Ссылка ?r=КОД — сразу в лобби комнаты; внутри Telegram — см. tg.ts.
 */
const el = document.getElementById('app')!;
const FONT = '"Press Start 2P", monospace';
/** Есть ли сервер (на сайте до его выкладки — нет: «С друзьями» серое). */
let online: Promise<boolean> | null = null;

function menu(lang: HLang, error?: string): void {
  online ??= serverUp();
  let close = mountMenu(el, { lang, onPlay: play, error });
  void online.then((up) => {
    if (!up) return;
    close();
    close = mountMenu(el, { lang, onPlay: play, onFriends: friends, error });
  });

  function play(l: HLang, mode: SoloMode = 'std'): void {
    close();
    solo(l, mode);
  }

  function friends(l: HLang, code?: string): void {
    close();
    room(l, code);
  }
}

/** Матч с ботами; «Ещё раз» — новый матч с чистой сценой. */
function solo(lang: HLang, mode: SoloMode = 'std'): void {
  const stop = game(lang, undefined, undefined, () => {
    stop();
    solo(lang, mode);
  }, mode);
}

/** Матч на экране: с ботами (без net) или сетевой. Вернёт «убрать». */
function game(lang: HLang, net?: NetMatch, exit?: () => void, again?: () => void, mode?: SoloMode): () => void {
  let stop: (() => void) | null = null;
  let gone = false;
  void mountHryuna(el, {
    ...hryInitFromUrl(FONT, lang),
    net,
    mode,
    onAgain: again && (() => setTimeout(again, 0)),
    onExit: () => {
      // выход из обработчика Phaser: уничтожать игру — после текущего кадра
      setTimeout(() => {
        stop?.();
        (exit ?? (() => menu(lang)))();
      }, 0);
    },
  }).then((s) => {
    stop = s;
    if (gone) s();
  });
  return () => {
    gone = true;
    stop?.();
  };
}

function room(lang: HLang, code?: string, tag?: string): void {
  const me = savedMe(lang);
  let lobby: LobbyView | null = null;
  let stopGame: (() => void) | null = null;
  let left = false;
  let last: LobbyState | null = null;
  let result: ResultView | null = null;
  const showLobby = () => {
    if (!lobby) {
      lobby = mountLobby(el, {
        lang,
        nick: me.nick,
        clan: me.clan,
        onMe: (n, c) => net.setMe(n, c),
        onStart: (coop) => net.start(coop),
        onBack: () => leave(),
      });
      if (last) lobby.update(last);
      if (result) lobby.result(result);
    }
    return lobby;
  };
  /** «Ещё раз» в итогах (или вылетел, а матч идёт): обратно в лобби комнаты. */
  const toLobby = () => {
    stopGame?.();
    stopGame = null;
    net.watching = false;
    showLobby();
  };

  const leave = (error?: string) => {
    if (left) return;
    left = true;
    net.leave();
    lobby?.destroy();
    stopGame?.();
    history.replaceState(null, '', location.pathname);
    menu(lang, error);
  };
  const net = new HryNet(
    {
      lobby: (l) => {
        last = l;
        history.replaceState(null, '', `${location.pathname}?r=${l.code}`);
        if (!stopGame) showLobby().update(l);
      },
      start: (m) => {
        lobby?.destroy();
        lobby = null;
        // вернулись после обрыва — матч заново из полного кадра
        stopGame?.();
        stopGame = game(lang, m, () => leave(), toLobby);
      },
      error: (e) => {
        // не пустили в комнату — в меню с объяснением; уже в комнате (нажал «Начать», а матч идёт) — в лобби
        if (e === 'no_room' || (!last && (e === 'full' || e === 'started'))) leave(e);
        else lobby?.error(e);
      },
      link: (up) => lobby?.link(up),
      result: (r) => {
        result = r;
        lobby?.result(r);
      },
    },
    me.nick,
    me.clan,
  );
  showLobby();
  net.join(code, tag);
}

/**
 * Куда открыть: ?r=КОД (ссылка-приглашение, кнопка бота) или запуск из Telegram startapp=r_КОД — в комнату;
 * ?g=МЕТКА или startapp=g_МЕТКА — общая комната карточки «Собрать комнату»;
 * ?friends=1 (кнопка бота «С друзьями») или startapp=friends — новая комната, если сервер на месте; иначе меню.
 */
async function boot(): Promise<void> {
  const lang = pickLang();
  await bootTelegram();
  const q = new URLSearchParams(location.search);
  const sp = startParam();
  const r = (q.get('r') ?? /^r_([A-Za-z]{4})$/.exec(sp ?? '')?.[1])?.toUpperCase();
  if (r && /^[A-Z]{4}$/.test(r)) return room(lang, r);
  // карточка «Собрать комнату» из Telegram (inline): все, кто нажал, — в одну комнату
  const g = q.get('g') ?? /^g_([A-Za-z0-9]{8,16})$/.exec(sp ?? '')?.[1];
  if (g && /^[A-Za-z0-9]{8,16}$/.test(g)) return room(lang, undefined, g);
  if (q.get('friends') === '1' || sp === 'friends') {
    online ??= serverUp();
    if (await online) return room(lang);
  }
  menu(lang);
}
void boot();
