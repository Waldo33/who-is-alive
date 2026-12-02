#!/usr/bin/env bash
# Выкладка «Хрюны» на сервер (клиент и игровой сервер) (зовёт .github/workflows/hryuna-deploy.yml по SSH):
#   /tmp/deploy-hryuna/web.tar.gz → /opt/hryuna/web/<версия>, ссылка current переключается разом
#   (открытые вкладки докачивают свой app-<хеш>.js из прошлой версии: держим три последние),
#   блок Caddy — /etc/caddy/sites/hryuna.caddy, проверка всего конфига до перезагрузки.
# Массовку не трогает: её конфиг Caddy только подключает папку sites (infra/game/caddy.sh).
set -euo pipefail
D=/tmp/deploy-hryuna
: "${SHA:?}"
. /etc/massovka/hosts.env
HRY_HOST=${HRY_HOST:-dunesty.$SITE_HOST}
BASE=/opt/hryuna/web
case "$SHA" in *[!0-9a-f]*) echo "::error::версия не похожа на SHA"; exit 1 ;; esac

mkdir -p "$BASE/$SHA"
tar -xzf "$D/web.tar.gz" -C "$BASE/$SHA"
test -s "$BASE/$SHA/index.html"
chmod -R u=rwX,go=rX "$BASE/$SHA"
ln -sfn "$BASE/$SHA" "$BASE/current.new" && mv -Tf "$BASE/current.new" "$BASE/current"
# старые версии: оставить три последние (и текущую)
ls -1dt "$BASE"/*/ 2>/dev/null | { grep -v -e "/$SHA/$" -e "/current" || true; } | tail -n +3 | xargs -r rm -rf

# сервер Хрюны — синий/зелёный, как у Массовки (выкладка без обрыва матчей): hryuna@blue :8191, hryuna@green :8192.
# Новая версия встаёт в свободном цвете, Caddy ведёт новые соединения к ней, старая по /internal/drain отдаёт
# лобби соседу (телефоны переподключаются сами), доигрывает матчи и выходит (до 30 минут).
# Лимиты (решение владельца — 12 игроков на старте): у экземпляра MemoryMax=256M, у обоих вместе (срез
# hryuna.slice) — 384M и половина ядра: упадёт или съест память — Массовку не заденет.
SRV=/opt/hryuna/server
port_of() { [ "$1" = green ] && echo 8192 || echo 8191; }
if [ -s "$D/hryuna-server.mjs" ]; then
  id -u hryuna >/dev/null 2>&1 || useradd --system --home-dir /nonexistent --shell /usr/sbin/nologin hryuna
  mkdir -p "$SRV/$SHA" /etc/hryuna
  install -m 644 "$D/hryuna-server.mjs" "$SRV/$SHA/hryuna-server.mjs"
  # версии: оставить четыре последние — уходящий экземпляр ещё работает на своей
  ls -1dt "$SRV"/*/ 2>/dev/null | { grep -v -e "/$SHA/$" -e "/current" || true; } | tail -n +4 | xargs -r rm -rf
  old=$(cat /etc/hryuna/active 2>/dev/null || true)
  case "$old" in blue | green) ;; *) old="" ;; esac
  new=$([ "$old" = blue ] && echo green || echo blue)
  cat > /etc/systemd/system/hryuna.slice <<SLICE
[Unit]
Description=Хрюна — общие лимиты обоих экземпляров

[Slice]
MemoryMax=384M
CPUQuota=50%
SLICE
  cat > /etc/systemd/system/hryuna@.service.new <<'UNIT'
[Unit]
Description=Хрюна (Dunesty) — игровой сервер, экземпляр %i (docs/hryuna.md)
After=network.target

