#!/usr/bin/env python3
"""Фильтр личных данных для публичных логов Actions (infra/redact.py): примеры из настоящих запусков 27–29.11.2026,
где Telegram id, имя и подписи стикеров попали в лог открыто. Гоняет CI."""
import os
import re
import subprocess
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
import redact  # noqa: E402

LEAKS = [
    # ответ /internal/tg/gift (shop-gift, 29.11)
    ('{"ok":true,"item":"kotBanan","charge":"gift:685240667:kotBanan:1795984693146","name":"Kate","known":true}', ['685240667', 'Kate']),
    # строки shop_users из psql -At (infra-diag, 27.11)
    ('1383823377|{kotBanan,pack}|{lure}|[{"fig": "actor", "pose": "stun", "text": ["Пися попа"], "color": 1}]', ['1383823377', 'Пися']),
    ('1383823377|kotBanan|49|f', ['1383823377']),
    # payload счёта в журнале
    ('{"msg":"shop_bad_payment","payload":"kotBanan:1383823377"}', ['1383823377']),
    # журнал игры: id игрока
    ('{"msg":"room_created","room":"UGUS","user":"3634261257"}', ['3634261257']),
    ('{"msg":"stickers_to_bot","users":[685240667,1383823377]}', ['685240667', '1383823377']),
    # объект Telegram
    ('{"from":{"id":685240667,"is_bot":false,"first_name":"Катя","username":"katya_k"}}', ['685240667', 'Катя', 'katya_k']),
    # жеребьёвка премьеры: победители и кому подарено
    ('{"winners":[685240667],"gifted":{"1383823377":1795984693146},"failed":[{"tg":685240667,"error":"x"}]}', ['685240667', '1383823377']),
    ('user_id=685240667 ok', ['685240667']),
    ('написал @katya_k', ['katya_k']),
    ('{"remote_ip":"94.25.1.2","client_ip":"94.25.1.2"}', ['94.25.1.2']),
]
# то, что нужно для отладки, — остаётся
KEEP = [
    'massovka-game@green active',
    '{"msg":"room_moved","room":"UMXE"}',
    '{"username":"be_nobody_bot","app":"play"}',
    '+ @napi-rs/canvas 0.1.80',
    'node[513875]: listening',
    'HTTP 200',
    '{"t":"2026-11-28T20:56:17.408Z","level":"info"}',
]

bad = []
for line, secrets in LEAKS:
    out = redact.clean(line)
    for x in secrets:
        if x in out:
            bad.append(f'не спрятано «{x}»: {out}')
for line in KEEP:
    if redact.clean(line) != line:
        bad.append(f'испорчено: {line} → {redact.clean(line)}')
# одна и та же метка на один id внутри запуска
a = redact.clean('{"user":"685240667"} {"tg":685240667}')
if len(set(re.findall(r'#[0-9a-f]{6}', a))) != 1:
    bad.append(f'один id — разные метки: {a}')

# оболочка шага: вывод фильтруется, код выхода — код скрипта
root = os.path.join(os.path.dirname(__file__), '..')
script = os.path.join(os.environ.get('RUNNER_TEMP', '/tmp'), 'redact-step.sh')
with open(script, 'w') as f:
    f.write('echo \'{"user":"685240667"}\'\necho \'{"name":"Kate"}\' >&2\nfalse\necho не дошло\n')
r = subprocess.run(['bash', os.path.join(root, 'redacted.sh'), script], capture_output=True, text=True)
if r.returncode == 0 or '685240667' in r.stdout or 'Kate' in r.stdout or 'не дошло' in r.stdout or '"user":"#' not in r.stdout:
    bad.append(f'redacted.sh: код {r.returncode}, вывод {r.stdout!r}')

if bad:
    print('\n'.join(bad))
    sys.exit(1)
print(f'redact: {len(LEAKS)} утечек спрятано, {len(KEEP)} строк для отладки целы, redacted.sh фильтрует и падает вместе с шагом')
