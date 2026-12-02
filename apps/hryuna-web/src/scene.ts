import * as Phaser from 'phaser';
import { PAL } from '@kto/assets';
import {
  ABIL_CD,
  ABIL_DUR,
  B,
  GRASS,
  HRY_DICTS,
  MH,
  MAX_YARDS,
  MW,
  POP_MAX,
  STRUCTS,
  T,
  TRAIN,
  U,
  UPG,
  advance,
  applyFrame,
  canPlaceRaw,
  harvCap,
  hfmt,
  msgText,
  newGame,
  allied,
  ownBlds,
  power,
  shadowGame,
  tileOf,
} from '@kto/hryuna-core';
import type { BldKind, Cmd, Ent, Game, GameEvent, GameSettings, HDict, HFrame, MsgKey, PlayerSpec, TipId, Unit } from '@kto/hryuna-core';
import { registerFonts } from './font';
import { DAILY_BONUS, GOALS_N, botsChoice, goalReached, isLocked, ladderSettings, levelOf, loadProgress, recordMatch, setBots } from './progress';
import type { BotsLevel, SoloMode } from './progress';
import { getAudio } from './sound/audio';
import type { HSfx } from './sound/synth';
import { HRY_MUSIC } from './music';
import {
  BLD_KEY,
  BLD_RISE,
  ICON_KEY,
  SCALE,
  TILE,
  TINY_CHARS,
  UNIT_KEY,
  buildArt,
  drawTile,
  drawTruffles,
  teamColor,
  tinyFontSheet,
  truffleStage,
} from './art';
import type { IconId } from './art';

/**
 * Сцена «Хрюны»: песочница против трёх ботов без сервера. Экран 180×320 (как у Массовки):
 * сверху ресурсы, посередине карта, снизу панель команд и мини-карта.
 */

export const W = 180;
export const H = 320;
const TOP = 12;
const PANEL_Y = 256;
const MAP_PX = MW * TILE;
const CHUNK = 16; // клеток в куске земли
const CHUNKS = MW / CHUNK;
const MINI = 48;
const MINI_X = W - MINI - 3;
const MINI_Y = PANEL_Y + 6;
const BTN_W = 24;
const BTN_H = 22;
const BTN_X = 3;
const BTN_Y = PANEL_Y + 14;
/** Перенос строк подсказки: Phaser считает ширину без letterSpacing(-2), глиф 10 → на деле 8. */
const TIP_WRAP = Math.floor(((W - 8) * 10) / 8);
const SLOTS = 10;
/** Фишки отрядов 1-2-3 у левого края поля. */
const SQ_X = 2;
const SQ_Y = TOP + 34;
const SQ_W = 13;
const SQ_H = 15;
const SQ_STEP = 18;
/** Кнопка способности клана — справа над панелью. */
const AB_S = 22;
const AB_X = W - AB_S - 3;
const AB_Y = PANEL_Y - AB_S - 18;
/** Значок способности по клану: рывок, жатва, стены, ярость. */
const AB_ICON: IconId[] = ['move', 'truffle', 'fix', 'attack'];
const Z_FOG = 20000;
const Z_FX = 19000;
const Z_UI = 30000;

/** Сообщения, у которых есть свой звук (остальные — только текстом). */
const MSG_SFX: Partial<Record<MsgKey, HSfx>> = {
  baseAttacked: 'hAlarm',
  harvAttacked: 'hAlarm',
  bldReady: 'hReady',
  upg2: 'hReady',
  upg3: 'hReady',
  wolfOut: 'hHowl',
  bossOut: 'hHowl',
  bossRage: 'hHowl',
  wolfSlain: 'hReady',
  bossDown: 'hReady',
};

export interface HryInit {
  fontFamily: string;
  lang: 'ru' | 'en';
  /** Ускорение времени для проверок (?dev&speed=8). */
  speed?: number;
  /** Без тумана (?dev&reveal) — смотреть бои ботов. */
  reveal?: boolean;
  /** Выйти в главное меню (кнопка «Меню» в итогах). Нет — кнопки нет. */
  onExit?: () => void;
  /** Сетевой матч: «Ещё раз» — в лобби комнаты (итоги, хозяин начинает новый). */
  onAgain?: () => void;
  /** Сетевой матч: считает сервер, сцена только рисует кадры и шлёт приказы (net.ts). */
  net?: NetMatch;
  /** Матч с ботами: обычный, быстрый бой, испытание (progress.ts). */
  mode?: SoloMode;
}

/** Матч на сервере глазами сцены. */
export interface NetMatch {
  start: { seed: number; players: PlayerSpec[]; settings: GameSettings; slot: number };
  /** Кадры с прошлого раза (10 в секунду). */
  take(): HFrame[];
  send(c: Cmd): void;
}

/** Подсказка над панелью: имя и цена, что даёт, почему нельзя. */
interface Tip {
  h: string;
  b: string;
  r?: string;
}

interface BtnSpec {
  icon: IconId;
  label?: string;
  /** Цвет подписи: жёлтый — число в очереди. */
  labelC?: 'white' | 'yellow';
  tip?: Tip;
  /** Совет новичку: мигающая точка в углу. */
  hot?: boolean;
  on?: () => void;
  off?: boolean;
  lit?: boolean;
  /** 0..1 — полоса прогресса снизу. */
  prog?: number;
}

interface BtnSlot {
  bg: Phaser.GameObjects.Rectangle;
  icon: Phaser.GameObjects.Image;
  txt: Phaser.GameObjects.BitmapText;
  bar: Phaser.GameObjects.Rectangle;
  spec: BtnSpec | null;
}

interface Fx {
  k: 'shot' | 'hit' | 'die' | 'dust' | 'ring' | 'mark';
  x: number;
  y: number;
  x2?: number;
  y2?: number;
  p?: number;
  s?: number;
  t0: number;
  dur: number;
  c?: string;
}

type Gesture = { sx: number; sy: number; lx: number; ly: number; moved: boolean; long: boolean; timer: number; mini: boolean } | null;

export class HryScene extends Phaser.Scene {
  private init0!: HryInit;
  private d!: HDict;
  G!: Game;
  slot = 0;
  private speed = 1;
  private acc = 0;
  private prev = new Map<number, [number, number]>();
  private pending: [number, Cmd][] = [];
  /** Сетевой матч: когда пришёл последний кадр (для плавного движения между кадрами), центрирован ли дом. */
  private frameAt = 0;
  private centered = false;
  private sprites = new Map<number, Phaser.GameObjects.Image>();
  private chunkTex: Phaser.Textures.CanvasTexture[] = [];
  private chunkDirty = new Set<number>();
  private truStage = new Uint8Array(MW * MH);
  private vis = new Uint8Array(MW * MH);
  private explored = new Uint8Array(MW * MH);
  private fogTex!: Phaser.Textures.CanvasTexture;
  private miniTex!: Phaser.Textures.CanvasTexture;
  private miniBase!: ImageData;
  private under!: Phaser.GameObjects.Graphics;
  private over!: Phaser.GameObjects.Graphics;
  private fxG!: Phaser.GameObjects.Graphics;
  private ui!: Phaser.GameObjects.Graphics;
  private fx: Fx[] = [];
  private sel = new Set<number>();
  private selB = 0;
  private selE = 0;
  private placing: { k: BldKind; tx: number; ty: number } | null = null;
  private ghost: Phaser.GameObjects.Image | null = null;
  private gest: Gesture = null;
  private lastTap = { t: 0, kind: '' };
  private box: [number, number, number, number] | null = null;
  private slots: BtnSlot[] = [];
  private title!: Phaser.GameObjects.BitmapText;
  private hudCred!: Phaser.GameObjects.BitmapText;
  private hudPop!: Phaser.GameObjects.BitmapText;
  private hudTime!: Phaser.GameObjects.BitmapText;
  private toastT!: Phaser.GameObjects.BitmapText;
  private toasts: { s: string; until: number; tone: string }[] = [];
  private tipBg!: Phaser.GameObjects.Graphics;
  private tipH!: Phaser.GameObjects.BitmapText;
  private tipB!: Phaser.GameObjects.BitmapText;
  private tipR!: Phaser.GameObjects.BitmapText;
  private tipUntil = 0;
  private placeTip = false;
  private hotG!: Phaser.GameObjects.Graphics;
  /** Приказ для следующего тапа: am — атака по пути (как обычно), go — просто идти (один раз). */
  private order: 'am' | 'go' = 'am';
  private audio = getAudio();
  private muteBtn!: Phaser.GameObjects.Image;
  /** Сколько своих бойцов: стало больше — «хрю-хрю», отряд готов. */
  private myArmy = 0;
  private mood = 0;
  private bossBar!: Phaser.GameObjects.Graphics;
  private overlay: Phaser.GameObjects.GameObject[] = [];
  private started = false;
  private ended = false;
  private clan = 0;
  private bots: BotsLevel = 1;
  /** Сколько матчей сыграно до этого (постепенное открытие юнитов и построек — только с ботами). */
  private played = 99;
  /** Цели первых матчей: сколько пройдено (только матч с ботами), строка над панелью. */
  private goal = GOALS_N;
  private goalT!: Phaser.GameObjects.BitmapText;
  private goalBg!: Phaser.GameObjects.Graphics;
  /** Предупреждения о финале уже показаны: 3 минуты, 1 минута. */
  private warned = 0;
  /** Где атакуют (мир, пиксели сцены) и до какого времени показывать стрелку к месту. */
  private alert: { x: number; y: number; until: number } | null = null;
  private alertG!: Phaser.GameObjects.Graphics;
  /** Куда сейчас смотрит стрелка (экран) — тап рядом переносит камеру. */
  private alertAt: [number, number] | null = null;
  private speedBtn: Phaser.GameObjects.BitmapText | null = null;
  /** Отряды 1-2-3: id своих юнитов; фишки у левого края поля. */
  private squads: number[][] = [[], [], []];
  private squadG!: Phaser.GameObjects.Graphics;
  private squadT: Phaser.GameObjects.BitmapText[] = [];
  private abilG!: Phaser.GameObjects.Graphics;
  private abilI!: Phaser.GameObjects.Image;

  constructor() {
    super('hryuna');
  }

  init(data: HryInit): void {
    this.init0 = data;
    this.d = HRY_DICTS[data.lang];
    this.speed = data.speed || 1;
  }

  create(): void {
    registerFonts(this, this.init0.fontFamily);
    if (!this.textures.exists(ICON_KEY('ok'))) {
      buildArt({ add: (k, c) => this.textures.addCanvas(k, c) });
      for (const [name, col] of [
        ['white', PAL.white],
        ['yellow', PAL.yellow],
        ['red', PAL.red],
        ['mist', PAL.mist],
      ] as const) {
        const key = 'tiny-' + name;
        this.textures.addCanvas(key, tinyFontSheet(col));
        const data = Phaser.GameObjects.RetroFont.Parse(this, {
          image: key,
          width: 5,
          height: 7,
          chars: TINY_CHARS,
          charsPerRow: TINY_CHARS.length,
          'spacing.x': 0,
          'spacing.y': 0,
          'offset.x': 0,
          'offset.y': 0,
          lineSpacing: 0,
        } as unknown as Phaser.Types.GameObjects.BitmapText.RetroFontConfig);
        this.cache.bitmapFont.add(key, data);
      }
    }
    this.cameras.main.setBackgroundColor(PAL.ink);
    this.input.addPointer(1);
    this.buildUi();
    if (this.init0.net) this.startNet(this.init0.net);
    else this.showStart();
    (window as unknown as { __hry: HryScene }).__hry = this;
  }

