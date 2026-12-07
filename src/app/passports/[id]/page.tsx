import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { PassportDetailView } from '@/components/passports/passport-detail';
import { getPassportDetail } from '@/server/queries/passports';

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const passport = await getPassportDetail((await params).id);
  return { title: passport?.name ?? (await getTranslations('passports'))('notFoundTitle') };
}

export default async function PassportPage({ params }: Props) {
  const passport = await getPassportDetail((await params).id);
  if (!passport) notFound();
  return <PassportDetailView passport={passport} />;
}
