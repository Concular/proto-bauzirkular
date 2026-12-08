import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { CatalogDraftDetailView } from '@/components/catalog-drafts/draft-detail';
import { getCatalogDraft } from '@/server/queries/catalog-drafts';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('catalogDrafts'))('title') };
}

/** One catalogue draft: what it describes, what is missing, and the commit to Concore. */
export default async function CatalogDraftPage({ params }: { params: Promise<{ draftId: string }> }) {
  const { draftId } = await params;
  const draft = /^\d{8}T\d{6}Z-[0-9a-f]{8}$/.test(draftId) ? await getCatalogDraft(draftId) : null;
  if (!draft) notFound();
  // Keyed by version: a draft that changed on the server (a save, a commit attempt) shows its
  // stored description again, so an old text in the editor cannot overwrite the change.
  return <CatalogDraftDetailView key={draft.version} draft={draft} />;
}