  /* ---------- Старт и финал ---------- */

  private text(x: number, y: number, s: string, color = 'sand'): Phaser.GameObjects.BitmapText {
    return this.add.bitmapText(x, y, 'px-' + color, s).setLetterSpacing(-2).setScrollFactor(0).setDepth(Z_UI + 2);
  }

  private tiny(x: number, y: number, s: string, color = 'white'): Phaser.GameObjects.BitmapText {
    return this.add.bitmapText(x, y, 'tiny-' + color, s).setLetterSpacing(-1).setScrollFactor(0).setDepth(Z_UI + 3);
  }

  private clearOverlay(): void {
    for (const o of this.overlay) o.destroy();
    this.overlay = [];
  }

  private showStart(): void {
    const g = this.add.graphics().setScrollFactor(0).setDepth(Z_UI + 10);
    g.fillStyle(Phaser.Display.Color.HexStringToColor(PAL.ink).color, 1).fillRect(0, 0, W, H);
    this.overlay.push(g);
    const t = this.text(W / 2, 22, this.d.title, 'yellow').setOrigin(0.5, 0).setScale(2).setDepth(Z_UI + 11);
    this.overlay.push(t);
    const sub = this.text(W / 2, 48, this.d.menu.pickClan, 'mist').setOrigin(0.5, 0).setDepth(Z_UI + 11);
    this.overlay.push(sub);
    this.d.clans.forEach((c, i) => {
      const y = 64 + i * 49;
      const bg = this.add
        .rectangle(8, y, W - 16, 44, Phaser.Display.Color.HexStringToColor(PAL.night).color)
        .setOrigin(0)
        .setStrokeStyle(2, Phaser.Display.Color.HexStringToColor(teamColor(i)).color)
        .setScrollFactor(0)
        .setDepth(Z_UI + 11)
        .setInteractive();
      bg.on('pointerup', () => this.startMatch(i));
      const pig = this.add.image(26, y + 24, UNIT_KEY('fork', i, 0)).setScale(2).setScrollFactor(0).setDepth(Z_UI + 12);
      const n = this.text(46, y + 6, c.name, 'yellow').setDepth(Z_UI + 12);
      const tg = this.text(46, y + 18, c.tag, 'sand').setDepth(Z_UI + 12);
      this.overlay.push(bg, pig, n, tg);
    });
    // сложность ботов: новичку — лёгкие (первые два матча), выбор запоминается; в испытании её задаёт ступень
    this.bots = botsChoice();
    if (this.mode() === 'ladder') {
      const lp = loadProgress().ladder;
      const lt = this.text(W / 2, 262, hfmt(this.d.menu.ladder, { n: Math.min(10, lp + 1) }), 'yellow').setOrigin(0.5, 0).setDepth(Z_UI + 11);
      this.overlay.push(lt);
      return;
    }
    const bl = this.text(W / 2, 262, this.d.menu.botsLabel, 'mist').setOrigin(0.5, 0).setDepth(Z_UI + 11);
    this.overlay.push(bl);
    const segs: [Phaser.GameObjects.Rectangle, Phaser.GameObjects.BitmapText][] = [];
    const paint = () =>
      segs.forEach(([r, t], i) => {
        const on = i === this.bots;
        r.setFillStyle(this.col(on ? PAL.amber : PAL.night));
        t.setFont(on ? 'px-ink' : 'px-sand');
      });
    this.d.menu.bots.forEach((label, i) => {
      const x = 8 + i * 55;
      const r = this.add
        .rectangle(x, 276, 54, 24, this.col(PAL.night))
        .setOrigin(0)
        .setStrokeStyle(1, this.col(PAL.amber))
        .setScrollFactor(0)
        .setDepth(Z_UI + 11)
        .setInteractive();
      const t = this.text(x + 27, 284, label, 'sand').setOrigin(0.5, 0).setDepth(Z_UI + 12);
      r.on('pointerup', () => {
        this.bots = i as BotsLevel;
        setBots(this.bots);
        this.audio.play('click');
        paint();
      });
      segs.push([r, t]);
      this.overlay.push(r, t);
    });
    paint();
  }

  private startMatch(clan: number): void {
    this.clan = clan;
    this.clearOverlay();
    // свой угол случайный: зерно и место — вне ядра, ядро детерминировано
    const seed = (Math.random() * 1e9) | 0;
    this.slot = (Math.random() * 4) | 0;
    const others = [0, 1, 2, 3].filter((c) => c !== clan);
    const players = [0, 1, 2, 3].map((s) =>
      s === this.slot
        ? { id: 'me', nick: this.init0.lang === 'ru' ? 'Вы' : 'You', clan }
        : { id: 'b' + s, nick: this.d.clans[others[(s + (s > this.slot ? -1 : 0)) % 3]].name, clan: others[(s + (s > this.slot ? -1 : 0)) % 3], bot: true },
    );
    // передышка: боты сначала дерутся между собой (лёгкие — 7 минут, обычные — 5, злые — 2)
    const pr = loadProgress();
    const mode = this.mode();
    const settings: Partial<GameSettings> =
      mode === 'quick'
        ? { peace: 0, bots: this.bots, army: true, limit: 300 }
        : mode === 'ladder'
          ? ladderSettings(pr.ladder)
          : { peace: [420, 300, 120][this.bots], bots: this.bots };
    this.G = newGame(seed, players, settings);
    // цели «за руку» — в обычном матче; открытия по матчам — в обычном и испытании (быстрый бой — всё сразу)
    this.goal = mode === 'std' ? pr.goals : GOALS_N;
    this.played = mode === 'quick' ? 99 : pr.matches;
    this.buildWorld();
    const home = ownBlds(this.G, this.slot).find((b) => b.kind === 'home')!;
    this.centerOn(home.x * SCALE, home.y * SCALE);
    this.started = true;
    this.toast(this.d.ui.hint, 'info', 5000);
    this.audio.setSong(HRY_MUSIC);
    this.audio.setIntensity(0);
    this.audio.music(true);
    this.audio.play('hReady');
  }

  /** Сетевой матч: клан выбран в лобби, мир — из зерна, всё остальное — из кадров сервера. */
  private startNet(net: NetMatch): void {
    const st = net.start;
    this.slot = st.slot;
    this.clan = st.players[st.slot].clan;
    this.G = shadowGame({ seed: st.seed, players: st.players, settings: st.settings });
    this.buildWorld();
    this.started = true;
    this.toast(this.d.ui.hint, 'info', 5000);
    this.audio.setSong(HRY_MUSIC);
    this.audio.setIntensity(0);
    this.audio.music(true);
    this.audio.play('hReady');
  }

  private showEnd(win: boolean): void {
    if (this.ended) return;
    this.ended = true;
    this.audio.setIntensity(0);
    this.audio.music(false);
    this.audio.play(win ? 'win' : 'lose');
    const G = this.G;
    const p = G.players[this.slot];
    // финал по времени: дом цел, но сильнейшая база — чужая
    const timeUp = p.alive && !!G.cfg.settings.limit && G.time >= G.cfg.settings.limit - 0.5;
    const rw = recordMatch({ win, killed: p.st.killed, harv: Math.floor(p.st.harv), built: p.st.built, clan: p.clan }, this.init0.net ? 'net' : this.mode());
    const Y = 88;
    const g = this.add.graphics().setScrollFactor(0).setDepth(Z_UI + 10);
    g.fillStyle(Phaser.Display.Color.HexStringToColor(PAL.ink).color, 0.88).fillRect(10, Y, W - 20, 146);
    g.lineStyle(2, Phaser.Display.Color.HexStringToColor(win ? PAL.amber : PAL.red).color).strokeRect(10, Y, W - 20, 146);
    const t = this.text(W / 2, Y + 10, win ? this.d.ui.win : timeUp ? this.d.ui.timeUp : this.d.ui.lose, win ? 'yellow' : 'red')
      .setOrigin(0.5, 0)
      .setDepth(Z_UI + 11);
    // итог: сколько разбито и сколько накопано
    const i1 = this.add.image(46, Y + 32, ICON_KEY('army')).setScrollFactor(0).setDepth(Z_UI + 11);
    const t1 = this.tiny(56, Y + 29, String(p.st.killed), 'white').setDepth(Z_UI + 11);
    const i2 = this.add.image(98, Y + 32, ICON_KEY('truffle')).setScrollFactor(0).setDepth(Z_UI + 11);
    const t2 = this.tiny(108, Y + 29, String(Math.floor(p.st.harv)), 'white').setDepth(Z_UI + 11);
    // слава и задание дня — повод вернуться
    const lv = levelOf(loadProgress().glory);
    const gain = hfmt(this.d.ui.gloryGain, { n: rw.gain });
    const gl = this.text(W / 2, Y + 44, gain, 'yellow')
      .setOrigin(0.5, 0)
      .setDepth(Z_UI + 11);
    const dl = rw.dailyNow
      ? hfmt(this.d.ui.dailyDone, { n: DAILY_BONUS })
      : rw.daily.done
        ? `${this.d.menu.daily}: ${this.d.menu.dailyDone}`
        : hfmt(this.d.ui.dailyLeft, { p: rw.daily.p, n: rw.daily.n });
    const dt = this.text(W / 2, Y + 58, dl, rw.dailyNow ? 'green' : 'mist').setOrigin(0.5, 0).setDepth(Z_UI + 11);
    const st: Phaser.GameObjects.GameObject[] = [i1, t1, i2, t2, gl, dt];
    // испытание пройдено, что-то открылось — главное; иначе после поражения — почему и что попробовать
    const news = rw.ladderUp
      ? hfmt(this.d.ui.ladderUp, { n: rw.ladderUp })
      : rw.levelUp
        ? `${this.d.ui.levelUp} ${this.d.titles[lv.n - 1]}`
        : rw.unlocked.length
        ? hfmt(this.d.ui.unlocked, { list: rw.unlocked.map((k) => (k in this.d.units ? this.d.units[k as Unit['kind']].name : this.d.blds[k as BldKind].name)).join(', ') })
        : '';
    if (news) st.push(this.text(W / 2, Y + 74, news, 'green').setOrigin(0.5, 0).setMaxWidth(Math.floor(((W - 28) * 10) / 8)).setCenterAlign().setDepth(Z_UI + 11));
    else if (!win) {
      const w = this.d.ui.why;
      const place = 1 + G.players.filter((q) => q.slot !== this.slot && q.alive && power(G, q.slot) > power(G, this.slot)).length;
      const tip = timeUp && !this.init0.net ? hfmt(w.power, { p: place }) : p.st.harv < 2500 ? w.harv : p.tier === 1 ? w.up : p.st.killed < 10 ? w.army : w.tower;
      st.push(this.text(W / 2, Y + 74, tip, 'sand').setOrigin(0.5, 0).setMaxWidth(Math.floor(((W - 28) * 10) / 8)).setCenterAlign().setDepth(Z_UI + 11));
    }
    if (rw.levelUp || rw.dailyNow) this.time.delayedCall(700, () => this.audio.play('hReady'));
    // «Ещё раз» и «Меню» рядом; без меню (превью одним файлом) — одна кнопка по центру
    const exit = this.init0.onExit;
    const ax = exit ? 52 : W / 2;
    const by = Y + 118;
    const bg = this.add
      .rectangle(ax, by, exit ? 68 : 100, 22, Phaser.Display.Color.HexStringToColor(PAL.amber).color)
      .setScrollFactor(0)
      .setDepth(Z_UI + 11)
      .setInteractive();
    // сетевой матч: «Ещё раз» — в лобби комнаты, новый матч начинает хозяин
    const again = this.init0.onAgain;
    // с ботами: новый матч с чистой сценой (main.ts пересоздаёт игру); превью одним файлом — перезапуск сцены
    bg.on('pointerup', () => (this.init0.net ? (again ?? exit)?.() : again ? again() : this.scene.restart(this.init0)));
    const a = this.text(ax, by - 5, this.d.ui.again, 'ink').setOrigin(0.5, 0).setDepth(Z_UI + 12);
    this.overlay.push(g, t, ...st, bg, a);
    if (exit) {
      const mb = this.add
        .rectangle(128, by, 66, 20, Phaser.Display.Color.HexStringToColor(PAL.night).color)
        .setStrokeStyle(2, Phaser.Display.Color.HexStringToColor(PAL.amber).color)
        .setScrollFactor(0)
        .setDepth(Z_UI + 11)
        .setInteractive();
      mb.on('pointerup', exit);
      const m = this.text(128, by - 5, this.d.menu.toMenu, 'sand').setOrigin(0.5, 0).setDepth(Z_UI + 12);
      this.overlay.push(mb, m);
    }
  }

