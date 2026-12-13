import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { START_RATING, newStreak } from '@kto/blitz-core';
import type { Plan, PmState, Streak } from '@kto/blitz-core';
import type { Funnel } from './funnel';

/**
 * Учёт игроков «Блиц-клуба»: один JSON-файл в STATE_DIRECTORY (systemd), запись — атомарно и не чаще
 * раза в 2 секунды. На старте игроков немного (как у Хрюны); вырастет — переедет в Postgres Массовки.
 * Синий и зелёный экземпляры делят один файл: уходящий перед выходом пишет последним, новый читает при старте
 * и дочитывает чужие изменения по mtime (store.reload) — пока оба живы, игроки одного человека у одного экземпляра.
 */
export interface PlayerRec {
  id: string;
  nick: string;
  /** Ник, выбранный в игре (иначе — имя из Telegram при каждом входе). */
  ownNick?: string;
  /** Смен ника за сутки — от перебора: { день, сколько }. */
  nickDay?: { day: number; n: number };
  lang: string;
  rating: number;
  puzzleRating?: number;
  /** Попыток для коэффициента скрытого рейтинга. */
  games: number;
  matches: number;
  training?: 0 | 1 | 2;
  warmed?: boolean;
  wins: number;
  streak: Streak;
  plan?: Plan;
  /** План дня выполнялся хоть раз (стикер «План выполнен»). */
  planEver: boolean;
  /** Выданные стикеры (в паке). */
  stickers: string[];
  /** Счёт встреч: id соперника → [я, он]. */
  rivals: Record<string, { nick: string; me: number; them: number; at: number }>;
  bolts: number;
  fastest: number;
  /** Задачник дня: последний пройденный. */
  daily?: { day: number; ms: number; wrongs: number };
  /** Бот может писать (игрок нажал /start). */
  chat: boolean;
  /** День последнего напоминания. */
  reminded: number;
  /** Стикерпак у Telegram в порядке packOrder (для синхронизации). */
  pack?: string[];
  /** Номер имени личного пака. У старых паков без номера это 1. */
  packVersion?: number;
  /** Название пака в Telegram, с которым он сейчас (сменился формат или ник — переименовать). */
  packTitle?: string;
  /** Версия рисунков в паке (blitz-core › STICKER_ART); нет — первая. Отстала — бот перерисует пак. */
  packArt?: number;
  /** Существующий набор проверен на повторы при переходе на сверку с Telegram. */
  packAudited?: boolean;
  created: number;
  /** Воронка новичка (funnel.ts): откуда пришёл и докуда дошёл. Нет — игрок пришёл до замера (07.12.2026). */
  fun?: Funnel;
  /** «Новогодний розыгрыш» (blitz-core › premiere.ts): билеты, серия в сезоне, кто привёл. */
  pm?: PmState;
}

export interface ChallengeRec {
  code: string;
  owner: string;
  nick: string;
  ids: string[];
  /** Время владельца по задачам, мс (призрак). */
  times: number[];
  ms: number;
  wrongs: number;
  at: number;
  /** Кто принял: id → время. */
  tries: Record<string, number>;
}

interface State {
  players: Record<string, PlayerRec>;
  /** Задачник дня: день → id → {ms, wrongs}. Держим 3 последних дня. */
  daily: Record<string, Record<string, { ms: number; wrongs: number; nick: string }>>;
  challenges: Record<string, ChallengeRec>;
}

/** Вызов живёт неделю. */
export const CHALLENGE_TTL = 7 * 24 * 3600_000;

export function newPlayer(id: string, nick: string, lang: string, now: number): PlayerRec {
  return { id, nick, lang, rating: START_RATING, games: 0, matches: 0, wins: 0, streak: newStreak(), planEver: false, stickers: [], rivals: {}, bolts: 0, fastest: 0, chat: false, reminded: -1, created: now };
}

export class Store {
  st: State = { players: {}, daily: {}, challenges: {} };
  private timer: ReturnType<typeof setTimeout> | null = null;
  private file: string | null;

  /** dir = null — в памяти (тесты). */
  constructor(dir: string | null) {
    this.file = dir ? join(dir, 'blitz.json') : null;
    if (dir) mkdirSync(dir, { recursive: true });
    this.reload();
  }

  /**
   * Перечитать файл. `keep` — игроки, которые уже играют у этого экземпляра (их запись здесь новее):
   * при выкладке новый экземпляр дочитывает то, что успел записать уходящий.
   */
  reload(keep: ReadonlySet<string> = new Set()): void {
    if (!this.file) return;
    try {
      const j = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<State>;
      const mine = this.st.players;
      const players = j.players ?? {};
      for (const id of keep) if (mine[id]) players[id] = mine[id];
      const daily = j.daily ?? {};
      for (const [d, rows] of Object.entries(this.st.daily)) daily[d] = { ...daily[d], ...rows };
      this.st = { players, daily, challenges: { ...(j.challenges ?? {}), ...this.st.challenges } };
    } catch {
      /* файла ещё нет */
    }
  }

  player(id: string): PlayerRec | undefined {
    return this.st.players[id];
  }

  /** Найти или завести игрока; имя и язык — свежие из Telegram. */
  touch(id: string, nick: string, lang: string, now: number): PlayerRec {
    let p = this.st.players[id];
    if (!p) p = this.st.players[id] = newPlayer(id, nick, lang, now);
    p.nick = p.ownNick ?? nick;
    p.lang = lang;
    this.save();
    return p;
  }

  dailyRows(day: number): { id: string; ms: number; wrongs: number; nick: string }[] {
    const d = this.st.daily[day] ?? {};
    return Object.entries(d)
      .map(([id, r]) => ({ id, ...r }))
      .sort((a, b) => a.ms - b.ms);
  }

  addDaily(day: number, id: string, r: { ms: number; wrongs: number; nick: string }): void {
    (this.st.daily[day] ??= {})[id] = r;
    for (const k of Object.keys(this.st.daily)) if (Number(k) < day - 2) delete this.st.daily[k];
    this.save();
  }

  challenge(code: string, now: number): ChallengeRec | undefined {
    const c = this.st.challenges[code];
    return c && now - c.at < CHALLENGE_TTL ? c : undefined;
  }

  addChallenge(c: ChallengeRec): void {
    this.st.challenges[c.code] = c;
    for (const [k, v] of Object.entries(this.st.challenges)) if (c.at - v.at > CHALLENGE_TTL) delete this.st.challenges[k];
    this.save();
  }

  /** Участники розыгрыша: id Telegram и билеты, у кого не меньше `min` (сервер Массовки замораживает список). */
  pmEntrants(min: number): { tg: number; tickets: number }[] {
    return Object.values(this.st.players)
      .filter((p) => (p.pm?.tickets ?? 0) >= min && /^\d{1,15}$/.test(p.id))
      .map((p) => ({ tg: Number(p.id), tickets: p.pm!.tickets }))
      .sort((a, b) => a.tg - b.tg);
  }

  /** Записать скоро (сливает частые изменения). */
  save(): void {
    if (!this.file || this.timer) return;
    this.timer = setTimeout(() => this.flush(), 2000);
    this.timer.unref?.();
  }

  flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.file) return;
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.st));
    renameSync(tmp, this.file);
  }
}
