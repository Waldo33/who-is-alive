"""Подготовить, проверить и собрать проект. Зафиксировать проверку именно этой версии."""
import argparse
import hashlib
import json
import subprocess
import tempfile
from pathlib import Path

from plan import FPS, compile_story, ensure, load, read

HERE = Path(__file__).resolve().parent


def dump(path, obj):
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=2, allow_nan=False)+"\n", encoding="utf-8")


def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def inspect(movie, plan, width):
    raw = subprocess.check_output([
        "ffprobe", "-v", "error", "-count_frames", "-show_entries",
        "stream=codec_type,codec_name,width,height,avg_frame_rate,nb_read_frames,sample_rate,channels,duration",
        "-of", "json", str(movie)])
    streams = json.loads(raw)["streams"]
    ensure([s["codec_type"] for s in streams] == ["video", "audio"], "Ожидаются видео и звук")
    video, audio = streams
    ensure((video["width"], video["height"], video["avg_frame_rate"], video["codec_name"]) ==
           (width, width*16//9, "30/1", "h264"), f"Неверный формат видео {video}")
    ensure(int(video["nb_read_frames"]) == plan["frames"], "Потеряны кадры")
    ensure(audio["codec_name"] == "aac" and audio["sample_rate"] == "48000" and audio["channels"] == 2
           and abs(float(audio["duration"])-plan["frames"]/FPS) < 1/FPS, "Проверь звук")
    subprocess.run(["ffmpeg", "-v", "error", "-xerror", "-i", str(movie), "-f", "null", "-"], check=True)
    return streams


def contact(movie, plan, out):
    from PIL import Image, ImageDraw
    # Берём кадры из декодированного файла, включая момент приземления и крупный план.
    indices = set()
    for scene in plan["scenes"]:
        start = scene["start"]
        indices.update([start, start+scene["frames"]//2, start+scene["frames"]-1])
        if "land" in scene:
            indices.add(start+scene["land"])
        if "closeup" in scene["motion"]:
            indices.add(start+scene["motion"]["closeup"])
    indices = sorted(indices)
    select = "+".join(f"eq(n\\,{n})" for n in indices)
    data = subprocess.check_output(["ffmpeg", "-v", "error", "-i", str(movie), "-vf",
                                    f"select={select},scale=180:320:flags=area", "-vsync", "0",
                                    "-pix_fmt", "rgb24", "-f", "rawvideo", "-"])
    size = 180*320*3
    ensure(len(data) == size*len(indices), "Не все контрольные кадры декодированы")
    sheet = Image.new("RGB", (180*5, 320*((len(indices)+4)//5)))
    for i, index in enumerate(indices):
        im = Image.frombytes("RGB", (180, 320), data[size*i:size*(i+1)])
        d = ImageDraw.Draw(im, "RGBA")
        d.rectangle((10, 33, 148, 250), outline=(255, 110, 110, 130))
        d.text((4, 3), f"#{index}  {index/FPS:.2f}s", fill="white")
        sheet.paste(im, (180*(i%5), 320*(i//5)))
    sheet.save(out)
    return indices


def render(plan, folder, font, preview):
    import picture
    from sound import mix
    mode = "preview" if preview else "master"
    width = 360 if preview else 1080
    folder.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=folder) as temp:
        tmp = Path(temp)
        picture.art.load_assets(font, tmp)
        mix(plan, tmp/"audio.wav")
        src, movie = tmp/"mix.mov", tmp/"video.mp4"
        args = ["ffmpeg", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", "1080x1920",
                "-framerate", str(FPS), "-i", "pipe:0", "-i", str(tmp/"audio.wav"),
                "-vf", "scale=360:640:flags=area" if preview else "null", "-c:v", "libx264", "-threads", "4",
                "-crf", "13", "-preset", "veryfast", "-tune", "animation", "-pix_fmt", "yuv420p", "-c:a", "pcm_s16le", str(src)]
        with subprocess.Popen(args, stdin=subprocess.PIPE) as encoder:
            with encoder.stdin:
                for scene in plan["scenes"]:
                    for image in picture.frames(scene, tmp):
                        encoder.stdin.write(image.tobytes())
            ensure(encoder.wait() == 0, "Ошибка кодирования видео")
        levels = json.loads(subprocess.check_output(["node", str(HERE/"master.mjs"), str(src), str(movie)]))
        streams = inspect(movie, plan, width)
        checks = contact(movie, plan, tmp/"sheet.png")
        dump(tmp/"timeline.json", plan)
        ok = levels and levels["i"] is not None and levels["tp"] is not None and abs(levels["i"]+14) <= 1 and levels["tp"] <= -1
        report = dict(mode=mode, sha256=sha(movie), timeline=sha(tmp/"timeline.json"), levels=levels,
                      technicalPass=bool(ok), streams=streams, checkedFrames=checks)
        dump(tmp/"report.json", report)
        # Каждая сборка получает новый каталог. Старые замечания не переносятся.
        result = Path(tempfile.mkdtemp(dir=folder, prefix=mode+"-"))
        for name in ("video.mp4", "sheet.png", "timeline.json", "report.json"):
            (tmp/name).replace(result/name)
        print(result.resolve(), flush=True)
        ensure(ok, f"Нужна правка громкости {levels}")
        return result


def verify(project, result):
    report = read(result/"report.json")
    ensure(report["mode"] == "master" and report["technicalPass"], "Нужен проверенный мастер")
    ensure(load(project) == read(result/"timeline.json") and sha(result/"timeline.json") == report["timeline"],
           "Сценарий изменился после рендера")
    ensure(sha(result/"video.mp4") == report["sha256"], "Видео изменилось после рендера")
    review = read(result/"review.json")
    ensure(review.get("sha256") == report["sha256"] and review.get("decision") == "pass",
           "Критик не принял эту версию")
    for item in ("story", "visual", "motion", "sound"):
        ensure(isinstance(review.get(item), str) and review[item].strip(), f"Нет замечаний по {item}")
    ensure(review.get("blockers") == [] and review.get("audioCheck") in ("listened", "metrics-only"),
           "Остались замечания или не указан способ проверки звука")
    print(result/"video.mp4", review["audioCheck"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["init", "story", "check", "preview", "render", "verify"])
    parser.add_argument("project", type=Path)
    parser.add_argument("--out", type=Path, help="Каталог сборок, для verify — конкретный мастер")
    parser.add_argument("--font", type=Path, help="Локальный TTF Press Start 2P с кириллицей")
    parser.add_argument("--theme")
    args = parser.parse_args()
    folder = args.project.resolve()
    if args.command == "init":
        ensure(args.theme and args.theme.strip(), "Укажи --theme")
        folder.mkdir(parents=True, exist_ok=False)
        dump(folder/"brief.json", dict(version=1, style="blitz-club", theme=args.theme,
                                      audience="Зрители шахматных Shorts", goal="Заинтересовать развязкой"))
        print(folder)
    elif args.command == "story":
        timeline = compile_story(read(folder/"brief.json"), read(folder/"story.json"))
        print(json.dumps(timeline, ensure_ascii=False, indent=2))
    elif args.command == "check":
        print(json.dumps(load(folder), ensure_ascii=False, indent=2))
    elif args.command == "verify":
        ensure(args.out, "Укажи --out с каталогом конкретного мастера")
        verify(folder, args.out)
    else:
        render(load(folder), args.out or folder/"out", args.font, args.command == "preview")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, OSError, subprocess.CalledProcessError) as error:
        raise SystemExit(f"Studio: {error}") from error
