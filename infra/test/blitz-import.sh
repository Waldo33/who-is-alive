#!/usr/bin/env bash
# Репетиция перехода в отдельной папке. Обе службы и вход Caddy имитируются.
set -euo pipefail
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
cd "$(dirname "$0")/../.."
# Проверяем те же функции, что получает машина, без привилегий и внешних запросов.
sed -n '/^legacy=/,/^if .*then check_compatibility; fi/p' infra/blitz/site.sh |
  sed -e "s|/etc/|$root/etc/|g;s|/var/|$root/var/|g;s|/run/|$root/run/|g" \
      -e 's|/usr/local/bin/caddy|mock_caddy|g' > "$root/functions"
cat > "$root/test" <<'TEST'
set -euo pipefail
BLITZ_HOST=blitz.benobody.app
D=$root
SRV=$root
SHA=abcd
new=green
NEW_PORT=8292
date() { if [ "$scenario" = late ]; then echo 202612151400; else echo 202612151245; fi; }
sleep() { :; }
chown() { :; }
mock_caddy() { true; }
runuser() { [ "$scenario" != corrupt ]; }
systemctl() {
  case "$1" in
    is-active) test -f "$root/$3" ;;
    show) if [ "$3" = Result ]; then echo success; elif test -f "$root/$5"; then echo active; else echo inactive; fi ;;
    stop)
      rm -f "$root/$2"
      if [[ "$scenario" = changed && "$2" = blitz@blue ]]; then echo changed >> "$state/blitz.json"; fi ;;
    start|restart)
      touch "$root/$2"
      if [ "$2" = blitz@green ]; then
        echo test > "$state/blitz.sqlite"
        echo 1 > "$state/blitz.migrated"
        echo start >> "$root/starts"
      fi ;;
  esac
}
curl() {
  case "${!#}" in
    https:*) echo 503 ;;
    *8291/health)
      if [ "$scenario" = sqlite ]; then echo '{"ok":true,"storage":"sqlite-v1"}'; return; fi
      echo "{\"ok\":true,\"version\":\"$legacy\",\"draining\":false}" ;;
    *8292/health) echo '{"ok":true,"version":"abcd","storage":"sqlite-v1"}' ;;
    */metrics)
      echo 'blitz_rooms 0'
      echo 'blitz_rooms_playing 0'
      if [[ "$scenario" = arrival ]] && grep -q '503' "$site"; then echo 'blitz_players_online 1'
      else echo 'blitz_players_online 0'; fi
      if [ "$scenario" = busy ]; then echo 'blitz_runs_active 1'
      elif [ "$scenario" != missing ]; then echo 'blitz_runs_active 0'; fi ;;
    */internal/premiere)
      if [[ "$scenario" = mismatch && -f "$root/starts" && $(wc -l < "$root/starts") = 2 ]]; then
        echo '{"list":[]}'
      else echo '{"list":[{"tg":1,"tickets":5}]}'; fi ;;
    *) exit 1 ;;
  esac
}
. "$root/functions"
if [ "$scenario" = sqlite ]; then test -z "$migrate"; exit 0; fi
test "$migrate" = blue
first_import
TEST

mkdir -p "$root"/{etc/blitz,etc/caddy/sites,var/backups,var/lib/blitz,run}
echo "import $root/etc/caddy/sites/*.caddy" > "$root/etc/caddy/Caddyfile"
echo server > "$root/blitz-server.mjs"
for scenario in sqlite existing busy missing late dual corrupt arrival changed mismatch success; do
  echo blue > "$root/etc/blitz/active"
  echo original > "$root/etc/caddy/sites/blitz.caddy"
  echo original > "$root/var/lib/blitz/blitz.json"
  touch "$root/blitz@blue"
  rm -f "$root/blitz@green" "$root/starts"
  if [ "$scenario" = dual ]; then touch "$root/blitz@green"; fi
  if [ "$scenario" = existing ]; then echo existing > "$root/var/lib/blitz/blitz.sqlite"; fi
  if [ "$scenario" = sqlite ]; then echo 1 > "$root/var/lib/blitz/blitz.migrated"; fi
  if root="$root" scenario="$scenario" bash "$root/test" > "$root/log" 2>&1; then
    if [ "$scenario" = sqlite ]; then
      test ! -f "$root/starts"
      rm "$root/var/lib/blitz/blitz.migrated"
      echo 'blitz-import: sqlite OK'
      continue
    fi
    test "$scenario" = success
    test -e "$root/blitz@green" && test ! -e "$root/blitz@blue" || exit 1
    test "$(wc -l < "$root/starts")" = 3
    grep -q '^green$' "$root/etc/blitz/active"
    grep -q 'Участники и билеты совпали' "$root/log"
  else
    if [ "$scenario" = success ]; then cat "$root/log"; exit 1; fi
    if [ "$scenario" = mismatch ]; then
      test "$(wc -l < "$root/starts")" = 2
      grep -q 'Восстановлен вход' "$root/log"
    fi
    case "$scenario" in
      busy|missing) grep -q 'Блиц занят' "$root/log" ;;
      dual) grep -q 'один старый писатель' "$root/log" ;;
      late) grep -q 'вне окна' "$root/log" ;;
      corrupt) test ! -s "$root/log" ;;
      arrival) grep -q 'появился игрок' "$root/log"; grep -q 'Восстановлен вход' "$root/log" ;;
      existing)
        grep -q 'SQLite уже существует' "$root/log"
        grep -q '^existing$' "$root/var/lib/blitz/blitz.sqlite"
        rm "$root/var/lib/blitz/blitz.sqlite" ;;
      changed) grep -q 'изменился снимок' "$root/log" ;;
    esac
    test -e "$root/blitz@blue"
    test ! -e "$root/var/lib/blitz/blitz.sqlite"
    grep -q '^blue$' "$root/etc/blitz/active"
    grep -q '^original$' "$root/etc/caddy/sites/blitz.caddy"
  fi
  echo "blitz-import: $scenario OK"
done
