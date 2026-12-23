import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { join } from 'node:path';
import { START_RATING, newStreak } from '@kto/blitz-core';
import type { Plan, PmState, Streak } from '@kto/blitz-core';
import type { Funnel } from './funnel';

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

// Проверяем старый снимок до импорта. Не нормализуем и не отбрасываем поля старых версий.
const num = z.number().finite();
const score = z.object({ ms: num, wrongs: num, nick: z.string() });
const legacy = z.object({
  players: z.record(z.object({
    id: z.string(), nick: z.string(), lang: z.string(), rating: num, matches: num, games: num,
    planEver: z.boolean(), bolts: num, fastest: num, chat: z.boolean(), reminded: num,
    daily: z.object({ day: num, ms: num, wrongs: num }).optional(),
    puzzleRating: num.optional(), pack: z.array(z.string()).optional(), packAudited: z.boolean().optional(),
    wins: num, created: num, stickers: z.array(z.string()), rivals: z.record(z.object({ nick: z.string(), me: num, them: num, at: num })),
    streak: z.object({ last: num, days: num, best: num, spare: num }),
    pm: z.object({ tickets: num.int().nonnegative(), paid: z.array(num), run: num, last: z.string(),
      refBy: z.string().optional(), refPaid: z.boolean().optional(), dailyDay: z.string(), planDay: z.string(), refActs: num, friends: num }).optional(),
    plan: z.object({ day: num, prog: z.record(num), done: z.boolean() }).optional(),
  })),
  daily: z.record(z.string().regex(/^(0|[1-9]\d*)$/), z.record(score)),
  challenges: z.record(z.object({ code: z.string(), nick: z.string(), owner: z.string(), ids: z.array(z.string()),
    times: z.array(num), ms: num, wrongs: num, at: num, tries: z.record(num) })),
});

export function snapshot(file: string): State {
  let data: State;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
    if (!legacy.safeParse(data).success || Object.entries(data.players).some(([id, p]) => id !== p.id) ||
        Object.entries(data.challenges).some(([code, c]) => code !== c.code)) throw Error();
  } catch {
    throw Error('Некорректный blitz.json — запуск остановлен, восстановите копию');
  }
  return data;
}

/** Один каталог на оба цвета. Каждый писатель сначала получает BEGIN IMMEDIATE.
 * Профили, таблица дня и вызовы одной операции фиксируются до ответа телефону.
 * Вне операции долгоживущие ссылки бота сохраняют только явно изменённые поля. */
export class Store {
  private db: DatabaseSync;
  private active = false;
  private players = new Map<string, { rec: PlayerRec; before: string | null }>();
  private version = 0;

  constructor(private readonly dir: string | null) {
    if (dir) mkdirSync(dir, { recursive: true });
    const path = dir && join(dir, 'blitz.sqlite');
    const marker = dir && join(dir, 'blitz.migrated');
    if (marker && existsSync(marker) && !existsSync(path!)) throw Error('Отсутствует blitz.sqlite');
    this.db = new DatabaseSync(path || ':memory:');
    try {
      this.db.exec('pragma busy_timeout=5000; pragma synchronous=FULL; begin immediate');
      const tables = new Set(this.db.prepare("select name from sqlite_master where type='table'").all().map((r) => r.name));
      if (tables.size && ['meta', 'players', 'challenges', 'daily', 'results'].some((name) => !tables.has(name))) {
        throw Error('Неполная схема blitz.sqlite');
      }
      if (tables.size && this.db.prepare('pragma quick_check').get()?.quick_check !== 'ok') throw Error('Нарушена целостность blitz.sqlite');
      this.db.exec(`
        create table if not exists meta (k text primary key, v text not null);
        create table if not exists results (id text primary key, digest text not null, data text not null);
        create table if not exists players (id text primary key, data text not null);
        create table if not exists daily (day integer, id text, ms integer, wrongs integer, nick text, primary key(day,id));
        create index if not exists daily_order on daily(day,ms);
        create table if not exists challenges (code text primary key, at integer, data text not null);
      `);
      const ready = this.db.prepare("select v from meta where k='source'").get();
      const file = dir && join(dir, 'blitz.json');
      const hash = file && existsSync(file) ? createHash('sha256').update(readFileSync(file)).digest('hex') : 'empty';
      if (ready) {
        if (ready.v !== hash) throw Error('Исходный blitz.json изменён после переноса');
      } else {
        if (marker && existsSync(marker)) throw Error('Нет метки импорта в blitz.sqlite');
        const data = file && existsSync(file) ? snapshot(file) : null;
        if (dir && process.env.NODE_ENV === 'production' && process.env.BLITZ_INIT !== '1' && (!data || !Object.keys(data.players).length)) {
          throw Error('Пустой каталог Блица без BLITZ_INIT=1');
        }
        if (data) this.import(data);
        this.db.prepare("insert into meta values ('source',?)").run(hash);
      }
      this.db.exec('commit');
      if (marker && !existsSync(marker)) writeFileSync(marker, '1', { mode: 0o600, flush: true });
      this.version = this.dataVersion();
    } catch (e) {
      this.db.close();
      throw e;
    }
  }

