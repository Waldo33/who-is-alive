"""Оригинальные эффекты. Тон и шум синтезируются на сетке 48 кГц."""
import math
import random
import struct
import wave
from array import array

from plan import FPS

RATE = 48000
# Старт в мс, длительность в мс, от/до Гц, уровень, шумовая составляющая.
PATCHES = {
    "talk": [(0, 90, 540, 650, .34, 0), (93, 140, 740, 670, .25, 0)],
    "answer": [(0, 100, 670, 610, .32, 0), (100, 170, 490, 380, .28, 0)],
    "click": [(0, 91, 840, 420, .47, .12), (1, 120, 310, 170, .42, .03)],
    "capture": [(0, 130, 570, 210, .53, .16), (39, 141, 380, 149, .36, .05)],
    "sweep": [(0, 380, 160, 780, .14, .16)],
    "pulse": [(0, 240, 290, 190, .34, .01), (400, 220, 290, 230, .32, .01)],
    "reveal": [(0, 340, 660, 660, .27, 0), (75, 430, 830, 830, .22, 0),
               (150, 580, 990, 990, .18, 0), (0, 290, 330, 165, .27, .02)],
}


def mix(plan, path):
    samples = array("f", [0]) * (plan["frames"] * RATE // FPS)
    rng = random.Random(37)
    for cue in plan["cues"]:
        gain = 10 ** (cue["db"]/20)
        for delay, ms, start, end, volume, noise in PATCHES[cue["sound"]]:
            first = cue["frame"] * RATE // FPS + delay*48
            count = ms*48
            phase = 0
            for n in range(min(count, len(samples)-first)):
                f = n / count
                phase += math.tau * (start+(end-start)*f) / RATE
                wavelet = math.sin(phase)+.21*math.sin(phase*2)+.09*math.sin(phase*3)
                env = math.sin(math.pi*f)**2 if cue["sound"] == "sweep" else min(1, n/100)*(1-f)**3
                samples[first+n] += gain*env*(volume*wavelet + noise*rng.uniform(-1, 1))
    with wave.open(str(path), "wb") as track:
        track.setparams((1, 2, RATE, 0, "NONE", ""))
        for i in range(0, len(samples), 8192):
            chunk = samples[i:i+8192]
            values = [round(30000*math.tanh(s)*min(1, (len(samples)-i-j)/480)) for j, s in enumerate(chunk)]
            track.writeframesraw(struct.pack(f"<{len(values)}h", *values))
