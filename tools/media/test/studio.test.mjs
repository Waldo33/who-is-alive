import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLoudness } from '../lib/ff.mjs';

test('loudnorm: служебные строки и сводка FFmpeg после последнего замера', () => {
  const log = 'info { "input_i": "-22" }\n[loudnorm]\n{\n "input_i": "-14.1", "input_tp": "-3.44"\n}\nvideo:0kB audio:120kB';
  assert.deepEqual(parseLoudness(log), { input_i: '-14.1', input_tp: '-3.44' });
});

test('loudnorm: тишина отличается от отсутствующего отчёта', () => {
  assert.equal(parseLoudness('{"input_i":"-inf"}').input_i, '-inf');
  assert.throws(() => parseLoudness('no data {}'), /loudnorm/);
});
