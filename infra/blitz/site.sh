#!/usr/bin/env bash
# Выкладка «Блиц-клуба» на сервер (клиент и игровой сервер) (зовёт .github/workflows/blitz-deploy.yml по SSH):
#   /tmp/deploy-blitz/web.tar.gz → /opt/blitz/web/<версия>, ссылка current переключается разом
#   (открытые вкладки докачивают свой app-<хеш>.js из прошлой версии: держим три последние),
#   блок Caddy — /etc/caddy/sites/blitz.caddy, проверка всего конфига до перезагрузки.
# Массовку не трогает: её конфиг Caddy только подключает папку sites (infra/game/caddy.sh).
set -euo pipefail
D=/tmp/deploy-blitz
: "${SHA:?}"
. /etc/massovka/hosts.env
BLITZ_HOST=${BLITZ_HOST:-blitz.$SITE_HOST}
BASE=/opt/blitz/web
case "$SHA" in *[!0-9a-f]*) echo "::error::версия не похожа на SHA"; exit 1 ;; esac

# Нельзя импортировать живой JSON: старая версия пишет его даже при завершении.
# Первый переход требует остановки старых писателей и копии файла (docs/blitz.md).
if [ -s "$D/blitz-server.mjs" ]; then
  for pair in blue:8291 green:8292; do
    if systemctl is-active -q "blitz@${pair%:*}"; then
      curl -sf -m 5 "http://127.0.0.1:${pair#*:}/health" | grep -q '"storage":"sqlite-v1"' || {
        echo "::error::требуется первый перенос Блиц-клуба по docs/blitz.md"
        exit 1
      }
    fi
  done
fi
mkdir -p "$BASE/$SHA"
tar -xzf "$D/web.tar.gz" -C "$BASE/$SHA"
test -s "$BASE/$SHA/index.html"
chmod -R u=rwX,go=rX "$BASE/$SHA"
ln -sfn "$BASE/$SHA" "$BASE/current.new" && mv -Tf "$BASE/current.new" "$BASE/current"
# старые версии: оставить три последние (и текущую)
ls -1dt "$BASE"/*/ 2>/dev/null | { grep -v -e "/$SHA/$" -e "/current" || true; } | tail -n +3 | xargs -r rm -rf

# сервер Блиц-клуба — синий/зелёный, как у Массовки (выкладка без обрыва матчей): blitz@blue :8291, blitz@green :8292.
# Новая версия встаёт в свободном цвете, Caddy ведёт новые соединения к ней, старая по /internal/drain отдаёт
# лобби соседу (телефоны переподключаются сами), доигрывает матчи и выходит (до 30 минут).
# Блиц-клуб в приоритете на время розыгрыша: до 1,5 из 2 vCPU на оба цвета и больший вес при
# конкуренции за CPU. Лимит не резервирует ядра: остальным достаётся и неиспользованное Блицем время.
# Память оставляем 512 МБ на цвет и 768 МБ на оба: машина общая с Массовкой и Postgres.
SRV=/opt/blitz/server
# Обход может занять дольше выкладки. Считываем итог с работающего экземпляра
# до его остановки, пока счётчики не сбросились. В лог идут только три числа.
sticker_summary() {
  curl -fsS -m 2 "http://127.0.0.1:$1/metrics" | awk '
    $1=="blitz_bot_pack_audits_total" { done_count=$2; enabled=1 }
    $1=="blitz_bot_pack_duplicates_total" { removed=$2 }
    $1=="blitz_bot_pack_errors_total" { errors=$2 }
    END { if (enabled) printf "audits=%d removed=%d errors=%d", done_count, removed, errors }
  '
}
previous=$(sticker_summary 8279 2>/dev/null || true)
if [ -n "$previous" ]; then echo "Предыдущая сверка стикеров: $previous"; fi

port_of() { [ "$1" = green ] && echo 8292 || echo 8291; }
if [ -s "$D/blitz-server.mjs" ]; then
  id -u blitz >/dev/null 2>&1 || useradd --system --home-dir /nonexistent --shell /usr/sbin/nologin blitz
  mkdir -p "$SRV/$SHA" /etc/blitz
  install -m 644 "$D/blitz-server.mjs" "$SRV/$SHA/blitz-server.mjs"
  # банк задач (Lichess, CC0) и картинки стикеров и статусов для бота — рядом с версией сервера
  install -m 644 "$D/bank.json" "$SRV/$SHA/bank.json"
  rm -rf "$SRV/$SHA/stickers" && mkdir -p "$SRV/$SHA/stickers"
  tar -xzf "$D/stickers.tar.gz" -C "$SRV/$SHA/stickers"
  chmod -R u=rwX,go=rX "$SRV/$SHA/stickers"
  # версии: оставить четыре последние — уходящий экземпляр ещё работает на своей
  ls -1dt "$SRV"/*/ 2>/dev/null | { grep -v -e "/$SHA/$" -e "/current" || true; } | tail -n +4 | xargs -r rm -rf
  old=$(cat /etc/blitz/active 2>/dev/null || true)
  case "$old" in blue | green) ;; *) old="" ;; esac
  new=$([ "$old" = blue ] && echo green || echo blue)
  cat > /etc/systemd/system/blitz.slice <<SLICE
