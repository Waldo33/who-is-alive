#!/usr/bin/env bash
# Блок Caddy для «Хрюны»: статический клиент на hryuna.<сайт>. Печатает конфиг в stdout.
#   HRY_HOST=dunesty.benobody.app HRY_ROOT=/opt/hryuna/web/current [HRY_UPSTREAM=127.0.0.1:8190] bash infra/hryuna/caddy-site.sh
# Отдельный файл /etc/caddy/sites/hryuna.caddy: основной Caddyfile (infra/game/caddy.sh) только подключает
# папку sites — Хрюну можно вынести на другую машину, не трогая конфиг Массовки (docs/hryuna.md).
set -euo pipefail
: "${HRY_HOST:?}" "${HRY_ROOT:?}"
cat <<CADDY
# «Хрюна» (docs/hryuna.md) — пишет infra/hryuna/site.sh, руками не править
$HRY_HOST {
	encode zstd gzip
	root * $HRY_ROOT
	header {
		X-Content-Type-Options nosniff
		Referrer-Policy strict-origin-when-cross-origin
		-Server
	}
	# страница — всегда свежая (в ней имя скрипта с хешем), скрипт с хешем — навсегда
	@page path / /index.html
	header @page Cache-Control "no-cache"
	@hashed path_regexp ^/app-[0-9a-f]+\.js$
	header @hashed Cache-Control "public, max-age=31536000, immutable"
$(if [ -n "${HRY_UPSTREAM:-}" ]; then cat <<SRV
	# сервер Хрюны (apps/hryuna-server, только 127.0.0.1): игра и проверка жизни; адрес игрока —
	# в X-Forwarded-For (ставит Caddy), по нему лимиты на сервере
	handle /ws {
		reverse_proxy $HRY_UPSTREAM {
			stream_close_delay 2h
		}
	}
	handle /health {
		reverse_proxy $HRY_UPSTREAM
	}
SRV
fi)
	handle {
		# нет такого файла — 404, без листинга папки
		file_server
	}
}
CADDY