  /* ---------- Мир ---------- */

  private buildWorld(): void {
    const G = this.G;
    for (let cy = 0; cy < CHUNKS; cy++)
      for (let cx = 0; cx < CHUNKS; cx++) {
        const key = `hchunk-${cx}-${cy}`;
        if (this.textures.exists(key)) this.textures.remove(key);
        const tex = this.textures.createCanvas(key, CHUNK * TILE, CHUNK * TILE)!;
        this.chunkTex.push(tex);
        this.add.image(cx * CHUNK * TILE, cy * CHUNK * TILE, key).setOrigin(0).setDepth(-10);
        this.chunkDirty.add(cy * CHUNKS + cx);
      }
    for (let i = 0; i < MW * MH; i++) this.truStage[i] = truffleStage(G.map.tru[i]);
    this.redrawChunks();
    // туман: клетка — пиксель, растянут в 16 раз без сглаживания
    if (this.textures.exists('hfog')) this.textures.remove('hfog');
    this.fogTex = this.textures.createCanvas('hfog', MW, MH)!;
    this.add.image(0, 0, 'hfog').setOrigin(0).setScale(TILE).setDepth(Z_FOG);
    // мини-карта
    if (this.textures.exists('hmini')) this.textures.remove('hmini');
    this.miniTex = this.textures.createCanvas('hmini', MINI, MINI)!;
    this.add.image(MINI_X, MINI_Y, 'hmini').setOrigin(0).setScrollFactor(0).setDepth(Z_UI + 2);
    this.miniBase = this.miniTex.context.createImageData(MINI, MINI);
    this.paintMiniBase();
    this.under = this.add.graphics().setDepth(-1);
    this.over = this.add.graphics().setDepth(Z_FX - 1);
    this.fxG = this.add.graphics().setDepth(Z_FX);
    this.computeVis();
  }

  private paintMiniBase(): void {
    const c = (hex: string) => Phaser.Display.Color.HexStringToColor(hex);
    const sand = c(PAL.tan);
    const grass = c(PAL.forest);
    const rock = c(PAL.steel);
    const tr = c(PAL.plum);
    const k = MW / MINI;
    for (let y = 0; y < MINI; y++)
      for (let x = 0; x < MINI; x++) {
        const i = y * k * MW + x * k;
        const t = this.G.map.terr[i];
        const col = this.G.map.tru[i] >= 1 ? tr : t === GRASS ? grass : t === 2 ? rock : sand;
        const o = (y * MINI + x) * 4;
        this.miniBase.data[o] = col.red;
        this.miniBase.data[o + 1] = col.green;
        this.miniBase.data[o + 2] = col.blue;
        this.miniBase.data[o + 3] = 255;
      }
  }

  private redrawChunks(): void {
    const G = this.G;
    for (const n of this.chunkDirty) {
      const cx = n % CHUNKS;
      const cy = (n / CHUNKS) | 0;
      const tex = this.chunkTex[n];
      const g = tex.context;
      g.imageSmoothingEnabled = false;
      for (let ty = 0; ty < CHUNK; ty++)
        for (let tx = 0; tx < CHUNK; tx++) {
          const x = cx * CHUNK + tx;
          const y = cy * CHUNK + ty;
          const i = y * MW + x;
          const up = y > 0 ? G.map.terr[i - MW] : GRASS;
          const down = y < MH - 1 ? G.map.terr[i + MW] : GRASS;
          drawTile(g, tx * TILE, ty * TILE, G.map.terr[i], i, up, down);
          if (this.truStage[i]) drawTruffles(g, tx * TILE, ty * TILE, i, this.truStage[i]);
        }
      tex.refresh();
    }
    this.chunkDirty.clear();
  }

  private markTile(i: number): void {
    const x = i % MW;
    const y = (i / MW) | 0;
    this.chunkDirty.add(((y / CHUNK) | 0) * CHUNKS + ((x / CHUNK) | 0));
  }

  private computeVis(): void {
    const G = this.G;
    this.vis.fill(0);
    const mark = (x: number, y: number, r: number) => {
      const cx = (x / T) | 0;
      const cy = (y / T) | 0;
      const r2 = r * r;
      for (let dy = -r; dy <= r; dy++) {
        const yy = cy + dy;
        if (yy < 0 || yy >= MH) continue;
        for (let dx = -r; dx <= r; dx++) {
          const xx = cx + dx;
          if (xx < 0 || xx >= MW || dx * dx + dy * dy > r2) continue;
          this.vis[yy * MW + xx] = 1;
        }
      }
    };
    const me = G.players[this.slot];
    const all = !me.alive || G.over || !!this.init0.reveal;
    for (const e of G.ents.values()) {
      // в кооперативе обзор общий с союзниками
      if (e.owner !== this.slot && !allied(G, e.owner, this.slot)) continue;
      if (e.cat === 'u') mark(e.x, e.y, U[e.kind].sight);
      else mark(e.x, e.y, B[e.kind].sight + 1);
    }
    if (all) this.vis.fill(1);
    for (let i = 0; i < this.vis.length; i++) if (this.vis[i]) this.explored[i] = 1;
    // туман
    const g = this.fogTex.context;
    const img = g.createImageData(MW, MH);
    const night = Phaser.Display.Color.HexStringToColor(PAL.night);
    for (let i = 0; i < MW * MH; i++) {
      const o = i * 4;
      img.data[o] = night.red;
      img.data[o + 1] = night.green;
      img.data[o + 2] = night.blue;
      img.data[o + 3] = this.vis[i] ? 0 : this.explored[i] ? 110 : 255;
    }
    g.putImageData(img, 0, 0);
    this.fogTex.refresh();
  }

  /** Выбыл: база пала, а в кооперативе — ещё и вся команда (пока союзники держатся — смотришь за ними). */
  private out(alive: boolean): boolean {
    if (alive) return false;
    const G = this.G;
    return !G.cfg.settings.coop || !G.players.some((p) => p.alive && allied(G, p.slot, this.slot));
  }

  /** Победа: в кооперативе — победила своя команда (даже если твоя база уже пала). */
  private won(): boolean {
    const G = this.G;
    if (!G.over || G.winner < 0) return false;
    return G.cfg.settings.coop ? allied(G, G.winner, this.slot) : G.players[this.slot].alive && G.winner === this.slot;
  }

  private seen(e: Ent): boolean {
    if (e.owner === this.slot || allied(this.G, e.owner, this.slot)) return true;
    const i = tileOf(e.x, e.y);
    return e.cat === 'b' ? !!this.explored[i] : !!this.vis[i];
  }

  /* ---------- Цикл ---------- */

  update(_t: number, delta: number): void {
    if (!this.started) return;
    if (this.init0.net) return this.updateNet(this.init0.net);
    const G = this.G;
    this.acc += Math.min(250, delta) * this.speed;
    let stepped = 0;
    while (this.acc >= 50 && stepped < 40) {
      this.acc -= 50;
      stepped++;
      this.prev.clear();
      for (const e of G.ents.values()) if (e.cat === 'u') this.prev.set(e.id, [e.x, e.y]);
      advance(G, this.pending);
      this.pending = [];
      for (const ev of G.events) this.onEvent(ev);
      G.events.length = 0;
      for (const i of G.truDirty) {
        const s = truffleStage(G.map.tru[i]);
        if (s !== this.truStage[i]) {
          this.truStage[i] = s;
          this.markTile(i);
        }
      }
      G.truDirty.clear();
      if (G.tick % 4 === 0) this.computeVis();
    }
    if (stepped && G.tick % 10 < stepped) this.redrawChunks();
    const alpha = Math.min(1, this.acc / 50);
    this.drawEnts(alpha);
    this.drawFx();
    if (stepped) {
      if (G.tick % 10 < stepped) this.updateMood();
      this.drawMini();
      this.updateHud();
      this.updatePanel();
    }
    const me = G.players[this.slot];
    if (!this.ended && (G.over || this.out(me.alive))) this.showEnd(this.won());
  }

  /**
   * Сетевой матч: кадр сервера каждые 100 мс. Юниты идут от прошлого места к новому за эти 100 мс
   * (картинка отстаёт на кадр, зато без рывков). Опоздали кадры пачкой — все, кроме последнего, сразу.
   */
  private updateNet(net: NetMatch): void {
    const G = this.G;
    const now = this.time.now;
    const fresh = net.take();
    for (let k = 0; k < fresh.length; k++) {
      if (k === fresh.length - 1) {
        this.prev.clear();
        for (const e of G.ents.values()) if (e.cat === 'u') this.prev.set(e.id, [e.x, e.y]);
      }
      applyFrame(G, fresh[k], this.slot);
      for (const ev of G.events) this.onEvent(ev);
      G.events.length = 0;
    }
    const stepped = fresh.length;
    if (stepped) {
      this.frameAt = now;
      for (const i of G.truDirty) {
        const s = truffleStage(G.map.tru[i]);
        if (s !== this.truStage[i]) {
          this.truStage[i] = s;
          this.markTile(i);
        }
      }
      G.truDirty.clear();
      this.computeVis();
      if (!this.centered) {
        const home = ownBlds(G, this.slot).find((b) => b.kind === 'home');
        if (home) {
          this.centerOn(home.x * SCALE, home.y * SCALE);
          this.centered = true;
        }
      }
      if (G.tick % 20 < 2) this.redrawChunks();
    }
    this.drawEnts(Math.min(1, (now - this.frameAt) / 100));
    this.drawFx();
    if (stepped) {
      if (G.tick % 20 < 2) this.updateMood();
      this.drawMini();
      this.updateHud();
      this.updatePanel();
    }
    const me = G.players[this.slot];
    if (!this.ended && this.centered && (G.over || this.out(me.alive))) this.showEnd(this.won());
  }

