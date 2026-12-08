#!/usr/bin/env bash
# Сторож (сервер в Нидерландах, раз в минуту): сайт, игра, бот, туннели к игровым серверам; Блиц-клуб —
# сайт, сервер, бот, нагрузка и ошибки (раздел «Блиц-клуб» ниже, docs/blitz.md › Наблюдение).
# Где живёт игра — /etc/massovka/game-site (eu, пишет observe.sh): по нему метки метрик и тексты тревог.
# Тревога в Telegram — если проверка не проходит 5 минут подряд; «восстановлено» — когда снова в порядке.
# Связь Нидерланды → Москва режется фильтрами (новые соединения проходят на 20–40%), поэтому каждая
# внешняя проверка делает до 6 попыток с коротким таймаутом: хоть одна удалась — значит, работает.
set -uo pipefail
. /etc/massovka/alerts.env   # ALERTS_BOT_TOKEN, ALERTS_CHAT
STATE=/var/lib/massovka-watch
LIMIT=5
mkdir -p "$STATE"
G=$(cat /etc/massovka/game-site 2>/dev/null || echo eu)
case "$G" in eu) GW="в Европе" ;; *) G=msk; GW="в Москве" ;; esac

send() {
  # адрес с ключом бота — через конфиг на stdin, а не в командной строке: её видно в ps (ревью, L7)
  printf 'url = "https://api.telegram.org/bot%s/sendMessage"\n' "$ALERTS_BOT_TOKEN" | curl -s -m 15 -X POST -K - \
    -H 'Content-Type: application/json' \
    -d "$(jq -nc --arg c "$ALERTS_CHAT" --arg t "$1" '{chat_id: $c, text: $t, disable_web_page_preview: true}')" >/dev/null || true
}

# внешний адрес: до 6 попыток; ok — если ответ с нужным кодом
http_ok() {
  local url=$1 want=${2:-200} code
  for _ in 1 2 3 4 5 6; do
    code=$(curl -s -o /dev/null -w '%{http_code}' --connect-timeout 3 -m 8 "$url" || true)
    [ "$code" = "$want" ] && return 0
    sleep 1
  done
  return 1
}

# учёт: name, ok(0/1), описание для тревоги
check() {
  local name=$1 ok=$2 what=$3 f="$STATE/$1" n
  n=$(cat "$f" 2>/dev/null || echo 0)
  if [ "$ok" = 0 ]; then
    if [ "$n" -ge "$LIMIT" ]; then send "✅ Восстановлено: $what"; fi
    echo 0 > "$f"
  else
    n=$((n + 1))
    echo "$n" > "$f"
    if [ "$n" = "$LIMIT" ]; then send "🔴 Не работает уже $LIMIT мин: $what"; fi
    # напоминание раз в час, пока не починится
    if [ "$n" -gt "$LIMIT" ] && [ $(((n - LIMIT) % 60)) = 0 ]; then send "🔴 Всё ещё не работает ($n мин): $what"; fi
  fi
}

http_ok https://benobody.app/; check site $? "сайт benobody.app"
# песочница — отдельная страница сайта (Next рендерит её сам): 5xx здесь при живой главной — сломанная сборка
http_ok https://benobody.app/sandbox; check site_sandbox $? "страница песочницы benobody.app/sandbox"

# сертификаты (Caddy продлевает сам; не продлил — узнаём за две недели). Раз в час: связь до Москвы
# режется фильтром, поэтому без ответа просто ждём следующего часа, тревожит только известный срок
if [ "$(date +%M)" = 17 ] || [ ! -s "$STATE/cert_days" ]; then
  min=""
  for h in benobody.app api.benobody.app blitz.benobody.app; do
    for _ in 1 2 3 4 5 6; do
      end=$(echo | timeout 8 openssl s_client -connect "$h:443" -servername "$h" 2>/dev/null | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)
      [ -n "$end" ] && break
      sleep 1
    done
    [ -z "$end" ] && continue
    d=$(( ($(date -d "$end" +%s) - $(date +%s)) / 86400 ))
    if [ -z "$min" ] || [ "$d" -lt "$min" ]; then min=$d; fi
  done
  [ -n "$min" ] && echo "$min" > "$STATE/cert_days"