[Service]
User=hryuna
Slice=hryuna.slice
EnvironmentFile=/etc/hryuna/%i.env
# ключ Telegram-бота (HRYUNA_BOT_TOKEN) — из GitHub Secrets файлом; нет файла — сервер без бота
EnvironmentFile=-/etc/hryuna/secrets.env
Environment=HRY_COLOR=%i
Environment=HRY_MAX_PLAYERS=12
Environment=NODE_ENV=production
ExecStart=/opt/node/bin/node --enable-source-maps ${HRY_BIN}
# выход 0 — сам ушёл после выкладки (матчи доиграны): не поднимать
Restart=on-failure
RestartSec=2
# SIGTERM — матчи рвутся; уходит экземпляр по /internal/drain, а не так
TimeoutStopSec=10
MemoryMax=256M
NoNewPrivileges=true
ProtectSystem=strict
# подписки на напоминания бота (reminders.json) — /var/lib/hryuna, общая у синего и зелёного
StateDirectory=hryuna
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT
  mv -f /etc/systemd/system/hryuna@.service.new /etc/systemd/system/hryuna@.service
  NEW_PORT=$(port_of "$new")
  printf 'HRY_PORT=%s\nHRY_VERSION=%s\nHRY_BIN=%s\nHRY_SITE=%s\n' "$NEW_PORT" "$SHA" "$SRV/$SHA/hryuna-server.mjs" "https://$HRY_HOST" > "/etc/hryuna/$new.env"
  # ключ бота пришёл с выкладкой (файлом по SSH, не в командной строке) — только root читает, служба получает через systemd
  if [ -s "$D/bot.env" ]; then
    install -m 600 -o root -g root "$D/bot.env" /etc/hryuna/secrets.env
    rm -f "$D/bot.env"
  fi
  systemctl daemon-reload
  # в свободном цвете мог остаться прошлый уходящий экземпляр (выкладка за выкладкой) — его матчи рвутся
  systemctl stop "hryuna@$new" 2>/dev/null || true
  systemctl start "hryuna@$new"
  ok=""
  for _ in $(seq 1 20); do
    curl -sf "http://127.0.0.1:$NEW_PORT/health" | grep -q "\"version\":\"$SHA\"" && { ok=1; break; }
    sleep 1
  done
  [ -n "$ok" ] || { echo "::error::сервер Хрюны ($new) не поднялся — Caddy ведёт к прежнему"; journalctl -u "hryuna@$new" -n 30 --no-pager -o cat | cut -c1-200; exit 1; }
  echo "$new" > /etc/hryuna/active
  systemctl enable -q "hryuna@$new"
  [ -n "$old" ] && systemctl disable -q "hryuna@$old" 2>/dev/null || true
  echo "сервер Хрюны $SHA работает: $new (:$NEW_PORT)"
  HRY_ACTIVE=127.0.0.1:$NEW_PORT
  HRY_OTHER=127.0.0.1:$(port_of "$([ "$new" = blue ] && echo green || echo blue)")
fi

# основной конфиг ещё без папки sites (caddy.sh старой версии) — поставить новый caddy.sh из этой выкладки
if ! grep -q '^import /etc/caddy/sites/\*.caddy' /etc/caddy/Caddyfile 2>/dev/null; then
  install -m 755 "$D/caddy.sh" /opt/massovka/bin/caddy.sh
  /opt/massovka/bin/caddy.sh
fi

mkdir -p /etc/caddy/sites
conf=/etc/caddy/sites/hryuna.caddy.new
HRY_HOST="$HRY_HOST" HRY_ROOT="$BASE/current" HRY_ACTIVE="${HRY_ACTIVE:-}" HRY_OTHER="${HRY_OTHER:-}" bash "$D/caddy-site.sh" > "$conf"
chown root:caddy "$conf" && chmod 640 "$conf"
if cmp -s "$conf" /etc/caddy/sites/hryuna.caddy; then
  rm -f "$conf"
  echo "Caddy: блок Хрюны без изменений"
else
  exec 9>/run/massovka-caddy.lock
  flock -w 60 9
  prev=$(mktemp)
  cp -f /etc/caddy/sites/hryuna.caddy "$prev" 2>/dev/null || : > "$prev"
  mv -f "$conf" /etc/caddy/sites/hryuna.caddy
  if ! /usr/local/bin/caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/tmp/caddy-validate.log 2>&1; then
    cat /tmp/caddy-validate.log
    if [ -s "$prev" ]; then mv -f "$prev" /etc/caddy/sites/hryuna.caddy; else rm -f /etc/caddy/sites/hryuna.caddy; fi
    echo "::error::блок Caddy для Хрюны не прошёл проверку — оставляю прежний"
    exit 1
  fi
  rm -f "$prev"
  systemctl reload caddy
  echo "Caddy: блок Хрюны обновлён ($HRY_HOST)"
fi
# уходящий экземпляр (только если в этой выкладке встал новый): лобби — соседу, матчи доиграть, выйти самому (Caddy уже ведёт новых к новому)
if [ -n "${HRY_ACTIVE:-}" ] && [ -n "${old:-}" ] && systemctl is-active -q "hryuna@$old"; then
  curl -sf -m 10 -X POST "http://127.0.0.1:$(port_of "$old")/internal/drain" -H 'Content-Type: application/json' \
    -d "{\"to\":\"http://$HRY_ACTIVE\"}" && echo " — $old доигрывает матчи и уйдёт сам" \
    || { echo "::warning::$old не принял drain — останавливаю"; systemctl stop "hryuna@$old"; }
fi
rm -f "$D/bot.env"
echo "Хрюна $SHA выложена: https://$HRY_HOST/"
