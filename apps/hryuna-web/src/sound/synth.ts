/**
 * Звуки «Хрюны» синтезом. Телефон не играет ниже ~350 Гц: всё важное звучит обертонами 1–5 кГц.
 * Уровни подобраны замером «на динамике телефона» (методика Массовки, apps/web/scripts/sound-check.mjs):
 * тревога −32 дБ (P1), стройка и вой −37…−38 (P2), бой −50 (фон).
 */
export type HSfx = 'hShot' | 'hBoom' | 'hHit' | 'hOink' | 'hCrash' | 'hBuild' | 'hReady' | 'hAlarm' | 'hHowl' | 'hTrain' | 'click' | 'denied' | 'win' | 'lose';

/** P1 — обязан пробиться через музыку (глушит её на 9 дБ), P2 — событие (на 4 дБ). */
export const P1: ReadonlySet<HSfx> = new Set<HSfx>(['hAlarm', 'win', 'lose']);
export const P2: ReadonlySet<HSfx> = new Set<HSfx>(['hReady', 'hHowl', 'hCrash', 'hBuild']);
/** Частые звуки каждый раз чуть другие (±30 центов, ±1,5 дБ), чтобы не стать «пулемётом». */
const VARY: ReadonlySet<HSfx> = new Set<HSfx>(['hShot', 'hBoom', 'hHit', 'hOink', 'hBuild', 'hTrain', 'click']);

export function makeNoise(ctx: BaseAudioContext): AudioBuffer {
  const len = ctx.sampleRate;
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

export class Synth {
  private det = 1;
  private lvl = 1;
  private base = 0;

  constructor(
    private readonly ctx: BaseAudioContext,
    private readonly out: AudioNode,
    private readonly noiseBuf: AudioBuffer,
  ) {}

  playAt(delay: number, name: HSfx): void {
    this.base = delay;
    if (VARY.has(name)) {
      this.det = Math.pow(2, ((Math.random() * 2 - 1) * 30) / 1200);
      this.lvl = Math.pow(10, ((Math.random() * 2 - 1) * 1.5) / 20);
    }
    try {
      this.voice(name);
    } finally {
      this.base = 0;
      this.det = 1;
      this.lvl = 1;
    }
  }

  private voice(name: HSfx): void {
    switch (name) {
      case 'click':
        this.tone('square', 900, 700, 0.05, 0.12);
        break;
      case 'denied':
        this.tone('square', 200, 160, 0.12, 0.15);
        break;
      // праща: щелчок резинки и короткий свист жёлудя (фон боя, бой идёт постоянно)
      case 'hShot':
        this.noise(0.012, 0.45, 3400);
        this.tone('square', 1700, 1100, 0.05, 0.065);
        break;
      // желудомёт: деревянный «тук» рычага и глухой хлопок
      case 'hBoom':
        this.noise(0.02, 0.5, 2800);
        this.noise(0.16, 0.55, 900, 0.01);
        this.tone('square', 420, 140, 0.16, 0.1, 0.01);
        break;
      // удар вилами или клыком: сухой стук сверху и тело на 1 кГц
      case 'hHit':
        this.noise(0.016, 0.65, 3000);
        this.noise(0.07, 0.4, 1100, 0.006);
        break;
      // поросёнок выбыл: «уи» вниз квадратом
      case 'hOink':
        this.tone('square', 1500, 900, 0.09, 0.07);
        this.tone('square', 1300, 600, 0.14, 0.06, 0.08);
        break;
      // постройка рухнула: треск досок и осыпь
      case 'hCrash':
        this.noise(0.04, 1, 3000);
        this.noise(0.35, 1, 1200, 0.02);
        this.noise(0.5, 0.45, 700, 0.12);
        this.tone('square', 300, 90, 0.3, 0.16, 0.02);
        break;
      // постройка встала: три удара молотка
      case 'hBuild':
        [0, 0.12, 0.24].forEach((d, i) => {
          this.noise(0.014, 0.9, 3200 - i * 150, d);
          this.tone('square', 1250 - i * 40, 1150 - i * 40, 0.05, 0.18, d);
        });
        break;
      // стройка готова: колокольчик на ферме, квинта вверх
      case 'hReady':
        this.tone('square', 1175, 1175, 0.08, 0.16);
        this.tone('triangle', 2350, 2350, 0.18, 0.18);
        this.tone('square', 1760, 1760, 0.12, 0.16, 0.12);
        this.tone('triangle', 3520, 3520, 0.3, 0.14, 0.12);
        break;
      // нашу базу атакуют: рожок пастуха — две ноты вверх-вниз, дважды
      case 'hAlarm':
        for (let i = 0; i < 2; i++) {
          this.tone('sawtooth', 880, 880, 0.13, 0.32, i * 0.32);
          this.tone('square', 1760, 1760, 0.13, 0.2, i * 0.32);
          this.tone('sawtooth', 660, 640, 0.16, 0.32, i * 0.32 + 0.15);
          this.tone('square', 1320, 1280, 0.16, 0.2, i * 0.32 + 0.15);
        }
        break;
      // вой волка: подъём и долгий спуск, с обертоном — чтобы было слышно на динамике
      case 'hHowl':
        this.tone('triangle', 520, 900, 0.35, 0.18);
        this.tone('square', 1040, 1800, 0.35, 0.03);
        this.tone('triangle', 900, 560, 0.9, 0.17, 0.33);
        this.tone('square', 1800, 1120, 0.9, 0.03, 0.33);
        break;
      // отряд готов: короткое «хрю-хрю»
      case 'hTrain':
        [0, 0.11].forEach((d) => {
          this.noise(0.07, 0.42, 1400, d);
          this.tone('square', 640, 520, 0.07, 0.1, d);
        });
        break;
      // победа: колокол фермы и мажорный аккорд вверх
      case 'win':
        [880, 1047, 1319, 1760].forEach((f, i) => {
          this.tone('square', f, f, 0.12, 0.2, i * 0.13);
          this.tone('triangle', f * 2, f * 2, 0.1, 0.08, i * 0.13);
        });
        [523, 659, 784, 1047].forEach((f) => this.tone('square', f, f, 0.6, 0.07, 0.6));
        this.tone('triangle', 2093, 2093, 0.5, 0.08, 0.6);
        break;
      // дом рухнул: три ноты вниз
      case 'lose':
        [392, 370, 349].forEach((f, i) => this.tone('sawtooth', f, f * 0.98, 0.32, 0.12, i * 0.36));
        this.tone('sawtooth', 330, 300, 0.9, 0.12, 1.08);
        break;
    }
  }

  private tone(type: OscillatorType, f0: number, f1: number, dur: number, vol: number, when = 0): void {
    const t = this.ctx.currentTime + this.base + when;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0 * this.det, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1 * this.det), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol * this.lvl, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.out);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private noise(dur: number, vol: number, freq: number, when = 0): void {
    const t = this.ctx.currentTime + this.base + when;
    const s = this.ctx.createBufferSource();
    s.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = freq * this.det;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol * this.lvl, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(this.out);
    s.start(t, Math.random() * 0.5);
    s.stop(t + dur + 0.02);
  }
}
