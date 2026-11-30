import type { Metadata } from 'next';
import HryunaClient from './HryunaClient';

// прототип: страница не в поиске и не в меню, пока режим не готов
export const metadata: Metadata = { title: 'Хрюна', robots: { index: false, follow: false } };

export default function HryunaPage() {
  return <HryunaClient />;
}
