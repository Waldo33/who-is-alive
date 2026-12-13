# Настройка GitHub

После зелёного CI и согласования владельцем PR #215 включить Settings → Rules → Rulesets → New branch ruleset.

- Enforcement: Active; target: default branch (main).
- Require a pull request before merging; required approvals: 0 для единственного владельца (независимое агентское ревью отдельно, не считать его человеческим approval).
- Require status checks to pass: выбрать фактические checks CI `check`, `native`, `infra` из успешного прогона; require branches to be up to date.
- Block force pushes; restrict deletions; require conversation resolution.
- Не добавлять постоянный bypass для агентов. Проверить, что владелец может штатно слить PR и аварийно восстановить работу через новый PR.
- Settings → Environments → production: проверить ограничение deployment branches на main. Не выдавать PR production secrets.

## Preview
Первый этап — сборка и локальные браузерные проверки в CI без секретов. Публичный preview требует отдельного решения: изолированный сервер/БД, отдельные тестовые ключи, TTL и лимит расходов. Не подключать preview к production API, платежам и аналитике.

## Приёмка
Проверить правила на безопасном документационном PR: прямой push запрещён, красный CI блокирует merge, зелёный PR может слить владелец. Не выполнять пробный push в main, если он может запустить прод.
