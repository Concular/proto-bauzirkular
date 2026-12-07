import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { PassportList } from '@/components/passports/passport-list';
import { parsePage, parseText, type SearchParams } from '@/lib/search-params';
import { listPassportRows } from '@/server/queries/passports';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('passports'))('title') };
}

export default async function PassportsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const search = parseText(params.q) ?? '';
  const page = parsePage(params.page) ?? 1;
  const passports = await listPassportRows({ search, page });
  return <PassportList passports={passports} search={search} />;
}
