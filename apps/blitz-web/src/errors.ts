/**
 * Ошибки JS на телефоне → сервер Блиц-клуба (POST /v1/errors): счётчик и журнал (client_error), тревога
 * в чат, если их вдруг много — значит, выкладка что-то сломала (infra/game/watch.sh, docs/blitz.md › Наблюдение).
 * Не больше 5 разных за заход, без личного: текст ошибки, место в коде и версия скрипта.
 */
const MAX = 5;
const seen = new Set<string>();

/** Версия — хеш в имени скрипта app-<хеш>.js (у локальной сборки его нет). */
function build(): string {
  const s = [...document.scripts].map((x) => /app-([0-9a-f]{4,40})\.js/.exec(x.src)?.[1]).find(Boolean);
  return s ?? '';
}

/** Первая строка стека с местом в коде: «app-<хеш>.js:1:2345». */
function where(stack: string | undefined): string {
  for (const line of (stack ?? '').split('\n')) {
    const m = /([\w.-]+\.js):(\d+):(\d+)/.exec(line);
    if (m) return `${m[1]}:${m[2]}:${m[3]}`;
  }
  return '';
}

function report(message: string, stack?: string): void {
  const m = message.slice(0, 300);
  if (!m || seen.has(m) || seen.size >= MAX) return;
  if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') return;
  seen.add(m);
  try {
    void fetch('/v1/errors', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ m, at: where(stack), v: build() }),
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    /* без сети — не важно */
  }
}

export function watchErrors(): void {
  window.addEventListener('error', (e) => {
    // «Script error.» — чужой скрипт (Telegram, расширение): без текста и места, толку нет
    if (!e.error && /^Script error/i.test(e.message)) return;
    const err = e.error as Error | undefined;
    report(err ? `${err.name}: ${err.message}` : e.message, err?.stack ?? `at ${e.filename}:${e.lineno}:${e.colno}`);
  });
  window.addEventListener('unhandledrejection', (e) => {
    const r = e.reason as Error | undefined;
    report(r instanceof Error ? `${r.name}: ${r.message}` : `rejection: ${String(r)}`, r instanceof Error ? r.stack : '');
  });
}
