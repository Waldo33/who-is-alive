import type { Bank, PuzzleFilter, Theme } from './bank';
import { isMate1, isShort, themeFilter } from './bank';
import { Solve, viewOf } from './puzzle';
import type { Puzzle, PuzzleView } from './puzzle';
import { matchRatings, rateRound } from './rating';
import { Rng } from './rng';

/**
 * Матч «Блиц-клуба»: все видят одну задачу, первый, кто решил, забирает раунд — раунд сразу обрывается,
 * через паузу — следующая задача. Считает сервер (apps/blitz-server), время — игровое (`now`, мс),
 * случайность — только Rng с зерном: одно зерно и одни и те же ходы — один и тот же матч.
 * Решение задачи телефону не уходит, пока раунд идёт (как «никто не знает, кто игрок» в Массовке).
 */

export type RoundKind =
  /** Обычная задача. */
  | 'normal'
  /** «Молния»: три мата в 1 подряд, раунд берёт тот, кто первым прошёл все три. */
  | 'lightning'
  /** «Туман»: фигуры видны 3 с, потом остаются только клетки (прячет телефон). */
  | 'fog'
  /** «Найди фигуру»: тапнуть фигуру, которая делает первый ход решения. */
  | 'find'
  /** «Матчбол»: у кого-то на очко меньше победы; победитель раунда не из лидеров получает +2. */
  | 'matchball'
  /** «Переигровка»: раунды кончились, лидеров несколько — задача только для них. */
  | 'playoff';

export interface MatchCfg {
  /** До скольки очков. */
  target: number;
  maxRounds: number;
  roundMs: number;
  pauseMs: number;
  introMs: number;
  /** Заморозка доски после ошибки. */
  freezeMs: number;
  guided?: boolean;
  review?: boolean;
  /** Удар по льду сокращает заморозку на chipMs, но не короче thawMinMs от ошибки. */
  chipMs: number;
  thawMinMs: number;
  /** Особые раунды — каждый N-й (0 — нет). */
  specialEvery: number;
  /** Фора сильным: видят доску позже. */
  handicap: boolean;
  /** Первый матч новичка: мягкие задачи, без штрафа, подсказка, ИИ не торопится. */
  newbie: boolean;
  /** «Молния»: решение быстрее — бонус +1. */
  boltMs: number;
  /** Тема задач стола (по умолчанию — вперемешку). */
  theme?: Theme;
}

/** Тапы по льду чаще этого (мс) не считаются. */
export const CHIP_GAP = 90;

export const DEFAULT_CFG: MatchCfg = {
  target: 7,
  maxRounds: 15,
  roundMs: 30_000,
  pauseMs: 3_000,
  introMs: 3_500,
  freezeMs: 3_000,
  chipMs: 200,
  thawMinMs: 1_500,
  specialEvery: 4,
  handicap: true,
  newbie: false,
  boltMs: 3_000,
};

export const NEWBIE_CFG: Partial<MatchCfg> = { target: 5, maxRounds: 10, specialEvery: 0, newbie: true, handicap: false };

/** Через сколько новичку подсвечивается нужная фигура. */
export const HINT_MS = 7_000;
export const BRIEF_MS = 2000;
/** ИИ во всех раундах первого матча новичка не решает быстрее. */
export const NEWBIE_AI_MIN_MS = 25_000;
export const GUIDED_CFG: Partial<MatchCfg> = { target: 5, maxRounds: 10, guided: true, freezeMs: 1000, thawMinMs: 500, handicap: false };

export interface PlayerSpec {
  nick: string;
  ai: boolean;
  rating: number;
  /** У старых профилей до первой партии равен открытому рейтингу. */
  puzzleRating?: number;
  /** Число учтённых попыток решения. */
  games: number;
}

