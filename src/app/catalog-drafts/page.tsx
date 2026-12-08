import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { CatalogDraftList } from '@/components/catalog-drafts/draft-list';
import { listCatalogDrafts } from '@/server/queries/catalog-drafts';

// Per request only: the drafts live in DynamoDB, which `next build` must not ask.
export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('catalogDrafts'))('title') };
}

/** The organisation's catalogue drafts: products and components that are not in Concore's catalogue yet. */
export default async function CatalogDraftsPage() {
  return <CatalogDraftList drafts={await listCatalogDrafts()} />;
}
