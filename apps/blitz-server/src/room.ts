import { randomInt, randomUUID } from 'node:crypto';
import { BlitzMatch, briefOf, GUIDED_CFG, NEWBIE_CFG, REACTIONS, Solve, pickMoments, rankOf, viewOf } from '@kto/blitz-core';
import type { Bank, MatchCfg, MatchEvent, MyResult, ReplayData, ReplayWin, RoomSettings, ServerMsg } from '@kto/blitz-core';

/**
 * Стол «Блиц-клуба»: до 4 игроков по коду (друзья) или игрок против трёх ИИ («Играть»).
 * Матч считает сервер (BlitzMatch); решение задачи до конца раунда телефону не уходит —
 * доска и ответы соперника идут только тому, чья это доска (`show`, `reply`, `hint`).
 */
export interface Conn {
  send(m: ServerMsg): void;
  close(): void;
  /** Круг до телефона и обратно, мс (замер сервера, не слова телефона). */
  rtt: number;
  coach?: boolean;
}

export interface Seat {
  uid: string;
  nick: string;
  ai: boolean;
  rating: number;
  puzzleRating?: number;
  games: number;
  conn: Conn | null;
  /** Когда телефон пропал из лобби (0 — в сети): место держим LOBBY_TTL. */
  goneAt?: number;
  /** Последняя реакция (не чаще раза в секунду). */
  reactAt: number;
}

/** Поправка на пинг — не больше 150 мс: дальше она давала бы фору медленной сети. */
export const MAX_LAG_COMP = 150;
export const MAX_SEATS = 4;
/** Комната без людей в сети живёт 2 минуты (вернуться после обрыва). */
export const EMPTY_TTL = 2 * 60_000;
/**
 * Лобби держит место ушедшего 10 минут: хост зовёт друга, Telegram сворачивает игру в чат — стол не должен
 * пропасть. Хост, которого нет дольше минуты, передаёт стол тому, кто в сети.
 */
export const LOBBY_TTL = 10 * 60_000;
export const HOST_GRACE = 60_000;

const AI_NICKS = {
  ru: ['Пешкин', 'Конев', 'Слонов', 'Ладьин', 'Ферзева', 'Гамбитов', 'Эндшпилев', 'Рокировкин'],
  en: ['Pawnson', 'Knightley', 'Bishop B.', 'Rookie', 'Queenie', 'Gambito', 'Endgame Ed', 'Castle C.'],
} as const;

export interface RoomHooks {
  bank: Bank;
  /** Возвращает результат после фиксации всех участников. */
  end(room: Room, m: BlitzMatch): (MyResult | null)[];
  /** Ошибка в шаге стола (стол пропускает шаг, остальные идут дальше). */
  error?(e: unknown): void;
  /** Матч начался (воронка: первая партия). */
  started?(room: Room): void;
}

export interface Joiner {
  uid: string;
  nick: string;
  rating: number;
  puzzleRating?: number;
  games: number;
  lang: string;
}

const CODE_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

export class Room {
  seats: Seat[] = [];
  host = 0;
  settings: RoomSettings = { target: 7, handicap: true, theme: 'mix' };
  match: BlitzMatch | null = null;
  matchId = '';
  private retryAt = 0;
  private results: Extract<ServerMsg, { t: 'end' }>[] = [];

  /** После обрыва даём прочитать свой подтверждённый итог, пока живёт стол. */
  canRestore(uid: string): boolean {
    return this.phase === 'done' && this.results.length > 0 &&
      this.seats.some((s) => s.uid === uid && !s.ai && s.goneAt !== -1);
  }
  phase: 'lobby' | 'match' | 'done' = 'lobby';
  /** Игра против ИИ: стол закрыт для кода, «Ещё» — сразу новый матч. */
  solo = false;
  inlineTable?: string;
  emptySince = 0;
  /** Взятые раунды людей в этой партии — для «Видео партии» (данные сервера, не телефона). */
  wins = new Map<number, ReplayWin[]>();
  /** Ролик партии, уже поставленный на монтаж: место → id (один на игрока за партию). */
  replays = new Map<number, string>();

  constructor(
    readonly code: string,
    private hooks: RoomHooks,
    readonly lang: 'ru' | 'en' = 'ru',
  ) {}

