/**
 * Секвенсор песни «Хрюны»: шестнадцатые наперёд по часам AudioContext, инструменты — как в Массовке
 * (apps/web/src/game/music.ts: та же подача под динамик телефона, обертоны баса, «тук» бочки), но без
 * её тем, меню и обрывов. Своя копия, чтобы Хрюну можно было вынести из репозитория целиком.
 */

export interface Flavor {
  bpm: number;
  /** Эхо (звонкость). */
  echo: boolean;
}

/** Инструменты для песни. */
export interface SongApi {
  voice(type: OscillatorType | 'pulse', midi: number, when: number, dur: number, vol: number): void;
  kick(when: number, vol?: number, from?: number): void;
  /** Шум через полосовой фильтр: хэт, малый, солома. */
  hit(dur: number, vol: number, freq: number, when: number): void;
  rng(): number;
}

/** Шестнадцатая песни. */
export interface SongStep {
  s16: number;
  bar: number;
  t: number;
  dt: number;
  /** Напряжение 0–2. */
  intensity: number;
}

export interface Song {
  step(api: SongApi, st: SongStep): void;
}

const mtf = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
/** Ниже этой частоты нота получает обертон октавой выше (телефон не играет ниже ~350 Гц). */
const BASS_HZ = 200;

export class SongPlayer {
  private bus: GainNode | null = null;
  private echo: DelayNode | null = null;
  private timer: number | null = null;
  private next = 0;
  private s16 = 0;
  private bar = 0;
  private intensity = 0;
  private tempoMul = 1;
  private pulse: PeriodicWave;
  private rngState = 1;
  private readonly api: SongApi = {
    voice: (type, midi, when, dur, vol) => this.voice(type, midi, when, dur, vol),
    kick: (when, vol, from) => this.kick(when, vol, from),
    hit: (dur, vol, freq, when) => this.hit(dur, vol, freq, when),
    rng: () => this.rng(),
  };

  constructor(
    private ctx: BaseAudioContext,
    private out: AudioNode,
    private noiseBuf: AudioBuffer,
    private style: { flavor: Flavor; song: Song },
  ) {
    // импульс 25% — «носовой» тембр NES
    const N = 32;
    const real = new Float32Array(N);
    const imag = new Float32Array(N);
    for (let n = 1; n < N; n++) real[n] = (2 * Math.sin(n * Math.PI * 0.25)) / (n * Math.PI);
    this.pulse = ctx.createPeriodicWave(real, imag);
  }

  get running(): boolean {
    return this.timer !== null;
  }

  start(): void {
    this.stop();
    this.s16 = 0;
    this.bar = 0;
    this.openBus();
    const t = this.ctx.currentTime + 0.03;
    const bus = this.bus!;
    const full = bus.gain.value;
    bus.gain.setValueAtTime(0.0001, t);
    bus.gain.exponentialRampToValueAtTime(full, t + 0.12);
    this.next = t;
    const tick = () => {
      if (!this.bus) return;
      const now = this.ctx.currentTime;
      // вкладка спала — не догонять пропущенные ноты пачкой
      if (this.next < now - 0.2) this.next = now + 0.05;
      while (this.next < now + 0.12) this.step();
    };
    this.timer = window.setInterval(tick, 25);
    tick();
  }

  stop(): void {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
    this.bus?.disconnect();
    this.bus = null;
  }

  setIntensity(level: number): void {
    this.intensity = Math.max(0, Math.min(2, level));
  }

  private rng(): number {
    let s = this.rngState;
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    this.rngState = s >>> 0 || 1;
    return this.rngState / 4294967296;
  }

  private step(): void {
    // темп подтягивается к цели плавно
    this.tempoMul += (1 + this.intensity * 0.04 - this.tempoMul) * 0.05;
    const dt = 60 / (this.style.flavor.bpm * this.tempoMul) / 4;
    this.style.song.step(this.api, { s16: this.s16, bar: this.bar, t: this.next, dt, intensity: this.intensity });
    this.next += dt;
    this.s16 = (this.s16 + 1) % 16;
    if (this.s16 === 0) this.bar++;
  }

  private openBus(): void {
    this.bus = this.ctx.createGain();
    this.bus.gain.value = 0.32;
    // подача под динамик телефона: низ тише (его слышно обертонами), середина ярче
    const low = this.ctx.createBiquadFilter();
    low.type = 'lowshelf';
    low.frequency.value = 180;
    low.gain.value = -7;
    const mid = this.ctx.createBiquadFilter();
    mid.type = 'peaking';
    mid.frequency.value = 2200;
    mid.Q.value = 0.7;
    mid.gain.value = 4;
    this.bus.connect(low).connect(mid).connect(this.out);
    this.echo = null;
    if (this.style.flavor.echo) {
      const d = this.ctx.createDelay(1);
      d.delayTime.value = (60 / this.style.flavor.bpm) * 0.75;
      const fb = this.ctx.createGain();
      fb.gain.value = 0.28;
      const wet = this.ctx.createGain();
      wet.gain.value = 0.35;
      d.connect(fb).connect(d);
      d.connect(wet).connect(this.bus);
      this.echo = d;
    }
  }

  private voice(type: OscillatorType | 'pulse', midi: number, when: number, dur: number, vol: number): void {
    const bus = this.bus;
    if (!bus) return;
    const freq = mtf(midi);
    // низкие ноты чистым тоном телефон не играет: громкость басу дают обертоны
    let v = vol;
    if (freq < BASS_HZ) {
      if (type === 'triangle' || type === 'sine') {
        this.osc('square', freq * 2, when, dur, vol * (type === 'sine' ? 0.28 : 0.38), bus);
        v = vol * 0.75;
      } else v = vol * 0.8;
    }
    this.osc(type, freq, when, dur, v, bus, this.echo && type !== 'triangle' ? this.echo : null);
  }

  private osc(type: OscillatorType | 'pulse', freq: number, when: number, dur: number, vol: number, bus: AudioNode, echo: AudioNode | null = null): void {
    const o = this.ctx.createOscillator();
    if (type === 'pulse') o.setPeriodicWave(this.pulse);
    else o.type = type;
    o.frequency.setValueAtTime(freq, when);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(vol, when + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    o.connect(g).connect(bus);
    if (echo) g.connect(echo);
    o.start(when);
    o.stop(when + dur + 0.02);
  }

  /** Бочка: синус вниз — опора, и «тук» на 1–2 кГц — то, что от неё слышно на телефоне. */
  private kick(when: number, vol = 0.3, from = 150): void {
    const bus = this.bus;
    if (!bus) return;
    const o = this.ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(from, when);
    o.frequency.exponentialRampToValueAtTime(42, when + 0.12);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol * 0.8, when);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.16);
    o.connect(g).connect(bus);
    o.start(when);
    o.stop(when + 0.18);
    this.hit(0.018, vol * 0.9, 1600, when);
    this.osc('square', Math.min(from, 160) * 2, when, 0.04, vol * 0.25, bus);
  }

  private hit(dur: number, vol: number, freq: number, when: number): void {
    const bus = this.bus;
    if (!bus) return;
    const s = this.ctx.createBufferSource();
    s.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, when);
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    s.connect(f).connect(g).connect(bus);
    s.start(when, Math.random() * 0.5);
    s.stop(when + dur + 0.02);
  }
}