export interface MPlayer extends PlayerSpec {
  puzzleRating: number;
  slot: number;
  score: number;
  /** Раундов подряд взято сейчас. */
  streak: number;
  bestStreak: number;
  wins: number;
  independent?: number;
  wrongs: number;
  /** Самое быстрое решение, мс. */
  fastest: number;
  /** Фора: доска видна позже на столько мс. */
  delay: number;
  /** Темы взятых задач. */
  themes: Record<string, number>;
  /** Особые раунды, которые взял. */
  kinds: Partial<Record<RoundKind, number>>;
  /** Отставал на 2+ очка — для «камбэка». */
  behind2: boolean;
  /** Открытый рейтинг до матча. */
  rating0: number;
}

interface Lane {
  /** Какая задача раунда сейчас у игрока (у «Молнии» — 0..2). */
  idx: number;
  solve: Solve;
  wrong: number;
  frozenUntil: number;
  /** Когда заморозили и когда последний раз били по льду (тапы — не чаще CHIP_GAP). */
  frozenAt: number;
  chipAt: number;
  out: boolean;
  shown: boolean;
  hinted: boolean;
  wrongAtIndex?: number;
}

export interface Round {
  n: number;
  kind: RoundKind;
  puzzles: Puzzle[];
  /** Когда доска открывается (без форы). */
  at: number;
  /** Кто может играть (Переигровка — только лидеры). */
  who: number[];
  winner: number;
  /** Время победителя, мс от его показа. */
  ms: number;
  over: boolean;
  /** Когда ИИ «решит» (мс от показа); -1 — не решит. */
  ai: Map<number, number>;
  lanes: Map<number, Lane>;
}

/** Что видно всем — событие матча (сервер раздаёт по сети, wire.ts). */
export type MatchEvent =
  /** Новый раунд объявлен (заставка особого раунда). */
  | { e: 'round'; n: number; kind: RoundKind; at: number; who: number[] }
  /** Доска игроку `slot` (с учётом форы): своя задача. */
  | { e: 'show'; slot: number; n: number; idx: number; view: PuzzleView; until: number }
  /** Верный ход — ответ соперника (только себе). */
  | { e: 'reply'; slot: number; reply: string; fen: string }
  /** Ошибка: заморожен до `until`, `out` — выбыл из раунда. */
  | { e: 'wrong'; slot: number; until: number; out: boolean }
  /** Удар по льду: заморозка теперь до `until` (только себе). */
  | { e: 'thaw'; slot: number; until: number }
  /** Подсказка новичку: клетка фигуры. */
  | { e: 'hint'; slot: number; sq: string }
  /** Раунд взят: всем — кто, за сколько, решение целиком (теперь можно). */
  | { e: 'won'; n: number; slot: number; ms: number; points: number; bonus: string[]; solution: string[]; fen: string; scores: number[] }
  /** Никто не решил. */
  | { e: 'timeout'; n: number; solution: string[]; fen: string }
  /** Конец матча. */
  | { e: 'end'; winner: number; scores: number[] };

export type Phase = 'intro' | 'round' | 'pause' | 'end';

export class BlitzMatch {
  readonly cfg: MatchCfg;
  readonly players: MPlayer[];
  readonly rng: Rng;
  phase: Phase = 'intro';
  round: Round | null = null;
  rounds = 0;
  /** Сдвиг сложности после раунда без решения. */
  ease = 0;
  used = new Set<string>();
  winner = -1;
  timeouts = 0;
  reviewing = false;
  private nextAt: number;
  private out: MatchEvent[] = [];

  constructor(
    private bank: Bank,
    specs: PlayerSpec[],
    seed: number,
    now: number,
    cfg: Partial<MatchCfg> = {},
  ) {
    this.cfg = { ...DEFAULT_CFG, ...cfg };
    this.rng = new Rng(seed);
    this.players = specs.map((s, slot) => ({
      ...s,
      slot,
      score: 0,
      streak: 0,
      bestStreak: 0,
      wins: 0,
      wrongs: 0,
      fastest: 0,
      delay: 0,
      themes: {},
      kinds: {},
      behind2: false,
      rating0: s.rating,
      puzzleRating: s.puzzleRating ?? s.rating,
    }));
    this.setHandicap();
    this.nextAt = now + this.cfg.introMs;
  }

