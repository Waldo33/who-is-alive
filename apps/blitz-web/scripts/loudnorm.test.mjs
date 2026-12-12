import { expect, it } from 'vitest';
import { readLoudnormMeasurements } from './loudnorm.mjs';

const report = { input_i: '-17.42', input_tp: '-3.22', input_lra: '0.00', input_thresh: '-27.61', target_offset: '0.12' };
const measure = (stderr) => readLoudnormMeasurements({ status: 0, stderr });

it('извлекает только JSON при наличии заключительной строки FFmpeg', () => {
  const measured = measure('[Parsed_loudnorm_0 @ 0x0]\n' + JSON.stringify(report)
    + '\n[out#0/null @ 0x1] video:0KiB audio:128KiB summary={ok}\n');
  expect(measured).toEqual({ input_i: -17.42, input_tp: -3.22, input_lra: 0, input_thresh: -27.61, target_offset: 0.12 });
  expect(measure(JSON.stringify(report))).toEqual(measured);
});

it('не принимает отчёт при неуспешном завершении FFmpeg', () => {
  const stderr = JSON.stringify(report);
  expect(() => readLoudnormMeasurements({ status: 1, stderr })).toThrow('код 1');
  expect(() => readLoudnormMeasurements({ status: null, signal: 'SIGTERM', stderr })).toThrow('SIGTERM');
  expect(() => readLoudnormMeasurements({ error: new Error('spawn ENOENT') })).toThrow('Не удалось запустить FFmpeg');
});

it('отклоняет неполный отчёт, бесконечность и пустое значение', () => {
  expect(() => measure('[out#0/null] no measurements')).toThrow('не вернул JSON');
  expect(() => measure(JSON.stringify({ ...report, input_tp: undefined }))).toThrow('input_tp');
  expect(() => measure(JSON.stringify({ ...report, input_i: '-inf' }))).toThrow('input_i');
  expect(() => measure(JSON.stringify({ ...report, input_i: '' }))).toThrow('input_i');
});
