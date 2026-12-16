import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { WantedView } from '@/components/resources/wanted-view';
import { parseEnum, parsePage, parseText, type SearchParams } from '@/lib/search-params';
import { WANTED_STATUS } from '@/pipeline/wanted';
import { getWantedDetail, searchWantedRows } from '@/server/queries/resources';

// Per request only: the records live in DynamoDB, which `next build` must not ask.
export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('wanted'))('title') };
}

/** The organisation's wanted records, "Gesuche" (sample data): search them, edit one (`?open=<id>`) or add one (`?open=new`), delete some, and load the samples. */
export default async function WantedPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const search = parseText(params.q);
  const status = parseEnum(params.status, WANTED_STATUS);
  const openId = parseText(params.open);
  // `?open=new` is the empty form of a new record; no stored id is "new".
  const creating = openId === 'new';
  const [page, open] = await Promise.all([searchWantedRows({ search, status, page: parsePage(params.page) ?? 1 }), openId && !creating ? getWantedDetail(openId) : null]);
  return <WantedView page={page} search={search ?? ''} status={status ?? ''} open={open} creating={creating} />;
}