  get humans(): Seat[] {
    return this.seats.filter((s) => !s.ai);
  }
  get saving(): boolean {
    return this.phase === 'match' && this.retryAt > 0;
  }

  get online(): number {
    return this.seats.filter((s) => s.conn).length;
  }

  slotOf(conn: Conn): number {
    return this.seats.findIndex((s) => s.conn === conn);
  }

  /** Сесть за стол или вернуться на своё место. Ошибка — код для телефона. */
  join(conn: Conn, j: Joiner): string | null {
    const back = this.seats.findIndex((s) => s.uid === j.uid);
    if (back >= 0) {
      this.seats[back].conn?.close();
      this.seats[back].conn = conn;
      this.seats[back].goneAt = 0;
      this.emptySince = 0;
      if (this.phase === 'lobby') this.lobby();
      else this.resend(back);
      return null;
    }
    // стол против ИИ — только для того, кто его открыл
    if (this.solo && this.seats.some((s) => !s.ai)) return 'no_room';
    if (this.phase !== 'lobby') return 'started';
    if (this.seats.length >= MAX_SEATS) return 'full';
    this.seats.push({ uid: j.uid, nick: j.nick, ai: false, rating: j.rating, puzzleRating: j.puzzleRating, games: j.games, conn, reactAt: 0 });
    this.emptySince = 0;
    if (!this.solo) this.lobby();
    return null;
  }

  /** Телефон ушёл (закрыл вкладку или нажал «Выйти»). */
  drop(conn: Conn, leave = false): void {
    const i = this.slotOf(conn);
    if (i < 0) return;
    if (this.phase === 'lobby' && leave) this.unseat(i);
    else {
      this.seats[i].conn = null;
      if (leave) this.seats[i].goneAt = -1;
      // обрыв в лобби — место держим (вернётся по ссылке или открыв игру снова)
      if (this.phase === 'lobby') {
        this.seats[i].goneAt = Date.now();
        this.lobby();
      }
    }
    if (!this.online) {
      this.emptySince = Date.now();
      if (leave && this.solo && !this.saving) this.phase = 'done';
    }
  }

  private unseat(i: number): void {
    this.seats.splice(i, 1);
    if (this.host >= this.seats.length || this.host === i) this.host = Math.max(0, this.seats.findIndex((s) => !s.ai && s.conn));
    else if (this.host > i) this.host--;
    this.lobby();
  }

  set(conn: Conn, s: Partial<RoomSettings>): string | null {
    if (this.slotOf(conn) !== this.host) return 'not_host';
    if (this.phase !== 'lobby') return 'started';
    if (s.target) this.settings.target = s.target;
    if (s.handicap !== undefined) this.settings.handicap = s.handicap;
    if (s.theme) this.settings.theme = s.theme;
    this.lobby();
    return null;
  }

  /** Добавить ИИ до полного стола. */
  fillAi(rating: number, newbie: boolean): void {
    const names = AI_NICKS[this.lang];
    const offs = [-120, 0, 120];
    let k = randomInt(names.length);
    while (this.seats.length < MAX_SEATS) {
      const n = this.seats.length;
      const r = newbie ? 520 + n * 30 : Math.max(300, rating + offs[(n - 1) % 3]);
      this.seats.push({ uid: `ai${n}`, nick: names[k++ % names.length], ai: true, rating: r, games: 1000, conn: null, reactAt: 0 });
    }
  }

  /** Начать матч. `ai` — добить пустые места ИИ (для стола меньше двух людей — всегда). */
  start(conn: Conn | null, ai: boolean, now: number, newbie = false, guided = false): string | null {
    if (conn && this.slotOf(conn) !== this.host) return 'not_host';
    if (this.phase === 'match') return 'started';
    const humans = this.humans;
    if (!humans.length) return 'no_room';
    if (ai || humans.length < 2) this.fillAi(Math.min(...humans.map((s) => s.rating)), newbie || guided);
    const cfg: Partial<MatchCfg> = newbie
      ? { ...NEWBIE_CFG }
      : guided ? { ...GUIDED_CFG }
      : {
          target: this.settings.target,
          handicap: this.settings.handicap,
          theme: this.settings.theme,
        };
    cfg.review = this.solo && !!humans[0].conn?.coach && (newbie || guided);
    this.results = [];
    this.matchId = randomUUID();
    this.retryAt = 0;
    this.match = new BlitzMatch(
      this.hooks.bank,
      this.seats.map((s) => ({ nick: s.nick, ai: s.ai, rating: s.rating, puzzleRating: s.puzzleRating, games: s.games })),
      randomInt(2 ** 31),
      now,
      cfg,
    );
    this.phase = 'match';
    this.wins = new Map();
    this.replays = new Map();
    this.seats.forEach((_, i) => this.sendStart(i));
    this.hooks.started?.(this);
    return null;
  }