fi
cd_=$(cat "$STATE/cert_days" 2>/dev/null || echo "")
if [ -n "$cd_" ]; then [ "$cd_" -ge 14 ]; check cert $? "сертификат benobody.app (или api, blitz) истекает через $cd_ дн. — Caddy не продлил"; fi
http_ok https://api.benobody.app/healthz; check game $? "игровой сервер api.benobody.app"
# бот через игровой сервер — заодно проверка туннеля
http_ok https://api.benobody.app/tg/info; check bot_via_msk $? "бот через игровой сервер $GW (туннель из Нидерландов)"
# сервер в Европе по своему адресу (пока DNS смотрит на Москву — переезд, docs/infra-plan.md › этап 3)
if [ -s /etc/massovka/eu-host ]; then
  http_ok "https://$(cat /etc/massovka/eu-host)/healthz"; check game_eu $? "игровой сервер в Европе ($(cat /etc/massovka/eu-host))"
fi

# IPv6: у серверов его нет, поэтому записей AAAA у домена быть не должно — иначе телефоны с IPv6
# уходят мимо игры (22.11 benobody.app и www смотрели на заглушку Timeweb)
v6=""
command -v dig >/dev/null && for h in benobody.app www.benobody.app api.benobody.app blitz.benobody.app; do
  # спрашиваем публичный резолвер: getent на сервере без IPv6 записи AAAA может не запрашивать
  a=$(dig +short +time=3 +tries=2 AAAA "$h" @8.8.8.8 2>/dev/null | grep ':' | tr '\n' ' ')
  [ -n "$a" ] && v6="$v6 $h→$a"
done
[ -z "$v6" ]; check dns_aaaa $? "у домена есть записи AAAA (IPv6), а у серверов IPv6 нет:$v6— удалить в панели DNS"

