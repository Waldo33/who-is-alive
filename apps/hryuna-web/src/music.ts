import type { Flavor, Song, SongApi, SongStep } from './sound/player';

/**
 * Музыка «Хрюны»: деревенская полька-марш в ре мажоре — бас «умпа» (корень и аккорд на слабую долю),
 * мелодия квадратом, шуршание соломы вместо хэта. Своя, ни на что не похожая мелодия.
 * Круг 16 тактов: 8 — тема, 8 — вариация (мелодия ниже и мягче, сверху арпеджио «кудахтанье»).
 * Напряжение (audio.setIntensity): 1 — базу атакуют или Матёрый Волк рядом (бочка чаще, малый громче),
 * 2 — Матёрый Волк в ярости или дом горит (мелодия октавой выше, солома шестнадцатыми).
 */

/** Аккорды круга: корень баса и трезвучие (MIDI). D G A D Bm G A D. */
const ROOTS = [50, 43, 45, 50, 47, 43, 45, 50];
const TRIADS = [
  [62, 66, 69],
  [62, 67, 71],
  [61, 64, 69],
  [62, 66, 69],
  [62, 66, 71],
  [62, 67, 71],
  [61, 64, 69],
  [62, 66, 69],
];

/** Мелодия: такты по 16 шестнадцатых, [нота (0 — пауза), длина]. */
const TUNE: [number, number][][] = [
  [[66, 2], [69, 2], [74, 4], [73, 2], [71, 2], [69, 4]],
  [[71, 2], [74, 2], [79, 4], [78, 2], [76, 2], [74, 4]],
  [[73, 2], [76, 2], [81, 2], [79, 2], [78, 2], [76, 2], [73, 4]],
  [[74, 3], [73, 1], [74, 4], [0, 4], [69, 2], [71, 2]],
  [[74, 2], [71, 2], [66, 4], [71, 2], [74, 2], [78, 4]],
  [[79, 2], [78, 2], [76, 2], [74, 2], [71, 4], [67, 4]],
  [[69, 2], [73, 2], [76, 2], [79, 2], [78, 3], [76, 1], [73, 4]],
  [[74, 4], [69, 2], [66, 2], [62, 4], [0, 4]],
];

/** Нота мелодии, начинающаяся на шестнадцатой s такта: [нота, длина] или null. */
function noteAt(bar: number, s: number): [number, number] | null {
  let pos = 0;
  for (const [n, len] of TUNE[bar]) {
    if (pos === s) return n ? [n, len] : null;
    pos += len;
  }
  return null;
}

const song: Song = {
  step(a: SongApi, st: SongStep) {
    const { s16: s, bar, t, dt, intensity: I } = st;
    const ch = bar % 8;
    const varied = bar % 16 >= 8;
    const root = ROOTS[ch];
    const tri = TRIADS[ch];
    const fill = ch % 4 === 3 && s >= 12;

    // ── ударные: бочка на сильные, малый на слабые, солома между ──
    if (s === 0 || s === 8 || (I >= 1 && (s === 6 || s === 14))) a.kick(t, I >= 1 ? 0.2 : 0.16, 120);
    if (fill) a.hit(0.05, 0.05 + (s - 12) * 0.012, 1400, t);
    else if (s === 4 || s === 12) a.hit(0.07, I >= 1 ? 0.11 : 0.08, 1500, t);
    const strawEvery = I >= 2 ? 1 : 2;
    if (s % strawEvery === 0 && s % 4 !== 0) a.hit(0.025, 0.035 + a.rng() * 0.015, 5200 + a.rng() * 800, t);

    // ── бас «умпа»: корень на долю, аккорд на «и» ──
    if (s === 0 || s === 8) a.voice('triangle', root, t, dt * 3, 0.12);
    else if (s === 4 || s === 12) a.voice('triangle', root + 7, t, dt * 2.5, 0.09);
    if (s % 4 === 2) for (const n of tri) a.voice('pulse', n, t, dt * 1.2, 0.022);

    // ── мелодия ──
    const m = noteAt(ch, s);
    if (m) {
      const [n, len] = m;
      if (!varied) {
        a.voice('square', n, t, dt * len * 0.85, 0.05);
        if (I >= 2) a.voice('square', n + 12, t, dt * len * 0.7, 0.025);
      } else {
        a.voice('triangle', n, t, dt * len * 0.9, 0.09);
        if (I >= 1) a.voice('square', n + 12, t, dt * len * 0.6, 0.025);
      }
    }
    // вариация: «кудахтанье» — арпеджио по аккорду сверху
    if (varied && s % 2 === 1) a.voice('pulse', tri[(s >> 1) % 3] + 12, t, dt * 0.6, 0.02);
  },
};

export const HRY_MUSIC: { flavor: Flavor; song: Song } = {
  flavor: { bpm: 116, echo: true },
  song,
};

/**
 * Музыка меню и лобби: та же деревенская тема, но неспешно — «вечер на ферме». Без бочки и малого,
 * бас мягкий, мелодия треугольником, аккорд перебором сверху; вторые 8 тактов — мелодия октавой ниже,
 * чтобы круг не надоедал, пока выбирают клан и ждут друзей.
 */
const menuSong: Song = {
  step(a: SongApi, st: SongStep) {
    const { s16: s, bar, t, dt } = st;
    const ch = bar % 8;
    const low = bar % 16 >= 8;
    const tri = TRIADS[ch];
    if (s === 0) a.voice('triangle', ROOTS[ch], t, dt * 6, 0.11);
    else if (s === 8) a.voice('triangle', ROOTS[ch] + 7, t, dt * 5, 0.08);
    // перебор аккорда: вверх и обратно
    if (s % 2 === 0) a.voice('pulse', tri[[0, 1, 2, 1][(s >> 1) % 4]] + 12, t, dt * 1.6, 0.016);
    // шорох соломы на слабые доли — едва слышно
    if (s === 6 || s === 14) a.hit(0.03, 0.02 + a.rng() * 0.01, 5000, t);
    const m = noteAt(ch, s);
    if (m) {
      const [n, len] = m;
      a.voice('triangle', low ? n - 12 : n, t, dt * len * 0.95, low ? 0.1 : 0.075);
    }
  },
};

export const HRY_MENU_MUSIC: { flavor: Flavor; song: Song } = {
  flavor: { bpm: 88, echo: true },
  song: menuSong,
};
