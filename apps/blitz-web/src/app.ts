import { Practice, objective } from './coach';
import type { Brief, Puzzle } from '@kto/blitz-core';
import { PAL, PLAYER_COLORS } from '@kto/assets';
import { RANKS, REACTIONS, THEMES, rankProgress } from '@kto/blitz-core';
import type { ClientMsgT, MatchPlayerView, MyResult, PmView, Profile, PuzzleView, RoomSettings, RoundKind, SeatView, ServerMsg, Theme } from '@kto/blitz-core';
import { BOLT, BOLT_PAL, CLOCK, CLOCK_PAL, FLAME, FLAME_PAL, PENCIL, PENCIL_PAL, SQ, TICKET, TICKET_PAL, bigPiece, boardSprite, drawMask, pieceSprite, rankIcon } from './art';
import { BOARD_THEMES, boardTheme, setBoardTheme } from './boards';
import { editNick } from './nick';
import { CONFETTI, fx } from './fx';
import type { Side } from './art';
import { audio } from './audio';
import { BOARD_PX, BoardView } from './board';
import { measure, para, text, wrap } from './font';
import { W, canvas } from './gfx';
import type { Gfx } from './gfx';
import { DICTS } from './locale';
import type { Dict, Lang } from './locale';
import { apiUrl } from './net';
import type { Net } from './net';
import { cardJpeg, drawResultCard } from './card';
import { BH, BW } from './pieces';
import type { PieceType } from './pieces';
import { STICKER, drawBadge, drawSticker, drawStickerTile } from './stickers';
import { backButton, canShareCard, inTelegram, guardClose, haptic, onResume, openLink, setStatus, share, shareCard, sourceTag, startParam } from './tg';
import { UI } from './ui';
import { closeReplay, openReplay } from './replay-view';
import type { Membership } from './giveaway-view';
import { drawGiveaway } from './giveaway-view';

/** Галочка и прочерк заданий 6×5. */
const CHECK_MARK = ['.....o', '....o#', 'o..o#o', '#oo#o.', '.##o..'];
const DASH_MARK = ['......', '......', 'oooooo', '######', 'oooooo'];

/** Доска — почти во всю ширину экрана (рамка 6 пикселей по краям). */
/** Бот на проде — для ссылки «Открыть в Telegram», когда игра открыта вне Telegram и профиля ещё нет. */
const BOT_FALLBACK = 'blitzclubchess_bot';
const PM_CHANNEL = 'https://t.me/benobody_app';
/** После розыгрыша строку в меню прячем (26.12 по Москве). */
const PM_HIDE = Date.parse('2026-12-26T00:00:00+03:00');
/** Задания дня про тему задач: кнопка в карточке сразу садит за стол с этой темой. */
const TASK_THEME: Record<string, Theme> = { fork2: 'fork', pin2: 'pin', mate2x3: 'mate' };
const BX = (W - BOARD_PX) / 2;

/**
 * Экраны «Блиц-клуба» и их состояние: меню, стол друзей, партия, итог, Задачник дня и вызов, стикеры,
 * статусы. Каждый кадр экран рисуется заново (canvas 360×H), кнопки объявляются заново (ui.ts).
 * Всё решает сервер: телефон только показывает и шлёт ходы.
 */
type Screen = 'practice' | 'boot' | 'outside' | 'menu' | 'lobby' | 'match' | 'result' | 'run' | 'runDone' | 'stickers' | 'badges' | 'board' | 'settings';

interface Banner {
  title: string;
  sub?: string;
  color: string;
  /** под доской, а не поверх неё (показываем решение соперника) */
  low?: boolean;
  at: number;
  until: number;
}

interface MatchState {
  brief?: Brief;
  theme?: Theme;
  independent: number;
  firstMate: boolean;
  assisted: boolean;
  slot: number;
  players: MatchPlayerView[];
  target: number;
  roundMs: number;
  newbie: boolean;
  scores: number[];
  n: number;
  kind: RoundKind;
  who: number[];
  /** Когда откроется доска у меня (локальное время). */
  openAt: number;
  view: PuzzleView | null;
  until: number;
  out: boolean;
  over: boolean;
  wrongAt: Map<number, number>;
  reacts: { slot: number; r: number; at: number }[];
  /** Побед подряд в этом матче (для «Серия ×N»). */
  combo?: number;
  /** Пауза между раундами (мс) — для отсчёта «дальше через»; 0 — сервер старый, не знаем. */
  pauseMs: number;
  /** Последняя секунда отсчёта, на которой уже щёлкнули (звук и вибрация — по разу). */
  tick: string;
}

interface RunState {
  kind: 'daily' | 'challenge';
  i: number;
  of: number;
  view: PuzzleView;
  /** Время до этой задачи (со штрафами), мс, и когда она открылась. */
  base: number;
  shownAt: number;
  ghost?: number[];
  penalties: number;
}

const fmtS = (ms: number) => (ms / 1000).toFixed(1);
const PIECES: PieceType[] = ['p', 'p', 'n', 'b', 'r', 'q', 'k'];

export class App {
  screen: Screen = 'boot';
  lang: Lang;
  t: Dict;
  me: Profile | null = null;
  bot: string | undefined;
  /** Имя стикерпака в Telegram (есть после первой выдачи). */
  pack: string | undefined;
  private packRefresh = false;
  emoji: Record<string, string> = {};
  lobby: { code: string; you: number; host: number; seats: SeatView[]; settings: RoomSettings } | null = null;
  match: MatchState | null = null;
  run: RunState | null = null;
  result: { winner: number; rows: { nick: string; ai: boolean; score: number; wins: number; fastest: number }[]; mine: MyResult | null; at: number } | null = null;
  runDone: Extract<ServerMsg, { t: 'runDone' }> | null = null;
  /** Таблица Задачника дня и открытая вкладка. */
  dayBoard: Extract<ServerMsg, { t: 'board' }> | null = null;
  boardTab: 'all' | 'friends' = 'all';
  /** Ждём таблицу, чтобы открыть её (нажали в меню). */
  private boardWanted = false;
  banner: Banner | null = null;
  toast: { text: string; until: number } | null = null;
  /** «Видео партии» последней партии: монтирует сервер, кнопка — на итогах. */
  replay: { state: 'none' | 'making' | 'ready' | 'failed'; id?: string } | null = null;
  /** Шторка-клетки при смене экрана: когда началась. */
  private wipeAt = 0;
  /** Когда и кто сел за стол в лобби (въезд строки). */
  private seatAt = new Map<string, number>();
  /** Карточки игроков в матче: когда подпрыгнула (взял раунд). */
  private bumpAt = new Map<number, number>();
  /** Рейтинг в меню набегает от прошлого показа. */
  private shownRating: { from: number; to: number; at: number } | null = null;
  /** Открытая карточка «как выполнить» задания дня (id задания). */
  taskCard: string | null = null;
  private membership: Membership = null;
  private membershipRequest = 0;
  /** Открыта карточка «Новогоднего розыгрыша». */
  private giveaway: 'main' | 'bonuses' | null = null;
  online = false;
  board = new BoardView();
  ui = new UI();
  private fenBefore = '';
  private started = false;
  private solutionTimers: ReturnType<typeof setTimeout>[] = [];
  private stickerCache = new Map<string, HTMLCanvasElement>();
  private badgeCache = new Map<string, HTMLCanvasElement>();
  private lastTick = 0;

  constructor(
    readonly gx: Gfx,
    readonly net: Net,
    lang: Lang,
  ) {
    onResume(() => {
      if (this.giveaway === 'main') void this.checkMembership();
    });
    this.lang = lang;
    this.t = DICTS[lang];
    this.board.onMove = (uci) => this.myMove(uci);
    this.board.onFind = (sq) => {
      audio().play('tap');
      this.net.send({ t: 'move', uci: sq });
    };
    this.board.onSelect = () => audio().play('tap');
    this.board.onChip = () => {
      this.send({ t: 'chip' });
      audio().play('chip');
      haptic('light');
    };
    this.board.onShatter = () => {
      audio().play('shatter');
      haptic('heavy');
      fx.shake(performance.now(), 2, 140);
    };
    net.onMsg = (m) => this.onMsg(m);
    net.onState = (on) => {
      this.online = on;
      // переподключились посреди забега: сервер сам присылает текущую задачу. Не прислал за 4 с —
      // забег потерян (старый сервер), не висим на мёртвой доске: в меню, кнопка вернёт забег, если он жив
      if (!on || this.screen !== 'run') return;
      const at = performance.now();
      setTimeout(() => {
        if (this.screen !== 'run' || this.runMsgAt >= at) return;
        this.run = null;
        this.go('menu');
        this.say(this.t.runLost, 3500);
      }, 4000);
    };
  }

  send(m: ClientMsgT): void {
    if (!this.skipped && this.screen === 'menu' && this.me?.newbie && !this.me.warmed &&
        (m.t === 'play' || m.t === 'daily' || (m.t === 'challenge' && !m.code))) {
      return this.startPractice(m);
    }
    this.net.send(m);
  }

  go(s: Screen): void {
    if (s !== 'menu') this.giveaway = null;
    if (s !== this.screen && this.screen !== 'boot') {
      this.wipeAt = performance.now();
      audio().play('whoosh');
    }
    this.screen = s;
    if (s === 'stickers' && this.packRefresh) {
      this.pack = undefined;
      this.send({ t: 'stickers' });
    }
    guardClose(s === 'match' || s === 'run');
    if (s === 'menu') this.setGiveaway(this.giveaway);
    else backButton(s === 'boot' || s === 'outside' ? null : () => this.back());
    audio().music(s === 'match' || s === 'run' ? 'match' : s === 'boot' || s === 'outside' ? null : 'menu');
  }

  back(): void {
    if (this.giveaway) {
      this.setGiveaway(this.giveaway === 'bonuses' ? 'main' : null);
      return;
    }
    closeReplay();
    this.replay = null;
    // уйти со стола; сервер в ответ пришлёт свежий профиль (рейтинг, стикеры, план)
    if (['match', 'lobby', 'run', 'result', 'runDone'].includes(this.screen)) this.send({ t: 'leave' });
    this.practice = null;
    this.pendingEnd = null;
    this.preparing = null;
    this.match = null;
    this.run = null;
    this.clearSolution();
    this.go('menu');
  }

  /** Последнее сообщение забега от сервера (проверка после переподключения). */
  private runMsgAt = 0;

  private say(textS: string, ms = 2500): void {
    this.toast = { text: textS, until: performance.now() + ms };
  }

  // ——— сервер ———

