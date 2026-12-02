import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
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

  constructor(dir = process.env.STATE_DIRECTORY ?? '') {
    // systemd может передать несколько папок через двоеточие — берём первую
    const d = dir.split(':')[0];
    this.file = d ? join(d, 'reminders.json') : '';
    this.load();
  }

  /** Перечитать с диска: соседний экземпляр мог дописать. */
  load(): void {
    if (!this.file) return;
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8')) as Record<string, Sub>;
      const m = new Map<number, Sub>();
      for (const [k, v] of Object.entries(raw)) {
        const id = Number(k);
        if (Number.isSafeInteger(id) && v && (v.lang === 'ru' || v.lang === 'en') && typeof v.last === 'string') m.set(id, { lang: v.lang, last: v.last.slice(0, 10) });
      }
      this.m = m;
    } catch {
      /* файла ещё нет или он битый — начинаем с пустого */
    }
  }

  private save(): void {
    if (!this.file) return;
    try {
      mkdirSync(join(this.file, '..'), { recursive: true });
      const tmp = this.file + '.tmp';
      writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.m)));
      renameSync(tmp, this.file);
    } catch {
      /* диск недоступен — напоминания живут до перезапуска */
    }
  }

  get size(): number {
    return this.m.size;
  }

  has(chat: number): boolean {
    return this.m.has(chat);
  }

  /** Подписать. Вернёт false, если места нет. */
  add(chat: number, lang: Sub['lang'], today: string): boolean {
    this.load();
    if (!this.m.has(chat) && this.m.size >= SUBS_MAX) return false;
    // сегодня уже не напоминаем: человек только что был в боте
    this.m.set(chat, { lang, last: today });
    this.save();
    return true;
  }

  remove(chat: number): void {
    this.load();
    if (this.m.delete(chat)) this.save();
  }

  /** Кому сегодня ещё не напоминали. */
  due(today: string): [number, Sub][] {
    this.load();
    return [...this.m].filter(([, s]) => s.last !== today);
  }

  mark(chat: number, today: string): void {
    const s = this.m.get(chat);
    if (s) s.last = today;
  }

  flush(): void {
    this.save();
  }
}
