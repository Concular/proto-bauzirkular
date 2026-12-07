import 'server-only';
import { QUALITY_AXES, REQUEST_ROWS, type HotspotRow, type QualityIndex } from '@/lib/hotspots';
import { certificationHotspots, ConcoreError, unwrap, type EnvironmentalIndicators } from '@/server/concore';

/**
 * A building's LCA hotspots under one certification: which EPD datasets carry most of the
 * impact for an indicator, and how good their data is.
 */

/** Certification slugs Concore reports hotspots for (the same as concular-frontend uses). */
export const HOTSPOT_CERTIFICATIONS = ['dgnb23', 'qng', 'levels'] as const;
export type HotspotCertification = (typeof HOTSPOT_CERTIFICATIONS)[number];

/** Indicators offered in the prototype (Concore knows more; add them here). */
export const HOTSPOT_INDICATORS = ['GWP', 'PENRT', 'PERT', 'AP', 'EP'] as const satisfies readonly EnvironmentalIndicators[];
export type HotspotIndicator = (typeof HOTSPOT_INDICATORS)[number];

export type LcaHotspots = {
  certification: string;
  indicator: string;
  unit: string;
  total: number;
  totalPerM2a: number | null;
  rows: HotspotRow[];
  quality: QualityIndex;
  warnings: string[];
};

/** The hotspots, or `null` when the building or its report does not exist (404). */
export async function getLcaHotspots({
  buildingId,
  certification,
  indicator,
  topN = REQUEST_ROWS,
}: {
  buildingId: string;
  certification: HotspotCertification;
  indicator: HotspotIndicator;
  topN?: number;
}): Promise<LcaHotspots | null> {
  let result;
  try {
    result = await unwrap(
      'certificationHotspots',
      certificationHotspots({
        path: { building_id: buildingId, cert_slug: certification },
        body: { indicator, top_n: topN },
      }),
    );
  } catch (error) {
    if (error instanceof ConcoreError && error.status === 404) return null;
    throw error;
  }
  const quality = result.data_quality_index;
  return {
    certification: result.certification.name,
    indicator: result.indicator,
    unit: result.unit,
    total: result.total,
    totalPerM2a: result.total_per_m2a ?? null,
    rows: (result.rows ?? []).map((row) => ({
      epdId: row.epd_id,
      name: row.name ?? row.epd_id,
      value: row.value,
      valuePerM2a: row.value_per_m2a ?? null,
      share: row.share,
      cumulativeShare: row.cumulative_share,
      isHotspot: row.is_hotspot,
      quality: row.data_quality?.dqi ?? null,
    })),
    quality: {
      datasetCount: quality.dataset_count,
      index: quality.index ?? null,
      attainableIndex: quality.attainable_index ?? null,
      threshold: quality.threshold,
      buildingCountryResolved: quality.building_country_resolved,
      coverage: Object.fromEntries(
        QUALITY_AXES.map((axis) => [axis, { datasets: quality.coverage[axis].datasets, share: quality.coverage[axis].share }]),
      ),
    },
    warnings: (result.warnings ?? []).map((warning) => warning.message || warning.code),
  };
}