  private sendStart(slot: number): void {
    const m = this.match!;
    this.seats[slot].conn?.send({
      t: 'start',
      slot,
      players: m.players.map((p) => ({ nick: p.nick, ai: p.ai, rank: rankOf(p.rating0), delay: p.delay })),
      target: m.cfg.target,
      roundMs: m.cfg.roundMs,
      newbie: m.cfg.newbie || !!m.cfg.guided,
      in: m.nextIn(Date.now()),
      pauseMs: m.cfg.pauseMs,
    });
  }

  /** Вернулся посреди матча: состав и текущая доска (если открыта ему). */
  private resend(slot: number): void {
    const m = this.match;
    if (!m) return;
    this.sendStart(slot);
    if (this.phase === 'done' && this.results[slot]) return this.to(slot, this.results[slot]);
    const r = m.round;
    if (!this.seats[slot].conn?.coach) m.cfg.review = false;
    if (m.reviewing && r) {
      if (!m.cfg.review) return this.route(m.resume(r.n, Date.now()));
      this.to(slot, { t: 'round', n: r.n, kind: r.kind, in: 0, who: r.who });
      const review = r.puzzles[r.lanes.get(slot)?.idx ?? 0];
      if (r.winner === -1) this.to(slot, { t: 'timeout', n: r.n, review, solution: [] });
      else this.to(slot, { t: 'won', n: r.n, slot: r.winner, ms: r.ms, points: 1, bonus: [], solution: [], scores: m.players.map(p => p.score), review });
      return;
    }
    if (m.phase === 'round' && r && !r.over) {
      const now = Date.now();
      this.seats[slot].conn?.send({ t: 'round', brief: this.brief(), theme: m.cfg.theme, n: r.n, kind: r.kind, in: Math.max(0, r.at - now), who: r.who });
      const lane = r.lanes.get(slot);
      if (lane?.shown) {
        const left = r.at + m.players[slot].delay + m.cfg.roundMs - now;
        // позиция с начала задачи: проще и безопаснее, чем пересылать ход за ходом
        lane.solve = new Solve(r.puzzles[lane.idx]);
        this.to(slot, { t: 'show', n: r.n, idx: lane.idx, view: viewOf(r.puzzles[lane.idx]), left });
        if (lane.hinted) this.to(slot, { t: 'hint', sq: lane.solve.from });
      }
    }
  }

  move(conn: Conn, uci: string, now: number): void {
    const slot = this.slotOf(conn);
    if (slot < 0 || !this.match) return;
    const t = now - Math.min(MAX_LAG_COMP, conn.rtt / 2);
    this.route(this.match.move(slot, uci, Math.max(t, now - MAX_LAG_COMP)));
  }

  chip(conn: Conn, now: number): void {
    const slot = this.slotOf(conn);
    if (slot < 0 || !this.match) return;
    this.route(this.match.chip(slot, now));
  }

  react(conn: Conn, r: number, now: number): void {
    const slot = this.slotOf(conn);
    if (slot < 0 || r < 0 || r >= REACTIONS || now - this.seats[slot].reactAt < 1000) return;
    this.seats[slot].reactAt = now;
    this.broadcast({ t: 'react', slot, r });
  }

  /** «Ещё партию»: стол снова в лобби с теми же людьми; против ИИ — сразу новый матч. */
  again(conn: Conn, now: number, training = 2): string | null {
    if (this.phase !== 'done') return 'started';
    const slot = this.slotOf(conn);
    if (slot < 0) return 'no_room';
    if (this.solo) {
      this.seats = this.seats.filter((s) => !s.ai);
      this.phase = 'lobby';
      return this.start(null, true, now, training === 0, training === 1);
    }
    const me = this.seats[slot];
    this.seats = this.seats.filter((s) => !s.ai && s.conn);
    this.host = Math.max(0, this.seats.indexOf(me));
    this.phase = 'lobby';
    this.match = null;
    this.lobby();
    return null;
  }

