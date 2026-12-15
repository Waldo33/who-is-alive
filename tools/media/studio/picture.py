"""Мастер 1080×1920. Фигуры BIG_ART всегда увеличиваются целое число раз."""
import importlib.util
import math
import random
from functools import lru_cache
from pathlib import Path

import chess
from PIL import Image, ImageDraw

spec = importlib.util.spec_from_file_location("blitz_art", Path(__file__).resolve().parents[1] / "remaster-blitz.py")
art = importlib.util.module_from_spec(spec)
spec.loader.exec_module(art)
NEAREST = Image.Resampling.NEAREST
SIZE = (1080, 1920)
CELL, LEFT, TOP = 100, 65, 550
BOARD = CELL*8


@lru_cache(maxsize=12)
def sprite(symbol):
    raw = art.bigpiece(symbol.lower(), "w" if symbol.isupper() else "b")
    return raw.resize((raw.width*2, raw.height*2), NEAREST)


def xy(square):
    return chess.square_file(square)*CELL, (7-chess.square_rank(square))*CELL


def piece_at(im, symbol, x, y):
    p = sprite(symbol)
    im.paste(p, (round(x)+16, round(y)+10), p)


def grid(board, moving=None, highlights=(), color="yellow"):
    image = Image.new("RGB", (BOARD, BOARD))
    draw = ImageDraw.Draw(image)
    rng = random.Random(1234567)
    checked = board.king(board.turn) if board.is_check() else None
    for square in chess.SQUARES:
        x, y = xy(square)
        light = (x+y)//CELL % 2 == 0
        tile = "tan" if light else "brick"
        art.box(draw, x, y, CELL, CELL, tile)
        for _ in range(7):
            sx, sy = rng.randrange(3, 73), rng.randrange(2, 47)*2
            art.box(draw, x+sx, y+sy, 2*rng.randint(4, 12), 2, "peach" if light else "fawn")
        edge, shade = ("peach", "fawn") if light else ("clay", "umber")
        art.box(draw, x, y, 2, CELL, edge)
        art.box(draw, x, y, CELL, 2, edge)
        art.box(draw, x+2, y+CELL-2, CELL-2, 2, shade)
        art.box(draw, x+CELL-2, y+2, 2, CELL-2, shade)
        if square == checked or square in highlights:
            art.box(draw, x, y, CELL, CELL, "red" if square == checked else color)
        p = board.piece_at(square)
        if p and square != moving:
            piece_at(image, p.symbol(), x, y)
    return image


