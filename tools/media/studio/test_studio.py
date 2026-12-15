import tempfile
import tomllib
import unittest
from pathlib import Path

from plan import FILES, compile_plan, read
from run import dump, sha, verify
from sound import PATCHES
from plan import SOUNDS

HERE = Path(__file__).resolve().parent
EXAMPLE = HERE.parent / "examples/smothered-mate"


class Studio(unittest.TestCase):
    def setUp(self):
        self.parts = [read(EXAMPLE / f"{name}.json") for name in FILES]
        self.brief, self.story, self.art, self.motion, self.sound = self.parts

    def plan(self):
        return compile_plan(*self.parts)

    def test_example(self):
        result = self.plan()
        self.assertEqual(result["frames"], 304)
        self.assertEqual([s["san"] for s in result["scenes"] if "san" in s], ["Qg8+", "Rxg8", "Nf7#"])
        self.assertEqual(set(SOUNDS), set(PATCHES))

    def test_land_follows_animation(self):
        self.assertEqual(self.plan()["cues"][2]["frame"], 85)
        self.motion["offer"]["travel"] += 4
        self.assertEqual(self.plan()["cues"][2]["frame"], 89)

    def test_invalid_stories(self):
        for key, value in (("ending", "open"), ("fen", "8/8/8/8/8/8/8/8 w - - 0 1")):
            with self.subTest(key=key), self.assertRaises(ValueError):
                compile_plan(self.brief, dict(self.story, **{key: value}), *self.parts[2:])
        self.story["scenes"][1]["move"] = "d5e7"
        with self.assertRaisesRegex(ValueError, "нелегальный"):
            self.plan()

    def test_invalid_layers(self):
        for obj, key, value in [
            (self.art, "unknown", {}), (self.art, "trap", {}),
            (self.motion["trap"], "closeup", 1), (self.motion["trap"], "travel", False),
            (self.sound[0], "anchor", "land"), (self.sound[1], "offset", -1),
            (self.sound[2], "sound", "unknown"), (self.story["scenes"][1], "id", "bet"),
            (self.story["scenes"][0], "lines", ["x"*16]), (self.brief, "version", True)
        ]:
            previous = obj.copy()
            obj[key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.plan()
            obj.clear()
            obj.update(previous)

    def test_duplicate_keys(self):
        with tempfile.TemporaryDirectory() as folder:
            p = Path(folder)/"dup.json"
            p.write_text('{"a":1,"a":2}')
            with self.assertRaisesRegex(ValueError, "Дубликат"):
                read(p)

    def test_agent_specs(self):
        root = HERE.parents[2]
        skill = (root/".agents/skills/video-production/SKILL.md").read_text()
        for role in ("writer", "art", "motion", "sound", "editor", "critic"):
            name = f"video_{role}"
            spec = tomllib.loads((root/f".codex/agents/{name}.toml").read_text())
            self.assertEqual(spec["name"], name)
            self.assertTrue(spec["description"] and spec["developer_instructions"])
            self.assertIn(name, skill)

    def test_review_bound_to_artifacts(self):
        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder)
            dump(out/"timeline.json", self.plan())
            (out/"video.mp4").write_bytes(b"fixture")
            digest = sha(out/"video.mp4")
            report = dict(sha256=digest, timeline=sha(out/"timeline.json"), technicalPass=True, mode="master")
            review = dict(sha256=digest, decision="pass", blockers=[], story="1", visual="2",
                          motion="3", sound="4", audioCheck="metrics-only")
            dump(out/"report.json", report)
            for patch in [dict(sha256="old"), dict(blockers=["bad"]), dict(decision="revise"), dict(sound="")]:
                dump(out/"review.json", review | patch)
                with self.assertRaises(ValueError):
                    verify(EXAMPLE, out)
            dump(out/"review.json", review)
            verify(EXAMPLE, out)
            dump(out/"report.json", report | dict(mode="preview"))
            with self.assertRaises(ValueError):
                verify(EXAMPLE, out)
            dump(out/"report.json", report)
            (out/"video.mp4").write_bytes(b"edited")
            with self.assertRaisesRegex(ValueError, "Видео изменилось"):
                verify(EXAMPLE, out)
            dump(out/"timeline.json", {})
            with self.assertRaisesRegex(ValueError, "Сценарий изменился"):
                verify(EXAMPLE, out)

    def test_art_is_not_decimated(self):
        from unittest.mock import patch
        from PIL import Image
        import picture
        # Каждый пиксель тестового спрайта должен дать блок 2×2 без потерь.
        raw = Image.new("RGBA", (34, 40))
        raw.putdata([(x*7,y*6,0,255) for y in range(40) for x in range(34)])
        picture.sprite.cache_clear()
        with patch.object(picture.art, "bigpiece", return_value=raw):
            p = picture.sprite("Q")
            self.assertEqual(p.size, (68, 80))
            for y in range(p.height):
                for x in range(p.width):
                    self.assertEqual(p.getpixel((x,y)), raw.getpixel((x//2,y//2)))
        picture.sprite.cache_clear()

    def test_countdown_fits_static_board(self):
        self.story["scenes"].append(dict(id="hold", frames=90))
        self.art["hold"] = {}
        self.motion["hold"] = dict(countdown=3)
        self.plan()
        self.motion["hold"]["countdown"] = 4
        with self.assertRaises(ValueError):
            self.plan()

    def test_sound_bank(self):
        import wave
        import numpy as np
        from sound import RATE, mix
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)/"cue.wav"
            for sound in sorted(SOUNDS):
                with self.subTest(sound=sound):
                    mix(dict(frames=69, cues=[dict(sound=sound, frame=3, db=-4)]), path)
                    with wave.open(str(path)) as f:
                        self.assertEqual((f.getframerate(), f.getnchannels(), f.getnframes()), (RATE,2,69*1600))
                        samples = np.frombuffer(f.readframes(f.getnframes()), dtype="<i2").reshape(-1,2)
                    self.assertFalse(samples[:4800].any())
                    self.assertGreater(np.abs(samples[4800:]).max(), 500)
                    self.assertLess(np.abs(samples).max(), 32767)