  tick(now: number): void {
    if (this.phase === 'lobby') return this.lobbyTick(now);
    if (this.phase !== 'match' || !this.match) return;
    if (this.match.phase === 'end') {
      if (Date.now() >= this.retryAt) this.finish();
      return;
    }
    // все люди ушли — матч без итогов
    if (!this.online && this.emptySince && now - this.emptySince > 30_000) {
      this.phase = 'done';
      return;
    }
    this.route(this.match.tick(now));
  }

  /** Лобби: давно ушедших — со стола, пропавший хост — передаёт стол. */
  private lobbyTick(now: number): void {
    for (let i = this.seats.length - 1; i >= 0; i--) {
      const s = this.seats[i];
      if (!s.ai && !s.conn && s.goneAt && now - s.goneAt > LOBBY_TTL) this.unseat(i);
    }
    const h = this.seats[this.host];
    if (h && !h.conn && h.goneAt && now - h.goneAt > HOST_GRACE) {
      const next = this.seats.findIndex((s) => !s.ai && s.conn);
      if (next >= 0) {
        this.host = next;
        this.lobby();
      }
    }
  }

  resume(conn: Conn, n: number, now: number): void {
    if (this.solo && this.match && this.slotOf(conn) >= 0) this.route(this.match.resume(n, now));
  }

  private brief() {
    const m = this.match!;
    return briefOf(m.round!.puzzles[0], m.cfg.newbie || m.cfg.guided || (!!m.cfg.theme && m.cfg.theme !== 'mix'));
  }

  private review() {
    const m = this.match;
    if (!m?.cfg.review || !m.round || (!m.reviewing && m.phase !== 'end')) return;
    if (m.round.winner >= 0 && !m.players[m.round.winner].ai) return;
    const slot = m.players.findIndex(p => !p.ai);
    return m.round.puzzles[m.round.lanes.get(slot)?.idx ?? 0];
  }

  private route(evs: MatchEvent[]): void {
    const now = Date.now();
    for (const ev of evs) {
      switch (ev.e) {
        case 'round':
          this.broadcast({ t: 'round', brief: this.brief(), theme: this.match?.cfg.theme, n: ev.n, kind: ev.kind, in: Math.max(0, ev.at - now), who: ev.who });
          break;
        case 'show':
          this.to(ev.slot, { t: 'show', n: ev.n, idx: ev.idx, view: ev.view, left: Math.max(0, ev.until - now) });
          break;
        case 'reply':
          this.to(ev.slot, { t: 'reply', reply: ev.reply, fen: ev.fen });
          break;
        case 'hint':
          this.to(ev.slot, { t: 'hint', sq: ev.sq });
          break;
        case 'wrong':
          this.broadcast({ t: 'wrong', slot: ev.slot, ms: Math.max(0, ev.until - now), out: ev.out });
          break;
        case 'thaw':
          this.to(ev.slot, { t: 'thaw', ms: Math.max(0, ev.until - now) });
          break;
        case 'won': {
          const r = this.match?.round;
          if (r && !this.seats[ev.slot]?.ai) {
            const before = ev.scores.slice();
            before[ev.slot] = Math.max(0, (before[ev.slot] ?? 0) - ev.points);
            const list = this.wins.get(ev.slot) ?? [];
            list.push({ n: ev.n, kind: r.kind, puzzles: r.puzzles, ms: ev.ms, bonus: ev.bonus, before });
            this.wins.set(ev.slot, list);
          }
          this.broadcast({ t: 'won', n: ev.n, slot: ev.slot, ms: ev.ms, points: ev.points, bonus: ev.bonus, review: this.review(), solution: ev.solution, scores: ev.scores });
          break;
        }
        case 'timeout':
          this.broadcast({ t: 'timeout', n: ev.n, review: this.review(), solution: ev.solution });
          break;
        case 'end':
          this.finish();
          break;
      }
    }
  }

