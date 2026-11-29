#!/usr/bin/env python3
"""Фильтр вывода служебных запусков GitHub Actions: прячет личные данные игроков.

Репозиторий публичный — логи и итоги (Summary) его запусков видит любой (docs/security.md › «Логи Actions»).
Всё, что приходит с серверов (журналы, ответы /internal, строки базы), проходит здесь:
  - Telegram id и id игроков в полях JSON (user, userId, tg_user, chat_id, device…) и в номерах
    покупок (`kotBanan:1383823377`, `gift:685240667:…`) → `#a1b2c3`;
  - строки psql, которые начинаются с числового id (`1383823377|{kotBanan}|…`) → `#a1b2c3|…`;
  - имена, ники, подписи стикеров и тексты (name, username, first_name, text, caption…) → `"•"`;
  - адреса игроков (ip, remote_ip, client_ip, xff) → `"•"`.
Одинаковый id внутри одного запуска даёт одинаковую метку (можно сопоставить строки), между запусками — разную:
соль случайная на каждый процесс, перебором по метке id не восстановить.

Как пользоваться: `команда | python3 infra/redact.py` или оболочка шага `bash infra/redacted.sh {0}`
(весь вывод шага — через этот фильтр). Проверка, что служебные workflow ей пользуются, —
infra/test/workflows-check.py; тест самого фильтра — infra/test/redact-test.py.
"""
import hashlib
import hmac
import os
import re
import sys

SALT = os.urandom(16)


def tag(v: str) -> str:
    return '#' + hmac.new(SALT, v.encode(), hashlib.sha256).hexdigest()[:6]


ID_KEYS = (
    'user|userId|user_id|users|tgUser|tg_user|tgId|tg_id|tg|uid|from|from_id|fromId|chat|chat_id|chatId|'
    'owner|player|playerId|winner|winners|participants|device|deviceId|device_id|who|buyer'
)
TEXT_KEYS = 'name|first_name|last_name|username|nick|text|caption|title_user|bio|ip|remote_ip|client_ip|xff|phone'

# "user":"abc", "user": 123, user_id=123 (и в списках: "winners":[1,2,3])
ID_JSON = re.compile(r'("(?:%s)"\s*:\s*)("(?:[^"\\]|\\.)*"|-?\d+|\[[^\]]*\])' % ID_KEYS)
ID_KV = re.compile(r'\b((?:%s)=)(-?\d{5,})' % ID_KEYS)
TEXT_JSON = re.compile(r'("(?:%s)"\s*:\s*)("(?:[^"\\]|\\.)*"|\[[^\]]*\])' % TEXT_KEYS)
# номер покупки и payload счёта: товар:id[:…] — id из 6+ цифр сразу после «слово:»
CHARGE = re.compile(r'\b([A-Za-z][A-Za-z0-9_]*:)(\d{6,16})\b')
# строка psql -At: первая колонка — числовой id, дальше «|» или пробел и ещё колонки
ROW = re.compile(r'(^|\s)(\d{6,16})(?=\|)')
TG_TEXT = re.compile(r'(?<![\w.-])(@)([A-Za-z][A-Za-z0-9_]{4,31})\b(?![/.-])')
ITEM = re.compile(r'"(?:[^"\\]|\\.)*"|-?\d+')
# Telegram: "from":{"id":123…} — длинный числовой id (короткие — номера сообщений, их не трогаем)
# ключи-объекты по id: "gifted":{"685240667":1795…}
ID_OBJKEY = re.compile(r'"(\d{6,16})"(\s*:)')
TG_ID = re.compile(r'("id"\s*:\s*)(-?\d{6,})')


def ids(m: re.Match) -> str:
    v = m.group(2)
    if v.startswith('['):
        return m.group(1) + ITEM.sub(lambda n: '"' + tag(n.group(0).strip('"')) + '"', v)
    return m.group(1) + '"' + tag(v.strip('"')) + '"'


def text(m: re.Match) -> str:
    # имена наших ботов — не личные данные, их видно в коде; остальное — «•»
    return m.group(0) if m.group(2).startswith('"be_nobody') else m.group(1) + '"•"'


def clean(line: str) -> str:
    line = ID_JSON.sub(ids, line)
    line = ID_OBJKEY.sub(lambda m: '"' + tag(m.group(1)) + '"' + m.group(2), line)
    line = TG_ID.sub(lambda m: m.group(1) + '"' + tag(m.group(2)) + '"', line)
    line = ID_KV.sub(lambda m: m.group(1) + tag(m.group(2)), line)
    line = TEXT_JSON.sub(text, line)
    line = CHARGE.sub(lambda m: m.group(1) + tag(m.group(2)), line)
    line = ROW.sub(lambda m: m.group(1) + tag(m.group(2)), line)
    # @ник в тексте журналов (кроме наших ботов — их имена и так в коде)
    line = TG_TEXT.sub(lambda m: m.group(0) if m.group(2).lower().startswith('be_nobody') else m.group(1) + '•', line)
    return line


def main() -> None:
    out = sys.stdout
    for line in sys.stdin:
        out.write(clean(line))
        out.flush()


if __name__ == '__main__':
    main()
