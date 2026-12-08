import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { NewCatalogDraft } from '@/components/catalog-drafts/new-draft';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('catalogDrafts'))('newTitle') };
}

export default function NewCatalogDraftPage() {
  return <NewCatalogDraft />;
}
