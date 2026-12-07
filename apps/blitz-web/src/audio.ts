/**
 * Звук «Блиц-клуба» — только синтез на Web Audio (композитора нет). Один AudioContext на приложение,
 * разблокировка по touchend/click (iOS), после возврата из фона — resume. Цепочка: эффекты и музыка →
 * компрессор → выход; музыка приглушается под важным звуком.
 * Музыка — шаговый секвенсор: в меню — клубный лаунж (джазовые септаккорды, мягкий бас),
 * в партии — напряжённый пульс, к концу раунда быстрее.
 */
export type Sfx = 'tap' | 'move' | 'capture' | 'wrong' | 'freeze' | 'roundWin' | 'roundLose' | 'bolt' | 'tick' | 'special' | 'matchWin' | 'matchLose' | 'reply' | 'sticker' | 'mate' | 'deal' | 'rival' | 'heart' | 'whoosh' | 'join' | 'fog';

const KEY = 'blitz:sound';
const MUSIC_KEY = 'blitz:music';

function stored(k: string): string | null {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
function save(k: string, on: boolean): void {
  try {
    localStorage.setItem(k, on ? 'on' : 'off');
  } catch {
    /* приватный режим */
  }
}

const NOTE = (n: number) => 440 * 2 ** ((n - 69) / 12);

export type Song = 'menu' | 'match' | null;

/** Аккорды меню: Cmaj7 – Am7 – Dm7 – G7 (MIDI). */
const MENU_CHORDS = [
  [48, 55, 59, 64],
  [45, 52, 55, 60],
  [50, 57, 60, 65],
  [43, 53, 59, 62],
];
/** Мелодия меню (по шестнадцатым, -1 — пауза), 4 такта по 16 шагов. */
const MENU_MELODY = [
  76, -1, -1, 79, -1, 76, -1, 74, -1, -1, 72, -1, -1, -1, -1, -1, 72, -1, -1, 76, -1, 72, -1, 69, -1, -1, 67, -1, -1, -1, -1, -1, 74, -1, -1, 77, -1, 74, -1, 72,
  -1, -1, 69, -1, 72, -1, -1, -1, 71, -1, 74, -1, 77, -1, 76, -1, 74, -1, 71, -1, 67, -1, -1, -1,
];
/** Партия: Am – F – Dm – E, бас на восьмых, «часы» на шестнадцатых. */
const MATCH_ROOTS = [45, 41, 38, 40];

export class Audio {
  private ctx: BaseAudioContext | null = null;
  /** Запись без живого вывода (ролики, `record`): звуки — по времени, а не «сейчас». */
  private offline = false;
  private out: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private duck: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private song: Song = null;
  private step = 0;
  private nextAt = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  /** 0..1 — напряжение раунда (темп и громкость «часов»). */
  tension = 0;
  enabled = stored(KEY) !== 'off';
  musicOn = (stored(MUSIC_KEY) ?? stored(KEY)) !== 'off';

  constructor() {
    const unlock = () => this.unlock();
    addEventListener('touchend', unlock, { passive: true });
    addEventListener('click', unlock);
    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      if (this.offline) return;
      const ctx = this.ctx as AudioContext;
      if (document.hidden) void ctx.suspend().catch(() => undefined);
      else void ctx.resume().catch(() => undefined);
    });
  }

  private unlock(): void {
    if (this.offline) return;
    if (!this.ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      this.wire(ctx);
      // iOS: пустой звук в жесте открывает вывод
      const b = ctx.createBufferSource();
      b.buffer = ctx.createBuffer(1, 1, 22050);
      b.connect(ctx.destination);
      b.start();
    }
    if (this.ctx && this.ctx.state !== 'running') void (this.ctx as AudioContext).resume().catch(() => undefined);
    if (this.song && !this.timer) this.startLoop();
  }

  /** Цепочка: эффекты и музыка → компрессор → выход. */
  private wire(ctx: BaseAudioContext): void {
    this.ctx = ctx;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    comp.connect(ctx.destination);
    this.out = ctx.createGain();
    this.out.gain.value = 0.9;
    this.out.connect(comp);
    this.duck = ctx.createGain();
    this.duck.connect(comp);
    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = this.musicOn ? 0.55 : 0;
    this.musicBus.connect(this.duck);
    const len = ctx.sampleRate;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    let s = 1;
    for (let i = 0; i < len; i++) d[i] = ((s = (s * 16807) % 2147483647) / 2147483647) * 2 - 1;
  }

  /**
   * Запись звука в OfflineAudioContext (ролик дня — src/short.ts): тот же синтез и та же цепочка, звуки —
   * `play(s, at)` по секундам ролика, музыка — `score`. Живой вывод этим экземпляром больше не пользуется.
   */
  record(ctx: OfflineAudioContext): void {
    this.offline = true;
    this.enabled = true;
    this.musicOn = true;
    this.wire(ctx);
  }

  /** Музыка в записи: песня `song` с `from` до `to` (с), напряжение — по времени. */
  score(song: Exclude<Song, null>, from: number, to: number, tension: (t: number) => number = () => 0): void {
    if (!this.offline || !this.ctx) return;
    this.song = song;
    let step = 0;
    for (let t = from; t < to; ) {
      this.tension = tension(t);
      const bpm = song === 'menu' ? 92 : 116 + Math.round(this.tension * 40);
      const dur = 60 / bpm / 4;
      (song === 'menu' ? this.menuStep : this.matchStep).call(this, step, t, dur);
      step++;
      t += song === 'menu' && step % 2 === 1 ? dur * 1.2 : song === 'menu' ? dur * 0.8 : dur;
    }
    this.song = null;
  }

  setSound(on: boolean): void {
    this.enabled = on;
    save(KEY, on);
  }

  setMusic(on: boolean): void {
    this.musicOn = on;
    save(MUSIC_KEY, on);
    if (this.musicBus && this.ctx) this.musicBus.gain.setTargetAtTime(on ? 0.55 : 0, this.ctx.currentTime, 0.1);
  }

  /** Сменить музыку (null — тишина). */
  music(song: Song): void {
    if (song === this.song) return;
    this.song = song;
    this.step = 0;
    if (this.ctx) this.nextAt = this.ctx.currentTime + 0.05;
    if (song && this.ctx && !this.timer) this.startLoop();
  }

  private startLoop(): void {
    if (!this.ctx) return;
    this.nextAt = this.ctx.currentTime + 0.05;
    this.timer = setInterval(() => this.schedule(), 50);
  }

  private schedule(): void {
    const ctx = this.ctx;
    if (!ctx || !this.song) return;
    while (this.nextAt < ctx.currentTime + 0.15) {
      const bpm = this.song === 'menu' ? 92 : 116 + Math.round(this.tension * 40);
      const dur = 60 / bpm / 4;
      if (this.musicOn) (this.song === 'menu' ? this.menuStep : this.matchStep).call(this, this.step, this.nextAt, dur);
      this.step++;
      this.nextAt += this.song === 'menu' && this.step % 2 === 1 ? dur * 1.2 : this.song === 'menu' ? dur * 0.8 : dur;
    }
  }

  private menuStep(i: number, t: number, d: number): void {
    const bar = Math.floor(i / 16) % 4;
    const s = i % 16;
    const ch = MENU_CHORDS[bar];
    if (s === 0 || s === 10) for (const n of ch.slice(1)) this.tone(NOTE(n), t, d * 5, 'triangle', 0.035, this.musicBus!);
    if (s % 4 === 0) this.tone(NOTE(ch[0] - 12 + (s === 8 ? 7 : 0)), t, d * 3, 'sine', 0.16, this.musicBus!);
    const m = MENU_MELODY[(i % 64) % MENU_MELODY.length];
    if (m > 0) this.tone(NOTE(m), t, d * 2.5, 'square', 0.018, this.musicBus!);
    // щётка по тарелке
    if (s % 4 === 2) this.hiss(t, 0.05, 0.02, 7000, this.musicBus!);
  }

  private matchStep(i: number, t: number, d: number): void {
    const bar = Math.floor(i / 16) % 4;
    const s = i % 16;
    const root = MATCH_ROOTS[bar];
    if (s % 2 === 0) this.tone(NOTE(root - 12 + (s % 8 === 6 ? 12 : 0)), t, d * 1.6, 'square', 0.05, this.musicBus!);
    if (s % 4 === 0) this.kick(t);
    // «часы»: тик-так, к концу раунда громче
    this.hiss(t, 0.02, 0.01 + this.tension * 0.03, s % 2 ? 9000 : 5000, this.musicBus!);
    if (s === 0 || s === 8) for (const k of [0, 3, 7]) this.tone(NOTE(root + 12 + k + (bar === 3 && k === 3 ? 1 : 0)), t, d * 6, 'triangle', 0.025, this.musicBus!);
  }

  private tone(f: number, t: number, dur: number, type: OscillatorType, vol: number, dest: AudioNode, slide = 0): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, f * slide), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private hiss(t: number, dur: number, vol: number, freq: number, dest: AudioNode): void {
    const ctx = this.ctx!;
    const s = ctx.createBufferSource();
    s.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(dest);
    s.start(t, Math.random() * 0.5, dur + 0.02);
  }

  private kick(t: number): void {
    this.tone(120, t, 0.12, 'sine', 0.2, this.musicBus!, 0.35);
  }

  /** Важный звук — музыка на полсекунды тише. */
  private duckFor(sec: number, t = this.ctx?.currentTime ?? 0): void {
    if (!this.ctx || !this.duck) return;
    this.duck.gain.cancelScheduledValues(t);
    this.duck.gain.setTargetAtTime(0.35, t, 0.02);
    this.duck.gain.setTargetAtTime(1, t + sec, 0.2);
  }

  /** Щелчок счётчика: шаг step — тон выше (набегающий рейтинг, прогресс). */
  blip(step: number, vol = 0.05): void {
    if (!this.enabled || !this.ctx || !this.out || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + 0.005;
    this.tone(NOTE(72 + Math.min(24, step)), t, 0.05, 'square', vol, this.out);
  }

  /** Галочка задания: звон с октавой. */
  ding(k = 0): void {
    if (!this.enabled || !this.ctx || !this.out || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + 0.005;
    [84 + k * 2, 91 + k * 2, 96 + k * 2].forEach((n, i) => this.tone(NOTE(n), t + i * 0.05, 0.2, 'sine', 0.08, this.out!));
  }

  /** Звук; `at` — время контекста (запись ролика), без него — сейчас. */
  play(s: Sfx, at?: number): void {
    if (!this.enabled || !this.ctx || !this.out || (!this.offline && this.ctx.state !== 'running')) return;
    const t = at ?? this.ctx.currentTime + 0.005;
    const o = this.out;
    switch (s) {
      case 'tap':
        this.tone(880, t, 0.04, 'square', 0.05, o);
        break;
      case 'move':
        // стук фигуры о доску: короткий щелчок + глухое дерево
        this.hiss(t, 0.03, 0.25, 2500, o);
        this.tone(220, t, 0.07, 'triangle', 0.25, o, 0.6);
        break;
      case 'reply':
        this.hiss(t, 0.03, 0.15, 3000, o);
        this.tone(180, t, 0.07, 'triangle', 0.18, o, 0.6);
        break;
      case 'capture':
        this.hiss(t, 0.05, 0.35, 1800, o);
        this.tone(160, t, 0.1, 'triangle', 0.3, o, 0.5);
        break;
      case 'wrong':
        this.duckFor(0.4, t);
        this.tone(140, t, 0.25, 'sawtooth', 0.12, o, 0.7);
        this.tone(147, t, 0.25, 'square', 0.08, o, 0.7);
        break;
      case 'freeze':
        for (let k = 0; k < 4; k++) this.tone(1800 + k * 300, t + k * 0.04, 0.12, 'sine', 0.05, o);
        break;
      case 'roundWin':
        // решено: удар баса, взлёт арпеджио, звон-россыпь сверху — коротко и сладко
        this.duckFor(0.9, t);
        this.tone(NOTE(48), t, 0.18, 'triangle', 0.3, o, 0.5);
        [72, 76, 79, 84, 88].forEach((n, k) => this.tone(NOTE(n), t + k * 0.055, 0.22, 'square', 0.065, o));
        [96, 100, 103, 108].forEach((n, k) => this.tone(NOTE(n), t + 0.3 + k * 0.045, 0.18, 'sine', 0.05, o));
        break;
      case 'roundLose':
        [67, 63].forEach((n, k) => this.tone(NOTE(n), t + k * 0.12, 0.2, 'triangle', 0.12, o));
        break;
      case 'bolt':
        // «Молния»: разряд + победное арпеджио на кварту выше
        this.duckFor(1, t);
        this.hiss(t, 0.25, 0.3, 4000, o);
        this.tone(2400, t, 0.2, 'sawtooth', 0.05, o, 0.2);
        this.tone(NOTE(53), t + 0.05, 0.2, 'triangle', 0.3, o, 0.5);
        [77, 81, 84, 89, 93].forEach((n, k) => this.tone(NOTE(n), t + 0.08 + k * 0.05, 0.22, 'square', 0.065, o));
        [101, 105, 108, 113].forEach((n, k) => this.tone(NOTE(n), t + 0.36 + k * 0.04, 0.16, 'sine', 0.05, o));
        break;
      case 'tick':
        this.tone(1200, t, 0.03, 'square', 0.05, o);
        break;
      case 'special':
        this.duckFor(0.8, t);
        [60, 67, 72, 79].forEach((n, k) => this.tone(NOTE(n), t + k * 0.05, 0.4, 'triangle', 0.09, o));
        this.hiss(t, 0.4, 0.08, 6000, o);
        break;
      case 'matchWin':
        this.duckFor(1.6, t);
        [[72, 76, 79], [74, 77, 81], [76, 79, 84]].forEach((c, k) => c.forEach((n) => this.tone(NOTE(n), t + k * 0.18, 0.5, 'square', 0.05, o)));
        break;
      case 'matchLose':
        this.duckFor(1, t);
        [[64, 67, 71], [62, 65, 69], [60, 64, 67]].forEach((c, k) => c.forEach((n) => this.tone(NOTE(n), t + k * 0.22, 0.45, 'triangle', 0.07, o)));
        break;
      case 'sticker':
        [84, 88, 91, 96].forEach((n, k) => this.tone(NOTE(n), t + k * 0.06, 0.15, 'sine', 0.08, o));
        break;
      case 'mate':
        // мат: глухой удар по столу и падение короля — до салюта
        this.duckFor(0.6, t);
        this.tone(NOTE(36), t, 0.35, 'sine', 0.45, o, 0.3);
        this.tone(NOTE(43), t, 0.2, 'triangle', 0.25, o, 0.4);
        this.hiss(t, 0.08, 0.4, 1200, o);
        this.hiss(t + 0.24, 0.06, 0.3, 2200, o);
        this.tone(200, t + 0.24, 0.08, 'triangle', 0.25, o, 0.6);
        break;
      case 'deal':
        // фигура падает на доску при появлении задачи — тихий деревянный стук
        this.hiss(t, 0.015, 0.1, 3200, o);
        this.tone(260, t, 0.04, 'triangle', 0.1, o, 0.7);
        break;
      case 'rival':
        // соперник взял раунд: короткое «у-у» вниз
        [76, 72, 67].forEach((n, k) => this.tone(NOTE(n), t + k * 0.06, 0.1, 'square', 0.05, o));
        break;
      case 'heart':
        // последние секунды: сердце — два глухих удара
        this.tone(NOTE(33), t, 0.12, 'sine', 0.4, o, 0.4);
        this.tone(NOTE(31), t + 0.16, 0.12, 'sine', 0.3, o, 0.4);
        break;
      case 'whoosh':
        this.hiss(t, 0.18, 0.12, 2500, o);
        break;
      case 'join':
        // друг сел за стол: стук фигуры + звоночек
        this.tone(230, t, 0.06, 'triangle', 0.25, o, 0.6);
        this.hiss(t, 0.03, 0.2, 2600, o);
        [79, 84].forEach((n, k) => this.tone(NOTE(n), t + 0.08 + k * 0.07, 0.15, 'sine', 0.07, o));
        break;
      case 'fog':
        this.hiss(t, 0.7, 0.12, 900, o);
        this.tone(NOTE(55), t, 0.7, 'sine', 0.05, o, 0.9);
        break;
    }
  }
}

let shared: Audio | null = null;
export const audio = () => (shared ??= new Audio());
