#!/usr/bin/env bash
# Блок Caddy для «Блиц-клуба»: статический клиент на blitz.<сайт>. Печатает конфиг в stdout.
#   BLITZ_HOST=blitz.benobody.app BLITZ_ROOT=/opt/blitz/web/current [BLITZ_ACTIVE=127.0.0.1:8291 BLITZ_OTHER=127.0.0.1:8292] bash infra/blitz/caddy-site.sh
# Отдельный файл /etc/caddy/sites/blitz.caddy: основной Caddyfile (infra/game/caddy.sh) только подключает
# папку sites — Блиц-клуб можно вынести на другую машину, не трогая конфиг Массовки (docs/blitz.md).
set -euo pipefail
: "${BLITZ_HOST:?}" "${BLITZ_ROOT:?}"
proxy_opts() {
  cat <<OPTS
			lb_policy first
			lb_try_duration 3s
			fail_duration 10s
			stream_close_delay 2h
OPTS
}
cat <<CADDY
# «Блиц-клуб» (docs/blitz.md) — пишет infra/blitz/site.sh, руками не править
$BLITZ_HOST {
	encode zstd gzip
	root * $BLITZ_ROOT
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
$(if [ -n "${BLITZ_ACTIVE:-}" ]; then cat <<SRV
	# сервер Блиц-клуба (apps/blitz-server, только 127.0.0.1), синий/зелёный: новые соединения — к активному
	# (не ответил — к соседу); /i/<цвет>/ws — к своему экземпляру (там доигрывается матч после обрыва).
	# Адрес игрока — в X-Forwarded-For (ставит Caddy), по нему лимиты; /internal снаружи не виден
	handle_path /i/blue/* {
		reverse_proxy 127.0.0.1:8291 127.0.0.1:8292 {
$(proxy_opts)
		}
	}
	handle_path /i/green/* {
		reverse_proxy 127.0.0.1:8292 127.0.0.1:8291 {
$(proxy_opts)
		}
	}
	handle /ws {
		reverse_proxy $BLITZ_ACTIVE $BLITZ_OTHER {
$(proxy_opts)
		}
	}
	handle /health {
		reverse_proxy $BLITZ_ACTIVE $BLITZ_OTHER {
$(proxy_opts)
		}
	}
	# ошибки JS с телефонов (apps/blitz-web/src/errors.ts): лимит по адресу — на сервере
	handle /v1/errors {
		request_body {
			max_size 8KB
		}
		reverse_proxy $BLITZ_ACTIVE $BLITZ_OTHER {
$(proxy_opts)
		}
	}
	# Подписка на канал розыгрыша (вход по initData)
	handle /v1/membership {
		reverse_proxy $BLITZ_ACTIVE $BLITZ_OTHER {
$(proxy_opts)
		}
	}
	# картинка результата с телефона (вход — initData, делиться только своим; лимиты — на сервере)
	handle /v1/card {
		request_body {
			max_size 640KB
		}
		reverse_proxy $BLITZ_ACTIVE $BLITZ_OTHER {
$(proxy_opts)
		}
	}
	# картинки результата для Telegram (папка общая у синего и зелёного)
	handle /card/* {
		reverse_proxy $BLITZ_ACTIVE $BLITZ_OTHER {
$(proxy_opts)
		}
	}
	# «Видео партии» для Telegram и телефона: mp4 и обложка (папка общая у синего и зелёного, монтирует blitz-replay)
	handle /replay/* {
		reverse_proxy $BLITZ_ACTIVE $BLITZ_OTHER {
$(proxy_opts)
		}
	}
	# вебхук Telegram-бота Блиц-клуба (подпись проверяет сервер; без неё — 404)
	handle /tg/hook {
		request_body {
			max_size 64KB
		}
		reverse_proxy $BLITZ_ACTIVE $BLITZ_OTHER {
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
$(if [ -n "${BLITZ_ACTIVE:-}" ]; then cat <<INNER

# вход для туннеля из Нидерландов (massovka-tunnel-eu, :28279 там): метрики, состояние бота и список ошибок
# для сторожа и VictoriaMetrics — только эти пути и только чтение. Без имени хоста (через туннель — любой Host),
# только 127.0.0.1. Caddy ставит X-Forwarded-For 127.0.0.1 — сервер пускает (server.ts › local)
http://:8279 {
	bind 127.0.0.1
	@allowed {
		method GET
		path /metrics /tg/status /internal/errors
	}
	handle @allowed {
		reverse_proxy $BLITZ_ACTIVE $BLITZ_OTHER {
$(proxy_opts)
		}
	}
	handle {
		respond 404
	}
}
INNER
fi)
CADDY