  onMsg(m: ServerMsg): void {
    const now = performance.now();
    switch (m.t) {
      case 'me': {
        this.me = m.p;
        this.bot = m.bot;
        this.pack = m.pack;
        this.packRefresh = m.packRefresh ?? false;
        if (m.emoji) this.emoji = m.emoji;
        if (this.screen === 'boot') {
          this.go('menu');
          if (!this.started) {
            this.started = true;
            this.launch();
          }
        }
        return;
      }
      case 'lobby': {
        // кто-то новый сел за стол — строка въезжает со стуком
        const old = new Set((this.lobby?.seats ?? []).map((s) => s.nick + s.ai));
        let joined = false;
        m.seats.forEach((s) => {
          const id = s.nick + s.ai;
          if (!old.has(id) && !this.seatAt.has(id)) {
            this.seatAt.set(id, now);
            if (this.lobby) joined = true;
          }
        });
        if (joined) {
          audio().play('join');
          haptic('light');
        }
        this.lobby = { code: m.code, you: m.you, host: m.host, seats: m.seats, settings: m.settings };
        if (this.screen !== 'lobby') this.go('lobby');
        return;
      }
      case 'practice':
        if (this.screen === 'practice') this.exercise(m.puzzle, now);
        return;
      case 'prepare':
        this.runMsgAt = now;
        this.clearSolution();
        this.board.mode = 'off';
        this.preparing = m.brief;
        this.go('run');
        return;
      case 'start':
        this.practice = null;
        this.clearSolution();
        this.replay = null;
        closeReplay();
        this.match = {
          independent: 0, firstMate: false, assisted: false,
          slot: m.slot,
          players: m.players,
          target: m.target,
          roundMs: m.roundMs,
          newbie: m.newbie,
          scores: m.players.map(() => 0),
          n: 0,
          kind: 'normal',
          who: [],
          openAt: 0,
          view: null,
          until: 0,
          out: false,
          over: false,
          wrongAt: new Map(),
          reacts: [],
          pauseMs: m.pauseMs ?? 0,
          tick: '',
        };
        // Начало матча до объявления первой задачи
        if (m.in) this.match.openAt = now + m.in + (m.players[m.slot]?.delay ?? 0);
        this.result = null;
        this.board.mode = 'off';
        // до первой задачи — начальная расстановка
        this.board.setPosition('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'w');
        this.go('match');
        return;
      case 'round': {
        const ma = this.match;
        if (!ma) return;
        this.clearSolution();
        ma.brief = m.brief;
        ma.theme = m.theme;
        ma.assisted = false;
        ma.n = m.n;
        ma.kind = m.kind;
        ma.who = m.who;
        ma.out = !m.who.includes(ma.slot);
        ma.over = false;
        ma.view = null;
        ma.openAt = now + m.in + (ma.players[ma.slot]?.delay ?? 0);
        ma.wrongAt.clear();
        this.board.mode = 'off';
        this.board.fog = false;
        this.board.hint = null;
        this.board.frozenUntil = 0;
        if (m.kind !== 'normal') {
          this.banner = { title: this.t.kind[m.kind], sub: this.t.kindHint[m.kind], color: PAL.yellow, at: now, until: now + 1800 };
          audio().play('special');
        } else this.banner = null;
        return;
      }
      case 'show': {
        const ma = this.match;
        if (!ma) return;
        ma.view = m.view;
        this.banner = null;
        ma.until = now + m.left;
        this.showPuzzle(m.view, now, ma.kind === 'find' ? 'find' : 'move');
        if (ma.kind === 'fog')
          setTimeout(() => {
            if (this.match?.view !== m.view || ma.over) return;
            this.board.fog = true;
            audio().play('fog');
          }, 3000 + 400);
        return;
      }
      case 'reply':
        this.solutionTimers.push(setTimeout(() => {
          this.board.play(m.reply, performance.now(), 200);
          audio().play('reply');
          if (this.board.chess.inCheck()) setTimeout(() => audio().play('check'), 120);
        }, 250));
        return;
      case 'wrong': {
        const mine = this.screen === 'run' || (this.match && m.slot === this.match.slot);
        if (this.match && !mine) {
          this.match.wrongAt.set(m.slot, now);
          return;
        }
        // откатить свой ход
        if (this.fenBefore) {
          const side = this.board.side;
          const last = this.board.last;
          this.board.setPosition(this.fenBefore, side);
          this.board.last = last;
          this.board.mode = this.match?.kind === 'find' ? 'find' : 'move';
        }
        this.board.shake = { sq: this.board.last?.to ?? 'a1', at: now };
        // фигура отскакивает на место, рамка вспыхивает красным
        if (this.board.last) this.board.bounce(this.board.last.to, this.board.last.from, now);
        fx.flash = { until: now + 420, c: PAL.red };
        fx.shake(now, 2, 160);
        haptic('error');
        audio().play('wrong');
        if (this.run) {
          this.run.penalties++;
          this.say(this.t.penalty, 900);
        } else if (this.match) {
          if (m.ms > 0) {
            this.board.frozenUntil = now + m.ms;
            audio().play('freeze');
          }
          if (m.out) {
            this.match.out = true;
            this.board.mode = 'off';
          }
          if (this.match.newbie) this.say(this.t.newbieWrong);
        }
        return;
      }
      case 'thaw':
        // удар по льду засчитан сервером: заморозка короче (0 — лёд разбит, осколки)
        if (this.board.frozenUntil > now) this.board.frozenUntil = now + m.ms;
        return;
      case 'hint':
        if (this.match) this.match.assisted = true;
        this.board.hint = m.sq;
        return;
      case 'won': {
        const ma = this.match;
        if (!ma) return;
        ma.scores = m.scores;
        ma.over = true;
        this.board.mode = 'off';
        this.board.fog = false;
        const mine = m.slot === ma.slot;
        const nick = ma.players[m.slot]?.nick ?? '?';
        const bonus = m.bonus.map((b) => this.t.bonus[b]).filter(Boolean).join(' · ');
        this.banner = {
          title: mine ? this.t.big.yours : `${nick} ${this.t.points(m.points)}`,
          sub: `${fmtS(m.ms)} ${this.t.s}${bonus ? ` · ${bonus}` : ''}`,
          color: mine ? PAL.green : PLAYER_COLORS[m.slot] ?? PAL.white,
          at: now,
          until: now + 2800,
          // решил соперник — табличка под доской, чтобы было видно, как он решил
          low: !mine,
        };
        const was = ma.combo ?? 0;
        ma.combo = mine ? was + 1 : 0;
        this.bumpAt.set(m.slot, now);
        // серия сбита — огонёк гаснет с дымком
        if (!mine && was >= 2) {
          const b = this.board;
          fx.dust(b.x + 20, b.y - 66, 60, now, PAL.slate);
        }
        if (ma.pauseMs) ma.openAt = now + ma.pauseMs + (ma.players[ma.slot]?.delay ?? 0);
        if (mine) {
          if (!ma.assisted) ma.independent++;
          if (ma.view?.mate && ma.kind !== 'find' && !ma.firstMate) {
            ma.firstMate = true;
            if (ma.newbie && this.me?.newbie) this.banner.title = this.lang === 'ru' ? 'ПЕРВЫЙ МАТ!' : 'FIRST MATE!';
          }
          // мат — удар и падающий король, салют чуть позже (пауза на ударе)
          const hit = this.mateHit(now, true);
          const go = () => {
            haptic('success');
            audio().play(m.bonus.includes('bolt') ? 'bolt' : 'roundWin');
            this.celebrate(performance.now(), m.points, m.bonus.includes('bolt'), 1, ma.combo);
          };
          if (hit) setTimeout(go, 280);
          else go();
        } else {
          haptic('warning');
          audio().play('rival');
          if (m.review) this.exercise(m.review, now, true);
          else this.playSolution(m.solution);
        }
        return;
      }
      case 'timeout': {
        if (this.run) {
          this.say(this.t.penalty, 1200);
          return;
        }
        const ma = this.match;
        if (!ma) return;
        ma.over = true;
        if (ma.pauseMs) ma.openAt = now + ma.pauseMs + (ma.players[ma.slot]?.delay ?? 0);
        this.board.mode = 'off';
        this.board.fog = false;
        this.banner = { title: this.t.big.timeout, color: PAL.slate, at: now, until: now + 2600, low: true };
        audio().play('roundLose');
        if (m.review) this.exercise(m.review, now, true);
        else this.playSolution(m.solution);
        return;
      }
      case 'end': {
        if (this.practice?.review) {
          this.pendingEnd = m;
          return;
        }
        if (this.match) this.match.openAt = 0;
        this.result = { winner: m.winner, rows: m.rows, mine: m.mine, at: now };
        // «Видео партии»: сервер монтирует, пока разворачиваются итоги (нет взятых раундов — ответит none)
        this.replay = null;
        if (m.mine) this.send({ t: 'replay', board: boardTheme().id });
        const won = this.match && m.winner === this.match.slot;
        audio().play(won ? 'matchWin' : 'matchLose');
        haptic(won ? 'success' : 'warning');
        setTimeout(() => {
          if (this.screen === 'match') {
            this.go('result');
            // итоги разворачиваются с этого момента
            if (this.result) this.result.at = performance.now();
            this.beats.clear();
          }
          if (m.mine?.stickers.length) setTimeout(() => audio().play('sticker'), 600);
        }, 1600);
        return;
      }
      case 'react':
        this.match?.reacts.push({ slot: m.slot, r: m.r, at: now });
        return;
      case 'run': {
        this.preparing = null;
        this.runMsgAt = now;
        const fresh = !this.run || this.run.i !== m.i || this.run.kind !== m.kind;
        this.run = {
          kind: m.kind,
          i: m.i,
          of: m.of,
          view: m.view,
          base: m.ms,
          shownAt: now,
          ghost: m.ghost,
          penalties: this.run && !fresh ? this.run.penalties : 0,
        };
        if (fresh && m.i > 0) {
          audio().play('roundWin');
          audio().ding(m.i);
          this.celebrate(now, 0, false, 0.6);
        }
        this.showPuzzle(m.view, now, 'move');
        if (this.screen !== 'run') this.go('run');
        return;
      }
      case 'runDone':
        this.runMsgAt = now;
        this.runDone = m;
        this.run = null;
        audio().play(m.vs ? (m.ms < m.vs.ms ? 'matchWin' : 'matchLose') : 'matchWin');
        this.go('runDone');
        return;
      case 'board':
        this.dayBoard = m;
        if (this.boardWanted) {
          this.boardWanted = false;
          // друзья уже есть — сначала они: свои ближе, чем весь клуб
          this.boardTab = m.friends.length > 1 ? 'friends' : 'all';
          this.go('board');
        }
        return;
      case 'replay':
        this.replay = { state: m.state, id: m.id };
        return;
      case 'prepared': {
        const sh = this.sharing;
        if (!sh || sh.q !== m.q) return;
        this.sharing = null;
        if (m.id && shareCard(m.id)) return;
        // видео не вышло отправить (старый Telegram, нет бота) — ссылка на клуб с меткой «из видео»
        if (sh.q.startsWith('v_')) {
          if (!share('s_replay', this.bot, sh.text)) this.say(sh.plain);
          return;
        }
        if (!share(sh.q, this.bot, sh.text)) this.say(sh.plain);
        return;
      }
      case 'error':
        this.say(this.t.err[m.error] ?? m.error);
        if (this.screen === 'practice' && !this.practice) this.back();
        if (m.error === 'auth') this.go('outside');
        return;
      default:
        return;
    }
  }

  /**
   * Задача решена: конфетти из клетки последнего хода, кольца, «+очки» крупно, вспышка рамки, лёгкая тряска.
   * «Молния» — жёлтым и сильнее; серия побед подряд в матче — надпись «Серия ×N».
   */
  private celebrate(now: number, points: number, bolt: boolean, power = 1, combo = 0): void {
    const b = this.board;
    const sq = b.last?.to;
    const at = sq ? b.sqXY(sq) : { x: b.x + BOARD_PX / 2 - SQ / 2, y: b.y + BOARD_PX / 2 - SQ / 2 };
    const cx = at.x + SQ / 2;
    const cy = at.y + SQ / 2;
    const colors = bolt ? [PAL.yellow, PAL.white, PAL.amber] : CONFETTI;
    fx.burst(cx, cy, now, Math.round(70 * power), colors, 1 + (bolt ? 0.3 : 0));
    // конфетти сверху на всю доску — «салют»
    if (power >= 1) for (let i = 0; i < 3; i++) setTimeout(() => fx.burst(b.x + 40 + i * 132, b.y + 10, performance.now(), 24, colors, 0.8), 120 + i * 90);
    fx.ring(cx, cy, now, bolt ? PAL.yellow : PAL.white, 8, 70, 450);
    fx.ring(cx, cy, now + 0, PAL.amber, 4, 44, 300);
    fx.flash = { until: now + 900, c: bolt ? PAL.yellow : PAL.green };
    fx.shake(now, bolt ? 4 : 2, 280);
    if (points > 0) fx.float(`+${points}`, cx, cy - 14, now, PAL.yellow, 3, 1300, 34);
    if (combo >= 2) setTimeout(() => fx.float(this.t.combo(combo), W / 2, b.y + BOARD_PX / 2 + 40, performance.now(), PAL.orange, 2, 1400, 20), 250);
  }

  /** Позвать друга: карточка бота поверх игры (shareMessage), иначе — окно со ссылкой, иначе — код на экране. */
  private sharing: { q: string; text: string; plain: string } | null = null;
  private invite(q: string, textS: string, plain: string): void {
    if (canShareCard()) {
      this.sharing = { q, text: textS, plain };
      this.send({ t: 'share', q });
      return;
    }
    if (!share(q, this.bot, textS)) this.say(plain);
  }

  /**
   * Поделиться результатом картинкой: телефон рисует карточку, сервер хранит её и готовит сообщение с фото
   * (подпись и цифры — из учёта), игрок выбирает чат поверх игры. Не вышло (старый Telegram, нет бота, сеть) —
   * `fallback`: прежняя карточка без картинки или ссылка.
   */
  private cardBusy = false;
  private shareResult(q: string, fallback: () => void): void {
    const r = this.runDone;
    if (!r || !canShareCard()) return fallback();
    if (this.cardBusy) return;
    this.cardBusy = true;
    this.say(this.t.cardMaking, 4000);
    void (async () => {
      try {
        const blob = await cardJpeg(drawResultCard(r, this.me?.nick ?? '', this.t, this.bot));
        if (blob) {
          const res = await fetch(apiUrl(`/v1/card?q=${encodeURIComponent(q)}`), { method: 'POST', headers: { 'x-init': this.net.init(), 'content-type': 'image/jpeg' }, body: blob });
          const j = res.ok ? ((await res.json()) as { id?: string | null }) : null;
          if (j?.id && shareCard(j.id)) {
            this.toast = null;
            return;
          }
        }
      } catch {
        /* сеть — запасной путь */
      } finally {
        this.cardBusy = false;
      }
      this.toast = null;
      fallback();
    })();
  }

  private editNick(): void {
    const me = this.me;
    if (!me) return;
    editNick(this.t, me.nick, (nick) => {
      if (nick === null) return;
      this.send({ t: 'nick', nick });
      this.say(this.t.nickChanged, 1200);
    });
  }

  /** Параметр запуска: стол друга, вызов, задачник. */
  private launch(): void {
    const p = startParam();
    if (!p) return;
    const room = /^r_([A-Z]{4})$/.exec(p)?.[1];
    const ch = /^c_([A-Za-z0-9]{6})$/.exec(p)?.[1];
    const table = /^i_([a-f0-9]{24})$/.exec(p)?.[1];
    if (table) this.send({ t: 'create', table });
    else if (room) this.send({ t: 'join', code: room });
    else if (ch) this.send({ t: 'challenge', code: ch });
    // задачник из ссылки: пройден — сразу таблица дня
    else if (p === 'daily') {
      if (this.me?.daily) this.openBoard();
      else this.send({ t: 'daily' });
    }
    else if (p === 'friends' || p === 'play') this.send({ t: 'create' });
  }

  private showPuzzle(v: PuzzleView, now: number, mode: 'move' | 'find'): void {
    this.clearSolution();
    const side = v.color as Side;
    this.board.setPosition(v.before, side);
    this.board.mode = 'off';
    this.board.frozenUntil = 0;
    // фигуры падают на доску волной, ряд за рядом — с тихим стуком на каждый ряд
    const dur = this.board.reveal(now);
    for (let r = 0; r < 8; r++) this.solutionTimers.push(setTimeout(() => audio().play('deal'), r * 30 + 160));
    // ход соперника — анимацией, потом доска твоя
    this.solutionTimers.push(
      setTimeout(() => {
        this.board.play(v.last, performance.now(), 260);
        audio().play('move');
        this.board.mode = mode;
        this.fenBefore = this.board.chess.fen();
      }, dur + 120),
    );
  }

  private myMove(uci: string): void {
    this.fenBefore = this.board.chess.fen();
    const cap = this.board.play(uci, performance.now());
    audio().play(cap ? 'capture' : 'move');
    if (this.board.chess.inCheck() && !this.board.chess.isCheckmate()) setTimeout(() => audio().play('check'), 120);
    haptic('light');
    if (this.practice) return this.practiceMove(this.practice, uci, performance.now());
    this.board.hint = null;
    this.send({ t: 'move', uci });
  }

  /** Показать решение: с позиции задачи ходы по очереди. */
  /**
   * Мат на доске: короля сторона-на-ходу заваливает набок, удар по столу, доска вздрагивает.
   * true — был мат (салют ждёт, пока король упадёт: пауза на ударе).
   */
  private mateHit(now: number, mine: boolean): boolean {
    const b = this.board;
    if (!b.chess.isCheckmate()) return false;
    const turn = b.chess.turn();
    const king = b.chess
      .board()
      .flat()
      .find((c) => c && c.type === 'k' && c.color === turn);
    if (!king) return false;
    b.mated = { sq: king.square, at: now };
    audio().play('mate');
    haptic('heavy');
    fx.shake(now, mine ? 5 : 3, 240);
    fx.flash = { until: now + 260, c: PAL.white };
    const at = b.sqXY(king.square);
    setTimeout(() => fx.dust(at.x - 4, at.y + SQ - 3, SQ + 8, performance.now(), PAL.mist), 260);
    return true;
  }

  private playSolution(sol: string[], v = this.match?.view): void {
    if (!v) return;
    this.clearSolution();
    this.board.setPosition(v.fen, v.color as Side);
    sol.forEach((mv, i) =>
      this.solutionTimers.push(
        setTimeout(() => {
          this.board.play(mv, performance.now(), 220);
          audio().play('reply');
          if (i === sol.length - 1) this.solutionTimers.push(setTimeout(() => this.mateHit(performance.now(), false), 240));
        }, 300 + i * 550),
      ),
    );
  }

  private clearSolution(): void {
    for (const x of this.solutionTimers) clearTimeout(x);
    this.solutionTimers = [];
  }

  // ——— ввод ———

  down(px: number, py: number): void {
    const now = performance.now();
    const b = this.ui.hit(px, py);
    this.ui.pressed = b?.id ?? null;
    if (!b && (this.screen === 'match' || this.screen === 'run' || this.screen === 'practice')) this.board.down(px, py, now);
  }

  moveTo(px: number, py: number): void {
    this.board.moveTo(px, py);
  }

  up(px: number, py: number): void {
    const now = performance.now();
    const b = this.ui.hit(px, py);
    const was = this.ui.pressed;
    this.ui.pressed = null;
    if (b && b.id === was) {
      // щелчок: главная кнопка — ниже и плотнее, остальные — короткий тик; лёгкая вибрация
      audio().play('tap');
      if (b.kind === 'main') audio().blip(-12, 0.08);
      haptic('light');
      this.ui.released = { id: b.id, at: now };
      b.on();
      return;
    }
    if (this.screen === 'match' || this.screen === 'run' || this.screen === 'practice') this.board.up(px, py, now);
  }

  // ——— кадр ———

  frame(now: number): void {
    const gx = this.gx;
    this.ui.begin();
    gx.box(0, 0, W, gx.h, PAL.ink);
    this.backdrop(now);
    const sh = fx.offset(now);
    gx.g.save();
    gx.g.translate(sh.x, sh.y);
    switch (this.screen) {
      case 'practice':
        this.drawPractice(now);
        break;
      case 'boot':
        text(gx.g, this.t.big.title, W / 2, gx.h / 2 - 30, { scale: 3, color: PAL.amber, align: 'center' });
        text(gx.g, this.online ? '…' : this.t.connecting, W / 2, gx.h / 2 + 10, { color: PAL.slate, align: 'center' });
        break;
      case 'outside':
        this.drawOutside();
        break;
      case 'menu':
        this.drawMenu(now);
        break;
      case 'lobby':
        this.drawLobby();
        break;
      case 'match':
        this.drawMatch(now);
        break;
      case 'result':
        this.drawResult(now);
        break;
      case 'run':
        this.drawRun(now);
        break;
      case 'runDone':
        this.drawRunDone();
        break;
      case 'stickers':
        this.drawStickers();
        break;
      case 'badges':
        this.drawBadges();
        break;
      case 'board':
        this.drawBoard();
        break;
      case 'settings':
        this.drawSettings();
        break;
    }
    fx.draw(gx, now);
    gx.g.restore();
    this.drawWipe(now);
    if (this.toast && now < this.toast.until) {
      const w = Math.min(W - 20, measure(this.toast.text) + 20);
      const y = gx.h - 46;
      gx.panel(W / 2 - w / 2, y, w, 24, PAL.night, PAL.amber);
      text(gx.g, this.toast.text, W / 2, y + 8, { align: 'center', color: PAL.white });
    }
    if (!this.online && this.screen !== 'boot' && this.screen !== 'outside') {
      gx.box(0, 0, W, 12, PAL.wine);
      text(gx.g, this.t.offline, W / 2, 2, { align: 'center' });
    }
    // часы последних секунд раунда
    const ma = this.match;
    if (this.screen === 'match' && ma?.view && !ma.newbie && !ma.over) {
      const left = Math.ceil((ma.until - now) / 1000);
      if (left <= 5 && left > 0 && left !== this.lastTick) {
        this.lastTick = left;
        audio().play('tick');
        audio().play('heart');
        haptic(left === 1 ? 'heavy' : 'light');
      }
      audio().tension = Math.max(0, Math.min(1, 1 - (ma.until - now) / ma.roundMs));
    } else audio().tension = 0;
  }

  /**
   * Фон: сукно стола с редким узором клеток в цветах темы доски, над ним — «воздух» темы:
   * снег, звёзды, светлячки, пар. Частицы считаются из номера и времени — без состояния.
   */
  private backdrop(now: number): void {
    const gx = this.gx;
    const th = boardTheme();
    gx.box(0, 0, W, gx.h, th.bg);
    if (th.bgCell !== th.bg) for (let y = 0; y < gx.h; y += 16) for (let x = (y / 16) % 2 ? 16 : 0; x < W; x += 32) gx.box(x, y, 16, 16, th.bgCell);
    const h = gx.h;
    switch (th.air) {
      case 'snow':
        for (let i = 0; i < 46; i++) {
          const sp = 14 + (i % 4) * 7;
          const y = ((i * 97 + (now / 1000) * sp) % (h + 10)) - 5;
          const x = (i * 53 + Math.round(Math.sin(now / 1400 + i) * 6) + W) % W;
          gx.box(x, y, i % 5 === 0 ? 2 : 1, i % 5 === 0 ? 2 : 1, i % 3 ? PAL.white : PAL.mist);
        }
        break;
      case 'stars':
        for (let i = 0; i < 60; i++) {
          const x = (i * 131) % W;
          const y = (i * 71 + ((i * i) % 37)) % h;
          const tw = (Math.floor(now / 400) + i * 7) % 11 === 0;
          gx.box(x, y, 1, 1, tw ? PAL.yellow : i % 4 ? PAL.steel : PAL.mist);
          if (i % 13 === 0 && !tw) gx.box(x - 1, y, 3, 1, PAL.slate);
        }
        break;
      case 'fireflies':
        for (let i = 0; i < 22; i++) {
          const x = Math.round((i * 89 + Math.sin(now / 2100 + i * 1.7) * 18 + W) % W);
          const y = Math.round((i * 151 + Math.cos(now / 2600 + i) * 14 + h) % h);
          const on = (Math.floor(now / 300) + i * 5) % 9 < 6;
          if (!on) continue;
          gx.box(x, y, 2, 2, PAL.yellow);
          gx.box(x, y, 1, 1, PAL.white);
        }
        break;
      case 'bubbles':
        for (let i = 0; i < 18; i++) {
          const sp = 10 + (i % 3) * 6;
          const y = h + 6 - ((i * 113 + (now / 1000) * sp) % (h + 12));
          const x = Math.round((i * 67 + Math.sin(now / 900 + i) * 3 + W) % W);
          gx.frame(x, y, 4, 4, PAL.clay);
        }
        break;
      case 'none':
        break;
    }
  }

  /** Настройки: тема доски (девять залов плитками — уголок настоящей доски с фигурами), звук, музыка. */
  private drawSettings(): void {
    const gx = this.gx;
    const g = gx.g;
    this.backBtn();
    const top = Math.max(0, Math.floor((gx.h - 520) / 2));
    this.header(this.t.settings);
    let y = 44 + top;
    text(g, this.t.boardTheme, 14, y, { color: PAL.amber });
    text(g, this.t.boardHint, W - 14, y, { color: PAL.mist, align: 'right' });
    y += 14;
    const cur = boardTheme().id;
    const TW = 104;
    const TH = 114;
    BOARD_THEMES.forEach((th, i) => {
      const x = 14 + (i % 3) * (TW + 10);
      const ty = y + Math.floor(i / 3) * (TH + 6);
      const on = th.id === cur;
      gx.panel(x, ty, TW, TH, th.bg, on ? PAL.amber : PAL.dusk);
      // уголок доски 2×2 клетки в рамке темы
      const bx = x + Math.floor((TW - 2 * SQ) / 2);
      const by = ty + 7;
      gx.box(bx - 3, by - 3, 2 * SQ + 6, 2 * SQ + 6, th.frame);
      gx.frame(bx - 3, by - 3, 2 * SQ + 6, 2 * SQ + 6, th.frameEdge);
      gx.frame(bx - 1, by - 1, 2 * SQ + 2, 2 * SQ + 2, th.thread);
      g.drawImage(boardSprite(th), 0, 0, 2 * SQ, 2 * SQ, bx, by, 2 * SQ, 2 * SQ);
      const put = (t: PieceType, side: Side, c: number, r: number) =>
        g.drawImage(bigPiece(t, side, 1, th), bx + c * SQ + Math.floor((SQ - BW) / 2), by + r * SQ + SQ - BH - 1);
      put('q', 'b', 0, 0);
      put('n', 'w', 0, 1);
      put('k', 'w', 1, 1);
      text(g, this.t.boards[th.id], x + TW / 2, ty + TH - 15, { color: on ? PAL.yellow : PAL.white, align: 'center' });
      if (on) gx.frame(x + 2, ty + 2, TW - 4, TH - 4, PAL.amber);
      this.ui.add({
        id: `board_${th.id}`,
        x,
        y: ty,
        w: TW,
        h: TH,
        on: () => {
          if (th.id === boardTheme().id) return;
          setBoardTheme(th.id);
          audio().play('move');
          haptic('light');
        },
      });
    });
    y += 3 * (TH + 6) + 4;
    const a = audio();
    const half = Math.floor((W - 28 - 8) / 2);
    this.ui.button(gx, 'sound', 14, y, half, 30, `${this.t.sound}: ${a.enabled ? this.t.on : this.t.off}`, () => a.setSound(!a.enabled), a.enabled ? 'chipOn' : 'chip', 1);
    this.ui.button(gx, 'music', 14 + half + 8, y, half, 30, `${this.t.music}: ${a.musicOn ? this.t.on : this.t.off}`, () => a.setMusic(!a.musicOn), a.musicOn ? 'chipOn' : 'chip', 1);
  }

  private header(title: string): void {
    text(this.gx.g, title, W / 2, 18, { scale: 2, color: PAL.amber, align: 'center' });
  }

  private backBtn(): void {
    if (inTelegram()) return;
    this.ui.button(this.gx, 'back', 8, 6, 72, 20, this.t.back, () => this.back(), 'ghost', 1);
  }

  private drawOutside(): void {
    const g = this.gx.g;
    g.drawImage(pieceSprite('k', 'w', 3), W / 2 - 36, 60);
    text(g, this.t.big.title, W / 2, 170, { scale: 3, color: PAL.amber, align: 'center' });
    const oy = 214 + para(g, this.t.outsideTitle, 30, 214, W - 60, { scale: 2, color: PAL.white, lh: 20 });
    const by = oy + 10 + para(g, this.t.outsideHint, 30, oy + 10, W - 60, { color: PAL.mist, lh: 13 }) + 16;
    this.ui.button(this.gx, 'tg', 30, by, W - 60, 44, this.t.big.openTg, () => openLink(`https://t.me/${this.bot ?? BOT_FALLBACK}?startapp=s_${sourceTag() ?? 'site'}`), 'main');
  }

  private pendingEnd: Extract<ServerMsg, { t: 'end' }> | null = null;
  private practice: Practice | null = null;
  private skipped = false;
  private lesson = 0;
  private solved = 0;
  private afterLesson: ClientMsgT | null = null;
  private preparing: Brief | null = null;

  private startPractice(after: ClientMsgT | null): void {
    this.afterLesson = after;
    this.lesson = after ? 1 : 0;
    this.solved = 0;
    this.go('practice');
    this.nextExercise();
  }

  private nextExercise(): void {
    this.clearSolution();
    this.board.mode = 'off';
    this.practice = null;
    this.send({ t: 'practice', lesson: !!this.lesson });
  }

  private finishLesson(): void {
    const next = this.afterLesson;
    this.afterLesson = null;
    this.skipped = true;
    this.back();
    if (next) this.net.send(next);
  }

  private exercise(puzzle: Puzzle, now: number, review = false): void {
    this.clearSolution();
    this.practice = new Practice(puzzle, now + 2000, review ? 0 : this.lesson, review);
    const v = this.practice.view;
    this.board.setPosition(v.fen, v.color);
    this.board.frozenUntil = 0;
    this.board.fog = false;
    this.board.mode = 'off';
  }

  private practiceMove(p: Practice, uci: string, now: number): void {
    if (p.status !== 'playing') return;
    const step = p.solve.step(uci);
    this.board.hint = null;
    if (step.r === 'wrong') {
      this.board.setPosition(p.solve.chess.fen(), p.view.color);
      if (p.assisted) this.board.hint = p.solve.from;
      audio().play('wrong');
      this.say(this.t.newbieWrong, 850);
      return;
    }
    this.board.mode = 'off';
    if (step.r === 'ok') {
      this.solutionTimers.push(setTimeout(() => {
        this.board.play(step.reply, performance.now(), 200);
        audio().play('reply');
        this.board.mode = 'move';
      }, 300));
      return;
    }
    p.status = 'solved';
    p.spent = now - p.openAt;
    this.solved++;
    if (!p.assisted) this.send({ t: 'learned', stage: 'solo' });
    if (p.lesson === 3) {
      this.send({ t: 'learned', stage: 'warm' });
      if (this.me) this.me.warmed = true;
    }
    audio().play('roundWin');
    this.celebrate(now, 0, false, 0.65);
    haptic('success');
  }

  private drawBrief(v: Brief, kind: RoundKind = 'normal', explain = false, theme?: Theme, label = ''): void {
    const gx = this.gx;
    const cy = Math.floor(gx.h / 2);
    const { turn, goal, help, topic } = objective(this.t, this.lang, v, kind, explain, theme);
    gx.panel(8, cy - 114, W - 16, 228, PAL.night, PAL.amber);
    const line = (s: string, y: number, color: string, scale = 1) =>
      text(gx.g, s, W / 2, cy + y, { color, scale, align: 'center' });
    line([label, topic].filter(Boolean).join(' · '), -90, PAL.mist);
    line(turn.toUpperCase(), -54, PAL.white, 2);
    line(goal.toUpperCase(), -8, PAL.yellow, measure(goal, 3) <= W - 32 ? 3 : 2);
    wrap(help, W - 48, 1).forEach((s, i) => line(s, 48 + i * 14, PAL.cyan));
  }

  private drawPractice(now: number): void {
    const gx = this.gx;
    const p = this.practice;
    const ru = this.lang === 'ru';
    const title = ru ? 'РАЗМИНКА' : 'WARM-UP';
    if (!p) {
      this.backBtn();
      this.header(title);
      return;
    }
    const label = p.review ? (ru ? 'БЕЗ ОЧКОВ' : 'UNSCORED') : p.lesson ? title + ' ' + p.lesson + '/3' : title;
    if (p.status === 'brief') {
      if (now < p.openAt) return this.drawBrief(p.view, 'normal', true, undefined, label);
      p.status = 'playing';
      this.board.mode = 'move';
      if (p.lesson === 1) this.board.hint = p.solve.from;
    }
    const { turn, goal } = objective(this.t, this.lang, p.view, 'normal', true);
    const top = Math.floor((gx.h - 520) / 2);
    const line = (s: string, y: number, color: string = PAL.white) =>
      text(gx.g, s, W / 2, y + top, { align: 'center', color });
    line(label, 10, PAL.amber);
    if (!p.review) this.backBtn();
    if (p.lesson) this.ui.button(gx, 'skip', W - 94, 6, 86, 22, ru ? 'Пропустить' : 'Skip', () => this.finishLesson(), 'ghost', 1);
    line(turn + ' · ' + goal, 34);
    if (p.lesson === 3 && p.status === 'playing') {
      const left = Math.ceil((p.openAt + 20000 - now) / 1000);
      line(left > 0 ? (ru ? 'Цель — 20 с · Осталось ' : 'Target 20s · Left ') + left : (ru ? 'Продолжай без спешки' : 'Take your time'), 53, PAL.cyan);
    } else if (p.review) line(this.banner?.title ?? '', 53, PAL.cyan);
    else line(ru ? 'Без таймера и рейтинга' : 'Untimed · Unrated', 53, PAL.mist);
    this.board.x = BX;
    this.board.y = top + 76;
    this.board.draw(gx, now);
    const button = (id: string, s: string, x: number, width: number, action: () => void, main = false) =>
      this.ui.button(gx, id, x, top + 460, width, 44, s, action, main ? 'main' : 'second', measure(s, 2) > width - 12 ? 1 : 2);
    const resume = () => {
      this.clearSolution();
      this.practice = null;
      this.board.mode = 'off';
      if (this.pendingEnd) {
        const end = this.pendingEnd;
        this.pendingEnd = null;
        this.onMsg(end);
      } else this.send({ t: 'resume', n: this.match!.n });
    };
    if (p.status === 'solved' || p.status === 'demo') {
      const msg = p.view.mate ? (ru ? 'Мат!' : 'Mate!') : (ru ? 'Верно!' : 'Solved!');
      const time = fmtS(p.spent) + ' ' + this.t.s;
      const count = !p.lesson && !p.review ? (ru ? 'Решено ' : 'Total ') + this.solved + ' · ' : '';
      line(p.status === 'demo' ? (ru ? 'Решение' : 'Solution') : count + msg + (p.review ? '' : ' · ' + time), 438, PAL.green);
      const next = () => {
        if (p.review) return resume();
        if (p.lesson && p.status === 'solved') this.lesson++;
        this.nextExercise();
      };
      if (p.lesson === 3 && p.status === 'solved') button('blitz', ru ? 'НАЧАТЬ ИГРУ' : 'START', 12, 336, () => this.finishLesson(), true);
      else if (!p.lesson && !p.review && this.solved >= 3) {
        button('more', ru ? 'Ещё задачу' : 'More', 12, 164, next);
        button('blitz', ru ? 'В БЛИЦ' : 'BLITZ', 184, 164, () => { this.back(); this.send({ t: 'play' }); }, true);
      } else button('next', ru ? 'ДАЛЬШЕ' : 'NEXT', 12, 336, next, true);
      return;
    }
    const offer = p.status === 'offer';
    const hint = ru ? 'Коснись фигуры, затем клетки' : 'Tap a piece, then a square';
    line(offer ? (ru ? 'Хочешь дорешать?' : 'Finish the puzzle?') : p.lesson === 1 ? hint : p.assisted ? (ru ? 'Ходи выделенной фигурой' : 'Move the highlighted piece') : '', 438, PAL.mist);
    button('hint', offer ? (ru ? 'Дорешать' : 'Try it') : (ru ? 'Подсказка' : 'Hint'), 10, p.review ? 118 : 164, () => {
      if (offer) {
        p.status = 'playing';
        this.board.mode = 'move';
      } else {
        p.assisted = true;
        this.board.hint = p.solve.from;
      }
    }, true);
    button('demo', ru ? 'Решение' : 'Solution', p.review ? 134 : 184, p.review ? 110 : 164, () => {
      this.board.mode = 'off';
      p.status = 'demo';
      this.playSolution(p.puzzle.moves.slice(1), p.view);
    });
    if (p.review) button('resume', ru ? 'Дальше' : 'Next', 250, 100, resume);
  }

  private drawMenu(now: number): void {
    const gx = this.gx;
    const g = gx.g;
    const me = this.me;
    const h = gx.h;
    const k = h >= 600 ? 1 : 0;
    // заголовок: король и ферзь по бокам; на высоком экране всё ниже (середина)
    let y = 14 + k * 12 + Math.max(0, Math.floor((h - 700) / 2));
    // король и ферзь по бокам заголовка покачиваются в противофазе
    const bob = Math.round(Math.sin(now / 420) * 2);
    g.drawImage(pieceSprite('k', 'w'), 26, y - 2 + bob);
    g.drawImage(pieceSprite('q', 'b'), W - 50, y - 2 - bob);
    text(g, this.t.big.title, W / 2, y + 6, { scale: 3, color: PAL.amber, align: 'center' });
    y += 44 + k * 8;
    if (me) {
      // карточка игрока
      gx.panel(12, y, W - 24, 64, PAL.night, PAL.dusk);
      const piece = PIECES[me.rank] ?? 'p';
      g.drawImage(pieceSprite(piece, 'w'), 20, y + 17);
      const nick = [...me.nick].slice(0, 11).join('');
      text(g, nick, 52, y + 4, { color: PAL.white, scale: 2 });
      // карандаш у ника — сменить ник
      const nw = measure(nick, 2);
      drawMask(g, PENCIL, 52 + nw + 4, y + 6, PENCIL_PAL, 1);
      this.ui.add({
        id: 'nick',
        x: 44,
        y: y,
        w: nw + 26,
        h: 22,
        on: () => this.editNick(),
      });
      text(g, this.t.ranks[me.rank] ?? '', 52, y + 26, { color: PAL.amber });
      // рейтинг набегает от прошлого показа (вернулся из партии — видно, сколько прибавил)
      if (!this.shownRating || this.shownRating.to !== me.rating) {
        const prev = Number(localStorage.getItem('blitz:shownRating') || me.rating);
        this.shownRating = { from: prev, to: me.rating, at: now };
        localStorage.setItem('blitz:shownRating', String(me.rating));
      }
      const sr = this.shownRating;
      const rk = Math.min(1, (now - sr.at - 300) / 900);
      const rv = rk <= 0 ? sr.from : Math.round(sr.from + (sr.to - sr.from) * (1 - (1 - rk) ** 3));
      if (rk > 0 && rk < 1 && rv !== this.ratingTick) {
        this.ratingTick = rv;
        if (rv % 2 === 0) audio().blip(Math.round(rk * 12), 0.03);
      }
      text(g, `${rv}`, W - 22, y + 8, {
        color: rk > 0 && rk < 1 ? (sr.to >= sr.from ? PAL.green : PAL.red) : PAL.white,
        scale: 2,
        align: 'right',
      });
      text(g, this.t.rating, W - 22, y + 26, {
        color: PAL.slate,
        align: 'right',
      });
      // полоса до следующего разряда
      gx.box(52, y + 40, 180, 6, PAL.ink);
      gx.box(53, y + 41, Math.round(178 * me.rankP), 4, PAL.amber);
      if (me.rank < RANKS.length - 1) g.drawImage(rankIcon(PIECES[me.rank + 1] ?? 'k'), 236, y + 36);
      // серия
      // огонёк серии мерцает
      drawMask(g, FLAME, 52, y + 50 - (me.streak && (now >> 7) % 3 === 0 ? 1 : 0), FLAME_PAL, 1);
      text(g, me.streak ? this.t.streak(me.streak) : this.t.noStreak, 64, y + 52, { color: me.streak ? PAL.orange : PAL.slate });
      y += 72 + k * 6;
    }
    const ru = this.lang === 'ru';
    const daily = me?.daily;
    const pm = me?.pm && Date.now() < PM_HIDE ? me.pm : null;
    const planH = me ? 26 + me.plan.length * 22 + (pm ? 26 : 0) : 0;
    const gap = 8;
    const edge = 12;
    const full = W - 2 * edge;
    const half = (full - gap) / 2;
    const right = edge + half + gap;
    const row = Math.min(98, Math.floor((h - 48 - y - planH) / 3));
    y += Math.max(2, Math.floor((h - 44 - y - planH - 3 * row) / 2));
    const action = (id: string, title: string, caption: string, x: number, on: () => void) => {
      const main = id === 'play';
      this.ui.button(gx, id, x, y, main ? full : half, row - gap, title, on, main ? 'main' : 'second', 2, false, caption);
    };
    action('play', ru ? 'БЛИЦ' : 'BLITZ', ru ? 'Партия с ботами' : 'Race against bots', edge, () => this.send({ t: 'play' }));
    const boltY = y + Math.round((row - gap - 22) / 2) + (this.ui.pressed === 'play' ? 1 : 0);
    for (const x of [edge + 24, W - edge - 38]) drawMask(g, BOLT, x, boltY, BOLT_PAL, 2);
    y += row;
    action('practice', ru ? 'РАЗМИНКА' : 'WARM-UP', ru ? 'Без таймера' : 'Untimed', edge, () => this.startPractice(null));
    action('friends', ru ? 'ДРУЗЬЯ' : 'FRIENDS', ru ? 'Стол на 2–4' : 'Table for 2–4', right, () => this.send({ t: 'create' }));
    y += row;
    action('challenge', this.t.big.challenge, ru ? '5 задач на время' : '5 timed puzzles', edge, () => this.send({ t: 'challenge' }));
    const place = daily && this.t.dailyDone(daily.place, daily.of);
    const caption = place && daily ? (measure(place) <= half - 12 ? place : daily.place + ' / ' + daily.of) : ru ? '5 задач дня' : '5 daily puzzles';
    const title = daily ? (ru ? 'ТОП ДНЯ' : 'TOP TODAY') : (ru ? 'ЗАДАЧНИК' : 'DAILY');
    action('daily', title, caption, right, () => daily ? this.openBoard() : this.send({ t: 'daily' }));
    y += row;
    // план на день — задания по тем же трём делам; строка открывает карточку «как выполнить»
    if (me) {
      const ph = 16 + me.plan.length * 22;
      gx.panel(12, y, W - 24, ph, PAL.night, me.planDone ? PAL.green : PAL.dusk);
      text(g, me.planDone ? this.t.planDone : this.t.planTitle, 22, y + 6, { color: me.planDone ? PAL.green : PAL.amber });
      if (!me.planDone) text(g, this.t.taskTap, W - 22, y + 6, { color: PAL.slate, align: 'right' });
      me.plan.forEach((p, i) => {
        const ty = y + 20 + i * 22;
        const done = p.n >= p.goal;
        this.ui.add({ id: `task${i}`, x: 12, y: ty - 3, w: W - 24, h: 20, on: () => (this.taskCard = p.id) });
        text(g, done ? '+' : '-', 22, ty + 2, { color: done ? PAL.green : PAL.slate });
        text(g, this.t.task[p.id] ?? p.id, 34, ty + 2, { color: done ? PAL.green : PAL.white });
        if (!done && p.goal <= 1) text(g, '>', W - 22, ty + 2, { color: PAL.amber, align: 'right' });
        if (p.goal > 1) {
          gx.box(34, ty + 13, 200, 3, PAL.ink);
          gx.box(34, ty + 13, Math.round((200 * Math.min(p.n, p.goal)) / p.goal), 3, done ? PAL.green : PAL.amber);
          text(g, `${Math.min(p.n, p.goal)}/${p.goal}`, W - 22, ty + 2, { color: PAL.slate, align: 'right' });
        }
      });
      y += ph + 10;
    }
    // «Новогодний розыгрыш»: строка с билетами, нажатие — карточка правил
    if (pm) {
      gx.panel(12, y - 4, W - 24, 22, PAL.night, PAL.amber);
      drawMask(g, TICKET, 20, y + 3, TICKET_PAL, 1);
      text(g, pm.phase === 'before' ? this.t.pm.soon : this.t.pm.tickets(pm.tickets), 36, y + 3, { color: PAL.amber });
      text(g, pm.phase === 'before' ? this.t.pm.rightBefore : pm.phase === 'after' ? this.t.pm.rightAfter : this.t.pm.right, W - 22, y + 3, { color: PAL.yellow, align: 'right' });
      this.ui.add({ id: 'pm', x: 12, y: y - 4, w: W - 24, h: 22, on: () => this.setGiveaway('main') });
      y += 26;
    }
    // нижний ряд
    const by = Math.max(y, h - 40);
    const third = 106;
    this.ui.button(gx, 'stickers', edge, by, third, 30, this.t.stickers, () => this.go('stickers'), 'ghost', 1);
    this.ui.button(gx, 'badges', W / 2 - third / 2, by, third, 30, this.t.badges, () => this.go('badges'), 'ghost', 1);
    this.ui.button(gx, 'settings', W - edge - third, by, third, 30, this.t.settings, () => this.go('settings'), 'ghost', 1);
    if (this.taskCard) this.drawTaskCard(this.taskCard);
    else if (this.giveaway && pm) this.drawGiveawayCard(pm);
    else if (this.giveaway) this.setGiveaway(null);
    void now;
  }

  /** Шторка между экранами: клетки шахматной доски тают волной по диагонали, открывая новый экран. */
  private drawWipe(now: number): void {
    const el = now - this.wipeAt;
    if (el > 700) return;
    const gx = this.gx;
    const T = 40;
    for (let ty = 0; ty * T < gx.h; ty++)
      for (let tx = 0; tx * T < W; tx++) {
        const k = (el - (tx + ty) * 14) / 110;
        if (k >= 1) continue;
        const s = k <= 0 ? T : Math.round(T * (1 - k) / 2) * 2;
        const o = (T - s) / 2;
        gx.box(tx * T + o, ty * T + o, s, s, (tx + ty) % 2 ? PAL.night : PAL.dusk);
      }
  }

  private setGiveaway(page: 'main' | 'bonuses' | null): void {
    this.giveaway = page;
    if (page === 'main') void this.checkMembership();
    backButton(page || this.screen !== 'menu' ? () => this.back() : null);
  }

  private async checkMembership(): Promise<void> {
    if (this.me?.pm?.phase !== 'on') return;
    const request = ++this.membershipRequest;
    this.membership = 'checking';
    try {
      const res = await fetch(apiUrl('/v1/membership'), {
        method: 'POST',
        headers: { 'x-init': this.net.init() },
        signal: AbortSignal.timeout(7000),
      });
      const result = res.ok ? await res.json() as { organizer?: unknown; subscribed?: unknown } : null;
      if (request === this.membershipRequest) this.membership = result?.organizer === true ? 'organizer'
        : typeof result?.subscribed === 'boolean' ? result.subscribed : null;
    } catch {
      if (request === this.membershipRequest) this.membership = null;
    }
  }

  private finalGiveaway(): PmView | null {
    return Date.now() < PM_HIDE ? this.me?.pm ?? null : null;
  }

  private drawPrizeButton(pm: PmView, y: number, gain = 0): void {
    const gx = this.gx;
    const t = this.t.pm;
    const title = this.lang === 'ru' ? 'Розыгрыш Telegram Premium' : 'Telegram Premium giveaway';
    const progress = (gain ? '+' + gain + ' · ' : '') + pm.tickets + '/' + pm.entry + ' >';
    const right = pm.phase === 'on' ? progress : pm.phase === 'before' ? t.rightBefore : t.rightAfter;
    gx.panel(16, y, W - 32, 32, PAL.night, PAL.amber);
    drawMask(gx.g, TICKET, 24, y + 12, TICKET_PAL, 1);
    const label = measure(title + right) <= W - 72 ? title : t.soon;
    text(gx.g, label, 40, y + 12, { color: PAL.yellow });
    text(gx.g, right, W - 24, y + 12, { align: 'right', color: PAL.amber });
    this.ui.add({ id: 'pmResult', x: 16, y, w: W - 32, h: 32, on: () => this.setGiveaway('main') });
    if (this.giveaway) this.drawGiveawayCard(pm);
  }

  private drawGiveawayCard(pm: PmView): void {
    const nextTask = this.me?.plan.find((task) => task.n < task.goal);
    drawGiveaway(this.gx, this.ui, pm, this.t.pm, this.t.taskOk, this.giveaway === 'bonuses', {
      membership: this.membership,
      check: () => void this.checkMembership(),
      channel: () => openLink(PM_CHANNEL),
      daily: this.me?.daily ? undefined : () => {
        this.setGiveaway(null);
        if (this.screen !== 'menu') this.back();
        this.send({ t: 'daily' });
      },
      plan: nextTask ? () => {
        this.setGiveaway(null);
        if (this.screen !== 'menu') this.back();
        this.taskCard = nextTask.id;
      } : undefined,
      close: () => this.setGiveaway(null),
      bonuses: () => this.setGiveaway(this.giveaway === 'bonuses' ? 'main' : 'bonuses'),
    });
  }

  /** Карточка задания дня: что сделать, простыми словами, и кнопка прямо к делу. */
  private drawTaskCard(id: string): void {
    const gx = this.gx;
    const g = gx.g;
    const close = () => (this.taskCard = null);
    g.save();
    g.globalAlpha = 0.75;
    gx.box(0, 0, W, gx.h, PAL.night);
    g.restore();
    // тап мимо карточки — закрыть
    this.ui.add({ id: 'taskBg', x: 0, y: 0, w: W, h: gx.h, on: close });
    const how = this.t.taskHow[id] ?? '';
    // высота — по тексту: название и объяснение крупным шрифтом
    const title = this.t.task[id] ?? id;
    const th = wrap(title, W - 56, 2).length * 22;
    const hh = wrap(how, W - 56, 2).length * 20;
    const ph = 12 + th + 10 + hh + 64;
    const y = Math.max(8, Math.round(gx.h / 2 - ph / 2));
    gx.panel(16, y, W - 32, ph, PAL.navy, PAL.amber);
    this.ui.add({ id: 'taskBox', x: 16, y, w: W - 32, h: ph, on: () => undefined });
    para(g, title, 28, y + 12, W - 56, { color: PAL.amber, scale: 2, lh: 22 });
    para(g, how, 28, y + 22 + th, W - 56, { color: PAL.white, scale: 2, lh: 20 });
    const go = (m: ClientMsgT) => {
      close();
      this.send(m);
    };
    const theme = TASK_THEME[id];
    const act: [string, () => void] =
      id === 'daily' || id === 'dailyClean'
        ? [this.t.big.daily, () => go({ t: 'daily' })]
        : id.startsWith('challenge') || id === 'fast5'
          ? [this.t.big.challenge, () => go({ t: 'challenge' })]
          : id.startsWith('friend')
            ? [this.t.big.friends, () => go({ t: 'create' })]
            : [theme ? `${this.t.big.play}: ${this.t.themes[theme].toUpperCase()}` : this.t.big.play, () => go(theme ? { t: 'play', theme } : { t: 'play' })];
    this.ui.button(gx, 'taskGo', 28, y + ph - 50, W - 56 - 98, 40, act[0], act[1], 'main', 1);
    this.ui.button(gx, 'taskOk', W - 28 - 90, y + ph - 50, 90, 40, this.t.taskOk, close, 'ghost', 1);
  }

  private drawLobby(): void {
    const gx = this.gx;
    const g = gx.g;
    const l = this.lobby;
    this.backBtn();
    if (!l) return;
    // содержимое ~560 пикселей — посередине высокого экрана
    const top = Math.max(0, Math.floor((gx.h - 616) / 2));
    const tall = gx.h >= 600 ? 1 : 0;
    gx.g.save();
    gx.g.translate(0, top);
    this.ui.shift = top;
    this.header(`${this.t.lobbyTitle} ${l.code}`);
    text(g, this.t.lobbyHint, W / 2, 42, { color: PAL.mist, scale: measure(this.t.lobbyHint, 2) <= W - 16 ? 2 : 1, align: 'center' });
    let y = 62;
    const rh = 40 + tall * 8;
    for (let i = 0; i < 4; i++) {
      const s = l.seats[i];
      if (!s) gx.panel(16, y, W - 32, rh, PAL.ink, PAL.dusk);
      // новенький въезжает справа и «ставится» с отскоком
      const ja = s ? performance.now() - (this.seatAt.get(s.nick + s.ai) ?? -1e9) : 1e9;
      const jk = Math.min(1, ja / 260);
      const jx = jk < 1 ? Math.round((1 - jk) ** 3 * (W - 16)) : 0;
      if (s) {
        g.save();
        g.translate(jx, 0);
        gx.panel(16, y, W - 32, rh, PAL.night, ja < 700 && (ja >> 7) % 2 === 1 ? PAL.white : PLAYER_COLORS[i]);
        g.drawImage(pieceSprite(PIECES[s.rank] ?? 'p', s.ai ? 'b' : 'w'), 22, y + Math.floor((rh - 30) / 2));
        text(g, [...s.nick].slice(0, 13).join(''), 52, y + 6 + tall * 2, {
          color: s.online ? PAL.white : PAL.slate,
          scale: 2,
        });
        const tag = [i === l.you ? this.t.you : '', i === l.host ? this.t.host : '', s.ai ? this.t.bot : '', s.online ? '' : this.t.away].filter(Boolean).join(' · ');
        text(g, tag, 52, y + rh - 14 - tall * 2, { color: PAL.mist });
        text(g, this.t.ranks[s.rank] ?? '', W - 26, y + rh - 14 - tall * 2, {
          color: PAL.amber,
          align: 'right',
        });
        g.restore();
      } else
        text(g, this.t.empty, W / 2, y + rh / 2 - 4, {
          color: PAL.steel,
          align: 'center',
        });
      y += rh + 6;
    }
    const host = l.you === l.host;
    y += 4;
    text(g, this.t.target, 20, y + 9, { color: PAL.mist });
    ([5, 7, 10] as const).forEach((n, i) => {
      this.ui.button(gx, `t${n}`, 176 + i * 58, y, 52, 28, String(n), () => host && this.send({ t: 'set', settings: { target: n } }), l.settings.target === n ? 'chipOn' : 'chip', 2, !host && l.settings.target !== n);
    });
    y += 36;
    text(g, this.t.handicap, 20, y + 9, { color: PAL.mist });
    this.ui.button(gx, 'hc', 176, y, 168, 28, l.settings.handicap ? this.t.on : this.t.off, () => host && this.send({ t: 'set', settings: { handicap: !l.settings.handicap } }), l.settings.handicap ? 'chipOn' : 'chip', 2, !host);
    y += 36;
    // тема задач: касание — следующая
    const th = l.settings.theme ?? 'mix';
    text(g, this.t.themeLabel, 20, y + 9, { color: PAL.mist });
    this.ui.button(
      gx,
      'theme',
      176,
      y,
      168,
      28,
      this.t.themes[th] ?? th,
      () =>
        host &&
        this.send({
          t: 'set',
          settings: { theme: THEMES[(THEMES.indexOf(th) + 1) % THEMES.length] },
        }),
      th === 'mix' ? 'chip' : 'chipOn',
      2,
      !host,
    );
    y += 44;
    this.ui.button(gx, 'invite', 16, y, W - 32, 44 + tall * 4, this.t.big.invite, () => {
      this.invite(`r_${l.code}`, this.t.inviteText(l.code), `${this.t.lobbyTitle} ${l.code}`);
    });
    y += 52 + tall * 4;
    if (host) {
      // за столом двое и больше — «Начать» зовёт: рамка пульсирует
      if (l.seats.filter((x) => !x.ai).length >= 2 && (performance.now() >> 8) % 2 === 0) gx.frame(12, y - 4, W - 24, 56 + tall * 4, PAL.yellow, 2);
      this.ui.button(gx, 'start', 16, y, W - 32, 48 + tall * 4, this.t.big.start, () => this.send({ t: 'start' }), 'main');
      y += 56 + tall * 4;
      if (l.seats.length < 4) this.ui.button(gx, 'bots', 16, y, W - 32, 32, this.t.addBots, () => this.send({ t: 'start', ai: true }), 'ghost', 1);
    } else
      text(g, this.t.lobbyWait, W / 2, y + 14, {
        color: PAL.slate,
        align: 'center',
      });
    gx.g.restore();
    this.ui.shift = 0;
  }

  /** Фишки игроков сверху: разряд, имя, очки (кружки до цели), фора. */
  private drawPlayers(y: number, now: number): void {
    const ma = this.match!;
    const gx = this.gx;
    const g = gx.g;
    const n = ma.players.length;
    const w = Math.floor((W - 8) / n);
    ma.players.forEach((p, i) => {
      const x = 4 + i * w;
      const me = i === ma.slot;
      const wrong = ma.wrongAt.get(i);
      const shake = wrong && now - wrong < 400 ? Math.round(Math.sin((now - wrong) / 30) * 2) : 0;
      // взял раунд: карточка подпрыгивает, очко — крупнее, новая точка мигает
      const bump = now - (this.bumpAt.get(i) ?? -1e9);
      const hop = bump < 320 ? -Math.round(Math.sin((bump / 320) * Math.PI) * 6) : 0;
      const yy = y + hop;
      gx.panel(x + 2 + shake, yy, w - 4, 46, me ? PAL.dusk : PAL.night, bump < 600 && (bump >> 7) % 2 === 0 ? PAL.white : PLAYER_COLORS[i] ?? PAL.white);
      g.drawImage(rankIcon(PIECES[p.rank] ?? 'p', p.ai ? 'b' : 'w'), x + 6 + shake, yy + 6);
      text(g, [...p.nick].slice(0, 7).join(''), x + 22 + shake, yy + 6, { color: me ? PAL.yellow : PAL.white });
      const score = ma.scores[i] ?? 0;
      text(g, String(score), x + 22 + shake, yy + 20 - (bump < 250 ? 4 : 0), { color: bump < 600 ? PAL.yellow : PAL.white, scale: bump < 250 ? 3 : 2 });
      // своя серия — огонёк у очков, растёт с каждой победой подряд
      const combo = me ? ma.combo ?? 0 : 0;
      if (combo >= 2) {
        const flick = Math.round(Math.sin(now / 70) + 1);
        drawMask(g, FLAME, x + w - 18 + shake, yy + 22 - flick - Math.min(4, combo - 2), FLAME_PAL, combo >= 4 ? 2 : 1);
      }
      // очки до цели — точки
      const dots = Math.min(ma.target, 10);
      for (let d = 0; d < dots; d++) {
        const fresh = d === score - 1 && bump < 900 && (bump >> 7) % 2 === 0;
        gx.box(x + 6 + d * 7 + shake, yy + 38, 5, 4, fresh ? PAL.white : d < score ? PLAYER_COLORS[i] ?? PAL.white : PAL.ink);
      }
      if (p.delay > 0) drawMask(g, CLOCK, x + w - 16, y + 20, CLOCK_PAL, 1);
      if (wrong && now - wrong < 1500) text(g, 'x', x + w - 14, y + 6, { color: PAL.red });
      // реакция над фишкой
      const r = [...ma.reacts].reverse().find((rr) => rr.slot === i && now - rr.at < 2000);
      if (r) {
        const ry = y + 50 - Math.min(10, (now - r.at) / 60);
        gx.panel(x + w / 2 - 16, ry, 32, 16, PAL.white, PAL.ink);
        text(g, this.t.reactions[r.r] ?? '', x + w / 2, ry + 4, { color: PAL.ink, outline: null, align: 'center' });
      }
    });
  }

  private drawMatch(now: number): void {
    if (this.practice?.review) return this.drawPractice(now);
    const ma = this.match;
    if (!ma) return;
    const gx = this.gx;
    const g = gx.g;
    // содержимое ~500 пикселей — посередине высокого экрана
    const top = Math.max(0, Math.floor((gx.h - 524) / 2));
    this.drawPlayers(4 + top, now);
    let y = 56 + top;
    // строка раунда и таймер
    const kindName = this.t.kind[ma.kind];
    const label = [this.t.big.round + ' ' + ma.n, kindName].filter(Boolean).join(' · ');
    const explain = ma.newbie || (!!ma.theme && ma.theme !== 'mix');
    if (ma.brief && !ma.view && !ma.over && !ma.out) return this.drawBrief(ma.brief, ma.kind, explain, ma.theme, label);
    if (ma.view && !ma.over) {
      const o = objective(this.t, this.lang, ma.view, ma.kind, explain, ma.theme);
      text(g, o.turn + ' · ' + o.goal, 12, y, { color: PAL.white });
    } else text(g, `${this.t.big.round} ${Math.max(1, ma.n)}${kindName ? ` · ${kindName}` : ''}`, 20, y, { color: ma.kind === 'normal' ? PAL.mist : PAL.yellow });
    if (ma.view && !ma.over) {
      const left = Math.max(0, ma.until - now);
      const ball = ma.kind === 'matchball';
      // последние 5 секунд: полоса толстеет на каждом ударе сердца
      const beat = !ma.newbie && left < 5000 && left % 1000 > 800 ? 2 : 0;
      text(g, `${Math.ceil(left / 1000)}`, W - 20, y - (beat ? 2 : 0), {
        color: !ma.newbie && left < 5000 ? PAL.red : ball ? PAL.yellow : PAL.white,
        align: 'right',
        scale: beat ? 2 : 1,
      });
      gx.box(BX, y + 11 - beat, BOARD_PX, 3 + beat * 2, PAL.ink);
      gx.box(BX, y + 11 - beat, Math.round((BOARD_PX * left) / ma.roundMs), 3 + beat * 2, !ma.newbie && left < 5000 ? PAL.red : ball ? PAL.yellow : PAL.amber);
    } else if (ma.over && ma.openAt > now) {
      // между раундами: «дальше через 3…2…1» на месте таймера
      const s = Math.ceil((ma.openAt - now) / 1000);
      if (s <= 3) text(g, `${this.t.nextIn} ${s}`, W - 20, y, { color: PAL.amber, align: 'right' });
    }
    if (!ma.newbie && ma.n > 0) this.countTick(now);
    y += 24;
    this.board.x = BX;
    this.board.y = y;
    this.board.draw(gx, now);
    // фора / ожидание доски
    if (!ma.n) {
      gx.box(BX, y, BOARD_PX, BOARD_PX, PAL.night);
      text(g, this.t.getReady, W / 2, y + 160, { color: PAL.amber, align: 'center', scale: 2 });
    } else if (!ma.view && ma.openAt > now && !(this.banner && now < this.banner.until)) this.drawCountdown(ma, y, now);
    if (now < this.board.frozenUntil) {
      gx.panel(80, y + 136, W - 160, 44, PAL.navy, PAL.cyan);
      text(g, this.t.big.frozen, W / 2, y + 144, { color: PAL.white, align: 'center' });
      text(g, `${this.t.iceTap} · ${this.t.frozenFor(fmtS(this.board.frozenUntil - now))}`, W / 2, y + 160, { color: PAL.cyan, scale: 1, align: 'center' });
    }
    y += BOARD_PX + 10;
    // подпись под доской: чей ход и задание
    const v = ma.view;
    const lowBanner = !!this.banner?.low && now < this.banner.until;
    if (lowBanner) {
      // подпись закрыта табличкой, реакции — под ней
    } else if (ma.out && !ma.over) text(g, this.t.big.out, W / 2, y, { color: PAL.slate, scale: 2, align: 'center' });
    else if (v) {
      const topic = ma.theme && ma.theme !== 'mix' ? this.t.themes[ma.theme] : '';
      text(g, [label, topic].filter(Boolean).join(' · '), W / 2, y, { color: PAL.white, align: 'center' });
      if (ma.newbie && ma.n <= 2 && !ma.over) para(g, this.t.newbieHint, 24, y + 14, W - 48, { color: PAL.mist, lh: 13 });
    }
    y += ma.over ? 64 : 40;
    // реакции — между раундами (подсказка новичку в это время не нужна)
    if (ma.over || !ma.view) {
      const rw = 52;
      const ry = Math.min(y, gx.h - 30);
      gx.box(0, ry - 4, W, 30, PAL.ink);
      for (let r = 0; r < REACTIONS; r++) this.ui.button(gx, `r${r}`, 20 + r * (rw + 2), ry, rw - 2, 22, this.t.reactions[r], () => this.send({ t: 'react', r }), 'ghost', 1);
    }
    this.drawBanner(now, lowBanner ? Math.min(this.board.y + BOARD_PX + 4, gx.h - 62) : this.board.y + 110);
    if (!ma.newbie) this.drawPressure(ma, now);
  }

  /**
   * Давление: последние 5 секунд — красные края экрана в такт сердцу; «Матчбол» — кино-полосы.
   * Серия от 3 побед — искры вокруг доски.
   */
  private drawPressure(ma: MatchState, now: number): void {
    const gx = this.gx;
    const live = ma.view && !ma.over;
    if (live && ma.kind === 'matchball') {
      gx.box(0, 0, W, 10, PAL.ink);
      gx.box(0, gx.h - 10, W, 10, PAL.ink);
      gx.box(0, 10, W, 1, PAL.yellow);
      gx.box(0, gx.h - 11, W, 1, PAL.yellow);
    }
    if (live) {
      const left = ma.until - now;
      if (left < 5000 && left > 0) {
        const k = (left % 1000) / 1000;
        const t = k > 0.8 ? 6 : k > 0.6 ? 4 : 2;
        const c = k > 0.8 ? PAL.red : PAL.wine;
        gx.box(0, 0, W, t, c);
        gx.box(0, gx.h - t, W, t, c);
        gx.box(0, 0, t, gx.h, c);
        gx.box(W - t, 0, t, gx.h, c);
      }
    }
    if (live && (ma.combo ?? 0) >= 3 && Math.floor(now / 380) !== this.sparkTick) {
      this.sparkTick = Math.floor(now / 380);
      const b = this.board;
      const side = this.sparkTick % 4;
      const sx = side === 0 ? b.x : side === 1 ? b.x + BOARD_PX : b.x + ((this.sparkTick * 97) % BOARD_PX);
      const sy = side >= 2 ? (side === 2 ? b.y : b.y + BOARD_PX) : b.y + ((this.sparkTick * 61) % BOARD_PX);
      fx.burst(sx, sy, now, 6, [PAL.yellow, PAL.amber, PAL.orange], 0.4);
    }
  }
  private sparkTick = 0;
  private ratingTick = 0;

  /**
   * До задачи: доска гаснет, посередине — крупные «3, 2, 1» с толчком на каждой секунде.
   * Фора дольше трёх секунд — табличка «Доска откроется через N».
   */
  private drawCountdown(ma: MatchState, y: number, now: number): void {
    const gx = this.gx;
    const g = gx.g;
    const left = ma.openAt - now;
    g.save();
    g.globalAlpha = 0.6;
    gx.box(BX, y, BOARD_PX, BOARD_PX, PAL.night);
    g.restore();
    const cy = y + BOARD_PX / 2;
    if (left > 3000) {
      gx.panel(70, cy - 25, W - 140, 50, PAL.night, PAL.amber);
      text(g, this.t.waitBoard, W / 2, cy - 15, { color: PAL.mist, align: 'center' });
      text(g, fmtS(left), W / 2, cy + 1, { color: PAL.white, scale: 2, align: 'center' });
      return;
    }
    const s = Math.ceil(left / 1000);
    // доля секунды, прошедшая с начала цифры: первые 120 мс цифра крупнее — толчок
    const el = 1000 - (left - (s - 1) * 1000);
    const big = el < 120 ? 12 : 10;
    const col = s === 1 ? PAL.red : s === 2 ? PAL.yellow : PAL.amber;
    text(g, ma.n === 0 ? this.t.getReady : this.t.big.round + ' ' + (ma.n + 1), W / 2, cy - 84, { color: PAL.white, scale: 2, align: 'center' });
    text(g, String(s), W / 2, cy - (big * 7) / 2 + 6, { color: col, scale: big, align: 'center' });
    // кольцо секунды — убывающая дуга вокруг цифры
    g.save();
    g.strokeStyle = col;
    g.lineWidth = 3;
    g.beginPath();
    g.arc(W / 2 - 3, cy - 3, 50, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - el / 1000));
    g.stroke();
    g.restore();
  }