  private onEvent(ev: GameEvent): void {
    const tn = this.time.now;
    const s = SCALE;
    switch (ev.e) {
      case 'm':
        if (ev.to === -1 || ev.to === this.slot) {
          // «грибница» в самом центре — это золотая поляна (ядро шлёт старый ключ, чтобы не сломать старые вкладки)
          const gold = ev.k === 'bloom' && Math.hypot(ev.x - (MW * T) / 2, ev.y - (MH * T) / 2) < T;
          this.toast(gold ? this.d.ui.gold : msgText(this.d, ev), ev.tone);
          if (ev.to === this.slot && (ev.k === 'baseAttacked' || ev.k === 'harvAttacked'))
            this.alert = { x: ev.x * SCALE, y: ev.y * SCALE, until: tn + 7000 };
          const snd = MSG_SFX[ev.k];
          if (snd) this.audio.play(snd);
        }
        break;
      case 's':
        if (this.onScreen(ev.x1, ev.y1) || this.onScreen(ev.x2, ev.y2)) this.audio.play(ev.p === 1 ? 'hBoom' : 'hShot');
        this.fx.push({ k: 'shot', x: ev.x1 * s, y: ev.y1 * s, x2: ev.x2 * s, y2: ev.y2 * s, p: ev.p, t0: tn, dur: ev.p === 1 ? 450 : 220 });
        break;
      case 'h':
        if (this.onScreen(ev.x, ev.y)) this.audio.play('hHit');
        this.fx.push({ k: 'hit', x: ev.x * s, y: ev.y * s, t0: tn, dur: 160 });
        break;
      case 'd':
        if (this.onScreen(ev.x, ev.y)) this.audio.play(ev.s >= 2 ? 'hCrash' : 'hOink');
        this.fx.push({ k: 'die', x: ev.x * s, y: ev.y * s, s: ev.s, t0: tn, dur: 500 + ev.s * 150, c: teamColor(ev.o) });
        break;
      case 'b':
        if (this.onScreen(ev.x, ev.y)) this.audio.play('hBuild');
        this.fx.push({ k: 'dust', x: ev.x * s, y: ev.y * s, s: ev.w, t0: tn, dur: 500 });
        break;
      case 'g':
        for (const i of ev.tiles) this.markTile(i);
        break;
      case 'w':
        this.audio.play('hHowl');
        this.fx.push({ k: 'ring', x: ev.x * s, y: ev.y * s, t0: tn, dur: 900, c: PAL.red });
        break;
      case 'q':
        if (this.onScreen(ev.x, ev.y)) this.audio.play('hBoom');
        this.fx.push({ k: 'ring', x: ev.x * s, y: ev.y * s, t0: tn, dur: 300, c: PAL.amber, s: 0.5 });
        break;
    }
  }

  /** Точка мира (единицы ядра) видна на экране — только тогда её бой звучит. */
  private onScreen(x: number, y: number): boolean {
    const cam = this.cameras.main;
    const sx = x * SCALE - cam.scrollX;
    const sy = y * SCALE - cam.scrollY;
    return sx > -16 && sx < W + 16 && sy > TOP - 16 && sy < PANEL_Y + 16;
  }

  /** Музыка под обстановку: 1 — базу бьют или Матёрый Волк на поле, 2 — он в ярости или дом еле жив. */
  private updateMood(): void {
    const G = this.G;
    const me = G.players[this.slot];
    const home = ownBlds(G, this.slot).find((b) => b.kind === 'home');
    const boss = G.boss ? G.ents.get(G.boss) : null;
    let m = 0;
    if (G.time - me.alertT < 12 || boss) m = 1;
    if ((boss && boss.cat === 'u' && boss.rage) || (home && home.hp < home.maxHp * 0.4)) m = 2;
    if (m !== this.mood) {
      this.mood = m;
      this.audio.setIntensity(m);
    }
    let n = 0;
    for (const e of G.ents.values()) if (e.cat === 'u' && e.owner === this.slot && e.kind !== 'harv') n++;
    if (n > this.myArmy) this.audio.play('hTrain');
    this.myArmy = n;
  }

  private frameOf(u: Unit): number {
    const t = this.time.now;
    if (u.st === 1) return ((t / 140) | 0) % 2 ? 1 : 2;
    if (u.st === 2) {
      const cd = U[u.kind].cd || 1;
      return u.cd > cd - 0.18 ? 3 : 0;
    }
    if (u.st === 3) return ((t / 260) | 0) % 2 ? 3 : 0;
    return 0;
  }

  private drawEnts(alpha: number): void {
    const G = this.G;
    const live = new Set<number>();
    const u = this.under.clear();
    const o = this.over.clear();
    const cam = this.cameras.main;
    const vx0 = cam.scrollX - 40;
    const vx1 = cam.scrollX + W + 40;
    const vy0 = cam.scrollY - 40;
    const vy1 = cam.scrollY + H + 60;
    for (const e of G.ents.values()) {
      if (!this.seen(e)) continue;
      let x = e.x;
      let y = e.y;
      if (e.cat === 'u') {
        const p = this.prev.get(e.id);
        if (p) {
          x = p[0] + (e.x - p[0]) * alpha;
          y = p[1] + (e.y - p[1]) * alpha;
        }
      }
      const sx = Math.round(x * SCALE);
      const sy = Math.round(y * SCALE);
      if (sx < vx0 || sx > vx1 || sy < vy0 || sy > vy1) continue;
      live.add(e.id);
      let img = this.sprites.get(e.id);
      if (e.cat === 'u') {
        const key = UNIT_KEY(e.kind, e.owner < 0 ? -1 : e.owner, this.frameOf(e));
        if (!img) {
          img = this.add.image(sx, sy, key);
          this.sprites.set(e.id, img);
        }
        const foot = Math.round(e.r * SCALE * 0.6);
        img.setTexture(key).setOrigin(0.5, 1).setPosition(sx, sy + foot).setFlipX(e.face < 0).setDepth(sy);
        // пятно цвета команды под ногами
        const rx = Math.max(3, Math.round(e.r * SCALE * 0.8));
        u.fillStyle(this.col(e.owner >= 0 ? teamColor(e.owner) : PAL.ink), e.owner >= 0 ? 0.75 : 0.4).fillEllipse(sx, sy + foot, rx * 2, 3);
        if (this.sel.has(e.id) || this.selE === e.id) this.bracket(u, sx, sy + foot, rx + 1, this.sel.has(e.id) ? PAL.white : PAL.red);
        if (e.hp < e.maxHp || this.sel.has(e.id)) this.hpBar(o, sx - rx, sy - foot - 9 - (e.kind === 'boss' ? 6 : 0), rx * 2, e.hp / e.maxHp);
        if (e.kind === 'harv' && e.load > 0 && this.sel.has(e.id)) this.bar(o, sx - rx, sy - foot - 7, rx * 2, e.load / harvCap(G.players[e.owner].clan), PAL.amber);
      } else {
        const tier = e.kind === 'home' ? G.players[e.owner].tier : 1;
        const key = BLD_KEY(e.kind, e.owner, tier);
        const bx = e.tx * TILE;
        const by = (e.ty + e.h) * TILE;
        if (!img) {
          img = this.add.image(bx, by, key);
          this.sprites.set(e.id, img);
        }
        img.setTexture(key).setOrigin(0, 1).setPosition(bx, by).setDepth(by - 2);
        const wpx = e.w * TILE;
        if (this.selB === e.id || this.selE === e.id) {
          u.lineStyle(1, this.col(this.selB === e.id ? PAL.white : PAL.red), 1).strokeRect(bx - 1, e.ty * TILE - 1, wpx + 2, e.h * TILE + 2);
        }
        if (e.hp < e.maxHp || this.selB === e.id) this.hpBar(o, bx + 2, by - e.h * TILE - BLD_RISE[e.kind] - 4, wpx - 4, e.hp / e.maxHp);
        if (e.q.length && e.owner === this.slot) this.bar(o, bx + 2, by - 3, wpx - 4, e.prog, e.stall ? PAL.red : PAL.cyan);
        if (e.rep && e.owner === this.slot) o.fillStyle(this.col(PAL.yellow)).fillRect(bx + wpx - 5, by - e.h * TILE - BLD_RISE[e.kind], 3, 3);
      }
    }
    for (const [id, img] of this.sprites)
      if (!live.has(id)) {
        img.destroy();
        this.sprites.delete(id);
      }
    // призрак постройки
    if (!this.placing && this.ghost) {
      this.ghost.destroy();
      this.ghost = null;
    }
    if (this.placing) {
      const pl = this.placing;
      const d = B[pl.k];
      const ok = this.ghostOk();
      const gk = BLD_KEY(pl.k, this.slot, 1);
      if (!this.ghost) this.ghost = this.add.image(0, 0, gk).setOrigin(0, 1).setAlpha(0.6);
      this.ghost.setTexture(gk).setPosition(pl.tx * TILE, (pl.ty + d.h) * TILE).setDepth(Z_FX - 2);
      o.fillStyle(this.col(ok ? PAL.green : PAL.red), 0.45).fillRect(pl.tx * TILE, pl.ty * TILE, d.w * TILE, d.h * TILE);
      o.lineStyle(1, this.col(ok ? PAL.white : PAL.red), 1).strokeRect(pl.tx * TILE, pl.ty * TILE, d.w * TILE, d.h * TILE);
    }
    if (this.box) {
      const [x1, y1, x2, y2] = this.box;
      o.lineStyle(1, this.col(PAL.white), 1).strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
    }
  }

  private col(hex: string): number {
    return Phaser.Display.Color.HexStringToColor(hex).color;
  }

  private bracket(g: Phaser.GameObjects.Graphics, x: number, y: number, r: number, c: string): void {
    g.fillStyle(this.col(c), 1);
    g.fillRect(x - r, y - 2, 2, 1).fillRect(x - r, y - 2, 1, 2);
    g.fillRect(x + r - 1, y - 2, 2, 1).fillRect(x + r, y - 2, 1, 2);
    g.fillRect(x - r, y + 2, 2, 1).fillRect(x - r, y + 1, 1, 2);
    g.fillRect(x + r - 1, y + 2, 2, 1).fillRect(x + r, y + 1, 1, 2);
  }

  private bar(g: Phaser.GameObjects.Graphics, x: number, y: number, w: number, v: number, c: string): void {
    g.fillStyle(this.col(PAL.ink), 1).fillRect(Math.round(x) - 1, Math.round(y) - 1, w + 2, 3);
    g.fillStyle(this.col(c), 1).fillRect(Math.round(x), Math.round(y), Math.max(0, Math.round(w * Math.min(1, v))), 1);
  }

  private hpBar(g: Phaser.GameObjects.Graphics, x: number, y: number, w: number, v: number): void {
    this.bar(g, x, y, w, v, v > 0.6 ? PAL.green : v > 0.3 ? PAL.amber : PAL.red);
  }