# бот: вебхук на месте, Telegram не жалуется на доставку. Бот живёт в игровом сервере в Европе —
# спрашиваем его через туннель (:28080 → вход :8079 там)
st=$(curl -s -m 15 http://127.0.0.1:28080/tg/status || true)
if echo "$st" | jq -e '.webhook == true and ((.pending // 0) < 100)' >/dev/null 2>&1; then r=0; else r=1; fi
check bot_webhook $r "вебхук Telegram-бота (ошибка: $(echo "$st" | jq -r '.lastError // "нет ответа"' 2>/dev/null))"

# место на диске и память самого сервера в Нидерландах
disk=$(df --output=pcent / | tail -1 | tr -dc 0-9)
[ "${disk:-0}" -lt 90 ]; check nl_disk $? "диск сервера в Нидерландах заполнен на ${disk}%"

# наблюдение: метрики собираются со всех источников (Европа — через туннель), Grafana жива
if [ -x /usr/local/bin/victoria-metrics ]; then
  # Блиц-клуб — своей проверкой ниже (его вход появляется с выкладкой Блиц-клуба, не тревожить до неё)
  down=$(curl -s -m 5 --data-urlencode 'query=up{job!="blitz"}==0' 'http://127.0.0.1:8428/api/v1/query' | jq -r '[.data.result[] | .metric.job + "/" + .metric.server] | join(", ")' 2>/dev/null)
  [ -n "${down+x}" ] && curl -s -m 5 -o /dev/null http://127.0.0.1:8428/health && [ -z "$down" ]
  check metrics $? "сбор метрик${down:+ (не отвечает: $down)}"
  curl -s -m 5 -o /dev/null -f http://127.0.0.1:3001/api/health; check grafana $? "Grafana"

  # диск Европы и память обоих серверов (по метрикам; нет данных — не тревожим, за это «сбор метрик»)
  vm() { curl -s -m 5 --data-urlencode "query=$1" http://127.0.0.1:8428/api/v1/query | jq -r '.data.result[] | "\(.metric.server // "") \(.value[1])"' 2>/dev/null; }
  pct() { awk -v v="$1" 'BEGIN { printf "%d", v * 100 }'; }
  # «в норме»: значение не выше порога (0 — норма, как у остальных проверок)
  within() { awk -v v="$1" -v lim="$2" 'BEGIN { exit !(v <= lim) }'; }
  for s in eu nl; do
    case $s in eu) name="в Европе" ;; *) name="в Нидерландах" ;; esac
    # диск Нидерландов уже проверяется выше по df (работает и без метрик)
    [ $s = nl ] && d="" || d=$(vm "1 - node_filesystem_avail_bytes{server=\"$s\",mountpoint=\"/\"} / node_filesystem_size_bytes{server=\"$s\",mountpoint=\"/\"}" | awk '{print $NF}' | head -1)
    if [ -n "$d" ]; then within "$d" 0.85; check "disk_$s" $? "диск сервера $name заполнен на $(pct "$d")%"; fi
    m=$(vm "1 - node_memory_MemAvailable_bytes{server=\"$s\"} / node_memory_MemTotal_bytes{server=\"$s\"}" | awk '{print $NF}' | head -1)
    if [ -n "$m" ]; then within "$m" 0.92; check "mem_$s" $? "память сервера $name занята на $(pct "$m")%"; fi
  done
  # шаг матча на сервере: обычно меньше 1 мс; дольше 20 мс в p99 — сервер не успевает, у игроков лаги
  st=$(vm "max(game_step_ms_p99{server=\"$G\"})" | awk '{print $NF}' | head -1)
  if [ -n "$st" ]; then within "$st" 20; check step_msk $? "матчи $GW тормозят: шаг p99 $(printf '%.0f' "$st") мс (норма < 1)"; fi
  # ошибки JS с телефонов (lib/errors.ts): больше 30 за 10 минут — что-то сломали выкладкой
  e=$(vm "sum(increase(game_client_errors_total{server=\"$G\"}[10m]))" | awk '{print $NF}' | head -1)
  if [ -n "$e" ]; then within "$e" 30; check client_errors $? "ошибки на телефонах: $(printf '%.0f' "$e") за 10 минут (VictoriaLogs: client_error)"; fi
  # комнаты у потолка MAX_ROOMS: выше 80% — скоро новые получат «сервер занят»
  r=$(vm "max(game_rooms{server=\"$G\"}) / max(game_rooms_limit{server=\"$G\"})" | awk '{print $NF}' | head -1)
  if [ -n "$r" ]; then within "$r" 0.8; check rooms_msk $? "комнат $GW $(pct "$r")% от лимита — скоро «сервер занят»"; fi
  # выкладка синий/зелёный: старый экземпляр доигрывает матчи до 20 минут и выходит сам — дольше 30 минут
  # в drain значит завис (новая выкладка будет ждать его 15 минут, а потом оборвёт матчи)
  dr=$(vm "max(max_over_time(game_draining{server=\"$G\"}[30m]) * min_over_time(game_draining{server=\"$G\"}[30m]))" | awk '{print $NF}' | head -1)
  if [ -n "$dr" ]; then within "$dr" 0; check drain_stuck $? "экземпляр игры $GW больше 30 минут в drain (выкладка синий/зелёный)"; fi
  # клипы: с 27.11 живут на диске сервера (в S3 не кладутся, CLIPS_S3=on — снова в бакет) — тревожимся
  # о заполнении папки (лимит 5 ГБ, старое вытесняется) и, если в бакет всё же кладём, о сбоях загрузки
  c=$(vm "max(game_clips_bytes{server=\"$G\"}) / max(game_clips_limit_bytes{server=\"$G\"})" | awk '{print $NF}' | head -1)
  if [ -n "$c" ]; then within "$c" 0.8; check clips_msk $? "место под клипы $GW занято на $(pct "$c")% из 5 ГБ — старые фильмы скоро начнут пропадать раньше двух суток"; fi
  f=$(vm "sum(increase(game_clips_s3_failed_total{server=\"$G\"}[1h]))" | awk '{print $NF}' | head -1)
  if [ -n "$f" ]; then within "$f" 5; check clips_s3 $? "клипы не уходят в S3: $(printf '%.0f' "$f") сбоев за час (лог: s3_put_failed)"; fi

  # Блиц-клуб по метрикам (сервер — :28279 через туннель). Метрики хоть раз собирались за сутки, а сейчас нет —
  # упал вход :8279 или туннель; до первой выкладки с метриками не тревожим
  bu=$(vm 'max(up{job="blitz"})' | awk '{print $NF}' | head -1)
  bever=$(vm 'max(max_over_time(up{job="blitz"}[1d]))' | awk '{print $NF}' | head -1)
  if [ "$bever" = 1 ]; then [ "$bu" = 1 ]; check blitz_metrics $? "метрики Блиц-клуба не собираются (вход :8279 в Европе или туннель :28279)"; fi
  # шаг столов: обычно доли миллисекунды, тик — 100 мс; дольше 50 мс все 5 минут — ходы игроков опаздывают
  b=$(vm 'max(max_over_time(blitz_step_ms_max[5m]))' | awk '{print $NF}' | head -1)
  if [ -n "$b" ]; then within "$b" 50; check blitz_step $? "партии Блиц-клуба тормозят: шаг столов $(printf '%.0f' "$b") мс (норма < 5)"; fi
  # игроков у потолка (BLITZ_MAX_PLAYERS): выше 80% — скоро новые получат отказ
  b=$(vm 'max(blitz_players_online / blitz_players_limit)' | awk '{print $NF}' | head -1)
  if [ -n "$b" ]; then within "$b" 0.8; check blitz_players $? "Блиц-клуб: игроков $(pct "$b")% от лимита — скоро новых не пустит (BLITZ_MAX_PLAYERS в infra/blitz/site.sh)"; fi
  # память: у экземпляра MemoryMax (infra/blitz/site.sh, сейчас 512M; сервер отдаёт его метрикой
  # blitz_memory_limit_bytes, у старой версии её нет — тогда 512) — выше 80% systemd скоро его убьёт
  b=$(vm 'max(blitz_memory_rss_bytes) / (max(blitz_memory_limit_bytes > 0) or vector(536870912))' | awk '{print $NF}' | head -1)
  if [ -n "$b" ]; then within "$b" 0.8; check blitz_mem $? "Блиц-клуб: память сервера $(pct "$b")% от лимита (MemoryMax в infra/blitz/site.sh)"; fi
  # ошибки JS с телефонов: больше 20 за 10 минут — выкладка что-то сломала (тексты — в Grafana, «Блиц-клуб»)
  b=$(vm 'sum(increase(blitz_errors_total{source="web"}[10m]))' | awk '{print $NF}' | head -1)
  if [ -n "$b" ]; then within "$b" 20; check blitz_web_errors $? "Блиц-клуб: ошибки на телефонах — $(printf '%.0f' "$b") за 10 минут (Grafana › Блиц-клуб)"; fi
  # отказы на входе (потолок игроков или адрес): больше 20 за 10 минут — люди пришли и не попали в игру
  b=$(vm 'sum(increase(blitz_ws_rejected_total[10m]))' | awk '{print $NF}' | head -1)
  if [ -n "$b" ]; then within "$b" 20; check blitz_rejected $? "Блиц-клуб не пускает игроков: отказов $(printf '%.0f' "$b") за 10 минут (потолок BLITZ_MAX_PLAYERS в infra/blitz/site.sh)"; fi
  # учёт игроков — один JSON в памяти (apps/blitz-server/src/store.ts): замер 07.12 — 20 тыс. игроков ≈ 7,5 МБ
  # файла и +65 МБ памяти, запись 85 мс; к ~100 тыс. упрётся в MemoryMax 512M. Выше 20 тыс. — пора в Postgres
  b=$(vm 'max(blitz_players_registered)' | awk '{print $NF}' | head -1)
  if [ -n "$b" ]; then within "$b" 20000; check blitz_store $? "Блиц-клуб: в учёте $(printf '%.0f' "$b") игроков — пора переносить учёт из JSON в Postgres (docs/blitz.md › Взлёт)"; fi

  # «Блиц-клуб растёт» — не сбой, а сигнал плана на взлёт (docs/blitz.md › Взлёт): новых игроков за сутки
  # перешло порог 100, 300, 1000 или 3000 — одно сообщение на каждый новый порог. Отметка «порог время» —
  # в blitz_growth; сутки ниже прошлого порога — она опускается, и новый рост снова пришлёт сообщение
  b=$(vm 'max(blitz_players_new_24h)' | awk '{print $NF}' | head -1)
  if [ -n "$b" ]; then
    b=${b%.*}
    lvl=0
    for p in 100 300 1000 3000; do [ "$b" -ge $p ] && lvl=$p; done
    { read -r was at < "$STATE/blitz_growth"; } 2>/dev/null || { was=0; at=0; }
    now=$(date +%s)
    if [ "$lvl" -gt "${was:-0}" ]; then
      on=$(vm 'max(blitz_players_online)' | awk '{print $NF}' | head -1)
      lim=$(vm 'max(blitz_players_limit)' | awk '{print $NF}' | head -1)
      reg=$(vm 'max(blitz_players_registered)' | awk '{print $NF}' | head -1)
      gr=$(sed -n 's/^root_url *= *//p' /etc/massovka-grafana/grafana.ini 2>/dev/null | head -1)
      send "🚀 Блиц-клуб растёт: новых игроков за сутки — $b (порог $lvl)