  /** Сложность — по самому слабому человеку в комнате (решение: казуальность). */
  get base(): number {
    const hs = this.players.filter((p) => !p.ai);
    return Math.min(...(hs.length ? hs : this.players).map((p) => p.puzzleRating));
  }

  private setHandicap(): void {
    const humans = this.players.filter((p) => !p.ai);
    if (!this.cfg.handicap || humans.length < 2) return;
    const base = Math.min(...humans.map(p => p.rating0));
    for (const p of humans) {
      const d = p.rating0 - base;
      p.delay = d >= 400 ? Math.min(3000, 1000 + Math.round(((d - 400) / 400) * 1000)) : 0;
    }
  }

  /** Сделать шаг времени: события, накопленные к `now`. */
  tick(now: number): MatchEvent[] {
    if (this.phase === 'end' || this.reviewing) return this.flush();
    if ((this.phase === 'intro' || this.phase === 'pause') && now >= this.nextAt - BRIEF_MS) this.startRound(now);
    const r = this.round;
    if (this.phase === 'round' && r) {
      for (const slot of r.who) {
        const p = this.players[slot];
        const lane = r.lanes.get(slot)!;
        const shownAt = r.at + p.delay;
        if (!lane.shown && now >= shownAt) this.show(slot, lane);
        if ((this.cfg.newbie || this.cfg.guided) && !p.ai && !lane.out && !lane.hinted && lane.shown && now >= shownAt + (this.cfg.guided ? 10_000 : HINT_MS)) {
          lane.hinted = true;
          this.out.push({ e: 'hint', slot, sq: lane.solve.from });
        }
      }
      // ИИ: решает в заранее выбранный момент
      for (const [slot, t] of r.ai) {
        if (r.over) break;
        if (t >= 0 && now >= r.at + this.players[slot].delay + t) this.win(slot, t, now);
      }
      if (!r.over && now >= r.at + this.cfg.roundMs + Math.max(...r.who.map((s) => this.players[s].delay))) this.timeout(now);
      if (!r.over && r.who.every((s) => r.lanes.get(s)!.out || r.ai.has(s))) {
        // все люди выбыли и ИИ не решит — раунд без победителя
        if ([...r.ai.values()].every((t) => t < 0)) this.timeout(now);
      }
    }
    return this.flush();
  }

  private flush(): MatchEvent[] {
    const o = this.out;
    this.out = [];
    return o;
  }

  private target(): number {
    const r = this.rounds;
    if (this.cfg.guided) return 550 + r * 35 - this.ease;
    if (this.cfg.newbie) return 450 + r * 40;
    return this.base - 150 + Math.min(r, 10) * 40 - this.ease;
  }

  private kindFor(n: number): RoundKind {
    const leaders = this.leaders();
    if (n > this.cfg.maxRounds) return 'playoff';
    if (this.cfg.newbie) return 'normal';
    if (this.cfg.guided) return n % 4 === 0 ? 'lightning' : 'normal';
    if (this.players.some((p) => p.score === this.cfg.target - 1) && leaders.length < this.players.length) return 'matchball';
    if (this.cfg.specialEvery && n % this.cfg.specialEvery === 0) return this.rng.pick(['lightning', 'fog', 'find'] as const);
    return 'normal';
  }

  private leaders(): number[] {
    const top = Math.max(...this.players.map((p) => p.score));
    return this.players.filter((p) => p.score === top).map((p) => p.slot);
  }