  /**
   * Стрелка у края экрана к месту атаки (база или хрюкомбайн вне экрана), мигает 7 секунд.
   * Тап по ней — камера туда. На экране место и так видно — стрелки нет.
   */
  private drawAlert(): void {
    const g = this.alertG.clear();
    this.alertAt = null;
    const a = this.alert;
    const tn = this.time.now;
    if (!a || tn > a.until || this.ended) return;
    const cam = this.cameras.main;
    const sx = a.x - cam.scrollX;
    const sy = a.y - cam.scrollY;
    if (sx > 0 && sx < W && sy > TOP && sy < PANEL_Y) return;
    const cx = W / 2;
    const cy = (TOP + PANEL_Y) / 2;
    const dx = sx - cx;
    const dy = sy - cy;
    const k = Math.min((W / 2 - 10) / Math.abs(dx || 1e-6), ((PANEL_Y - TOP) / 2 - 22) / Math.abs(dy || 1e-6));
    const ax = Math.round(cx + dx * k);
    const ay = Math.round(cy + dy * k);
    this.alertAt = [ax, ay];
    if ((tn / 250) % 2 < 1) {
      const l = Math.hypot(dx, dy) || 1;
      const ux = dx / l;
      const uy = dy / l;
      g.fillStyle(this.col(PAL.ink), 1).fillCircle(ax, ay, 8);
      g.fillStyle(this.col(PAL.red), 1).fillTriangle(
        Math.round(ax + ux * 7),
        Math.round(ay + uy * 7),
        Math.round(ax - ux * 4 - uy * 5),
        Math.round(ay - uy * 4 + ux * 5),
        Math.round(ax - ux * 4 + uy * 5),
        Math.round(ay - uy * 4 - ux * 5),
      );
    }
  }

  /** Тап по стрелке атаки: камера к месту. true — тап съеден. */
  private alertTap(x: number, y: number): boolean {
    const a = this.alert;
    if (!a || !this.alertAt || Math.hypot(x - this.alertAt[0], y - this.alertAt[1]) > 14) return false;
    this.centerOn(a.x, a.y);
    this.alert = null;
    this.audio.play('click');
    return true;
  }

  private drawFx(): void {
    this.drawAlert();
    const g = this.fxG.clear();
    const tn = this.time.now;
    this.fx = this.fx.filter((f) => tn - f.t0 < f.dur);
    for (const f of this.fx) {
      const k = (tn - f.t0) / f.dur;
      switch (f.k) {
        case 'shot': {
          const x = f.x + (f.x2! - f.x) * k;
          const arc = f.p === 1 ? Math.sin(k * Math.PI) * 14 : 0;
          const y = f.y + (f.y2! - f.y) * k - 6 - arc;
          g.fillStyle(this.col(f.p === 1 ? PAL.umber : f.p === 2 ? PAL.amber : PAL.brick), 1).fillRect(Math.round(x), Math.round(y), f.p === 1 ? 3 : 2, f.p === 1 ? 3 : 2);
          break;
        }
        case 'hit': {
          const r = 1 + Math.round(k * 3);
          g.fillStyle(this.col(PAL.white), 1);
          g.fillRect(f.x - r, f.y - 6, 1, 1).fillRect(f.x + r, f.y - 6, 1, 1).fillRect(f.x, f.y - 6 - r, 1, 1).fillRect(f.x, f.y - 6 + r, 1, 1);
          break;
        }
        case 'die': {
          const r = Math.round((2 + (f.s || 1) * 6) * (0.4 + k));
          g.fillStyle(this.col(PAL.mist), 0.8 * (1 - k)).fillCircle(f.x, f.y - 2, r);
          g.fillStyle(this.col(f.c || PAL.rust), 1 - k);
          for (let n = 0; n < 6; n++) {
            const a = n * 1.05;
            g.fillRect(Math.round(f.x + Math.cos(a) * r * 1.2), Math.round(f.y - 2 + Math.sin(a) * r * 0.8 - k * 6), 2, 2);
          }
          break;
        }
        case 'dust': {
          const r = Math.round((f.s || 2) * 8 * (0.5 + k));
          g.fillStyle(this.col(PAL.sand), 0.6 * (1 - k)).fillEllipse(f.x, f.y + 4, r * 2, r);
          break;
        }
        case 'ring': {
          const r = Math.round(4 + k * 40 * (f.s || 1));
          g.lineStyle(1, this.col(f.c || PAL.red), 1 - k).strokeCircle(f.x, f.y, r);
          break;
        }
        case 'mark': {
          const r = Math.round(6 * (1 - k)) + 1;
          g.lineStyle(1, this.col(f.c || PAL.green), 1).strokeEllipse(f.x, f.y, r * 2, r);
          break;
        }
      }
    }
  }

  private miniAt = 0;
  private drawMini(): void {
    // по реальному времени, а не по тактам: при ускорении такт может перескочить кратное число
    if (this.time.now - this.miniAt < 250) return;
    this.miniAt = this.time.now;
    const g = this.miniTex.context;
    g.putImageData(this.miniBase, 0, 0);
    const k = MINI / MW;
    for (const e of this.G.ents.values()) {
      if (!this.seen(e)) continue;
      g.fillStyle = e.owner >= 0 ? teamColor(e.owner) : PAL.white;
      if (e.cat === 'b') g.fillRect(Math.floor(e.tx * k), Math.floor(e.ty * k), Math.max(1, Math.round(e.w * k)), Math.max(1, Math.round(e.h * k)));
      else g.fillRect(Math.floor((e.x / T) * k), Math.floor((e.y / T) * k), 1, 1);
    }
    // неисследованное — тёмное
    g.fillStyle = PAL.night;
    g.globalAlpha = 0.6;
    for (let y = 0; y < MINI; y++) for (let x = 0; x < MINI; x++) if (!this.explored[y * 2 * MW + x * 2]) g.fillRect(x, y, 1, 1);
    g.globalAlpha = 1;
    const cam = this.cameras.main;
    g.strokeStyle = PAL.white;
    g.lineWidth = 1;
    g.strokeRect(Math.floor((cam.scrollX / TILE) * k) + 0.5, Math.floor(((cam.scrollY + TOP) / TILE) * k) + 0.5, Math.round((W / TILE) * k), Math.round(((PANEL_Y - TOP) / TILE) * k));
    this.miniTex.refresh();
  }

  /* ---------- Камера и ввод ---------- */

  private clampCam(): void {
    const cam = this.cameras.main;
    cam.scrollX = Phaser.Math.Clamp(cam.scrollX, 0, MAP_PX - W);
    cam.scrollY = Phaser.Math.Clamp(cam.scrollY, -TOP, MAP_PX - PANEL_Y);
  }

  private centerOn(x: number, y: number): void {
    const cam = this.cameras.main;
    cam.scrollX = Math.round(x - W / 2);
    cam.scrollY = Math.round(y - (TOP + PANEL_Y) / 2);
    this.clampCam();
  }

  private inMini(x: number, y: number): boolean {
    return x >= MINI_X && x < MINI_X + MINI && y >= MINI_Y && y < MINI_Y + MINI;
  }

  private miniGo(x: number, y: number): void {
    this.centerOn(((x - MINI_X) / MINI) * MAP_PX, ((y - MINI_Y) / MINI) * MAP_PX);
  }