  /** Щелчок и вибрация на каждой секунде отсчёта (3, 2, 1) — по разу. */
  private countTick(now: number): void {
    const ma = this.match;
    if (!ma || ma.openAt <= now || (ma.view && !ma.over)) return;
    const s = Math.ceil((ma.openAt - now) / 1000);
    const id = `${ma.n}:${s}`;
    if (s > 3 || ma.tick === id) return;
    ma.tick = id;
    audio().blip(s === 1 ? 12 : s === 2 ? 7 : 0, 0.08);
    haptic(s === 1 ? 'heavy' : 'light');
  }

  private drawBanner(now: number, y: number): void {
    const b = this.banner;
    if (!b || now > b.until) return;
    const gx = this.gx;
    const k = Math.min(1, (now - b.at) / 150);
    const w = Math.round((W - 20) * k);
    gx.panel(W / 2 - w / 2, y, w, b.sub ? 58 : 40, PAL.ink, b.color);
    if (k < 1) return;
    text(gx.g, b.title, W / 2, y + 10, { color: b.color, scale: 2, align: 'center' });
    if (b.sub) text(gx.g, b.sub, W / 2, y + 36, { color: PAL.white, align: 'center' });
  }

  /** Такт экрана итогов: true — ровно один раз, когда время дошло (звук и вибрация — по тактам). */
  private beats = new Set<string>();
  private beat(id: string, t: number, el: number): boolean {
    if (el < t || this.beats.has(id)) return false;
    this.beats.add(id);
    return true;
  }

