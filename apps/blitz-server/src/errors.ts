import { createHash } from 'node:crypto';

/**
 * Свой маленький трекер ошибок «Блиц-клуба» (по образцу Массовки, но без базы — в памяти процесса).
 * Группа — одна и та же ошибка в одном месте кода: текст без чисел и строк в кавычках + первая строка стека
 * без номеров строк. Сторож в Нидерландах (infra/game/watch.sh) раз в минуту читает GET /internal/errors
 * через туннель и пишет в чат тревог про новые группы сервера и бота; ошибки с телефонов — чужой текст,
 * про них в чат только счётчик (тревога по частоте), сами тексты — в журнале (client_error) и Grafana.
 */
export type ErrSource = 'server' | 'bot' | 'crash' | 'web';

export interface ErrGroup {
  fp: string;
  src: ErrSource;
  title: string;
  where: string;
  n: number;
  /** Время первого и последнего случая в этом процессе (мс). */
  first: number;
  last: number;
  v: string;
}

/** Групп не больше — дальше считаем только общий счётчик. Телефонам — своя доля: их текст присылает
 * кто угодно, и забить место ошибкам сервера они не должны. */
const MAX_GROUPS = 300;
const MAX_WEB_GROUPS = 100;

/** Невидимые символы и управляющие — вон (текст уходит в журнал и чат тревог). */
// eslint-disable-next-line no-control-regex
const INVISIBLE = /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g;
export const oneLine = (s: string, max: number) => s.replace(INVISIBLE, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/** Первая строка стека, в которой есть файл: «функция (файл)» без пути и номеров строк. */
export function culprit(stack: string | undefined): string {
  for (const line of (stack ?? '').split('\n').slice(1)) {
    const m = /at (?:(\S+) )?\(?([^():]+?)(?::\d+)*\)?\s*$/.exec(line.trim());
    if (!m) continue;
    const file = m[2].split(/[\\/]/).pop() ?? '';
    if (!file || file.startsWith('node:')) continue;
    return oneLine(m[1] ? `${file} › ${m[1]}` : file, 120);
  }
  return '';
}

/** Текст ошибки без того, что меняется от случая к случаю: числа, строки в кавычках, коды. */
export const normalize = (msg: string) =>
  msg
    .replace(/(["'`]).*?\1/g, '?')
    .replace(/\b[0-9a-f]{8,}\b/gi, 'H')
    .replace(/\d+/g, 'N')
    .slice(0, 200);

export class ErrorBook {
  readonly groups = new Map<string, ErrGroup>();
  /** Всего случаев по источникам — для /metrics. */
  readonly total: Record<ErrSource, number> = { server: 0, bot: 0, crash: 0, web: 0 };
  private webGroups = 0;

  constructor(
    private readonly version: string,
    private readonly now: () => number = Date.now,
  ) {}

  /** Записать случай. `where` — своё место, если стека нет (например, ответ Telegram). */
  capture(src: ErrSource, e: unknown, where = ''): ErrGroup | null {
    this.total[src]++;
    const err = e instanceof Error ? e : null;
    const title = oneLine(err ? `${err.name === 'Error' ? '' : err.name + ': '}${err.message}` : String(e), 300) || 'ошибка без текста';
    const place = oneLine(where, 120) || culprit(err?.stack);
    const fp = createHash('sha1').update(`${src}\n${normalize(title)}\n${place}`).digest('hex').slice(0, 12);
    const t = this.now();
    let g = this.groups.get(fp);
    if (!g) {
      if (this.groups.size >= MAX_GROUPS || (src === 'web' && this.webGroups >= MAX_WEB_GROUPS)) return null;
      if (src === 'web') this.webGroups++;
      g = { fp, src, title, where: place, n: 0, first: t, last: t, v: this.version };
      this.groups.set(fp, g);
    }
    g.n++;
    g.last = t;
    g.title = title;
    return g;
  }

  /** Группы, где были случаи после `since` (мс), новые сверху; не больше 50. */
  list(since = 0): ErrGroup[] {
    return [...this.groups.values()]
      .filter((g) => g.last > since)
      .sort((a, b) => b.first - a.first)
      .slice(0, 50);
  }
}
