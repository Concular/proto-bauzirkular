import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { PurchaseRequestList } from '@/components/purchase-requests/purchase-request-list';
import { PURCHASE_REQUEST_STATUS } from '@/lib/marketplace';
import { parseEnum, parsePage, parseText, type SearchParams } from '@/lib/search-params';
import { listPurchaseRequestRows } from '@/server/queries/purchase-requests';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('purchaseRequests'))('title') };
}

export default async function PurchaseRequestsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const search = parseText(params.q) ?? '';
  const status = parseEnum(params.status, PURCHASE_REQUEST_STATUS.values);
  const page = parsePage(params.page) ?? 1;
  const requests = await listPurchaseRequestRows({ search, status, page });
  return <PurchaseRequestList requests={requests} search={search} status={status ?? ''} />;
}