  /**
   * Итоги матча — «живые», как в Массовке: строки въезжают по очереди со щелчком, рейтинг набегает с тиками
   * и вибрацией, полоса разряда заполняется (новый разряд — салют), задания отмечаются со звоном, стикеры
   * выпрыгивают. Кнопки доступны сразу — ждать не обязательно.
   */
  private drawResult(now: number): void {
    const r = this.result;
    const ma = this.match;
    if (!r || !ma) return;
    const gx = this.gx;
    const g = gx.g;
    const el = now - r.at;
    const won = r.winner === ma.slot;
    const order = r.rows.map((row, i) => ({ ...row, i })).sort((a, b) => b.score - a.score);
    const place = order.findIndex((o) => o.i === ma.slot) + 1;
    const top = Math.max(0, Math.floor((gx.h - 640) / 3));
    let y = 16 + top;
    // заголовок падает сверху
    const drop = Math.round(Math.max(0, 1 - el / 260) * -40);
    text(g, won ? this.t.big.win : this.t.place(place).toUpperCase(), W / 2, y + drop, { scale: 3, color: won ? PAL.yellow : PAL.mist, align: 'center' });
    if (won && this.beat('title', 200, el)) {
      fx.burst(W / 2, y + 12, now, 50);
      fx.shake(now, 2, 220);
    }
    if (ma.independent || (ma.firstMate && ma.newbie)) {
      const ru = this.lang === 'ru';
      const badge = ma.firstMate && ma.newbie ? (ru ? 'Мат!' : 'Mate!') : '';
      const solved = ma.independent ? (ru ? 'Без подсказки — ' : 'Unaided — ') + ma.independent : '';
      text(g, [badge, solved].filter(Boolean).join(' · '), W / 2, y + 26, { color: PAL.green, align: 'center' });
    }
    y += 40;
    // Награды появляются позже кнопок. Оставляем кнопки на месте даже на экране 360×520.
    const pm = this.finalGiveaway();
    const compact = !!pm && gx.h < 620;
    const by = gx.h - (compact ? 88 : 104);
    const bottom = by - (pm ? 38 : 0);
    const rowH = gx.h < 620 ? 30 : 40;
    const pad = (rowH - 22) / 2;
    let t = 350;
    order.forEach((o, k) => {
      const at = t + k * 220;
      if (el < at) return;
      if (this.beat(`row${k}`, at, el)) {
        audio().blip(order.length - k);
        haptic('light');
      }
      const slide = Math.round(Math.max(0, 1 - (el - at) / 180) * W);
      const x = 16 + slide;
      gx.panel(x, y + k * rowH, W - 32, rowH - 5, o.i === ma.slot ? PAL.dusk : PAL.night, PLAYER_COLORS[o.i] ?? PAL.white);
      text(g, `${k + 1}`, x + 10, y + k * rowH + pad, { color: k === 0 ? PAL.yellow : PAL.amber, scale: 2 });
      text(g, [...o.nick].slice(0, 10).join(''), x + 34, y + k * rowH + pad, { color: PAL.white, scale: 2 });
      if (o.fastest) text(g, `${fmtS(o.fastest)} ${this.t.s}`, x + W - 82, y + k * rowH + pad + 4, { color: PAL.slate, align: 'right' });
      text(g, String(o.score), x + W - 42, y + k * rowH + pad, { color: PAL.white, scale: 2, align: 'right' });
    });
    y += order.length * rowH + 6;
    t += order.length * 220 + 150;
    const m = r.mine;
    if (m && el >= t) {
      // рейтинг набегает: 1.2 секунды, тик на каждый шаг, вибрация через раз
      const d = Math.round(m.rating - m.rating0);
      const dur = Math.min(1400, 300 + Math.abs(d) * 12);
      const k = Math.min(1, (el - t) / dur);
      const e = 1 - (1 - k) * (1 - k);
      const shown = Math.round(m.rating0 + (m.rating - m.rating0) * e);
      const step = Math.floor(e * 16);
      if (k < 1 && this.beat(`tick${step}`, t, el)) {
        audio().blip(step, 0.04);
        if (step % 2 === 0) haptic('light');
      }
      gx.panel(16, y, W - 32, 60, PAL.night, k >= 1 && d > 0 ? PAL.green : PAL.dusk);
      const piece = PIECES[shown >= m.rating ? m.rank : m.rank0] ?? 'p';
      g.drawImage(pieceSprite(piece, 'w'), 24, y + 14);
      text(g, this.t.ratingDelta, 56, y + 8, { color: PAL.slate });
      text(g, String(shown), 56, y + 22, { color: PAL.white, scale: 2 });
      // разница выпрыгивает в конце
      if (k >= 1) {
        if (this.beat('delta', t + dur, el)) {
          audio().play(d >= 0 ? 'roundWin' : 'roundLose');
          haptic(d >= 0 ? 'success' : 'warning');
          if (d > 0) fx.float(`+${d}`, W - 60, y + 6, now, PAL.green, 2, 900, 14);
        }
        const pop = el - t - dur < 120 ? 4 : 0;
        text(g, `${d >= 0 ? '+' : ''}${d}`, W - 26, y + 16 - pop, { color: d >= 0 ? PAL.green : PAL.red, scale: 3, align: 'right' });
      }
      // полоса до следующего разряда
      const rp = rankProgress(shown);
      gx.box(56, y + 44, 196, 8, PAL.ink);
      gx.box(57, y + 45, Math.round(194 * rp), 6, PAL.amber);
      if (rp > 0.02) gx.box(57, y + 45, Math.round(194 * rp), 1, PAL.yellow);
      y += 66;
      // новый разряд — салют и строка
      if (m.rank > m.rank0 && el >= t + dur) {
        if (this.beat('rank', t + dur + 150, el)) {
          audio().play('matchWin');
          haptic('heavy');
          fx.burst(W / 2, y, now, 60, [PAL.yellow, PAL.amber, PAL.white]);
          fx.ring(W / 2, y, now, PAL.yellow, 10, 120, 600);
        }
        text(g, `${this.t.rankUp} ${this.t.ranks[m.rank] ?? ''}`, W / 2, y, { color: (now >> 8) % 2 ? PAL.yellow : PAL.white, align: 'center', scale: 1 });
        y += 14;
      }
      t += dur + (m.rank > m.rank0 ? 600 : 250);
      // серия
      if (el >= t) {
        if (this.beat('streak', t, el)) {
          audio().ding(0);
          haptic('light');
        }
        drawMask(g, FLAME, 20, y, FLAME_PAL, 2);
        text(g, this.t.streak(m.streak), 44, y + 6, { color: PAL.orange, scale: 2 });
        if (m.streakSaved) text(g, this.t.streakSaved, 20, y + 26, { color: PAL.cyan });
        y += m.streakSaved ? 40 : 28;
      }
      t += 300;
      // задания дня: отмечаются по одному
      m.plan.forEach((p, i) => {
        const at = t + i * 280;
        if (el < at) return;
        const done = p.n >= p.goal;
        if (done && this.beat(`plan${i}`, at, el)) {
          audio().ding(i + 1);
          haptic('success');
          fx.burst(28, y + i * 18 + 4, now, 10, [PAL.green, PAL.white], 0.5);
        }
        const fresh = done && el - at < 200;
        drawMask(g, done ? CHECK_MARK : DASH_MARK, 20, y + i * 18 - (fresh ? 2 : 0), done ? { o: PAL.ink, '#': PAL.green } : { o: PAL.ink, '#': PAL.steel }, 2);
        text(g, `${this.t.task[p.id] ?? p.id}${p.goal > 1 ? ` ${Math.min(p.n, p.goal)}/${p.goal}` : ''}`, 42, y + i * 18 + 3, { color: done ? PAL.green : PAL.mist });
      });
      y += m.plan.length * 18 + 4;
      t += m.plan.length * 280;
      // билеты «Новогоднего розыгрыша» за партию
      if (!pm && m.pmGain && el >= t) {
        if (this.beat('pm', t, el)) {
          audio().ding(4);
          haptic('success');
        }
        drawMask(g, TICKET, 20, y, TICKET_PAL, 2);
        text(g, this.t.pm.gain(m.pmGain), 46, y + 3, { color: PAL.amber });
        y += 20;
      }
      if (!pm && m.pmGain) t += 300;
      // стикеры выпрыгивают
      if (m.stickers.length && el >= t) {
        if (bottom - y >= 54) {
          text(g, this.t.newStickers, 20, y, { color: PAL.yellow });
          y += 12;
        }
        const size = Math.min(68, bottom - y - 6);
        m.stickers.slice(0, 5).forEach((id, i) => {
          const at = t + 200 + i * 260;
          if (el < at) return;
          if (this.beat(`st${i}`, at, el)) {
            audio().play('sticker');
            haptic('light');
          }
          const k2 = Math.min(1, (el - at) / 260);
          const jump = Math.round(Math.sin(k2 * Math.PI) * 14);
          const bob = k2 >= 1 ? Math.round(Math.sin(now / 200 + i) * 2) : 0;
          g.drawImage(this.stickerTile(id, 68), 12 + i * 68, y - jump + bob, size, size);
        });
      }
    }
    const secondY = gx.h - 48;
    this.ui.button(gx, 'again', 16, by, W - 32, compact ? 34 : 48, this.t.big.again, () => this.send({ t: 'again' }), 'main');
    // «Видео партии» — рядом с «В меню», пока монтируется — неактивна с надписью «Монтаж…»
    const rp = this.replay;
    if (rp && (rp.state === 'making' || rp.state === 'ready')) {
      const hw = Math.floor((W - 40) / 2);
      this.ui.button(gx, 'menu', 16, secondY, hw, 40, this.t.big.menu, () => this.back());
      const ready = rp.state === 'ready' && !!rp.id;
      this.ui.button(gx, 'video', W - 16 - hw, secondY, hw, 40, ready ? this.t.replay.button : this.t.replay.making, () => this.showReplay(), ready ? 'main' : 'second', 2, !ready);
    } else this.ui.button(gx, 'menu', 16, secondY, W - 32, 40, this.t.big.menu, () => this.back());
    if (pm) this.drawPrizeButton(pm, bottom, m?.pmGain);
  }