  private startRound(now: number): void {
    const n = ++this.rounds;
    const kind = this.kindFor(n);
    const kf: PuzzleFilter | undefined = this.cfg.newbie || kind === 'lightning'
      ? isMate1
      : this.cfg.guided || kind === 'find' || kind === 'fog' ? isShort : undefined;
    // тема стола — вместе с условием раунда; не сходится — тема важнее
    const tf = this.cfg.newbie ? undefined : themeFilter(this.cfg.theme);
    const filter: PuzzleFilter | undefined = kf && tf ? (p) => kf(p) && tf(p) : (kf ?? tf);
    const count = kind === 'lightning' ? 3 : 1;
    const puzzles: Puzzle[] = [];
    for (let i = 0; i < count; i++) {
      const p = this.bank.pick(this.target() - (kind === 'lightning' ? 200 : 0), this.rng, this.used, filter, tf);
      this.used.add(p.id);
      puzzles.push(p);
    }
    const who = kind === 'playoff' ? this.leaders() : this.players.map((p) => p.slot);
    const intro = BRIEF_MS;
    const r: Round = { n, kind, puzzles, at: now + intro, who, winner: -1, ms: 0, over: false, ai: new Map(), lanes: new Map() };
    for (const slot of who) {
      r.lanes.set(slot, { idx: 0, solve: new Solve(puzzles[0]), wrong: 0, frozenUntil: 0, frozenAt: 0, chipAt: 0, out: false, shown: false, hinted: false });
      const p = this.players[slot];
      if (p.ai) r.ai.set(slot, this.aiTime(p, puzzles, kind));
    }
    this.round = r;
    this.phase = 'round';
    this.out.push({ e: 'round', n, kind, at: r.at, who });
  }

  /** Когда ИИ решит задачу (мс от показа) или -1. Сила ИИ — его рейтинг против рейтинга задачи. */
  private aiTime(p: MPlayer, puzzles: Puzzle[], kind: RoundKind): number {
    const pr = Math.max(...puzzles.map((x) => x.rating));
    const diff = pr - p.rating;
    const pSolve = 1 / (1 + 10 ** (diff / 500));
    if (this.rng.next() > Math.min(0.95, pSolve + 0.15)) return -1;
    const steps = puzzles.reduce((s, x) => s + Math.ceil((x.moves.length - 1) / 2), 0);
    let t = 2500 + steps * 1500 + this.rng.next() * (6000 + Math.max(0, diff) * 12);
    if (kind === 'find') t *= 0.6;
    if (this.cfg.newbie || this.cfg.guided) t = Math.min(this.cfg.roundMs - 100, Math.max(t, this.cfg.guided ? 15_000 : NEWBIE_AI_MIN_MS) + this.rng.next() * 4000);
    return Math.round(t);
  }

  private show(slot: number, lane: Lane): void {
    const r = this.round!;
    lane.shown = true;
    const view = viewOf(r.puzzles[lane.idx]);
    this.out.push({ e: 'show', slot, n: r.n, idx: lane.idx, view, until: r.at + this.players[slot].delay + this.cfg.roundMs });
  }

  /**
   * Ход игрока. `now` — время хода на сервере с поправкой на пинг (сервер, не телефон).
   * Ход «Найди фигуру» — UCI из одной клетки: `e2`.
   */
  move(slot: number, uci: string, now: number): MatchEvent[] {
    const r = this.round;
    if (this.phase !== 'round' || !r || r.over) return [];
    const lane = r.lanes.get(slot);
    const p = this.players[slot];
    if (!lane || !lane.shown || lane.out || p.ai || now < lane.frozenUntil) return [];
    if (r.kind === 'find') {
      if (uci.slice(0, 2) === lane.solve.from) this.win(slot, now - r.at - p.delay, now);
      else this.wrong(slot, lane, now);
      return this.flush();
    }
    const res = lane.solve.step(uci);
    if (res.r === 'wrong') this.wrong(slot, lane, now);
    else if (res.r === 'ok') this.out.push({ e: 'reply', slot, reply: res.reply, fen: res.fen });
    else if (lane.idx + 1 < r.puzzles.length) {
      lane.idx++;
      lane.solve = new Solve(r.puzzles[lane.idx]);
      this.show(slot, lane);
    } else this.win(slot, now - r.at - p.delay, now);
    return this.flush();
  }

