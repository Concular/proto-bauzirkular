import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { TakebackView } from '@/components/resources/takeback-view';
import { parsePage, parseText, type SearchParams } from '@/lib/search-params';
import { getTakebackDetail, searchTakebackRows } from '@/server/queries/resources';

// Per request only: the records live in DynamoDB, which `next build` must not ask.
export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('takeback'))('title') };
}

/** The organisation's take-back systems (sample data): search them, edit one (`?open=<id>`) or add one (`?open=new`), delete some, and load the samples. */
export default async function TakebackPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const search = parseText(params.q);
  const openId = parseText(params.open);
  // `?open=new` is the empty form of a new record; no stored id is "new".
  const creating = openId === 'new';
  const [page, open] = await Promise.all([searchTakebackRows({ search, page: parsePage(params.page) ?? 1 }), openId && !creating ? getTakebackDetail(openId) : null]);
  return <TakebackView page={page} search={search ?? ''} open={open} creating={creating} />;
}
