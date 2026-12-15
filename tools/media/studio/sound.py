"""Авторский стереосинтез 48 кГц. Все длительности внутри синтезатора в секундах."""
import math
import wave

import numpy as np

from plan import FPS

RATE = 48000
PATCHES = {"talk", "answer", "sweep", "click", "capture", "pulse", "reveal",
           "boom", "scratch", "bonk", "fail", "tick", "coin", "groove", "rise"}


def note(n):
    return 440*2**((n-69)/12)


class Voice:
    def __init__(self, track, start, gain, rng):
        self.track, self.start, self.gain, self.rng = track, start, gain, rng

    def put(self, delay, sig, volume, pan):
        start = self.start + round(delay*RATE)
        length = min(len(sig), len(self.track)-start)
        if length <= 0:
            return
        level = self.gain*volume
        self.track[start:start+length, 0] += sig[:length]*level*math.sqrt(1-pan)
        self.track[start:start+length, 1] += sig[:length]*level*math.sqrt(1+pan)

    def tone(self, delay, dur, hz, vol, end=None, shape="sine", pan=0, decay=4, attack=.002, vibrato=0):
        t = np.arange(round(dur*RATE))/RATE
        freq = hz if end is None else end+(hz-end)*np.exp(-t*5/dur)
        freq = freq*(1+vibrato*np.sin(math.tau*6*t))
        phase = np.cumsum(freq)*(math.tau/RATE)
        sig = np.sin(phase)
        if shape == "chip":
            # Импульс с ограниченным спектром для динамика телефона.
            for k in (3, 5, 7, 9):
                sig += np.sin(k*phase)/k
        elif shape == "brass":
            for k in range(2, 8):
                sig += np.sin(k*phase)*np.exp(-t*k/dur)*1.6/k
        elif shape == "bell":
            sig += .38*np.sin(phase*2.013)*np.exp(-9*t/dur)
            sig += .17*np.sin(phase*4.08)*np.exp(-18*t/dur)
        elif shape == "bass":
            sig = np.tanh(1.3*(sig+.5*np.sin(2*phase)+.27*np.sin(3*phase)))
        env = np.minimum(1, t/attack)*np.exp(-decay*t/dur)*np.minimum(1, (dur-t)/.012)
        self.put(delay, sig*env, vol, pan)

    def noise(self, delay, dur, vol, width=3, pan=0, swell=False):
        t = np.arange(round(dur*RATE))/RATE
        raw = self.rng.standard_normal(len(t))
        filtered = np.convolve(raw, np.ones(width)/math.sqrt(width), "same")
        filtered -= np.convolve(raw, np.ones(width*6)/(6*math.sqrt(width)), "same")
        env = np.sin(np.pi*t/dur)**2 if swell else np.exp(-6*t/dur)*np.minimum(1, t/.0008)
        self.put(delay, filtered*env, vol, pan)

    def play(self, name):
        tone, noise = self.tone, self.noise
        if name in ("talk", "answer"):
            # Медальон выскакивает, персонажи говорят в разных регистрах.
            tone(0, .13, 420, .19, 110, "bass")
            motif = [67, 71, 74] if name == "talk" else [76, 72, 67]
            for i, n in enumerate(motif):
                tone(.028+i*.062, .12 if i<2 else .22, note(n), .125, shape="chip", pan=(i-1)*.19)
            tone(.31, .48, note(motif[-1]+12), .032, shape="bell", pan=.32)
        elif name in ("click", "capture"):
            # Дерево, обертон и короткий отскок второй фигуры.
            hard = name == "capture"
            noise(0, .052, .20, 4)
            for hz, amp in [(224,.35),(545,.19),(985,.1),(1670,.06)]:
                tone(0, .116, hz*(.8 if hard else 1), amp, hz*(.55 if hard else .76), attack=.0005)
            if hard:
                noise(.045, .14, .11, 12, .23)
                tone(.045, .2, 330, .18, 123, "bass", .18)
                tone(.115, .085, 640, .08, 460, pan=.32)
        elif name in ("sweep", "rise"):
            rising = name == "rise"
            length = .78 if rising else .38
            for i in range(5):
                noise(length*i*.11, length*.52, .042, 15-i*3, -.55+i*.24, True)
            t = np.arange(round(length*RATE))/RATE
            phase = np.cumsum(120*2**(t/length*(3.1 if rising else 2.2)))*math.tau/RATE
            self.put(0, np.sin(phase)*np.sin(np.pi*t/length)**2, .11, 0)
        elif name == "boom":
            # Низ с дублированием выше 100 Гц и короткими отражениями по сторонам.
            tone(0, .86, 165, .4, 48, "bass", decay=5)
            tone(.003, .42, 325, .17, 91, "bass")
            noise(0, .3, .11, 18)
            for i in range(6):
                noise(.052+i*.068, .48, .036/(i+1), 32, .64*(-1)**i)
        elif name == "scratch":
            for start, dur, a, b in [(0,.145,1420,274),(.129,.092,410,1060),(.215,.195,1130,143)]:
                t = np.arange(round(dur*RATE))/RATE
                ph = np.cumsum(np.linspace(a,b,len(t)))*math.tau/RATE
                x = np.tanh(2.6*np.sin(ph+.82*np.sin(1.53*ph)))
                self.put(start, x*np.sin(np.pi*t/dur)**.7, .115, 0)
                noise(start, dur, .065, 5, swell=True)
        elif name == "bonk":
            noise(0, .034, .16)
            tone(0, .265, 1060, .3, 260, "bell", decay=3)
            tone(0, .19, 310, .26, 100, "bass")
        elif name == "fail":
            for i, n in enumerate((58, 56, 55, 51)):
                tone(i*.215, .21 if i<3 else .77, note(n+1), .16, note(n if i<3 else n-2),
                     "brass", decay=.9 if i<3 else 2, attack=.016, vibrato=.022)
        elif name == "tick":
            noise(0,.034,.1,3)
            tone(0,.091,1260,.19,830,"bell")
            tone(.008,.1,530,.11,350)
        elif name == "pulse":
            for i in range(2):
                tone(i*.185,.28,150,.31-i*.1,65,"bass")
                noise(i*.185,.115,.038,27)
        elif name in ("reveal", "coin"):
            notes = (72, 76, 79, 84, 88) if name=="reveal" else (83, 88)
            for i,n in enumerate(notes):
                tone(i*.063,.34,note(n),.105,shape="chip",pan=.17*(-1)**i)
                tone(i*.063+.025,.53,note(n+12),.048,shape="bell",pan=-.32*(-1)**i)
                tone(i*.063+.184,.3,note(n),.031,shape="bell",pan=.48*(-1)**i)
        elif name == "groove":
            # Двухсекундный такт. Синкопа оставляет место для хода или реплики.
            for i,n in [(0,36),(3,43),(6,46),(10,43),(13,39)]:
                tone(i*.125,.22,note(n),.32,shape="bass",decay=2)
            for i in (0, 6, 8):
                tone(i*.125,.175,183,.33,52,"bass")
            for i in (4,12):
                noise(i*.125,.133,.105,4)
                tone(i*.125,.085,285,.12,174)
            for i in (2, 5, 7, 10, 14):
                noise(i*.125,.07,.051,1,(-1)**i*.4)
            for i,n in ((2,63),(7,67),(11,70),(14,62)):
                tone(i*.125,.183,note(n),.102,shape="chip",pan=.27*(-1)**i)
                tone(i*.125+.047,.19,note(n+12),.043,shape="bell",pan=-.4)


def mix(plan, path):
    n = plan["frames"]*RATE//FPS
    bed = np.zeros((n, 2))
    fx = np.zeros_like(bed)
    duck = np.ones(n)
    for cue in plan["cues"]:
        at = cue["frame"]*RATE//FPS
        kind = cue["sound"]
        rng = np.random.default_rng(37+cue["frame"])
        music = kind == "groove"
        Voice(bed if music else fx, at, 10**(cue["db"]/20), rng).play(kind)
        if not music:
            start, end = max(0, at-960), min(n, at+14400)
            envelope = np.interp(np.arange(start,end)-at, [-960,0,4100,14400], [1,.23,.23,1])
            duck[start:end] = np.minimum(duck[start:end], envelope)
    samples = np.tanh(fx+bed*duck[:,None])
    samples[-720:] *= np.linspace(1,0,720)[:,None]
    with wave.open(str(path), "wb") as track:
        track.setparams((2, 2, RATE, 0, "NONE", ""))
        track.writeframes((samples*30500).astype("<i2").tobytes())
