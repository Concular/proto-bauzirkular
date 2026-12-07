import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { DemandList } from '@/components/demands/demand-list';
import { DEMAND_STATUS } from '@/lib/marketplace';
import { parseEnum, parsePage, parseText, type SearchParams } from '@/lib/search-params';
import { listDemandRows } from '@/server/queries/demands';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('demands'))('title') };
}

/** Demands, server-paged; `?q=`, `?status=` and `?page=` drive the query. */
export default async function DemandsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const search = parseText(params.q) ?? '';
  const status = parseEnum(params.status, DEMAND_STATUS.values);
  const page = parsePage(params.page) ?? 1;
  const demands = await listDemandRows({ search, status, page });
  return <DemandList demands={demands} search={search} status={status ?? ''} />;
}
