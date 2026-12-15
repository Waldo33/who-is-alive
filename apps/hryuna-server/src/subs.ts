import { DatabaseSync } from 'node:sqlite';
import { statSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Кто попросил бота напоминать о задании дня (кнопка «🔔 Напоминать» или /remind; /stop — перестать).
 * Только номер чата, язык и день последнего напоминания — файлом в папке службы (systemd StateDirectory,
 * /var/lib/hryuna, общая у синего и зелёного). Нет папки (локально, в тестах) — только в памяти.
 */
export interface Sub {
  lang: 'ru' | 'en';
  /** День (YYYY-MM-DD, UTC) последнего напоминания. */
  last: string;
}

/** Больше не храним (защита от размножения: каждый /remind — новая строка). */
export const SUBS_MAX = 20_000;

export class Subs {
  private m = new Map<number, Sub>();
  private readonly file: string;

  private db: DatabaseSync;
  private stamp = '';

  constructor(dir = process.env.STATE_DIRECTORY ?? '') {
    const d = dir.split(':')[0];
    if (d) mkdirSync(d, { recursive: true });
    this.file = d ? join(d, 'reminders.json') : '';
    this.db = new DatabaseSync(d ? join(d, 'deliveries.sqlite') : ':memory:');
    this.db.exec('pragma busy_timeout=5000; create table if not exists delivery (chat integer primary key, day text not null)');
    this.load();
  }

  /** Настройки остаются в старом формате. Отметки доставки фиксируем отдельно.
   * Оба цвета используют одну блокировку и перечитывают подписки после rename. */
  load(): void {
    if (!this.file) return;
    const stat = statSync(this.file, { throwIfNoEntry: false, bigint: true });
    if (!stat) {
      if (this.stamp) throw Error('Пропал файл подписок');
      return;
    }
    const stamp = `${stat.ino}:${stat.ctimeNs}:${stat.size}`;
    if (this.stamp === stamp) return;
    const raw = JSON.parse(readFileSync(this.file, 'utf8')) as Record<string, Sub>;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('Некорректный файл подписок');
    const m = new Map<number, Sub>();
    for (const [k, v] of Object.entries(raw)) {
      const id = Number(k);
      if (Number.isSafeInteger(id) && v && (v.lang === 'ru' || v.lang === 'en') && typeof v.last === 'string') m.set(id, { lang: v.lang, last: v.last.slice(0, 10) });
    }
    this.m = m;
    this.stamp = stamp;
  }

  private locked<T>(fn: () => T): T {
    this.db.exec('begin immediate');
    try {
      this.load();
      const result = fn();
      this.db.exec('commit');
      return result;
    } catch (e) {
      this.db.exec('rollback');
      this.stamp = '';
      this.m.clear();
      throw e;
    }
  }

  private save(): void {
    if (!this.file) return;
    const tmp = this.file + '.tmp';
    writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.m)), { flush: true, mode: 0o600 });
    renameSync(tmp, this.file);
  }

  get size(): number {
    this.load();
    return this.m.size;
  }

  has(chat: number): boolean {
    this.load();
    return this.m.has(chat);
  }

  add(chat: number, lang: Sub['lang'], today: string): boolean {
    return this.locked(() => {
      if (!this.m.has(chat) && this.m.size >= SUBS_MAX) return false;
      this.m.set(chat, { lang, last: today });
      this.save();
      return true;
    });
  }

  remove(chat: number): void {
    this.locked(() => {
      if (this.m.delete(chat)) this.save();
      this.db.prepare('delete from delivery where chat=?').run(chat);
    });
  }

  due(today: string): [number, Sub][] {
    this.load();
    const sent = new Set(this.db.prepare('select chat from delivery where day=?').all(today).map((r) => Number(r.chat)));
    return [...this.m].filter(([chat, s]) => s.last !== today && !sent.has(chat));
  }

  /** Резервируем отправку до вызова Telegram. При таймауте лучше пропустить одно уведомление, чем дублировать. */
  mark(chat: number, today: string): boolean {
    return this.locked(() => {
      const s = this.m.get(chat);
      if (!s || s.last === today) return false;
      return this.db.prepare(`insert into delivery values (?,?) on conflict(chat) do update set day=excluded.day
        where delivery.day < excluded.day`).run(chat, today).changes === 1;
    });
  }

  flush(): void {
    // Все операции синхронные. Никогда не записывать старый снимок при выходе.
    this.load();
  }
}