[Unit]
Description=Блиц-клуб — общие лимиты обоих экземпляров

[Slice]
MemoryMax=768M
CPUQuota=150%
CPUWeight=400
SLICE
  cat > /etc/systemd/system/blitz@.service.new <<'UNIT'
[Unit]
Description=Блиц-клуб — игровой сервер, экземпляр %i (docs/blitz.md)
After=network.target

[Service]
User=blitz
Slice=blitz.slice
EnvironmentFile=/etc/blitz/%i.env
# ключ Telegram-бота (BLITZ_BOT_TOKEN) — из GitHub Secrets файлом; нет файла — сервер без бота
EnvironmentFile=-/etc/blitz/secrets.env
Environment=BLITZ_COLOR=%i
Environment=BLITZ_MAX_PLAYERS=400
Environment=NODE_ENV=production
ExecStart=/opt/node/bin/node --enable-source-maps ${BLITZ_BIN}
# выход 0 — сам ушёл после выкладки (матчи доиграны): не поднимать
Restart=on-failure
RestartSec=2
# SIGTERM — матчи рвутся; уходит экземпляр по /internal/drain, а не так
TimeoutStopSec=10
MemoryMax=512M
NoNewPrivileges=true
ProtectSystem=strict
# Учёт игроков — общая SQLite в /var/lib/blitz, транзакции обоих цветов.
StateDirectory=blitz
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT
  mv -f /etc/systemd/system/blitz@.service.new /etc/systemd/system/blitz@.service
  # «Видео партии» (docs/blitz.md › Видео партии): монтажная — одна служба blitz-replay на 127.0.0.1:8293,
  # отдельно от игры (кадры и ffmpeg жгут процессор — квота игры не делится с ними). Ролики — в
  # /var/lib/blitz/replays (общая папка: сервер отдаёт их по /replay/<id>.mp4). ffmpeg ставит Ansible (роль ffmpeg).
  # Перезапуск на выкладке обрывает ролик в работе — игрок видит «не получилось», партия не страдает.
  REPLAY=""
  if [ -s "$D/replay.tar.gz" ]; then
    if ! command -v ffmpeg >/dev/null; then
      echo "::warning::нет ffmpeg на машине — «Видео партии» выключено (роль ffmpeg в infra/ansible)"
    else
      rm -rf "$SRV/$SHA/replay" && mkdir -p "$SRV/$SHA/replay"
      tar -xzf "$D/replay.tar.gz" -C "$SRV/$SHA/replay"
      chmod -R u=rwX,go=rX "$SRV/$SHA/replay"
      cat > /etc/systemd/system/blitz-replay.service <<UNIT