онлайн сейчас: ${on%.*} из ${lim%.*}, всего в учёте: ${reg%.*}
план на взлёт: https://github.com/Waldo33/who-is-alive/blob/main/docs/blitz.md#взлёт${gr:+
панель: ${gr}d/blitz/}"
      echo "$lvl $now" > "$STATE/blitz_growth"
    elif [ "$lvl" -lt "${was:-0}" ] && [ $((now - ${at:-0})) -gt 86400 ]; then
      echo "$lvl $now" > "$STATE/blitz_growth"
    fi
  fi
fi
# ───────────── Блиц-клуб (docs/blitz.md › Наблюдение) ─────────────
BZ=blitz.benobody.app
http_ok "https://$BZ/"; check blitz_site $? "сайт Блиц-клуба $BZ"
# сервер — через тот же адрес, что у игроков (Caddy → активный экземпляр blitz@blue|green)
bh=""
for _ in 1 2 3 4 5 6; do
  bh=$(curl -s --connect-timeout 3 -m 8 "https://$BZ/health" || true)
  echo "$bh" | jq -e '.ok == true' >/dev/null 2>&1 && break
  bh=""; sleep 1
done
[ -n "$bh" ]; check blitz_server $? "сервер Блиц-клуба ($BZ/health)"
# внутренний вход Блиц-клуба в Европе (:8279) через туннель (:28279): бот и ошибки. Пока он ни разу не ответил
# (выкладка Блиц-клуба с ним ещё не прошла) — молчим, а дальше «нет ответа» — тоже тревога
bs=$(curl -s -m 15 http://127.0.0.1:28279/tg/status || true)
echo "$bs" | jq -e 'type == "object"' >/dev/null 2>&1 && touch "$STATE/blitz_inner_ok"
if [ -e "$STATE/blitz_inner_ok" ] && ! echo "$bs" | jq -e '.bot == null' >/dev/null 2>&1; then
  # бот не настроен (нет BLITZ_BOT_TOKEN) — .bot == null, не тревожим
  echo "$bs" | jq -e '.webhook == true and ((.pending // 0) < 100)' >/dev/null 2>&1
  check blitz_bot $? "бот Блиц-клуба: вебхук или очередь Telegram (ошибка: $(echo "$bs" | jq -r '.lastError // "нет ответа"' 2>/dev/null | cut -c1-200), в очереди: $(echo "$bs" | jq -r '.pending // "?"' 2>/dev/null))"
fi
# новые ошибки сервера и бота Блиц-клуба (apps/blitz-server/src/errors.ts) — сразу в чат, без «5 минут подряд».
# Группа считается новой, если про неё молчали неделю: отметки «fp время» — в blitz_errors_seen.
# Ошибки с телефонов (src web) — чужой текст: про них только тревога по частоте выше. Текст сервера и бота
# тоже может нести чужое (ответ Telegram, ник) — без ссылок, доменов и @упоминаний; место в коде — из стека
if [ -e "$STATE/blitz_inner_ok" ]; then
  now=$(date +%s)
  ej=$(curl -s -m 10 "http://127.0.0.1:28279/internal/errors?since=$(( (now - 600) * 1000 ))" || true)
  if echo "$ej" | jq -e '.groups | type == "array"' >/dev/null 2>&1; then
    seen="$STATE/blitz_errors_seen"
    first=""; [ -e "$seen" ] || first=1
    touch "$seen"
    awk -v t=$((now - 7 * 86400)) '$2 > t' "$seen" > "$seen.tmp" && mv -f "$seen.tmp" "$seen"
    GRAF=$(sed -n 's/^root_url *= *//p' /etc/massovka-grafana/grafana.ini 2>/dev/null | head -1)
    n=0
    while IFS= read -r r; do
      [ -n "$r" ] || continue
      fp=$(echo "$r" | jq -r .fp | tr -dc 0-9a-f)
      [ -n "$fp" ] || continue
      if grep -q "^$fp " "$seen"; then
        # ещё случается — продлить отметку (неделя тишины считается от последнего случая)
        sed -i "s/^$fp .*/$fp $now/" "$seen"
        continue
      fi
      echo "$fp $now" >> "$seen"
      # первый запуск: то, что было до сторожа, не шлём
      [ -n "$first" ] && continue
      n=$((n + 1))
      [ "$n" -gt 5 ] && continue
      send "$(echo "$r" | jq -r --arg g "$GRAF" '
        def plain: gsub("(?i)[a-z][a-z0-9+.-]*://\\S*"; "…") | gsub("(?i)\\b(?:[a-z0-9-]+\\.)+[a-z]{2,}\\S*"; "…") | gsub("@[A-Za-z0-9_]+"; "@…");
        "🐞 Блиц-клуб · " + ({server: "сервер", bot: "бот", crash: "сервер упал и поднялся"}[.src] // .src) + "\n"
        + (.title | plain | .[0:300]) + "\n"
        + (if (.where // "") != "" then "📍 " + (.where | gsub("@[A-Za-z0-9_]+"; "@…") | .[0:120]) + "\n" else "" end)
        + "случаев: \(.n)" + (if (.v // "") != "" then " · версия " + (.v | .[0:7]) else "" end)
        + (if $g != "" then "\n" + $g + "d/blitz/" else "" end)')"
    done < <(echo "$ej" | jq -c '.groups[] | select(.src != "web")')
    if [ "$n" -gt 5 ]; then send "🐞 Блиц-клуб: и ещё новых ошибок — $((n - 5)), журнал в Grafana: ${GRAF}d/blitz/"; fi
  fi
fi

# копия восстанавливается (раз в неделю, observe.sh › backup-check): итог не старше 8 суток и «ok»
if systemctl is-enabled -q massovka-backup-check.timer 2>/dev/null && [ -s /var/lib/postgresql/backup-check.status ]; then
  bc=$(cat /var/lib/postgresql/backup-check.status)
  [ "${bc%% *}" = ok ] && [ -n "$(find /var/lib/postgresql/backup-check.status -mmin -11520 2>/dev/null)" ]
  check backup_restore $? "копия базы игры не восстанавливается или давно не проверялась: ${bc#* }"
fi
# ночная копия базы игры: свежей суток с запасом (раз в сутки в 03:40 UTC)
if systemctl is-enabled -q massovka-msk-backup.timer 2>/dev/null; then
  [ -n "$(find "/var/backups/massovka-$G" -name '*.dump' -mmin -1560 2>/dev/null | head -1)" ]
  check msk_backup $? "копия базы игры ($G) старше 26 часов"
fi
# трекер ошибок (apps/server/src/errors.ts): новая группа ошибок или вернувшаяся после недели тишины — сразу в чат
# (без «5 минут подряд»). База игры — через туннель, роль только для чтения; отметка — время последней отправленной
if [ -s /etc/massovka/pgro-backup.env ] && command -v psql >/dev/null; then
  PGRO_PASSWORD=$(. /etc/massovka/pgro-backup.env 2>/dev/null; echo "${PGRO_PASSWORD:-}")
  case "$G" in eu) DBP=25432 ;; *) DBP=15432 ;; esac
  GRAF=$(sed -n 's/^root_url *= *//p' /etc/massovka-grafana/grafana.ini 2>/dev/null | head -1)
  eq() { PGPASSWORD="$PGRO_PASSWORD" psql -h 127.0.0.1 -p "$DBP" -U grafana_ro -d massovka -XAtq -v ON_ERROR_STOP=1 "$@" 2>/dev/null; }
  since=$(cat "$STATE/errors_since" 2>/dev/null || true)
  if [ -z "$since" ]; then
    # первый запуск: то, что было до сторожа, не шлём
    now=$(echo 'select now()' | eq) && [ -n "$now" ] && echo "$now" > "$STATE/errors_since"
  elif rows=$(eq -v since="$since" <<'SQL'
select json_build_object('ts', ts, 'fp', fp, 'src', source, 'title', title, 'culprit', culprit, 'n', count, 'build', last_build,
  'back', reopened_at is not null and reopened_at = ts, 'ctx', sample->'ctx')
from (select *, greatest(first_seen, coalesce(reopened_at, first_seen)) as ts from error_groups) g
where ts > :'since'::timestamptz order by ts limit 30
SQL
  ); then
    n=0
    while IFS= read -r r; do
      [ -n "$r" ] || continue
      n=$((n + 1))
      echo "$r" | jq -r .ts > "$STATE/errors_since"
      [ "$n" -gt 5 ] && continue
      # ошибки с телефонов присылает кто угодно (POST /v1/errors без входа): их текст и поля — чужие.
      # В чат — без ссылок, доменов и @упоминаний, поля — только знакомого вида, и не больше 10 групп в час
      # (ревью безопасности, N1: иначе чат тревог засыпают фальшивыми «ошибками» со ссылками)
      if [ "$(echo "$r" | jq -r .src)" = web ]; then
        hour=$(date -u +%Y%m%d%H); read -r h c < "$STATE/web_errors_hour" 2>/dev/null || { h=; c=0; }
        [ "$h" = "$hour" ] || c=0
        c=$((c + 1)); echo "$hour $c" > "$STATE/web_errors_hour"
        if [ "$c" -gt 10 ]; then
          [ "$c" -eq 11 ] && send "🐞 С телефонов больше 10 новых ошибок за час — остальные только в Grafana: ${GRAF}d/massovka-errors/"
          continue
        fi
      fi
      send "$(echo "$r" | jq -r --arg g "$GRAF" '
        def plain: gsub("(?i)[a-z][a-z0-9+.-]*://\\S*"; "…") | gsub("(?i)\\b(?:[a-z0-9-]+\\.)+[a-z]{2,}\\S*"; "…") | gsub("@[A-Za-z0-9_]+"; "@…") | gsub("[\u200b-\u200f\u202a-\u202e\u2066-\u2069]"; "");
        def known($re): if type == "string" and test($re) then . else null end;
        (.src == "web") as $ext
        | ({web: "телефоны", server: "игровой сервер", bot: "бот", film: "монтаж"}[.src] // .src) as $w
        | (if $ext then (.ctx // {}) | {theme: (.theme | known("^[0-9]{1,3}$")), phase: (.phase | known("^[a-z_]{1,20}$")),
             os: (.os | known("^[A-Za-z0-9 _-]{1,24}$")), br: (.br | known("^[A-Za-z0-9 _-]{1,24}$")), app: (.app | known("^[a-z_-]{1,16}$")),
             room: (.room | known("^[A-Z]{4}$")), host: (.host | known("^((api[.])?benobody[.]app|[0-9-]+[.]sslip[.]io|[a-z0-9-]{1,30})$"))}
           else (.ctx // {}) end) as $c
        | (if $ext then (.title | plain | .[0:160]) else (.title | .[0:300]) end) as $title
        | ([($c.theme | select(.) | "тема " + .), ($c.phase | select(.) | "фаза " + .), ([$c.os, $c.br] | map(select(.)) | join(" ") | select(. != "")), $c.app, ($c.room | select(.) | "комната " + .), ($c.host | select(.) | "сервер " + .)]
           | map(select(. != null and . != "")) | join(" · ")) as $where
        | (if .back then "🐞 Ошибка вернулась" else "🐞 Новая ошибка" end) + " · " + $w + "\n"
          + $title + "\n"
          + (if .culprit != "" then "📍 " + (if $ext then (.culprit | plain | .[0:120]) else .culprit end) + "\n" else "" end)
          + (if $where != "" then $where + "\n" else "" end)
          + "случаев: \(.n)" + (if .build != "" then " · версия " + .build else "" end)
          + (if $g != "" then "\n" + $g + "d/massovka-errors/?var-fp=" + .fp else "" end)')"
    done <<< "$rows"
    if [ "$n" -gt 5 ]; then send "🐞 И ещё новых ошибок: $((n - 5)) — список в Grafana: ${GRAF}d/massovka-errors/"; fi
  fi
fi
exit 0
