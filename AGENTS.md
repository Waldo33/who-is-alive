# AGENTS.md

## Контекст
Прочитай [CLAUDE.md](CLAUDE.md), [архитектуру](docs/architecture.md), [грабли](docs/gotchas.md) и релевантные ADR в docs/decisions. Для Хрюны и Блиц-клуба — docs/hryuna.md и docs/blitz.md. Код и принятые решения важнее устаревших описаний; противоречия сообщай владельцу. Процесс: [agent-workflow](docs/engineering/agent-workflow.md).

## Границы
- Одна задача — отдельная ветка от актуального main, отдельный PR. Не трогай чужие изменения. Не пушь в main, не сливай PR без явного одобрения владельца и зелёного CI: merge может запустить production deployment.
- Не меняй баланс, публичный протокол, схему БД, инфраструктуру, платежи, права доступа и архитектурные границы вне согласованного scope. Не запускай операции записи в прод без отдельного разрешения.
- Репозиторий публичный: никаких секретов, персональных данных, сырых логов. См. docs/security.md. Не обходи проверки.
- game-core детерминирован: без DOM, сети, Math.random и Date.now; используй seeded RNG и игровое время. Сервер авторитетен, клиент не получает скрытые роли. Сохраняй совместимость старых клиентов и записей матчей. Не смешивай код независимых игр.
- Язык коммуникации и коммитов — русский. Не подделывай атрибуцию коммитов.

## Проверки
Node 22, pnpm 10.18.3. Установка: corepack enable; pnpm install --frozen-lockfile.
Перед PR с изменениями кода: pnpm lint; pnpm typecheck; pnpm test; pnpm --filter web build. При изменении игровой логики — pnpm sim -- --rounds 1000 и релевантный матч Playwright; для других игр — их собственные проверки. Для документации проверь ссылки, diff и согласованность правил. Не выдавай незапущенные проверки за успешные.

## Skills
Существующие: [.claude/skills/new-theme/SKILL.md](.claude/skills/new-theme/SKILL.md), [.claude/skills/media/SKILL.md](.claude/skills/media/SKILL.md), [.claude/skills/sound-design/SKILL.md](.claude/skills/sound-design/SKILL.md).
Общие процессы: .agents/skills/implement-feature, investigate-bug, review-pr. Если среда не обнаруживает их автоматически, прочитай SKILL.md вручную.
