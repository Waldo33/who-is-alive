import { describe, expect, it } from 'vitest';
import { cleanNick, tgNick, devUser, signInitData, verifyInitData } from '../src/auth';

const TOKEN = '123456:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const NOW = 1_800_000_000;
const user = JSON.stringify({ id: 42, first_name: 'Ферзь', last_name: 'Петров', language_code: 'ru', username: 'ferz' });

describe('вход через Telegram', () => {
  it('подпись ключом бота принимается, игрок — из initData', () => {
    const init = signInitData({ auth_date: String(NOW - 60), user, query_id: 'q', start_param: 'r_ABCD' }, TOKEN);
    expect(verifyInitData(init, TOKEN, NOW)).toEqual({ id: '42', name: 'Ферзь Петров', lang: 'ru', username: 'ferz', start: 'r_ABCD' });
  });

  it('подделка не проходит: чужой ключ, правка поля, старая строка, пустой ключ', () => {
    const init = signInitData({ auth_date: String(NOW - 60), user }, TOKEN);
    expect(verifyInitData(init, '999:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB', NOW)).toBeNull();
    expect(verifyInitData(init.replace('42', '43'), TOKEN, NOW)).toBeNull();
    expect(verifyInitData(init, TOKEN, NOW + 2 * 24 * 3600)).toBeNull();
    expect(verifyInitData(init, '', NOW)).toBeNull();
    expect(verifyInitData('hash=zz', TOKEN, NOW)).toBeNull();
    // подписано, но без пользователя
    expect(verifyInitData(signInitData({ auth_date: String(NOW) }, TOKEN), TOKEN, NOW)).toBeNull();
  });

  it('странный параметр запуска отбрасывается', () => {
    const init = signInitData({ auth_date: String(NOW), user, start_param: 'r_<script>' }, TOKEN);
    expect(verifyInitData(init, TOKEN, NOW)?.start).toBeUndefined();
  });

  it('вход для разработки — только с флагом и только без ключа бота', () => {
    expect(devUser('dev:1:Тест', { devAuth: true, token: '' })).toEqual({ id: 'dev1', name: 'Тест', lang: 'ru' });
    expect(devUser('dev:1:Тест', { devAuth: true, token: TOKEN })).toBeNull();
    expect(devUser('dev:1:Тест', { devAuth: false, token: '' })).toBeNull();
    expect(devUser('dev:x:Тест', { devAuth: true, token: '' })).toBeNull();
  });

  it('имя: без ссылок, @ и невидимых символов, до 16 знаков', () => {
    expect(cleanNick('@spam https://x.y Петя', '?')).toBe('spam Петя');
    expect(cleanNick('a​b‮c', '?')).toBe('abc');
    expect(cleanNick('   ', 'Игрок')).toBe('Игрок');
    expect(cleanNick('Очень-очень-длинное имя', '?').length).toBeLessThanOrEqual(16);
  });
});

describe('tgNick', () => {
  it('берёт первое слово имени из Telegram', () => {
    expect(tgNick('Ферзь Петров', 'Игрок')).toBe('Ферзь');
    expect(tgNick('  Анна-Мария   Петрова ', 'Игрок')).toBe('Анна-Мария');
    expect(tgNick('🔥 Вася', 'Игрок')).toBe('Вася');
    expect(tgNick('Константинопольский', 'Игрок')).toBe('Константинопольс');
    expect(tgNick('🔥', 'Игрок')).toBe('🔥');
    expect(tgNick('\u200B', 'Игрок')).toBe('Игрок');
  });
});