  private finish(): void {
    const m = this.match!;
    let mine: (MyResult | null)[];
    try {
      mine = this.hooks.end(this, m);
    } catch (e) {
      this.retryAt = Date.now() + 1000;
      this.hooks.error?.(e);
      return;
    }
    this.phase = 'done';
    const rows = m.players.map((p) => ({ nick: p.nick, ai: p.ai, score: p.score, wins: p.wins, fastest: p.fastest }));
    this.seats.forEach((s, i) => {
      s.rating = m.players[i].rating;
      s.puzzleRating = m.players[i].puzzleRating;
      s.games = m.players[i].games;
    });
    this.results = this.seats.map((_, i) => ({ t: 'end', winner: m.winner, rows, mine: mine[i] ?? null }));
    this.seats.forEach((s, i) => s.conn?.send(this.results[i]));
  }

  /** Данные для «Видео партии» игрока на месте slot — после конца партии, если он взял хоть один раунд. */
  replayData(slot: number): ReplayData | null {
    const m = this.match;
    if (this.phase !== 'done' || !m || this.seats[slot]?.ai) return null;
    const pick = pickMoments(this.wins.get(slot) ?? []);
    if (!pick) return null;
    const p = m.players[slot];
    return {
      hero: slot,
      players: m.players.map((x) => ({ nick: x.nick, rating: x.rating0 })),
      target: m.cfg.target,
      scores: m.players.map((x) => x.score),
      winner: m.winner,
      rating0: p.rating0,
      rating: p.rating,
      ...pick,
    };
  }

  lobby(): void {
    const seats = this.seats.map((s) => ({ nick: s.nick, ai: s.ai, online: !!s.conn || s.ai, rank: rankOf(s.rating) }));
    this.seats.forEach((s, you) => s.conn?.send({ t: 'lobby', code: this.code, you, host: this.host, seats, settings: { ...this.settings } }));
  }

  private to(slot: number, m: ServerMsg): void {
    this.seats[slot]?.conn?.send(m);
  }

  broadcast(m: ServerMsg): void {
    for (const s of this.seats) s.conn?.send(m);
  }

  /** Выкладка: уходящий экземпляр отправляет телефоны к соседу (лобби там соберётся заново по коду). */
  moveOut(): void {
    for (const s of this.seats) s.conn?.send({ t: 'move' });
  }
}

export class Rooms {
  rooms = new Map<string, Room>();
  private timer: ReturnType<typeof setInterval> | null = null;
  /** Самый долгий шаг (мс) — для журнала. */
  slowest = 0;
  /** Самый долгий шаг с прошлого опроса /metrics. */
  peak = 0;

  constructor(
    private hooks: RoomHooks,
    readonly maxRooms = 500,
  ) {}

  // Карточка привязана к тому же столу и при реванше.
  byInlineKey(table: string): Room | undefined {
    for (const room of this.rooms.values()) {
      if (room.inlineTable === table && (room.phase !== 'done' || room.online)) return room;
    }
  }

  create(lang: 'ru' | 'en', table?: string): Room | null {
    const existing = table && this.byInlineKey(table);
    if (existing) return existing;
    if (this.rooms.size >= this.maxRooms) return null;
    for (let i = 0; i < 50; i++) {
      let code = '';
      for (let k = 0; k < 4; k++) code += CODE_ABC[randomInt(CODE_ABC.length)];
      if (this.rooms.has(code)) continue;
      const r = new Room(code, this.hooks, lang);
      r.inlineTable = table;
      this.rooms.set(code, r);
      return r;
    }
    return null;
  }

  get(code: string): Room | undefined {
    return this.rooms.get(code);
  }

  get players(): number {
    let n = 0;
    for (const r of this.rooms.values()) n += r.online;
    return n;
  }

  tick(now: number): void {
    const t0 = performance.now();
    for (const [code, r] of this.rooms) {
      // ошибка одного стола не роняет весь сервер (раньше — падение процесса и обрыв всех партий)
      try {
        r.tick(now);
      } catch (e) {
        this.hooks.error?.(e);
      }
      const idle = !r.online && r.emptySince && now - r.emptySince > (r.phase === 'lobby' && r.seats.length ? LOBBY_TTL : EMPTY_TTL);
      if ((idle && !r.saving) || (r.phase === 'done' && !r.online && !r.humans.some((s) => r.canRestore(s.uid)))) this.rooms.delete(code);
    }
    const ms = performance.now() - t0;
    this.slowest = Math.max(this.slowest, ms);
    this.peak = Math.max(this.peak, ms);
  }

  run(): void {
    this.timer = setInterval(() => this.tick(Date.now()), 100);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
