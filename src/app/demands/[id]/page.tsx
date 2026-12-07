import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { DemandDetailView } from '@/components/demands/demand-detail';
import { getDemandDetail } from '@/server/queries/demands';

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const demand = await getDemandDetail((await params).id);
  return { title: demand?.name ?? (await getTranslations('demands'))('notFoundTitle') };
}

export default async function DemandPage({ params }: Props) {
  const demand = await getDemandDetail((await params).id);
  if (!demand) notFound();
  return <DemandDetailView demand={demand} />;
}
