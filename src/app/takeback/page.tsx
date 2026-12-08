import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { TakebackView } from '@/components/resources/takeback-view';
import { parsePage, parseText, type SearchParams } from '@/lib/search-params';
import { searchTakebackRows } from '@/server/queries/resources';

// Per request only: the records live in DynamoDB, which `next build` must not ask.
export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('takeback'))('title') };
}

/** The organisation's take-back systems (sample data): search them, and load the samples. */
export default async function TakebackPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const search = parseText(params.q);
  const page = await searchTakebackRows({ search, page: parsePage(params.page) ?? 1 });
  return <TakebackView page={page} search={search ?? ''} />;
}
