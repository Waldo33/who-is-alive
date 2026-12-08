/**
 * Звук «Блиц-клуба» — только синтез на Web Audio (композитора нет). Один AudioContext на приложение,
 * разблокировка по touchend/click (iOS), после возврата из фона — resume. Цепочка: эффекты и музыка →
 * компрессор → выход; музыка приглушается под важным звуком.
 * Музыка — шаговый секвенсор: в меню — клубный лаунж (джазовые септаккорды, мягкий бас),
 * в партии — напряжённый пульс, к концу раунда быстрее. Тема доски (boards.ts) чуть меняет музыку:
 * аккорды, тональность, темп, свинг, тембры и свою «приправу» (фишки казино, бубенцы, сверчки, сонар…).
 */
import { boardTheme } from './boards';
import type { MusicStyle } from './boards';

export type Sfx = 'tap' | 'move' | 'capture' | 'wrong' | 'freeze' | 'roundWin' | 'roundLose' | 'bolt' | 'tick' | 'special' | 'matchWin' | 'matchLose' | 'reply' | 'sticker' | 'mate' | 'deal' | 'rival' | 'heart' | 'whoosh' | 'join' | 'fog' | 'check' | 'shatter' | 'chip';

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

/** Мелодия меню (по шестнадцатым, -1 — пауза), 4 такта по 16 шагов. */
const MENU_MELODY = [
  76, -1, -1, 79, -1, 76, -1, 74, -1, -1, 72, -1, -1, -1, -1, -1, 72, -1, -1, 76, -1, 72, -1, 69, -1, -1, 67, -1, -1, -1, -1, -1, 74, -1, -1, 77, -1, 74, -1, 72,
  -1, -1, 69, -1, 72, -1, -1, -1, 71, -1, 74, -1, 77, -1, 76, -1, 74, -1, 71, -1, 67, -1, -1, -1,
];

