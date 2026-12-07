import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { HotspotsView } from '@/components/hotspots/hotspots-view';
import { MAX_REQUEST_ROWS, REQUEST_ROWS } from '@/lib/hotspots';
import { parseAmount, parseEnum, parseText, type SearchParams } from '@/lib/search-params';
import { getLcaHotspots, HOTSPOT_CERTIFICATIONS, HOTSPOT_INDICATORS } from '@/server/queries/lca-hotspots';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('hotspots'))('title') };
}

/** `?building=<uuid>&certification=dgnb23&indicator=GWP&rows=10` */
export default async function HotspotsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const building = parseText(params.building);
  const certification = parseEnum(params.certification, HOTSPOT_CERTIFICATIONS) ?? 'dgnb23';
  const indicator = parseEnum(params.indicator, HOTSPOT_INDICATORS) ?? 'GWP';
  const rows = Math.min(MAX_REQUEST_ROWS, Math.max(REQUEST_ROWS, Math.floor(parseAmount(params.rows) ?? REQUEST_ROWS)));
  const isUuid = building !== undefined && /^[0-9a-f-]{36}$/i.test(building);

  const hotspots = isUuid ? await getLcaHotspots({ buildingId: building, certification, indicator, topN: rows }) : building ? null : undefined;

  return (
    <HotspotsView
      query={{ building: building ?? '', certification, indicator, rows }}
      certifications={HOTSPOT_CERTIFICATIONS}
      indicators={HOTSPOT_INDICATORS}
      hotspots={hotspots}
    />
  );
}
