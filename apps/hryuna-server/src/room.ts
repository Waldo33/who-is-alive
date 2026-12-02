import { randomBytes, randomInt } from 'node:crypto';
import { advance, HRY_DICTS, newGame, TPS, viewer } from '@kto/hryuna-core';
import type { Cmd, Game, PlayerSpec, Viewer } from '@kto/hryuna-core';
import type { LobbySeat, ResultRow, ServerMsg } from './proto';

/**
 * Комната и матч «Хрюны» на сервере. Матч считает сервер (20 шагов в секунду), телефону — кадр его поля
 * зрения 10 раз в секунду (packages/hryuna-core › view.ts). Ушёл игрок — 15 секунд место ждёт его, потом
 * поросятами командует бот; вернулся по ключу места — снова сам, кадр полный.
 * Матч дешёвый (~0,15 мс на шаг, docs/hryuna.md), поэтому считается в главном потоке: 3 матча — меньше 1% ядра.
 */

export interface Conn {
  send(m: ServerMsg): void;
  close(): void;
}

interface Seat {
  key: string;
  nick: string;
  clan: number;
  conn: Conn | null;
  /** Когда пропала связь (мс), 0 — на связи. */
  lostAt: number;
}

export const SEATS = 4;
/** Передышка в начале матча (секунды игры). */
export const PEACE_S = 300;
/** Сколько ждать вернувшегося, прежде чем отдать его поросят боту. */
export const GRACE_MS = 15_000;
/** Пустая комната (никого на связи) живёт столько. */
export const IDLE_MS = 5 * 60_000;
/** Команд от одного игрока за шаг — не больше (больше пальцами не нажать). */
const CMDS_PER_TICK = 8;

const CODE_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

export class Room {
  readonly seats: Seat[] = [];
  host = 0;
  G: Game | null = null;
  /** Итоги прошлого матча — новичкам в лобби тоже. */
  result: ServerMsg | null = null;
  /** Место в комнате → номер игрока в матче. */
  private slotOf = new Map<number, number>();
  private viewers: Viewer[] = [];
  private queue: [number, Cmd][] = [];
  private perTick = new Map<number, number>();
  emptySince = 0;

  /** Метка карточки «Собрать комнату» (Telegram, inline): по ней сюда приходят все, кто нажал карточку. */
  tag = '';
  /** Состав или итог поменялся — живая карточка в Telegram (только у комнат с меткой). */
  onCard: ((s: CardState) => void) | null = null;

  constructor(
    readonly code: string,
    private readonly now: () => number = Date.now,
  ) {}

  /** Можно войти новенькому: лобби (не матч) и есть место. */
  get open(): boolean {
    return !this.playing && this.seats.length < SEATS;
  }

  get humans(): number {
    return this.seats.length;
  }

  get online(): number {
    return this.seats.filter((s) => s.conn).length;
  }

  /** Войти или вернуться. Вернёт номер места или код ошибки. */
  join(conn: Conn, nick: string, clan: number, key?: string): number | 'full' | 'started' {
    let i = key ? this.seats.findIndex((s) => s.key === key) : -1;
    if (i >= 0) {
      const s = this.seats[i];
      s.conn?.close();
      s.conn = conn;
      s.lostAt = 0;
    } else {
      if (this.G && !this.G.over) return 'started';
      if (this.seats.length >= SEATS) return 'full';
      this.seats.push({ key: randomBytes(12).toString('hex'), nick, clan, conn, lostAt: 0 });
      i = this.seats.length - 1;
    }
    this.emptySince = 0;
    // inst — свой экземпляр (синий/зелёный): после обрыва идущий матч ищут у него (/i/<цвет>/ws)
    conn.send({ t: 'seat', code: this.code, seat: this.seats[i].key, inst: process.env.HRY_COLOR || undefined });
    if (this.result && !(this.G && !this.G.over)) conn.send(this.result);
    const slot = this.slotOf.get(i);
    if (this.G && slot !== undefined) {
      // вернулся в идущий матч: снова сам, кадр — полный
      this.G.players[slot].bot = false;
      this.viewers[slot].reset();
      conn.send(this.startMsg(slot));
    }
    this.lobby();
    return i;
  }

  /** Связь пропала: место держим, матч идёт. */
  drop(conn: Conn): void {
    const i = this.seats.findIndex((s) => s.conn === conn);
    if (i < 0) return;
    const s = this.seats[i];
    s.conn = null;
    s.lostAt = this.now();
    if (!this.G || this.G.over) {
      // в лобби ушедший освобождает место
      this.seats.splice(i, 1);
      if (this.host >= this.seats.length) this.host = 0;
    }
    if (!this.online) this.emptySince = this.now();
    this.lobby();
  }

  /** Матч идёт (переезжать нельзя — доигрывается здесь). */
  get playing(): boolean {
    return !!this.G && !this.G.over;
  }

  dump(): RoomDump {
    return { code: this.code, host: this.host, seats: this.seats.map((s) => ({ key: s.key, nick: s.nick, clan: s.clan })), result: this.result, tag: this.tag || undefined };
  }