  /** Открыть «Видео партии»: окно с роликом и кнопками; музыка игры молчит, пока окно открыто. */
  private showReplay(): void {
    const id = this.replay?.id;
    if (!id) return;
    audio().music(null);
    openReplay({
      id,
      t: this.t,
      onSend: () => {
        const q = `v_${id}`;
        const textS = this.t.replay.storyText;
        if (!canShareCard()) {
          if (!share('s_replay', this.bot, textS)) this.say(textS);
          return;
        }
        this.sharing = { q, text: textS, plain: textS };
        this.send({ t: 'share', q });
      },
      onClose: () => {
        backButton(() => this.back());
        audio().music('menu');
      },
    });
  }

  private drawRun(now: number): void {
    if (this.preparing) return this.drawBrief(this.preparing);
    const r = this.run;
    if (!r) return;
    const gx = this.gx;
    const g = gx.g;
    this.backBtn();
    const top = Math.max(0, Math.floor((gx.h - 484) / 2));
    this.header(r.kind === 'daily' ? this.t.dailyTitle : this.t.challengeTitle);
    let y = 42 + top;
    text(g, this.t.runOf(r.i + 1, r.of), 20, y, { color: PAL.mist });
    const ms = r.base + (now - r.shownAt) + r.penalties * 5000;
    text(g, `${fmtS(ms)} ${this.t.s}`, W - 20, y - 4, { color: PAL.white, scale: 2, align: 'right' });
    // призрак: время соперника к концу этой задачи
    if (r.ghost) {
      const gt = r.ghost.slice(0, r.i + 1).reduce((a, b) => a + b, 0);
      const ahead = ms < gt;
      text(g, `${this.t.ghost}: ${fmtS(gt)} ${this.t.s}`, W - 20, y + 14, { color: ahead ? PAL.green : PAL.red, align: 'right' });
    }
    // шкала задач: только что решённая вспыхивает и подпрыгивает
    const fresh = now - r.shownAt;
    for (let i = 0; i < r.of; i++) {
      const pop = i === r.i - 1 && fresh < 500;
      gx.box(20 + i * 14 - (pop ? 1 : 0), y + 14 - (pop ? 2 : 0), 10 + (pop ? 2 : 0), 6 + (pop ? 2 : 0), pop && (fresh >> 6) % 2 === 0 ? PAL.white : i < r.i ? PAL.green : i === r.i ? PAL.amber : PAL.dusk);
    }
    const o = objective(this.t, this.lang, r.view);
    text(g, o.turn + ' · ' + o.goal, W / 2, y + 32, { color: PAL.white, align: 'center' });
    y += 52;
    this.board.x = BX;
    this.board.y = y;
    this.board.draw(gx, now);
  }

