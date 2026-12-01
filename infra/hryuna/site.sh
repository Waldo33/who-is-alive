#!/usr/bin/env bash
# Выкладка клиента «Хрюны» на сервер (зовёт .github/workflows/hryuna-deploy.yml по SSH):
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
ls -1dt "$BASE"/*/ 2>/dev/null | grep -v "/$SHA/$" | tail -n +3 | xargs -r rm -rf

# основной конфиг ещё без папки sites (caddy.sh старой версии) — поставить новый caddy.sh из этой выкладки
if ! grep -q '^import /etc/caddy/sites/\*.caddy' /etc/caddy/Caddyfile 2>/dev/null; then
  install -m 755 "$D/caddy.sh" /opt/massovka/bin/caddy.sh
  /opt/massovka/bin/caddy.sh
fi

mkdir -p /etc/caddy/sites
new=/etc/caddy/sites/hryuna.caddy.new
HRY_HOST="$HRY_HOST" HRY_ROOT="$BASE/current" bash "$D/caddy-site.sh" > "$new"
chown root:caddy "$new" && chmod 640 "$new"
if cmp -s "$new" /etc/caddy/sites/hryuna.caddy; then
  rm -f "$new"
  echo "Caddy: блок Хрюны без изменений"
else
  exec 9>/run/massovka-caddy.lock
  flock -w 60 9
  old=$(mktemp)
  cp -f /etc/caddy/sites/hryuna.caddy "$old" 2>/dev/null || : > "$old"
  mv -f "$new" /etc/caddy/sites/hryuna.caddy
  if ! /usr/local/bin/caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/tmp/caddy-validate.log 2>&1; then
    cat /tmp/caddy-validate.log
    if [ -s "$old" ]; then mv -f "$old" /etc/caddy/sites/hryuna.caddy; else rm -f /etc/caddy/sites/hryuna.caddy; fi
    echo "::error::блок Caddy для Хрюны не прошёл проверку — оставляю прежний"
    exit 1
  fi
  rm -f "$old"
  systemctl reload caddy
  echo "Caddy: блок Хрюны обновлён ($HRY_HOST)"
fi
echo "Хрюна $SHA выложена: https://$HRY_HOST/"