  /**
   * Удар по льду (тап по замороженной доске): заморозка короче на chipMs, но не короче thawMinMs.
   * Тапы чаще CHIP_GAP не считаются — автокликер не разморозит быстрее пальца.
   */
  chip(slot: number, now: number): MatchEvent[] {
    const lane = this.round?.lanes.get(slot);
    if (this.phase !== 'round' || this.round?.over || !lane || lane.out || now >= lane.frozenUntil || now - lane.chipAt < CHIP_GAP) return [];
    lane.chipAt = now;
    lane.frozenUntil = Math.max(lane.frozenAt + this.cfg.thawMinMs, lane.frozenUntil - this.cfg.chipMs);
    this.out.push({ e: 'thaw', slot, until: lane.frozenUntil });
    return this.flush();
  }

  private wrong(slot: number, lane: Lane, now: number): void {
    const p = this.players[slot];
    p.wrongs++;
    if (this.cfg.newbie) {
      // новичка не наказываем: фигура отпрыгнула, и всё
      this.out.push({ e: 'wrong', slot, until: now, out: false });
      return;
    }
    lane.wrongAtIndex = lane.idx;
    lane.wrong++;
    lane.out = lane.wrong >= 2;
    lane.frozenUntil = now + this.cfg.freezeMs;
    lane.frozenAt = now;
    this.out.push({ e: 'wrong', slot, until: lane.frozenUntil, out: lane.out });
  }

  private win(slot: number, ms: number, now: number): void {
    const r = this.round!;
    r.over = true;
    r.winner = slot;
    r.ms = Math.max(0, Math.round(ms));
    const w = this.players[slot];
    const bonus: string[] = [];
    let points = 1;
    if (r.ms <= this.cfg.boltMs && !w.ai) {
      points++;
      bonus.push('bolt');
    }
    // «Сбил серию»: у кого-то другого 3+ раунда подряд
    if (this.players.some((p) => p.slot !== slot && p.streak >= 3)) {
      points++;
      bonus.push('breaker');
    }
    if (r.kind === 'matchball' && w.score < this.cfg.target - 1) {
      points++;
      bonus.push('matchball');
    }
    for (const p of this.players) if (p.slot !== slot) p.streak = 0;
    w.streak++;
    w.bestStreak = Math.max(w.bestStreak, w.streak);
    w.wins++;
    if (!r.lanes.get(slot)?.hinted) w.independent = (w.independent ?? 0) + 1;
    w.score += points;
    if (!w.fastest || r.ms < w.fastest) w.fastest = r.ms;
    for (const pz of r.puzzles) for (const t of pz.themes) w.themes[t] = (w.themes[t] ?? 0) + 1;
    if (r.kind !== 'normal') w.kinds[r.kind] = (w.kinds[r.kind] ?? 0) + 1;
    this.ratePuzzles(slot);
    this.markBehind();
    this.ease = 0;
    this.out.push({ e: 'won', n: r.n, slot, ms: r.ms, points, bonus, solution: r.puzzles[r.puzzles.length - 1].moves.slice(1), fen: r.lanes.get(slot)?.solve.chess.fen() ?? '', scores: this.players.map((p) => p.score) });
    this.afterRound(now);
  }

  private timeout(now: number): void {
    const r = this.round!;
    r.over = true;
    this.timeouts++;
    for (const p of this.players) p.streak = 0;
    this.ratePuzzles(-1);
    this.ease += 100;
    const pz = r.puzzles[0];
    this.out.push({ e: 'timeout', n: r.n, solution: pz.moves.slice(1), fen: viewOf(pz).fen });
    this.afterRound(now);
  }