  private drawRunDone(): void {
    const r = this.runDone;
    if (!r) return;
    const gx = this.gx;
    const g = gx.g;
    this.header(r.kind === 'daily' ? this.t.dailyTitle : this.t.challengeTitle);
    // всё крупно и по центру экрана: время — главное, под ним ошибки и итог
    const pm = this.finalGiveaway();
    const body = 150 + (pm ? 42 : r.pmGain ? 18 : 0) + (r.vs || r.kind === 'daily' ? 64 : 0) + (r.kind === 'daily' ? 100 : r.vsCode ? 52 : 0) + (r.code ? 130 : 0);
    let y = Math.max(52, Math.floor((gx.h - 60 - body) / 2));
    gx.panel(16, y, W - 32, 120, PAL.night, PAL.dusk);
    text(g, this.t.yourTime, W / 2, y + 12, { color: PAL.mist, scale: 2, align: 'center' });
    text(g, `${fmtS(r.ms)} ${this.t.s}`, W / 2, y + 38, { color: PAL.white, scale: 4, align: 'center' });
    text(g, this.t.wrongs(r.wrongs), W / 2, y + 90, { color: r.wrongs ? PAL.coral : PAL.green, scale: 2, align: 'center' });
    y += 136;
    if (!pm && r.pmGain) {
      const s = this.t.pm.gain(r.pmGain);
      const sx = Math.round(W / 2 - (measure(s, 1) + 26) / 2);
      drawMask(g, TICKET, sx, y - 6, TICKET_PAL, 2);
      text(g, s, sx + 26, y - 3, { color: PAL.amber });
      y += 18;
    }
    if (r.vs) {
      const beat = r.ms < r.vs.ms;
      const vt = beat ? this.t.beat : this.t.lost;
      text(g, vt, W / 2, y, { color: beat ? PAL.green : PAL.red, scale: measure(vt, 3) <= W - 24 ? 3 : 2, align: 'center' });
      text(g, `${r.vs.nick}: ${fmtS(r.vs.ms)} ${this.t.s}`, W / 2, y + 32, { color: PAL.mist, scale: 2, align: 'center' });
      y += 64;
    } else if (r.kind === 'daily') {
      drawMask(g, BOLT, W / 2 - 8, y - 4, BOLT_PAL, 2);
      text(g, this.t.dailyDone(r.place, r.of), W / 2, y + 30, { color: PAL.amber, scale: 2, align: 'center' });
      y += 64;
      this.ui.button(gx, 'brag', 16, y, W - 32, 44, this.t.big.brag, () => {
        const textS = this.t.dailyText(fmtS(r.ms), r.place, r.of);
        this.shareResult('d', () => {
          if (!share('daily', this.bot, textS)) this.say(textS);
        });
      }, 'main');
      this.ui.button(gx, 'table', 16, y + 52, W - 32, 40, this.t.big.table, () => this.openBoard(), 'second');
      y += 100;
    }
    if (r.code) {
      y += para(g, this.t.challengeHint, 24, y, W - 48, { color: PAL.white, scale: 2, lh: 20 }) + 12;
      const code = r.code;
      this.ui.button(gx, 'share', 16, y, W - 32, 52, this.t.big.share, () => {
        this.shareResult(`c_${code}`, () => this.invite(`c_${code}`, this.t.challengeText(fmtS(r.ms)), code));
      }, 'main');
      y += 60;
    } else if (r.vs && r.vsCode) {
      // ответ на вызов: картинка «мой ответ» с тем же вызовом — его может принять любой в чате
      const code = r.vsCode;
      const vs = r.vs;
      this.ui.button(gx, 'brag', 16, y, W - 32, 44, this.t.big.brag, () => {
        this.shareResult(`c_${code}`, () => this.invite(`c_${code}`, this.t.answerText(fmtS(r.ms), vs.nick, fmtS(vs.ms)), code));
      }, 'main');
      y += 52;
    }
    const my = Math.max(y + (pm ? 48 : 12), gx.h - 60);
    if (r.kind === 'challenge') {
      // вызов: сразу новый, без захода в меню; «В меню» — рядом
      const half = Math.floor((W - 32 - 8) / 2);
      this.ui.button(gx, 'runAgain', 16, my, half, 44, this.t.big.runAgain, () => this.send({ t: 'challenge' }), 'second');
      this.ui.button(gx, 'menu', 16 + half + 8, my, half, 44, this.t.big.menu, () => this.back(), 'ghost');
    } else this.ui.button(gx, 'menu', 16, my, W - 32, 44, this.t.big.menu, () => this.back());
    if (pm) this.drawPrizeButton(pm, my - 40, r.pmGain);
  }

