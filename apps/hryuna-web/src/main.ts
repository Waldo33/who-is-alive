import { mountLobby, savedMe } from './lobby';
import type { LobbyView } from './lobby';
import { mountMenu, pickLang } from './menu';
import type { HLang } from './menu';
import { HryNet, serverUp } from './net';
import type { NetMatch } from './scene';
import { hryInitFromUrl, mountHryuna } from './shell';

/**
 * Точка входа клиента «Хрюны»: и сайт (dunesty.benobody.app), и однофайловое превью.
 * Главное меню → «Играть» (с ботами в телефоне) или «С друзьями» (лобби и матч на сервере) →
 * «Меню» в итогах — обратно. Ссылка ?r=КОД — сразу в лобби комнаты.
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

  function play(l: HLang): void {
    close();
    game(l);
  }

  function friends(l: HLang, code?: string): void {
    close();
    room(l, code);
  }
}

/** Матч на экране: с ботами (без net) или сетевой. Вернёт «убрать». */
function game(lang: HLang, net?: NetMatch, exit?: () => void): () => void {
  let stop: (() => void) | null = null;
  let gone = false;
  void mountHryuna(el, {
    ...hryInitFromUrl(FONT, lang),
    net,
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

function room(lang: HLang, code?: string): void {
  const me = savedMe(lang);
  let lobby: LobbyView | null = null;
  let stopGame: (() => void) | null = null;
  let left = false;
  const showLobby = () => {
    lobby ??= mountLobby(el, {
      lang,
      nick: me.nick,
      clan: me.clan,
      onMe: (n, c) => net.setMe(n, c),
      onStart: () => net.start(),
      onBack: () => leave(),
    });
    return lobby;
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
        if (stopGame) return;
        history.replaceState(null, '', `${location.pathname}?r=${l.code}`);
        showLobby().update(l);
      },
      start: (m) => {
        lobby?.destroy();
        lobby = null;
        // вернулись после обрыва — матч заново из полного кадра
        stopGame?.();
        stopGame = game(lang, m, () => leave());
      },
      error: (e) => {
        if (e === 'no_room' || e === 'full' || e === 'started') leave(e);
        else lobby?.error(e);
      },
      link: (up) => lobby?.link(up),
    },
    me.nick,
    me.clan,
  );
  showLobby();
  net.join(code);
}

const r = new URLSearchParams(location.search).get('r')?.toUpperCase();
if (r && /^[A-Z]{4}$/.test(r)) room(pickLang(), r);
else menu(pickLang());
