import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { ListingDetailView } from '@/components/listings/listing-detail';
import { getIdentityTimeline } from '@/server/queries/events';
import { getListingDetail } from '@/server/queries/listings';

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const listing = await getListingDetail((await params).id);
  return { title: listing?.title ?? (await getTranslations('listings'))('notFoundTitle') };
}

export default async function ListingPage({ params }: Props) {
  const { id } = await params;
  // The history is secondary: if it fails, the listing still shows (timeline `null` = error).
  const [listing, timeline] = await Promise.all([getListingDetail(id), getIdentityTimeline(id).catch(() => null)]);
  if (!listing) notFound();
  return <ListingDetailView listing={listing} timeline={timeline} />;
}