[Unit]
Description=Блиц-клуб — монтаж «Видео партии» (docs/blitz.md)
After=network.target

[Service]
User=blitz
Environment=BLITZ_REPLAY_PORT=8293
Environment=BLITZ_REPLAY_DIR=/var/lib/blitz/replays
Environment=NODE_ENV=production
ExecStart=/opt/node/bin/node --enable-source-maps $SRV/$SHA/replay/blitz-replay.mjs
Restart=on-failure
RestartSec=2
# один ролик ~5 с процессора; ниже игры и Массовки по приоритету, своя квота и память
Nice=15
CPUQuota=60%
MemoryMax=320M
NoNewPrivileges=true
ProtectSystem=strict
StateDirectory=blitz
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT
      systemctl daemon-reload
      # проверка до переключения: собрать пробный ролик тем же кодом (шрифты, звук, ffmpeg)
      if out=$(systemd-run --quiet --wait --pipe --collect -p User=blitz -p StateDirectory=blitz -p PrivateTmp=true \
          -p RuntimeMaxSec=120 -E BLITZ_REPLAY_DIR=/var/lib/blitz/replays \
          /opt/node/bin/node "$SRV/$SHA/replay/blitz-replay.mjs" --selftest 2>&1 | tail -3); then
        echo "монтажная: пробный ролик $out"
        systemctl enable -q blitz-replay
        systemctl restart blitz-replay
        for _ in $(seq 1 10); do curl -sf http://127.0.0.1:8293/health >/dev/null && { REPLAY=http://127.0.0.1:8293; break; }; sleep 1; done
        [ -n "$REPLAY" ] || echo "::warning::монтажная не ответила — «Видео партии» выключено"
      else
        echo "::warning::пробный ролик не собрался — «Видео партии» выключено: $(echo "$out" | cut -c1-300)"
        systemctl stop blitz-replay 2>/dev/null || true
      fi
    fi
  fi
  NEW_PORT=$(port_of "$new")
  printf 'BLITZ_PORT=%s\nBLITZ_VERSION=%s\nBLITZ_BIN=%s\nBLITZ_SITE=%s\nBLITZ_BANK=%s\nBLITZ_ART=%s\n' "$NEW_PORT" "$SHA" "$SRV/$SHA/blitz-server.mjs" "https://$BLITZ_HOST" "$SRV/$SHA/bank.json" "$SRV/$SHA/stickers" > "/etc/blitz/$new.env"
  [ -n "$REPLAY" ] && printf 'BLITZ_REPLAY=%s\n' "$REPLAY" >> "/etc/blitz/$new.env"
  # ключ бота пришёл с выкладкой (файлом по SSH, не в командной строке) — только root читает, служба получает через systemd
  if [ -s "$D/bot.env" ]; then
    install -m 600 -o root -g root "$D/bot.env" /etc/blitz/secrets.env
    rm -f "$D/bot.env"
  fi
  systemctl daemon-reload
  # в свободном цвете мог остаться прошлый уходящий экземпляр (выкладка за выкладкой) — его матчи рвутся
  systemctl stop "blitz@$new" 2>/dev/null || true
  systemctl start "blitz@$new"
  ok=""
  for _ in $(seq 1 20); do
    curl -sf "http://127.0.0.1:$NEW_PORT/health" | grep -q "\"version\":\"$SHA\"" && { ok=1; break; }
    sleep 1
  done
  [ -n "$ok" ] || { echo "::error::сервер Блиц-клуба ($new) не поднялся — Caddy ведёт к прежнему"; journalctl -u "blitz@$new" -n 30 --no-pager -o cat | cut -c1-200; exit 1; }
  # Реальные параметры общего cgroup в логах: daemon-reload не требует перезапуска среза.
  if [ -r /sys/fs/cgroup/blitz.slice/cpu.max ] && [ -r /sys/fs/cgroup/blitz.slice/cpu.weight ]; then
    printf 'blitz.slice: cpu.max=%s; cpu.weight=%s\n' \
      "$(cat /sys/fs/cgroup/blitz.slice/cpu.max)" "$(cat /sys/fs/cgroup/blitz.slice/cpu.weight)"
  fi
  echo "$new" > /etc/blitz/active
  systemctl enable -q "blitz@$new"
  [ -n "$old" ] && systemctl disable -q "blitz@$old" 2>/dev/null || true
  echo "сервер Блиц-клуба $SHA работает: $new (:$NEW_PORT)"
  BLITZ_ACTIVE=127.0.0.1:$NEW_PORT
  BLITZ_OTHER=127.0.0.1:$(port_of "$([ "$new" = blue ] && echo green || echo blue)")
