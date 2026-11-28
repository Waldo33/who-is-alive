import type { Metadata } from 'next';
import { ogLang, shareMetadata } from '@/lib/meta';
import PlanClient from '../plan/PlanClient';

export async function generateMetadata({ searchParams }: { searchParams: Promise<{ l?: string }> }): Promise<Metadata> {
  return shareMetadata(ogLang((await searchParams).l), undefined, 'sandbox');
}

export default function WardrobePage() {
  // гардероб — вкладка «Съёмочного плана» (старые ссылки /wardrobe?item=… ведут туда же)
  return <PlanClient initial="wardrobe" />;
}