  static load(d: RoomDump, now: () => number = Date.now): Room {
    const r = new Room(d.code, now);
    const t = now();
    for (const s of d.seats.slice(0, SEATS)) r.seats.push({ key: s.key, nick: s.nick, clan: s.clan, conn: null, lostAt: t });
    r.host = d.host < r.seats.length ? d.host : 0;
    r.result = d.result;
    r.tag = typeof d.tag === 'string' && /^[A-Za-z0-9]{8,16}$/.test(d.tag) ? d.tag : '';
    r.emptySince = t;
    return r;
  }

  /** Всем в комнате: переезжайте (сосед уже знает комнату), соединение закрыть. */
  moveOut(): void {
    for (const s of this.seats) {
      s.conn?.send({ t: 'move' });
      s.conn?.close();
      s.conn = null;
    }
  }

  /** Имя и клан в лобби (в матче — уже нельзя). */
  setMe(conn: Conn, nick: string, clan: number): void {
    const i = this.seatOf(conn);
    if (i < 0 || (this.G && !this.G.over)) return;
    this.seats[i].nick = nick;
    this.seats[i].clan = clan;
    this.lobby();
  }

  seatOf(conn: Conn): number {
    return this.seats.findIndex((s) => s.conn === conn);
  }

  /** Начать матч: может хозяин комнаты, пустые места — боты. */
  start(conn: Conn, coop = false): string | null {
    const i = this.seatOf(conn);
    if (i !== this.host) return 'not_host';
    if (this.G && !this.G.over) return 'started';
    const order = [0, 1, 2, 3];
    for (let k = order.length - 1; k > 0; k--) {
      const j = randomInt(k + 1);
      [order[k], order[j]] = [order[j], order[k]];
    }
    // order[slot] = место в комнате (≥ людей — бот)
    const used = new Set(this.seats.map((s) => s.clan));
    const free = [0, 1, 2, 3].filter((c) => !used.has(c));
    const players: PlayerSpec[] = order.map((seat, slot) => {
      const s = this.seats[seat];
      if (s) return { id: 'p' + seat, nick: s.nick, clan: s.clan };
      const clan = free.shift() ?? slot;
      return { id: 'b' + slot, nick: HRY_DICTS.ru.clans[clan].name, clan, bot: true };
    });
    this.slotOf = new Map();
    order.forEach((seat, slot) => {
      if (seat < this.seats.length) this.slotOf.set(seat, slot);
    });
    // передышка, как в игре с ботами: 5 минут боты и живые сами друг на друга не нападают
    // coop — все люди вместе против ботов (общий обзор, друг друга не бьют)
    this.G = newGame(randomInt(2 ** 31), players, coop ? { peace: PEACE_S, coop: true } : { peace: PEACE_S });
    const G = this.G;
    this.viewers = G.players.map((p) => viewer(G, p.slot));
    this.queue = [];
    for (const [seat, slot] of this.slotOf) {
      const s = this.seats[seat];
      if (!s.conn) G.players[slot].bot = true;
      s.conn?.send(this.startMsg(slot));
    }
    this.card();
    return null;
  }

  private startMsg(slot: number): ServerMsg {
    const G = this.G!;
    return { t: 'start', seed: G.cfg.seed, players: G.cfg.players, settings: G.cfg.settings, slot };
  }

  cmd(conn: Conn, c: Cmd): void {
    const i = this.seatOf(conn);
    const slot = this.slotOf.get(i);
    if (!this.G || slot === undefined) return;
    const n = this.perTick.get(slot) ?? 0;
    if (n >= CMDS_PER_TICK) return;
    this.perTick.set(slot, n + 1);
    this.queue.push([slot, c]);
  }

  /** Один шаг матча; через шаг — кадры игрокам на связи. */
  tick(): void {
    const G = this.G;
    const t = this.now();
    if (!G || G.over) {
      // лобби: место без связи (переехали и не вернулись) освобождается через 15 секунд
      const before = this.seats.length;
      for (let i = this.seats.length - 1; i >= 0; i--) {
        const s = this.seats[i];
        if (!s.conn && t - s.lostAt > GRACE_MS) this.seats.splice(i, 1);
      }
      if (this.seats.length !== before) {
        if (this.host >= this.seats.length) this.host = 0;
        this.lobby();
      }
      return;
    }
    for (const [seat, slot] of this.slotOf) {
      const s = this.seats[seat];
      if (!s.conn && s.lostAt && t - s.lostAt > GRACE_MS) G.players[slot].bot = true;
    }
    const cmds = this.queue;
    this.queue = [];
    this.perTick.clear();
    advance(G, cmds);
    for (const v of this.viewers) v.collect(G.events);
    G.events.length = 0;
    if (G.tick % 2 === 0 || G.over) this.frames();
    if (G.over) this.finish();
  }

