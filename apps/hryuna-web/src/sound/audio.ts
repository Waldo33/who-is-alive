import { SongPlayer } from './player';
import type { Flavor, Song } from './player';
import { P1, P2, Synth, makeNoise } from './synth';
import type { HSfx } from './synth';

/**
 * Звук «Хрюны»: один AudioContext, разблокировка по касанию, песня и эффекты. Устроено как
 * apps/web/src/game/audio.ts (та же цепочка: выравниватель, срез баса, приглушение музыки под важным
 * звуком; та же починка звука iOS после фона), но без всего, что нужно только Массовке.
 */
const KEY = 'hry:sound';
const MUSIC_KEY = 'hry:music';
/** Музыка относительно эффектов: ×3 (+9,5 дБ), как в Массовке — иначе на динамике её не слышно. */
const MUSIC_GAIN = 3;

function stored(key = KEY): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function save(key: string, on: boolean): void {
  try {
    localStorage.setItem(key, on ? 'on' : 'off');
  } catch {
    /* приватный режим */
  }
}

let shared: HryAudio | null = null;
export function getAudio(): HryAudio {
  shared ??= new HryAudio();
  return shared;
}

export class HryAudio {
  private ctx: AudioContext | null = null;
  private sfx: GainNode | null = null;
  private duck: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private player: SongPlayer | null = null;
  private synth: Synth | null = null;
  private style: { flavor: Flavor; song: Song } | null = null;
  private wantMusic = false;
  private intensity = 0;
  private lastAt = new Map<HSfx, number>();
  private p1At: number[] = [];
  private away = false;
  private broken = false;
  private probe: number | null = null;
  /** Звуки (эффекты). */
  enabled = stored() !== 'off';
  /** Музыка: своя настройка, по умолчанию — как звуки. */
  musicOn = (stored(MUSIC_KEY) ?? stored()) !== 'off';

  constructor() {
    const away = () => {
      this.away = true;
      if (this.ctx && this.ctx.state === 'running') void this.ctx.suspend().catch(() => undefined);
    };
    const back = () => {
      this.away = true; // подтвердит только касание
      if (this.ctx && this.any) void this.ctx.resume().catch(() => undefined);
    };
    document.addEventListener('visibilitychange', () => (document.hidden ? away() : back()));
    window.addEventListener('pagehide', away);
    window.addEventListener('pageshow', (e) => {
      if ((e as PageTransitionEvent).persisted) back();
    });
    window.addEventListener('focus', () => {
      if (this.away) back();
    });
    // iOS пускает звук только из «настоящего» жеста: touchend или click, не touchstart
    const onGesture = () => this.unlock();
    for (const ev of ['touchend', 'click', 'pointerup', 'keydown']) document.addEventListener(ev, onGesture, { capture: true, passive: true });
  }

  get state(): string {
    return this.ctx?.state ?? 'none';
  }

  get musicPlaying(): boolean {
    return !!this.player?.running;
  }

  /** Своя песня; music(true) её запускает. */
  setSong(style: { flavor: Flavor; song: Song }): void {
    if (this.style === style && this.player) return;
    this.style = style;
    // меню ↔ матч: прежняя песня обрывается, новая играет, если музыка нужна (music(true))
    this.player?.stop();
    this.player = this.ctx && this.musicBus && this.noise ? new SongPlayer(this.ctx, this.musicBus, this.noise, style) : null;
    this.apply();
  }

  music(on: boolean): void {
    this.wantMusic = on;
    this.apply();
  }

  setIntensity(level: number): void {
    this.intensity = level;
    this.player?.setIntensity(level);
  }

  /** Хоть что-то звучит. */
  get any(): boolean {
    return this.enabled || this.musicOn;
  }

  /** Кнопка звука в игре: всё вкл/выкл. */
  toggle(): boolean {
    const on = !this.any;
    this.setSfxEnabled(on);
    this.setMusicEnabled(on);
    return on;
  }

  /** Звуки — лист настроек меню. */
  setSfxEnabled(on: boolean): void {
    this.enabled = on;
    save(KEY, on);
    if (this.sfx) this.sfx.gain.value = on ? 1 : 0;
    if (on) this.unlock();
  }

  /** Музыка — лист настроек меню. */
  setMusicEnabled(on: boolean): void {
    this.musicOn = on;
    save(MUSIC_KEY, on);
    if (on) this.unlock();
    this.apply();
  }

