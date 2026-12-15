"""Рендерим в логическом разрешении 360×640. Шрифт и портреты общие с ремастером."""
import importlib.util
import math
from functools import lru_cache
from pathlib import Path

import chess
from PIL import Image, ImageDraw

spec = importlib.util.spec_from_file_location("blitz_art", Path(__file__).resolve().parents[1] / "remaster-blitz.py")
art = importlib.util.module_from_spec(spec)
spec.loader.exec_module(art)
NEAREST = Image.Resampling.NEAREST


@lru_cache(maxsize=12)
def sprite(symbol):
    raw = art.bigpiece(symbol.lower(), "w" if symbol.isupper() else "b")
    return raw.resize((25, 30), NEAREST)


def xy(square):
    return chess.square_file(square)*32, (7-chess.square_rank(square))*32


def piece_at(im, symbol, x, y):
    p = sprite(symbol)
    im.paste(p, (round(x)+3, round(y)+1), p)


def grid(board, moving, highlights, color):
    image = Image.new("RGB", (256, 256))
    draw = ImageDraw.Draw(image)
    for square in chess.SQUARES:
        x, y = xy(square)
        tile = "tan" if (x+y)//32 % 2 == 0 else "brick"
        if square in highlights:
            tile = color
        if board.is_check() and square == board.king(board.turn):
            tile = "red"
        art.box(draw, x, y, 32, 32, tile)
        if tile in ("tan", "brick"):
            for i in range(3):
                sx = (square*7 + i*11) % 23
                art.box(draw, x+sx, y+5+i*10, 4+i, 1, "peach" if tile == "tan" else "fawn")
        p = board.piece_at(square)
        if p and square != moving:
            piece_at(image, p.symbol(), x, y)
    return image


def impact(board, square, age, effect):
    if age < 0 or age >= 10 or effect == "none":
        return
    x, y = xy(square)
    draw = ImageDraw.Draw(board)
    for i in range(8):
        angle = math.pi*i/4
        radius = 15 + age*(2 if effect == "burst" else 1)
        px, py = round(x+16+radius*math.cos(angle)), round(y+16+radius*math.sin(angle))
        art.diamond(draw, px, py, 1 if age > 5 else 2, "white" if i % 2 else "yellow")
        if effect == "burst" and age < 7:
            art.sparkle(draw, px, py, 3, "yellow")


def board_frames(scene):
    base = art.bg()
    art.frame(ImageDraw.Draw(base), 21, 182, 270, 270)
    labelled = base.copy()
    for i in range(8):
        art.pixel_text(labelled, "abcdefgh"[i], 44+i*32, 457, 1, "sand")
        art.pixel_text(labelled, str(8-i), 14, 201+i*32, 1, "sand")
    before, after = chess.Board(scene["before"]), chess.Board(scene["after"])
    move = chess.Move.from_uci(scene["move"]) if "move" in scene else None
    fx, look = scene["motion"], scene["visual"]
    highlight = look.get("highlight", "yellow")
    original = grid(before, None, [], highlight)
    if move:
        src, dst = move.from_square, move.to_square
        moving = grid(before, src, [src], highlight)
        landed = grid(after, None, [src, dst], highlight)
        x, y = xy(src)
        u, v = xy(dst)
        symbol = before.piece_at(src).symbol()
    for t in range(scene["frames"]):
        board = original
        if move and t >= scene["land"]:
            board = landed.copy()
            impact(board, dst, t-scene["land"], fx.get("impact", "none"))
        elif move and t >= scene["at"]:
            board = moving.copy()
            f = (t-scene["at"])/fx["travel"]
            f = f*f*(3-2*f)
            piece_at(board, symbol, x+(u-x)*f, y+(v-y)*f)
        if "closeup" in fx and t >= fx["closeup"]:
            cx, cy = xy(chess.parse_square(look["focus"]))
            left, top = [max(0, min(128, value-48)) for value in (cx, cy)]
            board = board.crop((left, top, left+128, top+128)).resize((256, 256), NEAREST)
            image = base.copy()
        else:
            image = labelled.copy()
        image.paste(board, (28, 189))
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
        still = raw.resize((360, 640), NEAREST)
    offsets = (12, 7, 3, 0, -2, -1) if scene["motion"].get("entry") == "pop" else ()
    for i in range(scene["frames"]):
        if i < len(offsets):
            image = art.bg()
            image.paste(still.crop((0, 180, 360, 440)), (0, 180+offsets[i]))
            yield image
        else:
            yield still
