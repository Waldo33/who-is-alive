import { describe, expect, it } from 'vitest';
import type { RoomMsg, ServerMsg } from '@kto/net';
import { silentLogger } from '../src/log';
import { Room } from '../src/room';
import type { Peer } from '../src/room';

/** Первый матч режиссёра-новичка (настройка комнаты `newbie`): мягкие правила, до 5 очков, Парк первым. */

function fakePeer() {
  const got: ServerMsg[] = [];
  const peer: Peer & { got: ServerMsg[] } = { got, send: (t) => got.push(JSON.parse(t) as ServerMsg), close: () => {} };
  return peer;
}

function startCfg(newbie: boolean) {
  const room = new Room({ code: 'NEWB', directorId: 'a', directorName: 'A', settings: { roundSec: 60, maxRounds: 3, kidsMode: false, aiFill: true, ...(newbie ? { newbie: true } : {}) }, lang: 'ru', now: () => 1, log: silentLogger });
  const pa = fakePeer();
  room.join('a', 'A', pa);
  room.setReady('a', true);
  expect(room.start('a')).toBeNull();
  const start = pa.got.find((m) => m.t === 'g' && (m.m as RoomMsg).t === 'match_start') as Extract<ServerMsg, { t: 'g' }>;
  const cfg = (start.m as Extract<RoomMsg, { t: 'match_start' }>).cfg;
  room.close('test');
  return cfg;
}

describe('первый матч новичка', () => {
  it('комната новичка: newbie, до 5 очков, 3 дубля по 50 с, первым дублем — Парк', () => {
    expect(startCfg(true)).toMatchObject({ newbie: true, scoreToWin: 5, maxRounds: 3, roundSec: 50, leadTheme: 0 });
  });
  it('обычная комната — обычные правила', () => {
    const cfg = startCfg(false);
    expect(cfg.newbie).toBeUndefined();
    expect(cfg.scoreToWin).toBeUndefined();
  });
});