/** Громкость мелодии по тембру: пила и квадрат ярче синуса — их тише. */
const LEAD_VOL: Record<OscillatorType, number> = { square: 0.018, sawtooth: 0.014, triangle: 0.04, sine: 0.045, custom: 0.02 };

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
    // монтаж видео партии на сервере (Node): ни окна, ни страницы — только запись (record)
    if (typeof document === 'undefined') return;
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

  /**
   * Музыка в записи: песня `song` с `from` до `to` (с), напряжение — по времени. Можно частями (окно за окном:
   * node-web-audio-api обходит все запланированные ноты на каждом шаге — всё сразу растёт квадратично):
   * `step` — с какого шага продолжать, ответ — откуда продолжать следующее окно.
   */
  score(song: Exclude<Song, null>, from: number, to: number, tension: (t: number) => number = () => 0, step = 0): { t: number; step: number } {
    if (!this.offline || !this.ctx) return { t: to, step };
    this.song = song;
    const st = boardTheme().music;
    const menu = song === 'menu';
    let t = from;
    while (t < to) {
      this.tension = tension(t);
      const bpm = menu ? st.bpm : st.matchBpm + Math.round(this.tension * 40);
      const dur = 60 / bpm / 4;
      if (menu) this.menuStep(st, step, t, dur);
      else this.matchStep(st, step, t, dur);
      this.spice(st, menu, step, t, dur);
      step++;
      t += menu ? dur * (step % 2 === 1 ? st.swing : 2 - st.swing) : dur;
    }
    this.song = null;
    return { t, step };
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
      const st = boardTheme().music;
      const menu = this.song === 'menu';
      const bpm = menu ? st.bpm : st.matchBpm + Math.round(this.tension * 40);
      const dur = 60 / bpm / 4;
      if (this.musicOn) {
        if (menu) this.menuStep(st, this.step, this.nextAt, dur);
        else this.matchStep(st, this.step, this.nextAt, dur);
        this.spice(st, menu, this.step, this.nextAt, dur);
      }
      this.step++;
      // свинг: нечётная шестнадцатая длиннее, чётная короче (в сумме — ровно)
      this.nextAt += menu ? dur * (this.step % 2 === 1 ? st.swing : 2 - st.swing) : dur;
    }
  }

  private menuStep(st: MusicStyle, i: number, t: number, d: number): void {
    const bar = Math.floor(i / 16) % 4;
    const s = i % 16;
    const ch = st.chords[bar];
    const bus = this.musicBus!;
    if (s === 0 || s === 10) for (const n of ch.slice(1)) this.tone(NOTE(n), t, d * 5, st.pad, st.pad === 'triangle' || st.pad === 'sine' ? 0.035 : 0.014, bus);
    if (s % 4 === 0) this.tone(NOTE(ch[0] - 12 + (s === 8 ? 7 : 0)), t, d * 3, 'sine', 0.16, bus);
    const m = MENU_MELODY[(i % 64) % MENU_MELODY.length];
    // мелодия одна на все темы — сдвигом тональности и тембром она звучит по-своему
    if (m > 0) this.tone(NOTE(m + st.shift), t, d * 2.5, st.lead, LEAD_VOL[st.lead], bus);
  }

  private matchStep(st: MusicStyle, i: number, t: number, d: number): void {
    const bar = Math.floor(i / 16) % 4;
    const s = i % 16;
    const root = st.roots[bar];
    const bus = this.musicBus!;
    if (s % 2 === 0) this.tone(NOTE(root - 12 + (s % 8 === 6 ? 12 : 0)), t, d * 1.6, st.bass, st.bass === 'sine' ? 0.12 : st.bass === 'triangle' ? 0.09 : 0.05, bus);
    if (s % 4 === 0) this.kick(t);
    // «часы»: тик-так, к концу раунда громче
    this.hiss(t, 0.02, 0.01 + this.tension * 0.03, s % 2 ? 9000 : 5000, bus);
    if (s === 0 || s === 8)
      for (const k of [0, st.minor[bar] ? 3 : 4, 7]) this.tone(NOTE(root + 12 + k + (bar === 3 && k === 3 ? 1 : 0)), t, d * 6, 'triangle', 0.025, bus);
  }

  /** «Приправа» темы — свой инструмент поверх аккордов (в партии — реже и тише). */
  private spice(st: MusicStyle, menu: boolean, i: number, t: number, d: number): void {
    const s = i % 16;
    const bus = this.musicBus!;
    const q = menu ? 1 : 0.6;
    switch (st.spice) {
      case 'brush':
        // щётка по тарелке (в партии её заменяют «часы»)
        if (menu && s % 4 === 2) this.hiss(t, 0.05, 0.02, 7000, bus);
        break;
      case 'chips':
        // фишки: щелчок на слабую долю и звон монеты раз в такт
        if (s % 4 === 2) this.hiss(t, 0.02, 0.03 * q, 6000, bus);
        if (menu && s === 14) [96, 100].forEach((n, k) => this.tone(NOTE(n), t + k * 0.04, 0.12, 'sine', 0.02, bus));
        break;
      case 'surf':
        // прибой: мягкая волна шума раз в два такта
        if (s === 0 && Math.floor(i / 16) % 2 === 0) this.hiss(t, d * 14, 0.025 * q, 700, bus, 'lowpass');
        if (menu && s % 4 === 2) this.hiss(t, 0.03, 0.015, 8000, bus);
        break;
      case 'gate':
        // ночной «пульс»: синт на восьмых по верхней ноте аккорда
        if (menu && s % 2 === 0) this.tone(NOTE(st.chords[Math.floor(i / 16) % 4][3]), t, d * 0.8, 'sawtooth', 0.008, bus);
        if (s % 4 === 2) this.hiss(t, 0.03, 0.02 * q, 9000, bus);
        break;
      case 'bells':
        // бубенцы на восьмых, звоночек на первую долю
        if (s % 2 === 0) this.hiss(t, 0.04, (s % 4 === 0 ? 0.03 : 0.018) * q, 9000, bus);
        if (menu && s === 0) this.tone(NOTE(st.chords[Math.floor(i / 16) % 4][3] + 24), t, 0.3, 'sine', 0.02, bus);
        break;
      case 'crickets':
        // сверчки: быстрые высокие трели
        if (s === 5 || s === 13) for (let k = 0; k < 3; k++) this.tone(4200 + k * 60, t + k * 0.035, 0.025, 'sine', 0.008 * q, bus);
        break;
      case 'wind':
        // ветер: длинный низкий шум, и колокольчик раз в такт
        if (s === 0 && Math.floor(i / 16) % 2 === 0) this.hiss(t, d * 24, 0.02 * q, 500, bus, 'lowpass');
        if (menu && s === 6) this.tone(NOTE(st.chords[Math.floor(i / 16) % 4][2] + 24), t, 0.5, 'sine', 0.015, bus);
        break;
      case 'sonar':
        // сонар: пинг раз в два такта, медленно затухает
        if (s === 0 && Math.floor(i / 16) % 2 === 1) this.tone(NOTE(91), t, 0.9, 'sine', 0.02 * q, bus, 0.98);
        break;
      case 'sizzle':
        // шкворчание: россыпь коротких щелчков шума
        if (s % 2 === 1) this.hiss(t, 0.015, 0.012 * q, 5000, bus);
        if (menu && s % 4 === 2) this.hiss(t, 0.05, 0.02, 7000, bus);
        break;
    }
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

  private hiss(t: number, dur: number, vol: number, freq: number, dest: AudioNode, type: BiquadFilterType = 'highpass'): void {
    const ctx = this.ctx!;
    const s = ctx.createBufferSource();
    s.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(dest);
    // длинный шум (прибой, ветер) — по кругу: буфер всего секунда
    if (dur > 0.4) {
      s.loop = true;
      s.start(t, Math.random() * 0.5);
      s.stop(t + dur + 0.02);
    } else s.start(t, Math.random() * 0.5, dur + 0.02);
  }

  private kick(t: number): void {
    this.tone(120, t, 0.12, 'sine', 0.2, this.musicBus!, 0.35);
  }

  /** Важный звук — музыка на полсекунды тише. */
  private duckFor(sec: number, t = this.ctx?.currentTime ?? 0): void {
    if (!this.ctx || !this.duck) return;
    const g = this.duck.gain;
    g.cancelScheduledValues(t);
    if (this.offline) {
      // запись (видео партии на сервере): node-web-audio-api на setTargetAtTime после отмены разгоняет усиление
      // до бесконечности — там только линейные отрезки
      g.setValueAtTime(1, t);
      g.linearRampToValueAtTime(0.35, t + 0.05);
      g.setValueAtTime(0.35, t + sec);
      g.linearRampToValueAtTime(1, t + sec + 0.5);
      return;
    }
    g.setTargetAtTime(0.35, t, 0.02);
    g.setTargetAtTime(1, t + sec, 0.2);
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
        // лёд намерзает: шорох и звенящий подъём
        this.hiss(t, 0.35, 0.08, 5000, o);
        for (let k = 0; k < 5; k++) this.tone(1600 + k * 320, t + k * 0.06, 0.14, 'sine', 0.05, o);
        break;
      case 'chip':
        // удар по льду: короткий щелчок и звон
        this.hiss(t, 0.05, 0.18, 3000, o);
        this.tone(2400 + Math.random() * 600, t, 0.07, 'triangle', 0.06, o, 0.3);
        break;
      case 'shatter':
        // лёд разлетается: хруст и россыпь звонких осколков вниз
        this.duckFor(0.4);
        this.hiss(t, 0.22, 0.35, 2500, o);
        this.tone(220, t, 0.12, 'triangle', 0.18, o, 0.5);
        [3400, 2900, 3100, 2500, 2700, 2200].forEach((f, k) => this.tone(f, t + 0.03 + k * 0.035, 0.09, 'sine', 0.05, o));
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
      case 'check':
        // шах: короткий тревожный «дзынь-дзынь»
        [88, 88].forEach((n, k) => this.tone(NOTE(n), t + k * 0.09, 0.07, 'square', 0.06, o));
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