  /** Правила смеси: одинаковый звук не чаще раза в 120 мс; важных одновременно не больше двух. */
  play(name: HSfx): void {
    const ctx = this.ctx;
    if (!ctx || !this.enabled) return;
    const now = ctx.currentTime;
    if (now - (this.lastAt.get(name) ?? -1) < 0.12) return;
    this.lastAt.set(name, now);
    let delay = 0;
    if (P1.has(name)) {
      this.p1At = this.p1At.filter((t) => t > now - 0.15);
      if (this.p1At.length >= 2) delay = 0.08;
      this.p1At.push(now + delay);
      this.duckMusic(0.355, 0.6);
    } else if (P2.has(name)) this.duckMusic(0.63, 0.4);
    this.synth?.playAt(delay, name);
  }

  unlock(): void {
    const ctx = this.ctx;
    if (!ctx) return this.build();
    if (!this.any) return;
    if (ctx.state === 'closed' || this.broken) return this.rebuild();
    if (ctx.state === 'running' && !this.away) return;
    if (ctx.state !== 'running') void ctx.resume().catch(() => undefined);
    this.kick(ctx);
    this.check(ctx);
  }

  private apply(): void {
    const p = this.player;
    if (!p) return;
    if (this.wantMusic && this.musicOn) {
      if (!p.running) {
        p.start();
        p.setIntensity(this.intensity);
      }
    } else p.stop();
  }

  private duckMusic(level: number, sec: number): void {
    const ctx = this.ctx;
    const g = this.duck?.gain;
    if (!ctx || !g) return;
    const t = ctx.currentTime;
    if (g.value < level) return;
    g.cancelScheduledValues(t);
    g.setValueAtTime(level, t);
    g.setValueAtTime(level, t + sec * 0.4);
    g.linearRampToValueAtTime(1, t + sec);
  }

  /** Пустой звук прямо в жесте: на iOS это «включает» вывод. */
  private kick(ctx: AudioContext): void {
    try {
      const blip = ctx.createBufferSource();
      blip.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
      blip.connect(ctx.destination);
      blip.start();
    } catch {
      /* разберётся проверка */
    }
  }

  /** Через 300 мс: звук идёт — хорошо; нет — следующее касание пересоздаст контекст. */
  private check(ctx: AudioContext): void {
    if (this.probe !== null) return;
    const t0 = ctx.currentTime;
    this.probe = window.setTimeout(() => {
      this.probe = null;
      if (ctx !== this.ctx || document.hidden) return;
      if (ctx.state === 'running' && ctx.currentTime > t0) this.away = false;
      else this.broken = true;
    }, 300);
  }

  private rebuild(): void {
    const old = this.ctx;
    this.player?.stop();
    this.ctx = null;
    this.player = null;
    this.synth = null;
    this.broken = false;
    this.lastAt.clear();
    this.p1At = [];
    if (old && old.state !== 'closed') void old.close().catch(() => undefined);
    this.build();
  }

  private build(): void {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    let ctx: AudioContext;
    try {
      ctx = new AC();
    } catch {
      return;
    }
    this.ctx = ctx;
    // выравниватель: на динамике телефона ничего не хрипит, когда всё звучит разом
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    comp.connect(ctx.destination);
    // ниже ~90 Гц телефон не играет, а выравниватель из-за этого баса зажимал бы всё остальное
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 90;
    hp.Q.value = 0.7;
    hp.connect(comp);
    const master = ctx.createGain();
    master.gain.value = 0.5;
    master.connect(hp);
    this.sfx = ctx.createGain();
    this.sfx.gain.value = this.enabled ? 1 : 0;
    this.sfx.connect(master);
    this.duck = ctx.createGain();
    this.duck.connect(master);
    const noise = makeNoise(ctx);
    const musicBus = ctx.createGain();
    musicBus.gain.value = MUSIC_GAIN;
    musicBus.connect(this.duck);
    this.musicBus = musicBus;
    this.noise = noise;
    if (this.style) this.player = new SongPlayer(ctx, musicBus, noise, this.style);
    this.synth = new Synth(ctx, this.sfx, noise);
    if (ctx.state !== 'running') void ctx.resume().catch(() => undefined);
    this.kick(ctx);
    this.apply();
    this.check(ctx);
  }
}
