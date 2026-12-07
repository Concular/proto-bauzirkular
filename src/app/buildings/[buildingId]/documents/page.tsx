import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { DocumentsView } from '@/components/pipeline/documents-view';
import { listAudits } from '@/server/queries/buildings';
import { isPipelineId } from '@/lib/pipeline';
import { parseText, type SearchParams } from '@/lib/search-params';
import { getDocumentPreview, listDocumentRows } from '@/server/queries/pipeline';
import { requireBuilding } from '../building';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('pipeline.documents'))('title') };
}

/**
 * A building's documents (files in Concore) with the status of their latest analysis.
 * `?open=<documentId>` loads that document's preview for the reader Panel.
 */
export default async function DocumentsPage({
  params,
  searchParams,
}: {
  params: Promise<{ buildingId: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const [{ buildingId }, query] = await Promise.all([params, searchParams]);
  const building = await requireBuilding(buildingId);
  const openId = parseText(query.open);
  const [documents, audits, preview] = await Promise.all([
    listDocumentRows(building.id),
    listAudits(building.id),
    isPipelineId(openId) ? getDocumentPreview(building.id, openId) : null,
  ]);
  return <DocumentsView buildingId={building.id} documents={documents} audits={audits} preview={preview} />;
}
