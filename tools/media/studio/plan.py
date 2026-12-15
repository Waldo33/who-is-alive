"""Контракт между агентами. Все времена в кадрах, начало включительно."""
import json
import re
from pathlib import Path

import chess

FPS = 30
FILES = ("brief", "story", "visual", "motion", "audio")
SOUNDS = ("talk", "answer", "sweep", "click", "capture", "pulse", "reveal",
          "boom", "scratch", "bonk", "fail", "tick", "coin", "groove", "rise")


def read(path):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            ensure(key not in result, f"Дубликат ключа {key} в {path}")
            result[key] = value
        return result
    return json.loads(Path(path).read_text(encoding="utf-8"), object_pairs_hook=unique)


def ensure(ok, message):
    if not ok:
        raise ValueError(message)


def fields(obj, names, where):
    ensure(isinstance(obj, dict), f"{where} — нужен объект")
    extra = set(obj) - set(names.split())
    ensure(not extra, f"{where} — неизвестные поля {sorted(extra)}")


def integer(value, low, high, label):
    ensure(type(value) is int and low <= value <= high, f"{label} вне {low}..{high}")
    return value


def caption(text, limit):
    return isinstance(text, str) and 0 < len(text.strip()) <= len(text) <= limit and bool(
        re.fullmatch(r"[а-яА-ЯёЁa-zA-Z0-9 .,!?+:#/%'()\-]+", text))


def compile_story(brief, story):
    fields(brief, "version theme style audience goal", "brief")
    ensure(type(brief.get("version")) is int and brief["version"] == 1 and brief.get("style") == "blitz-club", "Нужен blitz-club v1")
    for key in ("theme", "audience", "goal"):
        ensure(isinstance(brief.get(key), str) and brief[key].strip(), f"brief.{key}")
    fields(story, "fen ending scenes", "story")
    ensure(isinstance(story.get("fen"), str) and len(story["fen"].split()) == 6, "Нужен полный FEN")
    board = chess.Board(story["fen"])
    ensure(board.is_valid(), "Некорректная стартовая позиция")
    scenes = story.get("scenes")
    ensure(isinstance(scenes, list) and 1 <= len(scenes) <= 40, "Нужно 1–40 сцен")
    timeline, cursor = {}, 0
    for scene in scenes:
        fields(scene, "id frames move at lines", "scene")
        key = scene.get("id")
        ensure(isinstance(key, str) and re.fullmatch("[a-z][a-z0-9_-]{0,39}", key)
               and key not in timeline, f"Неверный или повторный id {key}")
        length = integer(scene.get("frames"), 12, 900, key)
        item = dict(scene, start=cursor, before=board.fen())
        if "lines" in scene:
            lines = scene["lines"]
            ensure("move" not in scene and "at" not in scene and isinstance(lines, list)
                   and 1 <= len(lines) <= 2 and all(caption(s, 15) for s in lines), f"{key} — реплика")
        elif "move" in scene:
            ensure(not board.is_game_over(), f"{key} — партия закончена")
            integer(scene.get("at"), 0, length-2, key)
            ensure(isinstance(scene["move"], str), f"{key} — нужен ход UCI")
            move = chess.Move.from_uci(scene["move"])
            ensure(move in board.legal_moves, f"{key} — нелегальный ход {move}")
            item["san"] = board.san(move)
            board.push(move)
        else:
            ensure("at" not in scene, f"{key} — at без хода")
        item["after"] = board.fen()
        timeline[key] = item
        cursor += length
    ensure(cursor <= 60 * FPS, "Превышено 60 секунд")
    outcome = board.outcome()
    actual = "mate" if board.is_checkmate() else "draw" if outcome else "open"
    ensure(story.get("ending") == actual, f"Реальная концовка — {actual}")
    return timeline


def compile_plan(brief, story, visual, motion, audio):
    timeline = compile_story(brief, story)
    for layer in (visual, motion):
        ensure(isinstance(layer, dict) and layer.keys() == timeline.keys(),
               "Набор id в visual и motion должен точно совпадать со story")
    for key, scene in timeline.items():
        art, fx = visual[key], motion[key]
        if "lines" in scene:
            fields(art, "speaker piece side", key)
            fields(fx, "entry", key)
            ensure(art.get("piece") in tuple("kqbnrp") and art.get("side") in ("w", "b")
                   and ("speaker" not in art or caption(art["speaker"], 8)), f"{key} — портрет")
            ensure(fx.get("entry", "cut") in ("pop", "cut", "shake"), f"{key} — появление")
        else:
            fields(art, "highlight focus", key)
            fields(fx, "travel impact closeup" if "move" in scene else "closeup countdown", key)
            if "countdown" in fx:
                integer(fx["countdown"], 1, min(4, scene["frames"]//FPS), key)
            ensure(art.get("highlight", "yellow") in ("amber", "yellow", "cyan"), f"{key} — цвет")
            if "focus" in art:
                ensure(art["focus"] in chess.SQUARE_NAMES, f"{key} — поле")
            land = 0
            if "move" in scene:
                land = scene["at"] + integer(fx.get("travel"), 1, 24, key)
                ensure(land < scene["frames"], f"{key} — ход выходит за границу сцены")
                scene["land"] = land
                ensure(fx.get("impact", "none") in ("ring", "burst", "none"), f"{key} — эффект")
            if "closeup" in fx:
                ensure("focus" in art, f"{key} — closeup требует focus")
                integer(fx["closeup"], land, scene["frames"]-1, key)
        scene.update(visual=art, motion=fx)
    ensure(isinstance(audio, list) and 1 <= len(audio) <= 128, "Нужно 1–128 звуков")
    cues = []
    for cue in audio:
        fields(cue, "scene sound anchor offset db", "audio")
        key = cue.get("scene")
        ensure(isinstance(key, str) and key in timeline and cue.get("sound") in SOUNDS, "Неверная звуковая метка")
        scene = timeline[key]
        anchor = cue.get("anchor", "start")
        ensure(anchor == "start" or (anchor == "land" and "land" in scene), f"{key} — anchor")
        at = (0 if anchor == "start" else scene["land"]) + integer(cue.get("offset", 0), -900, 900, key)
        integer(at, 0, scene["frames"]-1, key)
        integer(cue.get("db"), -36, 0, key)
        cues.append(dict(cue, frame=scene["start"]+at))
    return dict(brief=brief, fps=FPS, frames=sum(s["frames"] for s in timeline.values()),
                scenes=list(timeline.values()), cues=cues)


def load(folder):
    return compile_plan(*(read(folder / f"{name}.json") for name in FILES))