  /** Таблица дня: свежая — с сервера (место меняется, пока другие решают). */
  private openBoard(): void {
    this.boardWanted = true;
    this.send({ t: 'board' });
  }

  /** Таблица Задачника дня: весь клуб или друзья; своя строка — янтарная. */
  private drawBoard(): void {
    const b = this.dayBoard;
    if (!b) return;
    const gx = this.gx;
    const g = gx.g;
    this.backBtn();
    this.header(this.t.dailyTitle);
    const rowH = 26;
    const rows = this.boardTab === 'all' ? b.top : b.friends;
    // место под полную таблицу (10 и своя строка) — вкладки не прыгают при переключении
    const body = 56 + 11 * rowH + 8;
    let y = 40 + Math.max(0, Math.floor((gx.h - 100 - body) / 2));
    text(g, this.t.boardOf(b.of), W / 2, y, { color: PAL.mist, align: 'center' });
    y += 16;
    const half = Math.floor((W - 40) / 2);
    const tabs: ['all' | 'friends', string][] = [['all', this.t.boardAll], ['friends', this.t.boardFriends]];
    tabs.forEach(([id, label], i) => this.ui.button(gx, `tab${id}`, 20 + i * (half + 0), y, half - 4, 28, label, () => (this.boardTab = id), this.boardTab === id ? 'chipOn' : 'chip', 1));
    y += 40;
    const todo = this.boardTab === 'friends' ? (b.todo ?? []) : [];
    const lonely = this.boardTab === 'friends' && rows.length <= 1 && !todo.length;
    if (!rows.length || lonely) {
      const h = para(g, lonely ? this.t.boardNoFriends : this.t.boardEmpty, 30, y + 8, W - 60, { color: PAL.mist, scale: 2, lh: 20 });
      y += h + 24;
      if (lonely) {
        this.ui.button(gx, 'bchallenge', 20, y, W - 40, 40, this.t.big.challenge, () => this.send({ t: 'challenge' }), 'second');
        y += 48;
      }
    }
    if (!lonely)
      rows.forEach((r, i) => {
        // своя строка ниже десятки — с отступом, как «…»
        const gap = i > 0 && r.place > rows[i - 1].place + 1 ? 8 : 0;
        y += gap;
        const medal = r.place === 1 ? PAL.yellow : r.place === 2 ? PAL.white : r.place === 3 ? PAL.orange : PAL.slate;
        gx.panel(16, y, W - 32, rowH - 4, r.me ? PAL.dusk : PAL.night, r.me ? PAL.amber : PAL.ink);
        text(g, String(r.place), 40, y + 7, { color: medal, align: 'right' });
        text(g, [...r.nick].slice(0, 22).join(''), 52, y + 7, { color: r.me ? PAL.amber : PAL.white });
        text(g, `${fmtS(r.ms)} ${this.t.s}`, W - 26, y + 7, { color: r.me ? PAL.amber : PAL.mist, align: 'right' });
        y += rowH;
      });
    // друзья, что сегодня ещё не решали: без места и времени, тусклые
    for (const nick of todo.slice(0, Math.max(0, 11 - rows.length))) {
      gx.panel(16, y, W - 32, rowH - 4, PAL.night, PAL.ink);
      text(g, '-', 40, y + 7, { color: PAL.slate, align: 'right' });
      text(g, [...nick].slice(0, 22).join(''), 52, y + 7, { color: PAL.mist });
      text(g, this.t.boardNotYet, W - 26, y + 7, { color: PAL.slate, align: 'right' });
      y += rowH;
    }
    const done = !!this.me?.daily;
    const by = Math.max(y + 12, gx.h - 60);
    if (done) this.ui.button(gx, 'menu', 16, by, W - 32, 44, this.t.big.menu, () => this.back());
    else this.ui.button(gx, 'solve', 16, by, W - 32, 44, this.t.big.solve, () => this.send({ t: 'daily' }), 'main');
  }