  private ratePuzzles(winner: number): void {
    const r = this.round!;
    // В «Найди фигуру» не требуется решить позицию.
    if (r.kind === 'find') return;
    for (const slot of r.who) {
      const p = this.players[slot];
      if (p.ai) continue;
      const lane = r.lanes.get(slot)!;
      if (lane.hinted || !lane.shown) continue;
      // В «Молнии» учитываем и законченные задачи проигравшего.
      const solved = lane.idx + Number(slot === winner);
      for (let i = 0; i < solved; i++) {
        p.puzzleRating = rateRound(p.puzzleRating, p.games++, r.puzzles[i].rating, 1);
      }
      if (slot !== winner && lane.wrongAtIndex === lane.idx) {
        p.puzzleRating = rateRound(p.puzzleRating, p.games++, r.puzzles[lane.idx].rating, 0);
      }
    }
  }

  private markBehind(): void {
    const top = Math.max(...this.players.map((p) => p.score));
    for (const p of this.players) if (top - p.score >= 2) p.behind2 = true;
  }

  /** Сколько мс до следующего раунда (отсчёт «3-2-1» на телефоне); 0 — раунд идёт или матч окончен. */
  nextIn(now: number): number {
    return this.phase === 'intro' || this.phase === 'pause' ? Math.max(0, this.nextAt - now) : 0;
  }

  resume(n: number, now: number): MatchEvent[] {
    if (!this.reviewing || this.round?.n !== n) return [];
    this.reviewing = false;
    this.nextAt = now + BRIEF_MS;
    return this.flush();
  }

  private afterRound(now: number): void {
    const top = this.players.reduce((a, b) => (b.score > a.score ? b : a));
    const leaders = this.leaders();
    const done = top.score >= this.cfg.target || (this.rounds >= this.cfg.maxRounds && leaders.length === 1);
    if (done) {
      this.phase = 'end';
      this.winner = top.slot;
      const ratings = matchRatings(this.players);
      for (const p of this.players) p.rating = ratings[p.slot];
      this.out.push({ e: 'end', winner: top.slot, scores: this.players.map((p) => p.score) });
      return;
    }
    // В последнем раунде результат уже записан, разбор остаётся только на телефоне.
    const winner = this.round!.winner;
    this.reviewing = !!this.cfg.review && (winner < 0 || this.players[winner].ai);
    this.phase = 'pause';
    this.nextAt = now + this.cfg.pauseMs;
  }

  /** Сводка игрока после матча — для заданий дня, стикеров, значков (daily.ts, stickers.ts). */
  summary(slot: number): MatchSummary {
    const p = this.players[slot];
    return {
      won: this.winner === slot,
      score: p.score,
      wins: p.wins,
      independent: p.independent ?? 0,
      guided: this.cfg.guided,
      wrongs: p.wrongs,
      fastest: p.fastest,
      bestStreak: p.bestStreak,
      themes: { ...p.themes },
      kinds: { ...p.kinds },
      comeback: this.winner === slot && p.behind2,
      humans: this.players.filter((x) => !x.ai).length,
      zero: p.score === 0 && this.phase === 'end',
      rounds: this.rounds,
      timeouts: this.timeouts,
      rating: p.rating,
      rating0: p.rating0,
      puzzleRating: p.puzzleRating,
      roundsPlayed: p.games,
      newbie: this.cfg.newbie,
      playoff: this.rounds > this.cfg.maxRounds,
    };
  }
}

export interface MatchSummary {
  puzzleRating?: number;
  guided?: boolean;
  won: boolean;
  score: number;
  wins: number;
  independent?: number;
  wrongs: number;
  fastest: number;
  bestStreak: number;
  themes: Record<string, number>;
  kinds: Partial<Record<RoundKind, number>>;
  comeback: boolean;
  humans: number;
  zero: boolean;
  rounds: number;
  timeouts: number;
  rating: number;
  rating0: number;
  roundsPlayed: number;
  newbie: boolean;
  /** Была Переигровка. */
  playoff: boolean;
}
