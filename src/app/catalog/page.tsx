import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { CatalogView } from '@/components/catalog/catalog-view';
import { parseEnum, parsePage, parseText, type SearchParams } from '@/lib/search-params';
import { getCatalogSyncStatus, searchCatalogRows } from '@/server/queries/catalog';

// Per request only: the copy lives in DynamoDB, which `next build` must not ask.
export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('catalog'))('title') };
}

/** The organisation's synced copy of Concore's product catalogue: search it, and sync it. */
export default async function CatalogPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const search = parseText(params.q);
  const type = parseEnum(params.status, ['PRODUCT', 'COMPONENT'] as const);
  const [page, sync] = await Promise.all([searchCatalogRows({ search, type, page: parsePage(params.page) ?? 1 }), getCatalogSyncStatus()]);
  return <CatalogView page={page} sync={sync} search={search ?? ''} type={type ?? ''} />;
}