def glint(d, x, y, r, color):
    x, y, r = int(x), int(y), int(r)
    if r < 2:
        return
    art.diamond(d, x, y, r//2+2, color)
    art.sparkle(d, x, y, r, color)
    art.diamond(d, x, y, max(1, r//4), "white")


def spray(d, x, y, age, power, color):
    # Искры уходят от места контакта. Центр и силуэт остаются открытыми.
    if not 0 <= age < 15:
        return
    for i in range(16 if power else 9):
        angle = i*2.4 + .25
        radius = 52 + (age+1)*(6+(i*7)%6)*(1.3 if power else .8)
        px, py = x+math.cos(angle)*radius, y+math.sin(angle)*radius+.38*age**2
        r = (15-age)*(1 if i%3 == 0 else .55)
        glint(d, px, py, r, color if i%2 else "yellow")


def target(d, x, y, t):
    for dx in (-1, 1):
        for dy in (-1, 1):
            v = 44+min(5, t)
            a, b = x+50+dx*v, y+50+dy*v
            d.line([(a-19*dx, b), (a, b), (a, b-19*dy)], fill=art.PAL["cyan"], width=6)


def board_frames(scene):
    base = art.bg()
    art.frame(ImageDraw.Draw(base), 15, 176, 280, 281)
    labelled = base.copy()
    for i in range(8):
        art.pixel_text(labelled, "abcdefgh"[i], round((LEFT+50+i*CELL)/3), 461, 1, "sand")
        art.pixel_text(labelled, str(8-i), 8, round((TOP+38+i*CELL)/3), 1, "sand")
    base, labelled = (im.resize(SIZE, NEAREST) for im in (base, labelled))
    before, after = chess.Board(scene["before"]), chess.Board(scene["after"])
    move = chess.Move.from_uci(scene["move"]) if "move" in scene else None
    fx, look = scene["motion"], scene["visual"]
    highlight = look.get("highlight", "yellow")
    original = grid(before)
    if move:
        src, dst = move.from_square, move.to_square
        moving = grid(before, src, [src], highlight)
        landed = grid(after, None, [src, dst], highlight)
        x, y = xy(src)
        u, v = xy(dst)
        symbol = before.piece_at(src).symbol()
        impact = fx.get("impact", "none")
    for t in range(scene["frames"]):
        board = original
        age = t-scene.get("land", 0)
        if move and age >= 0:
            board = landed
        elif move and t >= scene["at"]:
            board = moving.copy()
            d = ImageDraw.Draw(board)
            def position(time):
                f = max(0, time/fx["travel"])
                f = f*f*(3-2*f)
                return x+(u-x)*f, y+(v-y)*f
            if impact != "none":
                target(d, u, v, -age)
                for k in range(1, 8):
                    if t-scene["at"] > k*.48:
                        a, b = position(t-scene["at"]-k*.48)
                        art.diamond(d, round(a)+50, round(b)+50, 11-k, "white" if k<4 else "yellow")
            piece_at(board, symbol, *position(t-scene["at"]))
        zoom = t-fx.get("closeup", scene["frames"])
        dx = dy = 0
        if zoom >= 0:
            cx, cy = xy(chess.parse_square(look["focus"]))
            left, top = [max(0, min(BOARD//2, value-CELL)) for value in (cx, cy)]
            board = board.crop((left, top, left+BOARD//2, top+BOARD//2)).resize((BOARD, BOARD), NEAREST)
            image = base.copy()
        else:
            image = labelled.copy()
            if move and impact == "burst" and 0 <= age < 5:
                dx, dy = [(0, 7), (-5, -4), (4, 2), (-2, -1), (1, 0)][age]
                shifted = base.copy()
                shifted.paste(image.crop((25, 490, 917, 1450)), (25+dx, 490+dy))
                image = shifted
        image.paste(board, (LEFT+dx, TOP+dy))
        d = ImageDraw.Draw(image)
        if zoom >= 0:
            if zoom < 9:
                for i in range(12):
                    angle = i*math.pi/6+.19
                    a, b = math.cos(angle), math.sin(angle)
                    r = (409+zoom*9)/max(abs(a), abs(b))
                    X, Y = LEFT+400, TOP+400
                    d.line([(X+r*a, Y+r*b), (X+(r+110-10*zoom)*a, Y+(r+110-10*zoom)*b)],
                           fill=art.PAL["yellow" if i%2 else "amber"], width=10-zoom)
        elif move and impact != "none" and age >= 0:
            spray(d, LEFT+u+50+dx, TOP+v+50+dy, age, impact == "burst", "cyan" if impact=="burst" else "white")
        if "countdown" in fx:
            total = fx["countdown"]*30
            elapsed = t-(scene["frames"]-total)
            if elapsed >= 0:
                for i in range(fx["countdown"]):
                    bx = 465-fx["countdown"]*90+180*i
                    art.box(d, bx, 1454, 162, 20, "dusk")
                    art.box(d, bx, 1454, min(162, max(0, round((total-elapsed-i*30)*5.4))), 20,
                            "cyan" if elapsed < total-30 else "yellow")
        yield image


def frames(scene, tmp):
    if "lines" not in scene:
        yield from board_frames(scene)
        return
    look, lines = scene["visual"], scene["lines"]
    colors = ["white", "yellow"] if len(lines) == 2 else ["white"]
    path = tmp/"card.png"
    art.title(path, look.get("speaker", ""), look["side"], look["piece"], lines, colors)
    with Image.open(path) as raw:
        still = raw.convert("RGB")
    entry = scene["motion"].get("entry", "cut")
    if entry == "cut":
        for _ in range(scene["frames"]):
            yield still
        return
    background = art.bg().resize(SIZE, NEAREST)
    panel = still.crop((42, 627, 891, 1218))
    offsets = [(0, 42), (0, 15), (0, -9), (0, -12), (0, -6), (0, 3)] if entry == "pop" else [
        (14, 0), (-12, 0), (8, 0), (-6, 0), (3, 0), (-2, 0)]
    for i in range(scene["frames"]):
        dx, dy = offsets[i] if i < len(offsets) else (0, 0)
        image = background.copy()
        image.paste(panel, (42+dx, 627+dy))
        d = ImageDraw.Draw(image)
        if entry == "pop":
            spray(d, 465, 736+dy, i-1, True, "cyan" if look["side"] == "b" else "amber")
            # Не перекрываем имя и текст частицами.
            image.paste(panel.crop((20, 200, 829, 565)), (62+dx, 827+dy))
            for j in range(2):
                k = i-5-j*5
                if 0 <= k < 15:
                    glint(d, 78+j*775, 775+j*389, 21*math.sin(math.pi*k/15), "white")
        yield image
