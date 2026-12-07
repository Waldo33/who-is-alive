import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Картинки-карточки результата (Вызов, Задачник дня) для сообщения бота с фото (InlineQueryResultPhoto):
 * рисует телефон тем же кодом, что экран, сервер только хранит JPEG и отдаёт его Telegram по адресу
 * /card/<id>.jpg. Подпись к фото и цифры в ней считает сервер — картинка лишь иллюстрация.
 * Папка общая для синего и зелёного (STATE_DIRECTORY/cards): Telegram может прийти к соседу.
 */
export const CARD_MAX_BYTES = 600 * 1024;
export const CARD_TTL = 2 * 24 * 3600_000;
/** Больше — старые удаляются (на случай всплеска). */
export const CARD_LIMIT = 3000;
export const CARD_ID = /^[A-Za-z0-9_-]{16}$/;

/** Похоже на целый JPEG: начало FFD8FF, конец FFD9. */
export function isJpeg(b: Buffer): boolean {
  return b.length > 100 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff && b[b.length - 2] === 0xff && b[b.length - 1] === 0xd9;
}

export class Cards {
  private mem = new Map<string, { buf: Buffer; at: number }>();

  /** dir = null — в памяти (тесты). */
  constructor(
    private readonly dir: string | null,
    private readonly now: () => number = Date.now,
  ) {
    if (dir) mkdirSync(dir, { recursive: true });
  }

  put(buf: Buffer): string {
    const id = randomBytes(12).toString('base64url');
    if (this.dir) writeFileSync(join(this.dir, `${id}.jpg`), buf);
    else this.mem.set(id, { buf, at: this.now() });
    this.prune();
    return id;
  }

  get(id: string): Buffer | undefined {
    if (!CARD_ID.test(id)) return undefined;
    if (!this.dir) {
      const c = this.mem.get(id);
      return c && this.now() - c.at < CARD_TTL ? c.buf : undefined;
    }
    try {
      const f = join(this.dir, `${id}.jpg`);
      if (this.now() - statSync(f).mtimeMs >= CARD_TTL) return undefined;
      return readFileSync(f);
    } catch {
      return undefined;
    }
  }

  /** Убрать устаревшие и лишние (самые старые). */
  prune(): void {
    const t = this.now();
    if (!this.dir) {
      for (const [k, v] of this.mem) if (t - v.at >= CARD_TTL) this.mem.delete(k);
      while (this.mem.size > CARD_LIMIT) this.mem.delete(this.mem.keys().next().value as string);
      return;
    }
    try {
      const files = readdirSync(this.dir)
        .filter((f) => f.endsWith('.jpg'))
        .map((f) => ({ f, at: statSync(join(this.dir!, f)).mtimeMs }))
        .sort((a, b) => a.at - b.at);
      files.forEach((x, i) => {
        if (t - x.at >= CARD_TTL || files.length - i > CARD_LIMIT) rmSync(join(this.dir!, x.f), { force: true });
      });
    } catch {
      /* соседний экземпляр уже убрал */
    }
  }
}
