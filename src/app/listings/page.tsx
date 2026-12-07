import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ListingList } from '@/components/listings/listing-list';
import { LISTING_STATE } from '@/lib/marketplace';
import { parseEnum, parsePage, parseText, type SearchParams } from '@/lib/search-params';
import { listListingRows } from '@/server/queries/listings';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('listings'))('title') };
}

export default async function ListingsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const search = parseText(params.q) ?? '';
  const state = parseEnum(params.status, LISTING_STATE.values);
  const page = parsePage(params.page) ?? 1;
  const listings = await listListingRows({ search, state, page });
  return <ListingList listings={listings} search={search} state={state ?? ''} />;
}
