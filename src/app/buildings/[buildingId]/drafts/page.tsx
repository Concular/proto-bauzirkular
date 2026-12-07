import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { DraftsView } from '@/components/pipeline/drafts-view';
import { isPipelineId, parseOpenDraft } from '@/lib/pipeline';
import { parseText, type SearchParams } from '@/lib/search-params';
import { listAudits } from '@/server/queries/buildings';
import { getDraftDetail, listDocumentRows, listProductDraftViews, listRunRows } from '@/server/queries/pipeline';
import { requireBuilding } from '../building';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('pipeline.drafts'))('title') };
}

/**
 * Product drafts of one audit: `?audit=` (default: the building's first audit), `?run=` narrows to
 * the products of one analysis run (and picks its audit), `?document=` to one document,
 * `?open=<documentId>:<productId>` loads that product with its instances for the panel.
 */
export default async function DraftsPage({
  params,
  searchParams,
}: {
  params: Promise<{ buildingId: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const [{ buildingId }, query] = await Promise.all([params, searchParams]);
  const building = await requireBuilding(buildingId);
  const [audits, runRows] = await Promise.all([listAudits(building.id), listRunRows(building.id)]);
  const runParam = parseText(query.run);
  const chosenRun = isPipelineId(runParam) ? runRows.find((row) => row.id === runParam) : undefined;
  // A run belongs to one audit: it decides the audit shown.
  const audit = audits.find((candidate) => candidate.id === (chosenRun?.auditId ?? parseText(query.audit))) ?? audits[0];
  if (!audit) return <DraftsView buildingId={building.id} audits={[]} audit={null} runs={[]} run={null} drafts={[]} document={null} open={null} />;
  const runs = runRows.filter((row) => row.auditId === audit.id).map((row) => ({ id: row.id, startedAt: row.startedAt, documents: row.documents }));
  const run = chosenRun && chosenRun.auditId === audit.id ? runs.find((row) => row.id === chosenRun.id)! : null;

  const documentParam = parseText(query.document);
  const documentId = isPipelineId(documentParam) ? documentParam : undefined;
  const open = parseOpenDraft(parseText(query.open));

  const [drafts, documents, detail] = await Promise.all([
    listProductDraftViews(building.id, audit.id, documentId, run?.id),
    // Only to name the document the list is narrowed to.
    documentId ? listDocumentRows(building.id) : undefined,
    open ? getDraftDetail(building.id, { auditId: audit.id, ...open }) : null,
  ]);
  const document = documentId ? { id: documentId, name: documents?.find((row) => row.id === documentId)?.name ?? documentId } : null;

  return <DraftsView buildingId={building.id} audits={audits} audit={audit} runs={runs} run={run} drafts={drafts} document={document} open={detail} />;
}