  private import(data: State): void {
    const insert = this.db.prepare('insert into players values (?,?)');
    for (const p of Object.values(data.players)) insert.run(p.id, JSON.stringify(p));
    const daily = this.db.prepare('insert into daily values (?,?,?,?,?)');
    for (const [day, rows] of Object.entries(data.daily))
      for (const [id, r] of Object.entries(rows)) daily.run(Number(day), id, r.ms, r.wrongs, r.nick);
    const challenges = this.db.prepare('insert into challenges values (?,?,?)');
    for (const c of Object.values(data.challenges)) challenges.run(c.code, c.at, JSON.stringify(c));
  }

  /** Единственный заказ /testgift. Сравнение и замена одной командой SQLite для обоих цветов. */
  giftTest(): string | null {
    const row = this.db.prepare("select v from meta where k='gift_test'").get();
    return row ? String(row.v) : null;
  }

  saveGiftTest(previous: string | null, next: string): boolean {
    const result = previous === null
      ? this.db.prepare("insert or ignore into meta(k,v) values ('gift_test',?)").run(next)
      : this.db.prepare("update meta set v=? where k='gift_test' and v=?").run(next, previous);
    return result.changes === 1;
  }

  private dataVersion(): number {
    return Number(this.db.prepare('pragma data_version').get()!.data_version);
  }

  /** Только синхронные операции. Сеть и уведомления — после commit. */
  atomic<T>(fn: () => T): T {
    if (this.active) return fn();
    this.db.exec('begin immediate');
    this.active = true;
    try {
      this.refresh();
      const result = fn();
      if (result instanceof Promise) throw Error('async transaction');
      const put = this.db.prepare('insert into players values (?,?) on conflict(id) do update set data=excluded.data');
      const changes: [string, string][] = [];
      for (const [id, p] of this.players) {
        const json = JSON.stringify(p.rec);
        if (p.before !== json) {
          put.run(id, json);
          changes.push([id, json]);
        }
      }
      this.db.exec('commit');
      if (this.dir) this.players.clear();
      else for (const [id, json] of changes) this.players.get(id)!.before = json;
      return result;
    } catch (e) {
      this.db.exec('rollback');
      this.players.clear();
      throw e;
    } finally {
      this.active = false;
    }
  }

  /** Квитанция и все профили партии фиксируются одной транзакцией. */
  recordMatch<T>(id: string, input: unknown, apply: () => T): { fresh: boolean; data: T } {
    const digest = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    return this.atomic(() => {
      const row = this.db.prepare('select digest,data from results where id=?').get(id);
      if (row) {
        if (row.digest !== digest) throw Error('Несовпадение итогов партии');
        return { fresh: false, data: JSON.parse(String(row.data)) as T };
      }
      const data = apply();
      this.db.prepare('insert into results values (?,?,?)').run(id, digest, JSON.stringify(data));
      return { fresh: true, data };
    });
  }

  private refresh(): void {
    const version = this.dataVersion();
    if (version === this.version) return;
    // Другой процесс изменил базу. Устаревший снимок нельзя записывать поверх него.
    for (const [id, p] of this.players) {
      if (p.before === JSON.stringify(p.rec)) {
        this.players.delete(id);
        continue;
      }
      const row = this.db.prepare('select data from players where id=?').get(id);
      if ((row?.data ?? null) !== p.before) throw Error('Конфликт версий профиля');
    }
    this.version = version;
  }

  reload(): void {
    this.flush();
  }

