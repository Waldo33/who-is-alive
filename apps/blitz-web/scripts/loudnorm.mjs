const fields = ['input_i', 'input_tp', 'input_lra', 'input_thresh', 'target_offset'];

// loudnorm печатает плоский JSON в stderr, а FFmpeg может дописать сводку после него.
export function readLoudnormMeasurements({ status, signal, error, stderr }) {
  if (error) throw new Error('Не удалось запустить FFmpeg для замера громкости', { cause: error });
  if (status !== 0) throw new Error('Сбой замера громкости FFmpeg: ' + (signal ?? ('код ' + status)));
  const match = Array.from((stderr ?? '').matchAll(/\{[^{}]*"input_i"\s*:[^{}]*\}/g)).pop();
  if (!match) throw new Error('FFmpeg не вернул JSON-отчёт loudnorm');

  const report = JSON.parse(match[0]);
  return Object.fromEntries(fields.map((field) => {
    const value = report[field];
    if ((typeof value !== 'string' && typeof value !== 'number')
      || !/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(String(value))
      || !Number.isFinite(Number(value))) {
      throw new Error('FFmpeg loudnorm: некорректное измерение ' + field);
    }
    return [field, Number(value)];
  }));
}
