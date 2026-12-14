import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { DashboardView } from '@/components/dashboard/dashboard-view';
import { parseText, type SearchParams } from '@/lib/search-params';
import { getBuildingDashboard } from '@/server/queries/dashboard';
import { requireBuilding } from './building';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('dashboard'))('title') };
}

/** The building's dashboard: base numbers (`?view=` absent) or the scoring method (`?view=scoring`). */
export default async function BuildingPage({ params, searchParams }: { params: Promise<{ buildingId: string }>; searchParams: Promise<SearchParams> }) {
  const [{ buildingId }, query] = await Promise.all([params, searchParams]);
  const building = await requireBuilding(buildingId);
  const data = await getBuildingDashboard(building.id);
  return <DashboardView building={building} data={data} tab={parseText(query.view) === 'scoring' ? 'scoring' : 'overview'} />;
}