  player(id: string): PlayerRec | undefined {
    if (!this.active) this.refresh();
    const cached = this.players.get(id);
    if (cached) return cached.rec;
    const row = this.db.prepare('select data from players where id=?').get(id);
    if (!row) return undefined;
    const before = String(row.data);
    const rec = JSON.parse(before) as PlayerRec;
    this.players.set(id, { rec, before });
    return rec;
  }

  touch(id: string, nick: string, lang: string, now: number): PlayerRec {
    const rec = this.atomic(() => {
      let p = this.player(id);
      if (!p) {
        p = newPlayer(id, nick, lang, now);
        this.players.set(id, { rec: p, before: null });
      }
      p.nick = p.ownNick ?? nick;
      p.lang = lang;
      return p;
    });
    if (!this.active && this.dir) this.players.set(id, { rec, before: JSON.stringify(rec) });
    return rec;
  }

  /** Бот мог ждать Telegram, пока сосед уже изменил рейтинг и билеты. */
  savePack(rec: PlayerRec): void {
    this.atomic(() => {
      const current = this.player(rec.id);
      if (!current || (current.packVersion ?? 1) > (rec.packVersion ?? 1)) return;
      Object.assign(current, {
        pack: rec.pack, packVersion: rec.packVersion, packArt: rec.packArt, packTitle: rec.packTitle,
        packAudited: rec.packAudited,
      });
    });
  }

  allPlayers(): PlayerRec[] {
    if (!this.active) this.flush();
    return this.db.prepare('select data from players').all().map((r) => JSON.parse(String(r.data)) as PlayerRec);
  }

  get challengeCount(): number {
    return Number(this.db.prepare('select count(*) as n from challenges').get()!.n);
  }

  /** Личный результат без передачи всей дневной таблицы из SQLite в JS. */
  dailyPlace(day: number, id: string): { place: number; of: number } {
    const row = this.db.prepare(`select
      (select count(*) from daily where day=d.day and (ms,rowid) <= (d.ms,d.rowid)) as place,
      (select count(*) from daily where day=d.day) as total
      from daily d where d.day=? and d.id=?`).get(day, id);
    if (row) return { place: Number(row.place), of: Number(row.total) };
    return { place: 0, of: Number(this.db.prepare('select count(*) as n from daily where day=?').get(day)!.n) };
  }

  dailyRows(day: number): { id: string; ms: number; wrongs: number; nick: string }[] {
    return this.db.prepare('select id,ms,wrongs,nick from daily where day=? order by ms,rowid').all(day) as ReturnType<Store['dailyRows']>;
  }

  addDaily(day: number, id: string, r: { ms: number; wrongs: number; nick: string }): void {
    this.atomic(() => {
      this.db.prepare('insert or replace into daily values (?,?,?,?,?)').run(day, id, r.ms, r.wrongs, r.nick);
      this.db.prepare('delete from daily where day < ?').run(day - 2);
    });
  }

  challenge(code: string, now: number): ChallengeRec | undefined {
    const row = this.db.prepare('select data from challenges where code=? and at>?').get(code, now - CHALLENGE_TTL);
    return row && JSON.parse(String(row.data));
  }

  recordTry(code: string, uid: string, ms: number, now: number): ChallengeRec | undefined {
    return this.atomic(() => {
      const c = this.challenge(code, now);
      if (!c || c.tries[uid] !== undefined) return undefined;
      c.tries[uid] = ms;
      this.db.prepare('update challenges set data=? where code=?').run(JSON.stringify(c), code);
      return c;
    });
  }

  addChallenge(c: ChallengeRec): void {
    this.atomic(() => {
      this.db.prepare('insert or replace into challenges values (?,?,?)').run(c.code, c.at, JSON.stringify(c));
      this.db.prepare('delete from challenges where at <= ?').run(c.at - CHALLENGE_TTL);
    });
  }

  pmEntrants(min: number): { tg: number; tickets: number }[] {
    return this.allPlayers()
      .filter((p) => (p.pm?.tickets ?? 0) >= min && /^\d{1,15}$/.test(p.id))
      .map((p) => ({ tg: Number(p.id), tickets: p.pm!.tickets }))
      .sort((a, b) => a.tg - b.tg);
  }

  save(): void {
    if (!this.active) this.flush();
  }

  flush(): void {
    this.atomic(() => {});
  }

  close(): void {
    this.flush();
    this.db.close();
  }
}
