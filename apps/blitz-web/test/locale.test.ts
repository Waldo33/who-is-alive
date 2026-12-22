import { giveawayStatus } from '../src/giveaway-view';
import { describe, expect, it } from 'vitest';
import { BADGES, RANKS, STICKERS, TASKS } from '@kto/blitz-core';
import { DICTS } from '../src/locale';
import { FONT_CHARS } from '../src/font';
import { BOARD_THEMES } from '../src/boards';

describe('тексты Блиц-клуба', () => {
  for (const [lang, d] of Object.entries(DICTS)) {
    it(`${lang}: крупные строки влезают в экран (≤ 21 знака)`, () => {
      for (const [k, s] of Object.entries(d.big)) expect([...s].length, `${k}: ${s}`).toBeLessThanOrEqual(21);
      for (const s of Object.values(d.kind)) expect([...s].length).toBeLessThanOrEqual(21);
      // видео партии: крупные строки ролика (×2…×3) и кнопки
      const r = d.replay;
      for (const s of [r.hookMate, r.hookMove, r.win, r.place(4)]) expect([...s].length, s).toBeLessThanOrEqual(15);
      for (const s of [r.cta, r.send, r.story, r.save, r.close]) expect([...s].length, s).toBeLessThanOrEqual(21);
      // кнопка на итогах — в полстроки рядом с «В меню» (×2: 156 точек — до 9 знаков)
      for (const s of [r.button, r.making]) expect([...s].length, s).toBeLessThanOrEqual(9);
    });
    it(`${lang}: ролики Shorts в рамке — строки влезают и есть в шрифте`, () => {
      const y = d.yt;
      const big = [...Object.values(y.hook1), ...Object.values(y.done), y.hook2(10)];
      for (const s of big) expect([...s].length, s).toBeLessThanOrEqual(17);
      for (const s of Object.values(y.task)) expect([...s].length, s).toBeLessThanOrEqual(25);
      for (const ch of [...big, ...Object.values(y.task)].join('')) expect(FONT_CHARS.includes(ch) || ch === ' ', `нет в шрифте: ${ch}`).toBe(true);
    });
    it(`${lang}: ролик дня — строки влезают в кадр 360 точек и есть в шрифте`, () => {
      const sh = d.short;
      // ×3 — заголовок-крючок (14 знаков × 24 = 336), ×2 — остальное крупное, ×1 — подписи
      for (const s of [sh.bigHook1, sh.bigHook2, sh.bigTime, sh.bigMate]) expect([...s].length, s).toBeLessThanOrEqual(14);
      for (const s of [sh.bigComment, sh.bigFind]) expect([...s].length, s).toBeLessThanOrEqual(21);
      for (const s of [sh.sub, sh.every, sh.day(9999), sh.answer]) expect([...s].length, s).toBeLessThanOrEqual(42);
      const all = [sh.bigHook1, sh.bigHook2, sh.bigTime, sh.bigComment, sh.bigMate, sh.bigFind, sh.answer, sh.sub, sh.every, sh.day(12), ...Object.values(sh.pieces)].join('');
      for (const ch of all) expect(FONT_CHARS.includes(ch) || ch === ' ', `нет в шрифте: ${ch}`).toBe(true);
    });
    it(`${lang}: есть подписи всех стикеров, статусов, заданий и разрядов`, () => {
      for (const s of STICKERS) {
        const lines = (d.sticker[s.id] ?? '').split('\n');
        expect(d.sticker[s.id], s.id).toBeTruthy();
        expect(lines.length).toBeLessThanOrEqual(2);
        // крупно — до 7 знаков в строке, мелко — до 14 (стикер 128 пикселей)
        for (const l of lines) expect([...l].length, `${s.id}: ${l}`).toBeLessThanOrEqual(14);
      }
      for (const b of BADGES) expect(d.badge[b.id], b.id).toBeTruthy();
      for (const t of TASKS) expect(d.task[t.id], t.id).toBeTruthy();
      expect(d.task.daily).toBeTruthy();
      expect(d.ranks).toHaveLength(RANKS.length);
      expect(d.reactions).toHaveLength(6);
    });
    it(`${lang}: строки меню и итогов (×1) не длиннее 40 знаков`, () => {
      for (const s of Object.values(d.task)) expect([...s].length, s).toBeLessThanOrEqual(40);
      for (const s of Object.values(d.badge)) expect([...s].length, s).toBeLessThanOrEqual(30);
      expect([...d.streak(30)].length).toBeLessThanOrEqual(30);
    });
    it(`${lang}: названия тем доски влезают на плитку (≤ 12 знаков)`, () => {
      for (const th of BOARD_THEMES) {
        expect(d.boards[th.id], th.id).toBeTruthy();
        expect([...d.boards[th.id]].length, d.boards[th.id]).toBeLessThanOrEqual(12);
      }
      // «Тема доски» слева и подсказка справа — в одну строку экрана
      expect([...d.boardTheme].length + [...d.boardHint].length).toBeLessThanOrEqual(40);
    });
  }

  it('без «найти живого» и прочего отклонённого', () => {
    const all = JSON.stringify(DICTS).toLowerCase();
    for (const bad of ['живого', 'живой']) expect(all).not.toContain(bad);
  });

  it('множественное число: 1 день, 3 дня, 5 дней, 21 день', () => {
    const d = DICTS.ru;
    expect(d.streak(1)).toBe('1 день подряд');
    expect(d.streak(3)).toBe('3 дня подряд');
    expect(d.streak(5)).toBe('5 дней подряд');
    expect(d.streak(11)).toBe('11 дней подряд');
    expect(d.streak(21)).toBe('21 день подряд');
  });
});

describe('условия розыгрыша', () => {
  for (const { pm } of Object.values(DICTS)) {
    it(pm.title, () => {
      expect(giveawayStatus(pm, 0, 'organizer')).toBe(pm.organizer);
      expect(giveawayStatus(pm, 5, 'organizer')).toBe(pm.organizer);
      expect(giveawayStatus(pm, 1, true)).toBe(pm.remaining(1));
      expect(giveawayStatus(pm, 0, true)).toBe(pm.ready);
      expect(giveawayStatus(pm, 0, false)).toBe(pm.enough);
      expect(giveawayStatus(pm, 0, null)).toBe(pm.ticketsReady);
      expect(giveawayStatus(pm, 0, 'checking')).toBe(pm.ticketsReady);
    });
  }
});