  private sticker(id: string): HTMLCanvasElement {
    let c = this.stickerCache.get(id);
    if (!c) {
      const cv = canvas(STICKER, STICKER);
      drawSticker(cv.g, id, this.t);
      c = cv.c;
      this.stickerCache.set(id, c);
    }
    return c;
  }

  /** Плитка стикера для сетки: подпись — родным шрифтом, читается на телефоне. */
  private stickerTile(id: string, size: number): HTMLCanvasElement {
    const key = `${id}@${size}`;
    let c = this.stickerCache.get(key);
    if (!c) {
      const cv = canvas(size, size);
      drawStickerTile(cv.g, id, this.t, size);
      c = cv.c;
      this.stickerCache.set(key, c);
    }
    return c;
  }

  private badge(id: string): HTMLCanvasElement {
    let c = this.badgeCache.get(id);
    if (!c) {
      const cv = canvas(50, 50);
      drawBadge(cv.g, id);
      c = cv.c;
      this.badgeCache.set(id, c);
    }
    return c;
  }

  private drawStickers(): void {
    const gx = this.gx;
    const g = gx.g;
    this.backBtn();
    this.header(this.t.stickers);
    text(g, this.t.stickersHint, W / 2, 42, { color: PAL.mist, align: 'center' });
    const have = this.me?.stickers ?? [];
    if (!have.length) {
      para(g, this.t.noStickers, 30, 120, W - 60, { color: PAL.mist, scale: 2, lh: 20 });
      g.drawImage(this.sticker('lure'), W / 2 - 64, 170);
      return;
    }
    const list = [...have, 'lure'];
    const size = 80;
    list.forEach((id, i) => {
      const x = 20 + (i % 4) * size;
      const y = 60 + Math.floor(i / 4) * size;
      g.drawImage(this.stickerTile(id, 76), x, y);
    });
    const pack = this.pack;
    if (pack) this.ui.button(gx, 'pack', 20, gx.h - 50, W - 40, 34, this.t.openPack, () => openLink(`https://t.me/addstickers/${pack}`), 'main', 1);
  }

  private drawBadges(): void {
    const gx = this.gx;
    const g = gx.g;
    this.backBtn();
    const top = Math.max(0, Math.floor((gx.h - 560) / 2));
    this.header(this.t.badges);
    text(g, this.t.badgesHint, W / 2, 42, { color: PAL.mist, align: 'center' });
    const open = new Set(this.me?.badges ?? []);
    const ids = Object.keys(this.t.badge);
    const rh = Math.min(54, Math.floor((gx.h - 90 - top) / ids.length) - 4);
    ids.forEach((id, i) => {
      const y = 58 + top / 2 + i * (rh + 4);
      const on = open.has(id);
      const eid = this.emoji[id];
      gx.panel(12, y, W - 24, rh, on ? PAL.night : PAL.ink, on ? PAL.amber : PAL.dusk);
      g.drawImage(this.badge(id), 0, 0, 50, 50, 18, y + Math.floor((rh - 40) / 2), 40, 40);
      text(g, this.t.badge[id], 66, y + 8, { color: on ? PAL.white : PAL.slate });
      if (!on) text(g, this.t.locked, 66, y + rh - 16, { color: PAL.steel });
      else if (!eid) text(g, this.t.badgeSoon, 66, y + rh - 16, { color: PAL.slate });
      // открыт и набор значков готов — кнопка «Поставить» (и вся строка нажимается)
      if (on && eid) {
        const set = () => void setStatus(eid).then((ok) => this.say(ok ? this.t.statusSet : this.t.needPremium, 3500));
        this.ui.add({ id: `row${id}`, x: 12, y, w: W - 24, h: rh, on: set });
        this.ui.button(gx, `b${id}`, W - 118, y + Math.floor((rh - 28) / 2), 98, 28, this.t.setStatus, set, 'main', 1);
      }
    });
  }
}

export { SQ };
