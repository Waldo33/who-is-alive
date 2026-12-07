import { Bank } from '@kto/blitz-core';
import type { ServerMsg } from '@kto/blitz-core';
import { fakeBank } from '../../../packages/blitz-core/test/fixtures';
import type { Conn } from '../src/room';

export { M1, M2, FORK, fakeBank } from '../../../packages/blitz-core/test/fixtures';
export const bank = () => new Bank(fakeBank(90));

/** Телефон понарошку: копит всё, что прислал сервер. */
export function fakeConn(): Conn & { got: ServerMsg[]; of<T extends ServerMsg['t']>(t: T): Extract<ServerMsg, { t: T }>[]; closed: boolean } {
  const got: ServerMsg[] = [];
  const c = {
    got,
    rtt: 0,
    closed: false,
    send: (m: ServerMsg) => void got.push(m),
    close: () => void (c.closed = true),
    of: <T extends ServerMsg['t']>(t: T) => got.filter((m) => m.t === t) as Extract<ServerMsg, { t: T }>[],
  };
  return c;
}