  /** Матч кончился: итоги всем, ушедшие освобождают места, лобби — для «Ещё раз». */
  private finish(): void {
    const G = this.G!;
    const human = new Set(this.slotOf.values());
    const rows: ResultRow[] = G.players.map((p) => ({
      nick: p.nick,
      clan: p.clan,
      bot: !human.has(p.slot),
      alive: p.alive,
      killed: p.st.killed,
      lost: p.st.lost,
      built: p.st.built,
      harv: Math.floor(p.st.harv),
    }));
    this.result = { t: 'result', winner: G.winner, rows };
    for (const s of this.seats) s.conn?.send(this.result);
    for (let i = this.seats.length - 1; i >= 0; i--) if (!this.seats[i].conn) this.seats.splice(i, 1);
    if (this.host >= this.seats.length) this.host = 0;
    this.slotOf = new Map();
    this.lobby();
  }

  private frames(): void {
    for (const [seat, slot] of this.slotOf) {
      const s = this.seats[seat];
      const f = this.viewers[slot].frame();
      s.conn?.send({ t: 'f', ...f });
    }
  }

  private lobby(): void {
    const seats: LobbySeat[] = this.seats.map((s) => ({ nick: s.nick, clan: s.clan, bot: false, online: !!s.conn }));
    this.seats.forEach((s, i) => s.conn?.send({ t: 'lobby', code: this.code, you: i, host: this.host, seats }));
    this.card();
  }

  /** Для живой карточки: кто в комнате, идёт ли бой, кто победил в прошлом. */
  cardState(): CardState {
    const r = this.result?.t === 'result' ? this.result : null;
    const w = r && r.winner >= 0 ? r.rows[r.winner] : undefined;
    return {
      tag: this.tag,
      code: this.code,
      playing: this.playing,
      nicks: this.seats.map((s) => s.nick),
      winner: w ? { nick: w.nick, clan: w.clan, bot: w.bot } : r ? null : undefined,
    };
  }

  private card(): void {
    if (this.tag && this.onCard) this.onCard(this.cardState());
  }
}

/** Живая карточка «Собрать комнату»: winner — undefined, пока не играли; null — ничья. */
export interface CardState {
  tag: string;
  code: string;
  playing: boolean;
  nicks: string[];
  winner?: { nick: string; clan: number; bot: boolean } | null;
}

/** Комната в лобби — для переезда к соседу при выкладке (без соединений: телефоны переподключатся). */
export interface RoomDump {
  code: string;
  host: number;
  seats: { key: string; nick: string; clan: number }[];
  result: ServerMsg | null;
  tag?: string;
}

/** Все комнаты процесса: коды, лимит людей, часы матчей. */
export class Rooms {
  readonly rooms = new Map<string, Room>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private next = 0;
  /** Самый долгий шаг за минуту (мс) — для метрик и тревоги. */
  slowest = 0;
  /** Живые карточки в Telegram (бот): состав и итоги комнат с меткой. */
  onCard: ((s: CardState) => void) | null = null;

  constructor(
    readonly maxPlayers: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Людей на сервере: все занятые места (и ждущие вернувшегося). */
  get players(): number {
    let n = 0;
    for (const r of this.rooms.values()) n += r.humans;
    return n;
  }

  get(code: string): Room | undefined {
    return this.rooms.get(code);
  }

  /** Комната по метке карточки, куда ещё можно войти (матч уже идёт или мест нет — новая комната с той же меткой). */
  tagged(tag: string): Room | undefined {
    for (const r of this.rooms.values()) if (r.tag === tag && r.open) return r;
    return undefined;
  }

  create(): Room | null {
    if (this.players >= this.maxPlayers) return null;
    for (let k = 0; k < 50; k++) {
      let code = '';
      for (let i = 0; i < 4; i++) code += CODE_ABC[randomInt(CODE_ABC.length)];
      if (this.rooms.has(code)) continue;
      const r = new Room(code, this.now);
      r.onCard = (c) => this.onCard?.(c);
      this.rooms.set(code, r);
      return r;
    }
    return null;
  }

  /** Принять комнаты от соседа (выкладка без обрыва). Код занят — пропустить (такого почти не бывает). */
  load(dumps: RoomDump[]): number {
    let n = 0;
    for (const d of dumps) {
      if (this.rooms.has(d.code) || !/^[A-Z]{4}$/.test(d.code)) continue;
      const r = Room.load(d, this.now);
      r.onCard = (c) => this.onCard?.(c);
      this.rooms.set(d.code, r);
      n++;
    }
    return n;
  }

  /** Все матчи на шаг; пустые комнаты — вон. */
  tickAll(): void {
    const t = this.now();
    for (const [code, r] of this.rooms) {
      if (!r.humans || (r.emptySince && t - r.emptySince > IDLE_MS)) {
        this.rooms.delete(code);
        continue;
      }
      const t0 = performance.now();
      r.tick();
      this.slowest = Math.max(this.slowest, performance.now() - t0);
    }
  }

  /** Часы: 20 шагов в секунду по настоящему времени, без догонялок после паузы процесса. */
  run(): void {
    if (this.timer) return;
    const dt = 1000 / TPS;
    this.next = performance.now();
    this.timer = setInterval(() => {
      const now = performance.now();
      if (now - this.next > 1000) this.next = now;
      let n = 0;
      while (this.next <= now && n++ < 4) {
        this.tickAll();
        this.next += dt;
      }
    }, dt / 2);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
