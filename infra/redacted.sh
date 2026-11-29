#!/usr/bin/env bash
# Оболочка шага GitHub Actions для служебных запусков: `defaults: run: shell: bash infra/redacted.sh {0}`.
# Выполняет скрипт шага как обычный bash (-eo pipefail) и пропускает весь его вывод (stdout и stderr)
# через infra/redact.py — Telegram id, имена и подписи игроков не попадают в публичный лог (docs/security.md).
# Код выхода — код самого шага.
set -o pipefail
bash --noprofile --norc -eo pipefail "$1" 2>&1 | python3 "$(dirname "$0")/redact.py"
