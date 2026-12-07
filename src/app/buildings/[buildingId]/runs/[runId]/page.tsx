import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { RunDetailView } from '@/components/pipeline/run-detail';
import { getRunDetail } from '@/server/queries/pipeline';
import { requireBuilding } from '../../building';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('pipeline.runs'))('title') };
}

/** One analysis run with its documents. The view refreshes this page while the run is running. */
export default async function RunPage({ params }: { params: Promise<{ buildingId: string; runId: string }> }) {
  const { buildingId, runId } = await params;
  const building = await requireBuilding(buildingId);
  const run = await getRunDetail(building.id, runId);
  if (!run) notFound();
  return <RunDetailView buildingId={building.id} run={run} />;
}