  private bindInput(): void {
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      if (!this.started || this.overlay.length) return;
      const n = this.input.manager.pointers.filter((q) => q.isDown).length;
      if (n > 1) {
        this.cancelGesture();
        return;
      }
      if (this.inMini(p.x, p.y)) {
        this.gest = { sx: p.x, sy: p.y, lx: p.x, ly: p.y, moved: false, long: false, timer: 0, mini: true };
        this.miniGo(p.x, p.y);
        return;
      }
      if (p.y < TOP || p.y >= PANEL_Y) return;
      const g: NonNullable<Gesture> = { sx: p.x, sy: p.y, lx: p.x, ly: p.y, moved: false, long: false, timer: 0, mini: false };
      g.timer = window.setTimeout(() => {
        if (this.gest === g && !g.moved && !this.placing) {
          g.long = true;
          try {
            navigator.vibrate?.(12);
          } catch {
            /* нет вибрации */
          }
        }
      }, 380);
      this.gest = g;
    });
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      const g = this.gest;
      if (!g || !p.isDown) return;
      if (g.mini) {
        if (this.inMini(p.x, p.y)) this.miniGo(p.x, p.y);
        return;
      }
      if (!g.moved && Math.hypot(p.x - g.sx, p.y - g.sy) > 4) {
        g.moved = true;
        window.clearTimeout(g.timer);
      }
      if (g.moved) {
        if (g.long) {
          const cam = this.cameras.main;
          this.box = [g.sx + cam.scrollX, g.sy + cam.scrollY, p.x + cam.scrollX, p.y + cam.scrollY];
        } else {
          const cam = this.cameras.main;
          cam.scrollX -= p.x - g.lx;
          cam.scrollY -= p.y - g.ly;
          this.clampCam();
        }
      }
      g.lx = p.x;
      g.ly = p.y;
    });
    const end = (p: Phaser.Input.Pointer) => {
      const g = this.gest;
      if (!g) return;
      window.clearTimeout(g.timer);
      this.gest = null;
      if (g.mini) return;
      if (!g.moved && (this.squadTap(g.sx, g.sy, g.long) || this.abilTap(g.sx, g.sy) || this.alertTap(g.sx, g.sy))) return;
      const cam = this.cameras.main;
      if (!g.moved) this.tapAt(g.sx + cam.scrollX, g.sy + cam.scrollY, g.long);
      else if (g.long && this.box) this.boxSelect();
      this.box = null;
      void p;
    };
    this.input.on('pointerup', end);
    this.input.on('pointerupoutside', end);
  }

  private cancelGesture(): void {
    if (this.gest) window.clearTimeout(this.gest.timer);
    this.gest = null;
    this.box = null;
  }

  /** Что под пальцем (в пикселях мира). */
  private pick(wx: number, wy: number): Ent | null {
    let best: Ent | null = null;
    let bd = Infinity;
    for (const e of this.G.ents.values()) {
      if (e.cat !== 'u' || !this.seen(e)) continue;
      const d = Math.hypot(e.x * SCALE - wx, e.y * SCALE - 3 - wy);
      const lim = e.r * SCALE + 6;
      if (d < lim && d < bd) {
        bd = d;
        best = e;
      }
    }
    if (best) return best;
    for (const e of this.G.ents.values()) {
      if (e.cat !== 'b' || !this.seen(e)) continue;
      const x0 = e.tx * TILE;
      const y0 = e.ty * TILE - BLD_RISE[e.kind];
      if (wx >= x0 && wx < x0 + e.w * TILE && wy >= y0 && wy < (e.ty + e.h) * TILE) return e;
    }
    return null;
  }

  private myUnits(): Unit[] {
    const a: Unit[] = [];
    for (const id of this.sel) {
      const e = this.G.ents.get(id);
      if (e && e.cat === 'u' && e.owner === this.slot) a.push(e);
      else this.sel.delete(id);
    }
    return a;
  }

  private clearSel(): void {
    this.order = 'am';
    this.sel.clear();
    this.selB = 0;
    this.selE = 0;
  }

  private send(c: Cmd): void {
    if (this.init0.net) this.init0.net.send(c);
    else this.pending.push([this.slot, c]);
  }

  private marker(x: number, y: number, c?: string): void {
    this.fx.push({ k: 'mark', x, y, t0: this.time.now, dur: 500, c });
  }

  private commandAt(wx: number, wy: number): boolean {
    const units = this.myUnits();
    if (!units.length) return false;
    const ids = units.map((u) => u.id);
    const hit = this.pick(wx, wy);
    const sx = wx / SCALE;
    const sy = wy / SCALE;
    if (hit && hit.owner !== this.slot && !allied(this.G, hit.owner, this.slot)) {
      this.send({ t: 'attack', ids, target: hit.id });
      this.marker(hit.x * SCALE, hit.y * SCALE, PAL.red);
      return true;
    }
    const harv = units.filter((u) => u.kind === 'harv');
    const rest = units.filter((u) => u.kind !== 'harv');
    if (hit && hit.cat === 'b' && hit.kind === 'silo' && harv.length) {
      this.send({ t: 'return', ids: harv.map((u) => u.id) });
      this.marker(hit.x * SCALE, hit.y * SCALE);
      if (!rest.length) return true;
    }
    const ti = tileOf(sx, sy);
    if (harv.length && this.G.map.tru[ti] >= 1) {
      this.send({ t: 'harvest', ids: harv.map((u) => u.id), tx: ti % MW, ty: (ti / MW) | 0 });
      if (rest.length) this.send({ t: 'move', ids: rest.map((u) => u.id), x: sx, y: sy, am: this.order === 'am' });
    } else this.send({ t: 'move', ids, x: sx, y: sy, am: this.order === 'am' });
    this.marker(wx, wy, this.order === 'go' ? PAL.green : undefined);
    this.order = 'am';
    return true;
  }

  private tapAt(wx: number, wy: number, long: boolean): void {
    if (this.placing) {
      const d = B[this.placing.k];
      this.placing.tx = Math.round(wx / TILE - d.w / 2);
      this.placing.ty = Math.round(wy / TILE - d.h / 2);
      return;
    }
    const hit = this.pick(wx, wy);
    const units = this.myUnits();
    if (hit && hit.owner === this.slot && hit.cat === 'u') {
      const tn = this.time.now;
      if (tn - this.lastTap.t < 350 && this.lastTap.kind === hit.kind) {
        const cam = this.cameras.main;
        for (const e of this.G.ents.values())
          if (e.cat === 'u' && e.owner === this.slot && e.kind === hit.kind) {
            const ex = e.x * SCALE - cam.scrollX;
            const ey = e.y * SCALE - cam.scrollY;
            if (ex > 0 && ey > TOP && ex < W && ey < PANEL_Y) this.sel.add(e.id);
          }
      } else {
        if (!long) this.clearSel();
        if (long && this.sel.has(hit.id)) this.sel.delete(hit.id);
        else this.sel.add(hit.id);
      }
      this.selB = 0;
      this.selE = 0;
      this.lastTap = { t: tn, kind: hit.kind };
      return;
    }
    if (hit && hit.owner === this.slot && hit.cat === 'b') {
      if (units.length && hit.kind === 'silo' && units.some((u) => u.kind === 'harv')) {
        this.commandAt(wx, wy);
        return;
      }
      this.clearSel();
      this.selB = hit.id;
      return;
    }
    if (hit) {
      if (units.length) this.commandAt(wx, wy);
      else {
        this.clearSel();
        this.selE = hit.id;
      }
      return;
    }
    if (units.length) {
      this.commandAt(wx, wy);
      return;
    }
    this.clearSel();
  }

  private boxSelect(): void {
    const [x1, y1, x2, y2] = this.box!;
    const ax = Math.min(x1, x2);
    const bx = Math.max(x1, x2);
    const ay = Math.min(y1, y2);
    const by = Math.max(y1, y2);
    const got: Unit[] = [];
    for (const e of this.G.ents.values())
      if (e.cat === 'u' && e.owner === this.slot) {
        const x = e.x * SCALE;
        const y = e.y * SCALE;
        if (x >= ax && x <= bx && y >= ay && y <= by) got.push(e);
      }
    const army = got.filter((e) => e.kind !== 'harv');
    this.clearSel();
    for (const e of army.length ? army : got) this.sel.add(e.id);
  }

  private quickArmy(): void {
    this.clearSel();
    for (const e of this.G.ents.values()) if (e.cat === 'u' && e.owner === this.slot && e.kind !== 'harv') this.sel.add(e.id);
    if (!this.sel.size) this.toast(this.d.ui.noArmy, 'info');
  }

  /** Отход: выбранные идут к дому, не ввязываясь в бой. */
  /**
   * «Половина»: в выборе остаётся половина отряда (большая, если нечётно) — та, что ближе к одному краю
   * вдоль длинной стороны отряда; вторую половину потом выбрать рамкой или ещё раз «Половина» от неё.
   */
  private halve(units: Unit[]): void {
    if (units.length < 2) return;
    const xs = units.map((u) => u.x);
    const ys = units.map((u) => u.y);
    const wide = Math.max(...xs) - Math.min(...xs) >= Math.max(...ys) - Math.min(...ys);
    const keep = [...units].sort((a, b) => (wide ? a.x - b.x || a.y - b.y : a.y - b.y || a.x - b.x) || a.id - b.id).slice(0, Math.ceil(units.length / 2));
    this.sel.clear();
    for (const u of keep) this.sel.add(u.id);
  }

  private retreat(ids: number[]): void {
    const home = ownBlds(this.G, this.slot).find((b) => b.kind === 'home');
    if (!home) return;
    const y = home.y + (home.h / 2 + 1) * T;
    this.send({ t: 'move', ids, x: home.x, y, am: false });
    this.marker(home.x * SCALE, y * SCALE, PAL.green);
  }

  private ghostOk(): boolean {
    const pl = this.placing;
    if (!pl) return false;
    return canPlaceRaw(this.G.map.terr, this.G.occ, ownBlds(this.G, this.slot), pl.k, pl.tx, pl.ty, false);
  }

  private startPlacing(k: BldKind): void {
    this.showTip(null);
    const own = ownBlds(this.G, this.slot);
    const home = own.find((b) => b.kind === 'home');
    this.clearSel();
    this.placing = { k, tx: 0, ty: 0 };
    const cam = this.cameras.main;
    const cx = cam.scrollX + W / 2;
    const cy = cam.scrollY + (TOP + PANEL_Y) / 2;
    const d = B[k];
    let best: [number, number] | null = null;
    let bd = Infinity;
    if (home)
      for (let ty = home.ty - 14; ty <= home.ty + 14; ty++)
        for (let tx = home.tx - 14; tx <= home.tx + 14; tx++) {
          if (!canPlaceRaw(this.G.map.terr, this.G.occ, own, k, tx, ty, true)) continue;
          const dd = Math.hypot((tx + d.w / 2) * TILE - cx, (ty + d.h / 2) * TILE - cy);
          if (dd < bd) {
            bd = dd;
            best = [tx, ty];
          }
        }
    if (best) {
      this.placing.tx = best[0];
      this.placing.ty = best[1];
      this.centerOn((best[0] + d.w / 2) * TILE, (best[1] + d.h / 2) * TILE);
    } else {
      this.placing.tx = Math.round(cx / TILE - d.w / 2);
      this.placing.ty = Math.round(cy / TILE - d.h / 2);
    }
  }

  private confirmPlace(): void {
    if (!this.placing) return;
    if (!this.ghostOk()) {
      this.toast(this.d.ui.noPlace, 'bad');
      return;
    }
    this.send({ t: 'place', k: this.placing.k, tx: this.placing.tx, ty: this.placing.ty });
    this.placing = null;
  }

  /* ---------- Интерфейс ---------- */

  private buildUi(): void {
    this.ui = this.add.graphics().setScrollFactor(0).setDepth(Z_UI);
    const g = this.ui;
    g.fillStyle(this.col(PAL.ink), 1).fillRect(0, 0, W, TOP);
    g.fillStyle(this.col(PAL.night), 1).fillRect(0, PANEL_Y, W, H - PANEL_Y);
    g.fillStyle(this.col(PAL.dusk), 1).fillRect(0, PANEL_Y, W, 1);
    g.fillStyle(this.col(PAL.ink), 1).fillRect(MINI_X - 1, MINI_Y - 1, MINI + 2, MINI + 2);
    this.add.image(2, 1, ICON_KEY('truffle')).setOrigin(0).setScrollFactor(0).setDepth(Z_UI + 1).setScale(0.75);
    this.hudCred = this.tiny(14, 3, '0');
    this.add.image(70, 1, ICON_KEY('pop')).setOrigin(0).setScrollFactor(0).setDepth(Z_UI + 1).setScale(0.75);
    this.hudPop = this.tiny(82, 3, '0');
    this.hudTime = this.tiny(W - 3, 3, '0:00', 'mist').setOrigin(1, 0);
    // звук и музыка: одна кнопка в шапке
    this.muteBtn = this.add
      .image(W - 36, 1, ICON_KEY(this.audio.any ? 'sound' : 'mute'))
      .setOrigin(0)
      .setScale(0.75)
      .setScrollFactor(0)
      .setDepth(Z_UI + 1)
      .setInteractive({ hitArea: new Phaser.Geom.Rectangle(-6, -2, 24, 16), hitAreaCallback: Phaser.Geom.Rectangle.Contains });
    this.muteBtn.on('pointerup', () => {
      const on = this.audio.toggle();
      this.muteBtn.setTexture(ICON_KEY(on ? 'sound' : 'mute'));
    });
    // с ботами — ускорение ×2 (пока строишься и копишь); в сети время общее, кнопки нет
    if (!this.init0.net) {
      const base = this.speed;
      const btn = this.tiny(W - 52, 3, 'x1', 'mist');
      btn.setInteractive({ hitArea: new Phaser.Geom.Rectangle(-6, -4, 22, 16), hitAreaCallback: Phaser.Geom.Rectangle.Contains });
      btn.on('pointerup', () => {
        const fast = this.speed === base;
        this.speed = fast ? base * 2 : base;
        btn.setText(fast ? 'x2' : 'x1').setFont(fast ? 'tiny-yellow' : 'tiny-mist');
        this.audio.play('click');
      });
      this.speedBtn = btn;
    }
    this.bossBar = this.add.graphics().setScrollFactor(0).setDepth(Z_UI + 1);
    this.toastT = this.text(W / 2, TOP + 6, '', 'sand').setOrigin(0.5, 0).setMaxWidth(W - 8).setCenterAlign();
    this.title = this.text(3, PANEL_Y + 3, '', 'sand');
    this.tipBg = this.add.graphics().setScrollFactor(0).setDepth(Z_UI + 4);
    this.tipH = this.text(4, 0, '', 'yellow').setDepth(Z_UI + 5);
    this.tipB = this.text(4, 0, '', 'sand').setDepth(Z_UI + 5).setMaxWidth(TIP_WRAP);
    this.tipR = this.text(4, 0, '', 'coral').setDepth(Z_UI + 5).setMaxWidth(TIP_WRAP);
    this.hotG = this.add.graphics().setScrollFactor(0).setDepth(Z_UI + 4);
    this.goalBg = this.add.graphics().setScrollFactor(0).setDepth(Z_UI + 1);
    this.alertG = this.add.graphics().setScrollFactor(0).setDepth(Z_UI + 3);
    this.squadG = this.add.graphics().setScrollFactor(0).setDepth(Z_UI + 1);
    this.squadT = [0, 1, 2].map((i) => this.tiny(SQ_X + 5, SQ_Y + i * SQ_STEP + 4, String(i + 1), 'mist').setDepth(Z_UI + 2));
    this.abilG = this.add.graphics().setScrollFactor(0).setDepth(Z_UI + 1);
    this.abilI = this.add.image(AB_X + AB_S / 2, AB_Y + AB_S / 2, ICON_KEY('attack')).setScrollFactor(0).setDepth(Z_UI + 2).setVisible(false);
    this.goalT = this.text(4, PANEL_Y - 11, '', 'yellow').setDepth(Z_UI + 2);
    this.showTip(null);
    for (let i = 0; i < SLOTS; i++) {
      const x = BTN_X + (i % 5) * (BTN_W + 1);
      const y = BTN_Y + Math.floor(i / 5) * (BTN_H + 2);
      const bg = this.add
        .rectangle(x, y, BTN_W, BTN_H, this.col(PAL.dusk))
        .setOrigin(0)
        .setScrollFactor(0)
        .setDepth(Z_UI + 1)
        .setInteractive();
      const icon = this.add.image(x + BTN_W / 2, y + 1, ICON_KEY('ok')).setOrigin(0.5, 0).setScrollFactor(0).setDepth(Z_UI + 2);
      const txt = this.tiny(x + BTN_W / 2, y + BTN_H - 7, '').setOrigin(0.5, 0);
      const bar = this.add.rectangle(x + 1, y + BTN_H - 2, 0, 1, this.col(PAL.cyan)).setOrigin(0).setScrollFactor(0).setDepth(Z_UI + 3);
      const slot: BtnSlot = { bg, icon, txt, bar, spec: null };
      bg.on('pointerup', () => {
        const sp = slot.spec;
        if (!sp) return;
        this.audio.play(sp.off ? 'denied' : 'click');
        if (sp.tip) {
          this.placeTip = false;
          this.showTip(sp.tip);
        }
        if (!sp.off && sp.on) sp.on();
        this.updatePanel();
      });
      this.slots.push(slot);
    }
    this.setButtons([]);
    this.bindInput();
  }

  /** Подсказка над панелью (null — убрать). Держится 3,5 с, при установке постройки — всё время. */
  private showTip(t: Tip | null, ms = 3500): void {
    const g = this.tipBg.clear();
    const on = !!t;
    this.tipH.setVisible(on);
    this.tipB.setVisible(on);
    this.tipR.setVisible(on && !!t?.r);
    if (!t) {
      this.tipUntil = 0;
      return;
    }
    this.tipUntil = this.time.now + ms;
    this.tipH.setText(t.h);
    this.tipB.setText(t.b);
    this.tipR.setText(t.r ?? '');
    const hb = Math.round(this.tipB.height);
    const hr = t.r ? Math.round(this.tipR.height) : 0;
    const h = 3 + 9 + hb + (hr ? hr + 1 : 0) + 3;
    const y0 = PANEL_Y - h;
    g.fillStyle(this.col(PAL.ink), 0.92).fillRect(0, y0, W, h);
    g.fillStyle(this.col(PAL.dusk), 1).fillRect(0, y0, W, 1);
    this.tipH.setY(y0 + 2);
    this.tipB.setY(y0 + 11);
    this.tipR.setY(y0 + 11 + hb + 1);
  }

  private setButtons(specs: (BtnSpec | null)[]): void {
    const hot = this.hotG.clear();
    const blink = (this.time.now / 350) % 2 < 1;
    this.slots.forEach((s, i) => {
      const sp = specs[i] ?? null;
      s.spec = sp;
      const vis = !!sp;
      s.bg.setVisible(vis);
      s.icon.setVisible(vis);
      s.txt.setVisible(vis);
      s.bar.setVisible(vis && sp?.prog != null);
      if (!sp) return;
      s.bg.setFillStyle(this.col(sp.off ? PAL.ink : sp.lit ? PAL.grape : PAL.dusk));
      s.bg.setStrokeStyle(1, this.col(sp.lit ? PAL.amber : PAL.ink));
      s.icon.setTexture(ICON_KEY(sp.icon)).setAlpha(sp.off ? 0.4 : 1);
      s.txt.setText(sp.label ?? '').setFont(sp.off ? 'tiny-red' : 'tiny-' + (sp.labelC ?? 'white'));
      if (sp.prog != null) s.bar.setSize(Math.round((BTN_W - 2) * Math.min(1, sp.prog)), 1);
      if (sp.hot && blink) hot.fillStyle(this.col(PAL.amber), 1).fillRect(s.bg.x + BTN_W - 4, s.bg.y + 1, 3, 3);
    });
  }

  private updateHud(): void {
    const p = this.G.players[this.slot];
    this.hudCred.setText(`${Math.floor(p.credits)}/${p.cap}`).setFont(p.credits >= p.cap ? 'tiny-yellow' : 'tiny-white');
    this.hudPop.setText(`${p.popUsed}/${p.popCap}`).setFont(p.popUsed >= p.popCap ? 'tiny-red' : 'tiny-white');
    const s = Math.floor(this.G.time);
    const limit = this.G.cfg.settings.limit ?? 0;
    const left = limit ? Math.max(0, Math.ceil(limit - this.G.time)) : Infinity;
    if (left <= 180) {
      // финал близко: обратный отсчёт красным, два предупреждения
      this.hudTime.setText(`-${(left / 60) | 0}:${String(left % 60).padStart(2, '0')}`).setFont('tiny-red');
      if (this.warned < 1) {
        this.warned = 1;
        this.toast(this.d.ui.finalSoon, 'bad', 5000);
        this.audio.play('hAlarm');
      }
      if (left <= 60 && this.warned < 2) {
        this.warned = 2;
        this.toast(this.d.ui.finalMin, 'bad', 4000);
        this.audio.play('hAlarm');
      }
    } else this.hudTime.setText(`${(s / 60) | 0}:${String(s % 60).padStart(2, '0')}`);
    this.updateGoal(p);
    this.drawSquads();
    this.drawAbil(p);
    const tn = this.time.now;
    this.toasts = this.toasts.filter((t) => t.until > tn);
    const last = this.toasts[this.toasts.length - 1];
    this.toastT.setText(last ? last.s : '').setFont(last?.tone === 'bad' ? 'px-coral' : last?.tone === 'good' ? 'px-green' : 'px-sand');
    if (this.tipUntil && tn > this.tipUntil && !this.placing) this.showTip(null);
    // полоса Матёрого Волка
    const bg = this.bossBar.clear();
    const boss = this.G.boss ? this.G.ents.get(this.G.boss) : null;
    if (boss && boss.cat === 'u') {
      bg.fillStyle(this.col(PAL.ink), 1).fillRect(40, TOP, 100, 4);
      bg.fillStyle(this.col(boss.rage ? PAL.magenta : PAL.red), 1).fillRect(41, TOP + 1, Math.round((98 * boss.hp) / boss.maxHp), 2);
    } else if (this.G.bossSpot) {
      bg.fillStyle(this.col(PAL.red), (tn / 300) % 2 < 1 ? 1 : 0.3).fillRect(40, TOP, 100, 2);
    }
  }

  private mode(): SoloMode {
    return this.init0.net ? 'std' : (this.init0.mode ?? 'std');
  }

  /** Закрыто постепенным открытием (только матч с ботами). */
  private locked(k: string): boolean {
    return !this.init0.net && isLocked(k, this.played);
  }

  /**
   * Цели первых матчей «за руку» (только с ботами): свинарник → 5 бойцов → хрюкомбайн → дом → 5 врагов.
   * Строка над панелью, выполненная — звук и надпись; пройденные запоминаются (progress.ts).
   */
  private updateGoal(p: Game['players'][number]): void {
    const show = !this.init0.net && this.goal < GOALS_N && p.alive && !this.ended;
    if (show) {
      const own = ownBlds(this.G, this.slot);
      let army = 0;
      let harvs = 0;
      for (const e of this.G.ents.values())
        if (e.cat === 'u' && e.owner === this.slot) {
          if (e.kind === 'harv') harvs++;
          else army++;
        }
      const done = [
        () => own.some((b) => b.kind === 'pen'),
        () => army >= 5,
        () => harvs >= 2,
        () => p.tier >= 2,
        () => p.st.killed >= 5,
      ];
      while (this.goal < GOALS_N && done[this.goal]()) {
        this.goal++;
        goalReached(this.goal);
        this.toast(this.goal >= GOALS_N ? this.d.ui.goalsAll : this.d.ui.goalDone, 'good', 2500);
        this.audio.play('hReady');
      }
    }
    const on = show && this.goal < GOALS_N && !this.placing;
    this.goalT.setVisible(on);
    const g = this.goalBg.clear();
    if (!on) return;
    this.goalT.setText(`${this.goal + 1}/${GOALS_N} ${this.d.ui.goals[this.goal]}`);
    g.fillStyle(this.col(PAL.ink), 0.75).fillRect(0, PANEL_Y - 13, Math.round(this.goalT.width) + 8, 13);
  }

  /** Живые юниты отряда i (погибшие выпадают). */
  private squadUnits(i: number): number[] {
    const live = this.squads[i].filter((id) => {
      const e = this.G.ents.get(id);
      return !!e && e.cat === 'u' && e.owner === this.slot;
    });
    this.squads[i] = live;
    return live;
  }

  private drawSquads(): void {
    const g = this.squadG.clear();
    const on = this.started && !this.ended && this.G.players[this.slot].alive;
    for (let i = 0; i < 3; i++) {
      const n = on ? this.squadUnits(i).length : 0;
      this.squadT[i].setVisible(on).setFont(n ? 'tiny-yellow' : 'tiny-mist');
      if (!on) continue;
      const y = SQ_Y + i * SQ_STEP;
      g.fillStyle(this.col(PAL.ink), n ? 0.9 : 0.55).fillRect(SQ_X, y, SQ_W, SQ_H);
      g.lineStyle(1, this.col(n ? PAL.amber : PAL.dusk), 1).strokeRect(SQ_X + 0.5, y + 0.5, SQ_W - 1, SQ_H - 1);
    }
  }

  /**
   * Тап по фишке отряда: выбрать его. Выбраны свиньи и фишка пустая или держали долго — записать их в отряд.
   * true — тап съеден.
   */
  private squadTap(x: number, y: number, long: boolean): boolean {
    if (x < SQ_X - 3 || x > SQ_X + SQ_W + 3) return false;
    const i = Math.floor((y - SQ_Y + 1) / SQ_STEP);
    if (i < 0 || i > 2 || y > SQ_Y + i * SQ_STEP + SQ_H + 2) return false;
    const sel = this.myUnits().map((u) => u.id);
    const have = this.squadUnits(i);
    if (sel.length && (long || !have.length)) {
      this.squads[i] = sel;
      this.toast(hfmt(this.d.ui.squadSaved, { n: i + 1 }), 'good', 1800);
      this.audio.play('hReady');
    } else if (have.length) {
      this.clearSel();
      for (const id of have) this.sel.add(id);
      this.audio.play('click');
    } else {
      this.showTip({ h: hfmt(this.d.ui.squadH, { n: i + 1 }), b: this.d.ui.squadB }, 5000);
      this.audio.play('click');
    }
    this.updatePanel();
    return true;
  }

  /** Кнопка способности клана: значок, затемнение на перезарядке, мигание, пока действует. */
  private drawAbil(p: Game['players'][number]): void {
    const g = this.abilG.clear();
    const on = this.started && !this.ended && p.alive && !this.placing;
    this.abilI.setVisible(on);
    if (!on) return;
    const t = this.G.time - (Number.isFinite(p.ab) ? p.ab : -ABIL_CD);
    const active = t < ABIL_DUR && p.clan !== 2;
    const left = Math.max(0, ABIL_CD - t);
    this.abilI.setTexture(ICON_KEY(AB_ICON[p.clan] ?? 'attack')).setAlpha(left > 0 && !active ? 0.5 : 1);
    g.fillStyle(this.col(PAL.night), 1).fillRect(AB_X, AB_Y, AB_S, AB_S);
    if (left > 0 && !active) g.fillStyle(this.col(PAL.ink), 0.7).fillRect(AB_X, AB_Y, AB_S, Math.round((AB_S * left) / ABIL_CD));
    const blink = (this.time.now / 300) % 2 < 1;
    g.lineStyle(2, this.col(active ? (blink ? PAL.yellow : PAL.amber) : left > 0 ? PAL.dusk : PAL.amber), 1).strokeRect(AB_X, AB_Y, AB_S, AB_S);
  }

  private abilTap(x: number, y: number): boolean {
    if (x < AB_X - 3 || x > AB_X + AB_S + 3 || y < AB_Y - 3 || y > AB_Y + AB_S + 3) return false;
    const p = this.G.players[this.slot];
    if (!p.alive) return false;
    const a = this.d.ui.abil[p.clan];
    const left = Math.ceil(ABIL_CD - (this.G.time - (Number.isFinite(p.ab) ? p.ab : -ABIL_CD)));
    if (left > 0) {
      this.audio.play('denied');
      this.showTip({ h: a.name, b: a.desc, r: hfmt(this.d.ui.abilWait, { n: left }) });
      return true;
    }
    this.send({ t: 'ability' });
    // в сети ответ придёт кадром — до него считаем включённой, чтобы не жать дважды
    p.ab = this.G.time;
    this.toast(a.name + '!', 'good', 2000);
    this.audio.play('hReady');
    return true;
  }

  private toast(s: string, tone: string, ms = 3200): void {
    this.toasts.push({ s, tone, until: this.time.now + ms });
    if (this.toasts.length > 4) this.toasts.shift();
  }

  /** Что построить дальше — мигающая точка для новичка. */
  private advice(): BldKind | 'up' | null {
    const G = this.G;
    const p = G.players[this.slot];
    if (p.bqs.length >= p.slots || p.bqs.some((q) => q.ready)) return null;
    const own = ownBlds(G, this.slot);
    const n = (k: BldKind) => own.filter((b) => b.kind === k).length + p.bqs.filter((q) => q.k === k).length;
    if (!n('pen')) return 'pen';
    if (p.popCap - p.popUsed < 4 && p.popCap < POP_MAX && !p.bqs.some((q) => q.k === 'trough')) return 'trough';
    if (n('silo') < 2 && G.time > 150) return 'silo';
    if (p.tier === 1 && !p.upg) return 'up';
    if (p.tier >= 2 && !n('shop')) return 'shop';
    if (!n('tower')) return 'tower';
    return null;
  }

  /** Стройка дома — как боковая панель Дюны: заказ, полоса, «готово» — тап и место. */
  private homeMenu(specs: (BtnSpec | null)[]): void {
    const G = this.G;
    const p = G.players[this.slot];
    const d = this.d;
    const own = ownBlds(G, this.slot);
    const adv = this.advice();
    for (const k of STRUCTS) {
      if (this.locked(k)) continue;
      const bd = B[k];
      const name = d.blds[k].name;
      const qs = p.bqs.filter((q) => q.k === k);
      const ready = qs.find((q) => q.ready);
      const going = qs.find((q) => !q.ready);
      if (ready) {
        specs.push({ icon: k, lit: true, label: '+', tip: { h: name, b: d.ui.readyTap }, on: () => this.startPlacing(k) });
        continue;
      }
      if (going) {
        specs.push({
          icon: k,
          prog: going.prog,
          label: qs.length > 1 ? String(qs.length) : '',
          labelC: 'yellow',
          tip: { h: name, b: hfmt(d.ui.building, { n: Math.floor(going.prog * 100) }) },
        });
        continue;
      }
      let why = '';
      if (bd.tier && p.tier < bd.tier) why = hfmt(d.ui.needTier, { t: d.tiers[bd.tier] });
      else if (bd.req && !own.some((x) => x.kind === bd.req)) why = hfmt(d.ui.needReq, { b: d.blds[bd.req].name });
      else if (k === 'yard' && own.filter((x) => x.kind === 'yard').length >= MAX_YARDS) why = d.ui.maxYards;
      else if (p.bqs.length >= p.slots) why = d.ui.slotsBusy;
      else if (p.credits < bd.cost) why = d.ui.noMoney;
      specs.push({
        icon: k,
        label: String(bd.cost),
        off: !!why,
        hot: adv === k,
        tip: { h: `${name} · ${bd.cost}`, b: d.blds[k].desc, r: why || undefined },
        on: () => this.send({ t: 'build', k }),
      });
    }
    if (p.tier >= 3) specs.push({ icon: 'up', off: true, tip: { h: d.tiers[3], b: d.ui.maxTier } });
    else {
      const nt = (p.tier + 1) as 2 | 3;
      const up = UPG[nt];
      const poor = p.credits < up.cost;
      specs.push(
        p.upg
          ? { icon: 'up', prog: p.upg.prog, lit: true, tip: { h: d.tiers[nt], b: hfmt(d.ui.upgrading, { n: Math.floor(p.upg.prog * 100) }) } }
          : {
              icon: 'up',
              label: String(up.cost),
              off: poor,
              hot: adv === 'up',
              tip: { h: `${d.tiers[nt]} · ${up.cost}`, b: d.tierDesc[nt], r: poor ? d.ui.noMoney : undefined },
              on: () => this.send({ t: 'upgrade' }),
            },
      );
    }
    if (p.bqs.some((q) => !q.ready)) specs.push({ icon: 'cancel', tip: this.tipOf('unbuild'), on: () => this.send({ t: 'cancelBuild' }) });
  }

  /** «Силён против: …» — по множителям урона юнита (что сейчас спрятано в цифрах). */
  private strongVs(k: Unit['kind']): string {
    const m = U[k].mult;
    if (!m) return '';
    const best = (['light', 'heavy', 'building'] as const).reduce((a, b) => (m[b] > m[a] ? b : a));
    return hfmt(this.d.ui.strongVs, { t: this.d.ui.armor[best] });
  }

  private tipOf(id: TipId): Tip {
    const t = this.d.tips[id];
    return { h: t.name, b: t.desc };
  }

  /**
   * Панель как в Дюне: ничего не выбрано или выбран дом — стройка; выбраны свиньи — приказы
   * (Атака, Идти, Домой, Стоп); выбрана казарма — заказ отрядов. Тап по любой кнопке — подсказка над панелью.
   */
  private updatePanel(): void {
    if (!this.started) return;
    const G = this.G;
    const p = G.players[this.slot];
    const d = this.d;
    const specs: (BtnSpec | null)[] = [];
    let title = '';
    const tail = () => {
      while (specs.length % 5) specs.push(null);
      specs.push({ icon: 'build', tip: this.tipOf('build'), on: () => this.clearSel() });
      specs.push({ icon: 'army', tip: this.tipOf('army'), on: () => this.quickArmy() });
    };
    const units = this.placing ? [] : this.myUnits();
    if (!this.placing && this.placeTip) {
      this.placeTip = false;
      this.showTip(null);
    }
    const selB = this.selB ? G.ents.get(this.selB) : undefined;
    if (this.placing) {
      title = d.blds[this.placing.k].name;
      const ok = this.ghostOk();
      specs.push({ icon: 'ok', on: () => this.confirmPlace(), off: !ok, lit: ok, tip: ok ? undefined : { h: title, b: d.ui.noPlace } });
      specs.push({ icon: 'cancel', on: () => (this.placing = null) });
      if (!this.placeTip && this.time.now > this.tipUntil) {
        this.showTip(this.tipOf('place'), 600000);
        this.placeTip = true;
      }
    } else if (units.length) {
      const ids = units.map((u) => u.id);
      const kinds = new Set(units.map((u) => u.kind));
      const one = kinds.size === 1 ? d.units[units[0].kind].name : d.ui.squad;
      title = units.length > 1 ? `${one} ${units.length}` : one;
      specs.push({ icon: 'attack', lit: this.order === 'am', tip: this.tipOf('attack'), on: () => (this.order = 'am') });
      specs.push({ icon: 'move', lit: this.order === 'go', tip: this.tipOf('move'), on: () => (this.order = 'go') });
      specs.push({ icon: 'house', tip: this.tipOf('back'), on: () => this.retreat(ids) });
      specs.push({ icon: 'stop', tip: this.tipOf('stop'), on: () => this.send({ t: 'stop', ids }) });
      const harv = units.filter((u) => u.kind === 'harv').map((u) => u.id);
      if (harv.length) specs.push({ icon: 'silo', tip: this.tipOf('ret'), on: () => this.send({ t: 'return', ids: harv }) });
      tail();
      if (units.length > 1) specs.push({ icon: 'half', tip: this.tipOf('half'), on: () => this.halve(units) });
    } else if (selB && selB.cat === 'b' && selB.owner === this.slot && selB.kind !== 'home') {
      const b = selB;
      title = d.blds[b.kind].name;
      const list = TRAIN[b.kind];
      if (list)
        for (const k of list) {
          if (this.locked(k)) continue;
          const ud = U[k];
          const n = b.q.filter((x) => x === k).length;
          let why = '';
          if (ud.tier != null && p.tier < ud.tier) why = hfmt(d.ui.needTier, { t: d.tiers[ud.tier] });
          else if (b.q.length >= 5) why = d.ui.queueFull;
          else if (p.credits < ud.cost) why = d.ui.noMoney;
          specs.push({
            icon: k,
            label: n ? String(n) : String(ud.cost),
            labelC: n ? 'yellow' : 'white',
            off: !!why,
            lit: b.q[0] === k,
            prog: b.q[0] === k ? b.prog : undefined,
            tip: { h: `${d.units[k].name} · ${ud.cost}`, b: `${d.units[k].desc}. ${this.strongVs(k)}`, r: why || undefined },
            on: () => this.send({ t: 'train', bid: b.id, k }),
          });
        }
      if (list) specs.push({ icon: 'loop', lit: b.loop, tip: this.tipOf('loop'), on: () => this.send({ t: 'loop', bid: b.id }) });
      if (b.q.length) specs.push({ icon: 'cancel', tip: this.tipOf('untrain'), on: () => this.send({ t: 'untrain', bid: b.id }) });
      if (b.hp < b.maxHp) specs.push({ icon: 'fix', lit: b.rep, tip: this.tipOf('fix'), on: () => this.send({ t: 'repair', bid: b.id }) });
      tail();
    } else {
      // ничего не выбрано или выбран дом — стройка всегда под рукой
      title = d.tiers[p.tier];
      const e = this.selE ? G.ents.get(this.selE) : undefined;
      if (e) title = e.cat === 'u' ? d.units[e.kind].name : d.blds[e.kind].name;
      this.homeMenu(specs);
      const home = selB && selB.cat === 'b' && selB.kind === 'home' && selB.owner === this.slot ? selB : null;
      if (home && home.hp < home.maxHp) specs.push({ icon: 'fix', lit: home.rep, tip: this.tipOf('fix'), on: () => this.send({ t: 'repair', bid: home.id }) });
      specs.push({ icon: 'army', tip: this.tipOf('army'), on: () => this.quickArmy() });
    }
    this.title.setText(title.length > 15 ? title.slice(0, 14) + '…' : title);
    this.setButtons(specs);
  }
}