fi

# основной конфиг ещё без папки sites (caddy.sh старой версии) — поставить новый caddy.sh из этой выкладки
if ! grep -q '^import /etc/caddy/sites/\*.caddy' /etc/caddy/Caddyfile 2>/dev/null; then
  install -m 755 "$D/caddy.sh" /opt/massovka/bin/caddy.sh
  /opt/massovka/bin/caddy.sh
fi

mkdir -p /etc/caddy/sites
conf=/etc/caddy/sites/blitz.caddy.new
BLITZ_HOST="$BLITZ_HOST" BLITZ_ROOT="$BASE/current" BLITZ_ACTIVE="${BLITZ_ACTIVE:-}" BLITZ_OTHER="${BLITZ_OTHER:-}" bash "$D/caddy-site.sh" > "$conf"
chown root:caddy "$conf" && chmod 640 "$conf"
if cmp -s "$conf" /etc/caddy/sites/blitz.caddy; then
  rm -f "$conf"
  echo "Caddy: блок Блиц-клуба без изменений"
else
  exec 9>/run/massovka-caddy.lock
  flock -w 60 9
  prev=$(mktemp)
  cp -f /etc/caddy/sites/blitz.caddy "$prev" 2>/dev/null || : > "$prev"
  mv -f "$conf" /etc/caddy/sites/blitz.caddy
  if ! /usr/local/bin/caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/tmp/caddy-validate.log 2>&1; then
    cat /tmp/caddy-validate.log
    if [ -s "$prev" ]; then mv -f "$prev" /etc/caddy/sites/blitz.caddy; else rm -f /etc/caddy/sites/blitz.caddy; fi
    echo "::error::блок Caddy для Блиц-клуба не прошёл проверку — оставляю прежний"
    exit 1
  fi
  rm -f "$prev"
  systemctl reload caddy
  echo "Caddy: блок Блиц-клуба обновлён ($BLITZ_HOST)"
fi
# уходящий экземпляр (только если в этой выкладке встал новый): лобби — соседу, матчи доиграть, выйти самому (Caddy уже ведёт новых к новому)
if [ -n "${BLITZ_ACTIVE:-}" ] && [ -n "${old:-}" ] && systemctl is-active -q "blitz@$old"; then
  curl -sf -m 10 -X POST "http://127.0.0.1:$(port_of "$old")/internal/drain" -H 'Content-Type: application/json' \
    -d "{\"to\":\"http://$BLITZ_ACTIVE\"}" && echo " — $old доигрывает матчи и уйдёт сам" \
    || { echo "::warning::$old не принял drain — останавливаю"; systemctl stop "blitz@$old"; }
fi
rm -f "$D/bot.env"
echo "Блиц-клуб $SHA выложена: https://$BLITZ_HOST/"

# В журнал выкладки — только итог фоновой сверки, без имён, ссылок и содержимого наборов.
if [ -n "${NEW_PORT:-}" ]; then
  for _ in $(seq 1 30); do
    summary=$(sticker_summary "$NEW_PORT") || break
    [ -n "$summary" ] || break
    [[ "$summary" == audits=0\ * ]] || break
    sleep 2
  done
  if [ -n "$summary" ]; then echo "Сверка стикеров: $summary"; fi
fi
