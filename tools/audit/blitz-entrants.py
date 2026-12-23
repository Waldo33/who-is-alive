"""Сверка на машине игры. Только чтение, в публичный журнал — только итог."""
import hashlib
import http.client
import json
from pathlib import Path
import sqlite3
import sys
import time


def post(port, path, body):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=300)
    try:
        conn.request("POST", path, json.dumps(body), {"Content-Type": "application/json"})
        response = conn.getresponse()
        if response.status != 200:
            raise RuntimeError("unavailable")
        return json.load(response)
    finally:
        conn.close()


def snapshot(db):
    # Берём первичный ключ из базы и отдельным запросом выбираем все записи с 5+.
    rows = db.execute("""
        SELECT id, json_extract(data, '$.id'), json_extract(data, '$.pm.tickets')
          FROM players
         WHERE json_extract(data, '$.pm.tickets') >= 5
    """)
    result = []
    for key, embedded, tickets in rows:
        if (key != embedded or not key.isascii() or not key.isdecimal()
                or str(int(key)) != key or int(key) <= 0 or type(tickets) is not int):
            raise ValueError("invalid profile")
        result.append((int(key), tickets))
    return sorted(result)


def audit(db, port, request=post):
    expected = snapshot(db)
    if not expected:
        return False
    data = request(port, "/internal/premiere", {})
    actual = sorted((p["tg"], p["tickets"]) for p in data["list"])
    if actual != expected:
        return False
    # Владелец и подписки проверяются отдельно по каждому игроку.
    eligible = []
    for user, tickets in expected:
        check = request(8080, "/internal/tg/membership", {"id": user})
        if check.get("organizer") is True:
            continue
        if type(check.get("subscribed")) is not bool:
            raise RuntimeError("membership unavailable")
        if check["subscribed"]:
            eligible.append((user, tickets))
    preview = request(8080, "/internal/premiere", {"action": "preview"})
    if snapshot(db) != expected:
        return False
    canonical = "\n".join(f"{user} {tickets}" for user, tickets in eligible).encode()
    return (preview["count"] == len(eligible)
            and preview["tickets"] == sum(n for _, n in eligible)
            and preview["digest"] == hashlib.sha256(canonical).hexdigest())


def main():
    for attempt in range(2):
        try:
            color = Path("/etc/blitz/active").read_text().strip()
            port = {"blue": 8291, "green": 8292}[color]
            db = sqlite3.connect("file:/var/lib/blitz/blitz.sqlite?mode=ro", uri=True)
            try:
                db.execute("PRAGMA query_only=ON")
                if audit(db, port):
                    print("Сверка пройдена. Профили, билеты и состав предпросмотра совпали.")
                    return 0
            finally:
                db.close()
        except (OSError, sqlite3.Error, http.client.HTTPException, RuntimeError, KeyError, ValueError, TypeError):
            if attempt:
                print("Сверка недоступна. Нет надёжного результата.")
                return 1
        if not attempt:
            time.sleep(3)
    print("Состав изменился или не совпал. Повторите проверку перед фиксацией.")
    return 1


if __name__ == "__main__":
    sys.exit(main())
