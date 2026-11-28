'use client';

import { useEffect, useState } from 'react';
import { premiereOn } from './telegram';

/**
 * premiereOn() для разметки: на сервере и в первом кадре — false (флаг и дата читаются только в браузере,
 * иначе разметка не совпала бы при гидратации — ошибка React 418), после монтирования — настоящее значение.
 */
export function usePremiereOn(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => setOn(premiereOn()), []);
  return on;
}
