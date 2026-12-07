/**
 * LCA hotspots: which EPD datasets carry most of a building's impact (a Pareto ranking) and
 * what the data-quality figures allow the UI to say. Isomorphic and pure; works on the view
 * model from `src/server/queries/lca-hotspots.ts`.
 *
 * Ported from concular-frontend `src/features/Hotspots/hotspotModel.ts`. Nothing here
 * recomputes what Concore ranked: `share` is magnitude-based (`|value| / Σ|value|`) while the
 * total is a signed sum, so the two are never multiplied.
 */

/** The cumulative share the backend's hotspot cut stops at. */
export const CUTOFF = 0.8;
/** `top_n` for the first request; the endpoint caps it at `MAX_REQUEST_ROWS`. */
export const REQUEST_ROWS = 10;
export const MAX_REQUEST_ROWS = 100;
/** Floor on the drawn rows, so a short cut still shows the ranking falling away. */
export const MIN_VISIBLE_ROWS = 10;

/** A negative contribution (module-D credit, biogenic carbon): ranked by magnitude all the same. */
export const isCredit = (value: number): boolean => value < 0;

export type HotspotRow = {
  epdId: string;
  name: string;
  value: number;
  valuePerM2a: number | null;
  share: number;
  cumulativeShare: number;
  isHotspot: boolean;
  /** Composite data-quality index of the dataset, 0–3. */
  quality: number | null;
};

export type HotspotViewRow = HotspotRow & { rank: number; isCredit: boolean };

export type HotspotView = {
  rows: HotspotViewRow[];
  /** What to draw: the cut plus the first row outside it, at least `MIN_VISIBLE_ROWS`. */
  visible: HotspotViewRow[];
  /** `null` when the loaded rows never reach the cutoff. */
  cutIndex: number | null;
  cutShare: number | null;
  maxShare: number;
  /** Datasets inside the cut across the whole ranking (`dataset_count`). */
  hotspotCount: number;
  /** The cut lies beyond the loaded rows; request more (`top_n`) to see all of it. */
  truncated: boolean;
};

export function buildHotspotView(rows: readonly HotspotRow[], hotspotCount: number): HotspotView {
  const view = rows.map((row, index) => ({ ...row, rank: index + 1, isCredit: isCredit(row.value) }));
  const cutAt = rows.findIndex((row) => row.cumulativeShare >= CUTOFF);
  const cutIndex = cutAt === -1 ? null : cutAt;
  // +1 for the first row OUTSIDE the cut, so the boundary is visible.
  const wanted = (cutIndex === null ? hotspotCount : cutIndex + 1) + 1;
  return {
    rows: view,
    visible: view.slice(0, Math.min(Math.max(wanted, MIN_VISIBLE_ROWS), view.length)),
    cutIndex,
    cutShare: cutIndex === null ? null : rows[cutIndex].cumulativeShare,
    maxShare: rows.length ? Math.max(...rows.map((row) => row.share)) : 0,
    hotspotCount,
    truncated: cutIndex === null && rows.length > 0,
  };
}

/** The four Level(s) data-quality axes, in the order the DQI composes them. */
export const QUALITY_AXES = ['ter', 'gr', 'tir', 'u'] as const;
export type QualityAxis = (typeof QUALITY_AXES)[number];
/** Every axis and the composite share one 0–3 scale. */
export const QUALITY_SCALE_MAX = 3;
/** The method's own abbreviations (the same in every language). */
export const AXIS_ABBREVIATION: Record<QualityAxis, string> = { ter: 'TeR', gr: 'GR', tir: 'TiR', u: 'U' };

export type QualityIndex = {
  datasetCount: number;
  index: number | null;
  attainableIndex: number | null;
  threshold: number;
  buildingCountryResolved: boolean;
  coverage: Partial<Record<QualityAxis, { datasets: number; share: number }>>;
};

export type AxisGap = { axis: QualityAxis; missing: number; total: number; unassessedShare: number };

export type QualityReading = {
  /** Axes with something unresolved, largest unassessed share first. */
  gaps: AxisGap[];
  /** No resolvable building country forces GR to 0 everywhere: one edit fixes it. */
  countryFixable: boolean;
  /** Even with every resolvable field filled in, the index stays below the pass mark. */
  cappedBelowThreshold: boolean;
  /** Axes that resolved for nothing: the only ones where filling in a field raises the ceiling. */
  unresolvedAxes: QualityAxis[];
};

const SHARE_EPSILON = 1e-6;

/**
 * What the data-quality figures license the UI to say. A 0 on an axis means the metadata was
 * missing, never that the material was assessed as poor, so this returns gaps, not a verdict.
 */
export function readQuality(quality: QualityIndex | undefined): QualityReading {
  if (!quality) return { gaps: [], countryFixable: false, cappedBelowThreshold: false, unresolvedAxes: [] };
  const total = quality.datasetCount;
  const measured = total > 0;
  const gaps = !measured
    ? []
    : QUALITY_AXES.map((axis) => {
        const stat = quality.coverage[axis];
        return {
          axis,
          missing: Math.max(0, total - (stat?.datasets ?? 0)),
          total,
          unassessedShare: Math.max(0, 1 - (stat?.share ?? 0)),
        };
      })
        .filter((gap) => gap.missing > 0 || gap.unassessedShare > SHARE_EPSILON)
        .sort((a, b) => b.unassessedShare - a.unassessedShare);
  return {
    gaps,
    countryFixable: !quality.buildingCountryResolved,
    cappedBelowThreshold: quality.attainableIndex !== null && quality.attainableIndex < quality.threshold,
    unresolvedAxes: !measured ? [] : QUALITY_AXES.filter((axis) => (quality.coverage[axis]?.share ?? 0) === 0),
  };
}
