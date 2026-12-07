import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { RunList } from '@/components/pipeline/run-list';
import { listRunRows } from '@/server/queries/pipeline';
import { requireBuilding } from '../building';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('pipeline.runs'))('title') };
}

export default async function RunsPage({ params }: { params: Promise<{ buildingId: string }> }) {
  const building = await requireBuilding((await params).buildingId);
  const runs = await listRunRows(building.id);
  return <RunList buildingId={building.id} runs={runs} />;
}
