import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { PurchaseRequestDetailView } from '@/components/purchase-requests/purchase-request-detail';
import { getPurchaseRequestDetail } from '@/server/queries/purchase-requests';

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const t = await getTranslations('purchaseRequests');
  const request = await getPurchaseRequestDetail(id);
  return { title: request ? t('requestNumber', { id: request.id }) : t('notFoundTitle') };
}

export default async function PurchaseRequestPage({ params }: Props) {
  const request = await getPurchaseRequestDetail((await params).id);
  if (!request) notFound();
  return <PurchaseRequestDetailView request={request} />;
}
