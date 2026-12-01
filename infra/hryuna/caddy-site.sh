#!/usr/bin/env bash
# Блок Caddy для «Хрюны»: статический клиент на hryuna.<сайт>. Печатает конфиг в stdout.
#   HRY_HOST=dunesty.benobody.app HRY_ROOT=/opt/hryuna/web/current [HRY_ACTIVE=127.0.0.1:8191 HRY_OTHER=127.0.0.1:8192] bash infra/hryuna/caddy-site.sh
# Отдельный файл /etc/caddy/sites/hryuna.caddy: основной Caddyfile (infra/game/caddy.sh) только подключает
# папку sites — Хрюну можно вынести на другую машину, не трогая конфиг Массовки (docs/hryuna.md).
set -euo pipefail
: "${HRY_HOST:?}" "${HRY_ROOT:?}"
proxy_opts() {
  cat <<OPTS
			lb_policy first
			lb_try_duration 3s
			fail_duration 10s
			stream_close_delay 2h
OPTS
}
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
$(if [ -n "${HRY_ACTIVE:-}" ]; then cat <<SRV
	# сервер Хрюны (apps/hryuna-server, только 127.0.0.1), синий/зелёный: новые соединения — к активному
	# (не ответил — к соседу); /i/<цвет>/ws — к своему экземпляру (там доигрывается матч после обрыва).
	# Адрес игрока — в X-Forwarded-For (ставит Caddy), по нему лимиты; /internal снаружи не виден
	handle_path /i/blue/* {
		reverse_proxy 127.0.0.1:8191 127.0.0.1:8192 {
$(proxy_opts)
		}
	}
	handle_path /i/green/* {
		reverse_proxy 127.0.0.1:8192 127.0.0.1:8191 {
$(proxy_opts)
		}
	}
	handle /ws {
		reverse_proxy $HRY_ACTIVE $HRY_OTHER {
$(proxy_opts)
		}
	}
	handle /health {
		reverse_proxy $HRY_ACTIVE $HRY_OTHER {
$(proxy_opts)
		}
	}
	# вебхук Telegram-бота Dunesty (подпись проверяет сервер; без неё — 404)
	handle /tg/hook {
		request_body {
			max_size 64KB
		}
		reverse_proxy $HRY_ACTIVE $HRY_OTHER {
$(proxy_opts)
		}
	}
SRV
fi)
	handle {
		# нет такого файла — 404, без листинга папки
		file_server
	}
}
CADDY
