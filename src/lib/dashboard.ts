/**
 * Figures of the building dashboard that depend on the scoring settings: the same product
 * drafts scored with the saved settings and with settings someone is trying. Isomorphic and pure;
 * the scoring itself is `scoreFromInputs` (`src/pipeline/scoring.ts`), so the dashboard shows
 * what the drafts list will show once the settings are saved.
 */
import { type ScoringSettings, scoreFromInputs } from '@/pipeline/scoring';
import type { DashboardProduct } from '@/server/queries/dashboard';

/** Score buckets of the distribution, in percent: 0–20, 20–40, … 80–100. */
export const SCORE_BUCKETS = [0, 20, 40, 60, 80] as const;
const BUCKET_WIDTH = 20;

export type ScoredProduct = DashboardProduct & { total: number | undefined };

export type ScoreStats = {
  products: ScoredProduct[];
  /** Products with a total. */
  scored: number;
  mean: number | undefined;
  /** How many scored products fall into each of `SCORE_BUCKETS`. */
  buckets: number[];
  withReference: number;
  withTakeback: number;
  withWanted: number;
  /** GWP of making new what the products with a reference stand for, in kg CO₂e. */
  avoidedKg: number;
};

export function scoreStats(products: DashboardProduct[], settings: ScoringSettings): ScoreStats {
  const scored = products.map((product) => ({ product, parts: scoreFromInputs(product.inputs, settings) }));
  const totals = scored.flatMap(({ parts }) => (parts.total === undefined ? [] : [parts.total]));
  const buckets = SCORE_BUCKETS.map(() => 0);
  for (const total of totals) buckets[Math.min(SCORE_BUCKETS.length - 1, Math.floor((total * 100) / BUCKET_WIDTH))]! += 1;
  return {
    products: scored.map(({ product, parts }) => ({ ...product, total: parts.total })),
    scored: totals.length,
    mean: totals.length > 0 ? totals.reduce((sum, total) => sum + total, 0) / totals.length : undefined,
    buckets,
    withReference: scored.filter(({ parts }) => parts.environment !== undefined).length,
    withTakeback: products.filter((product) => (product.inputs.takeback?.length ?? 0) > 0).length,
    withWanted: products.filter((product) => (product.inputs.wanted?.length ?? 0) > 0).length,
    avoidedKg: scored.reduce((sum, { product, parts }) => sum + (parts.environment !== undefined ? (product.inputs.environment?.avoided ?? 0) : 0), 0),
  };
}

export const bucketRange = (index: number) => ({ from: SCORE_BUCKETS[index]!, to: SCORE_BUCKETS[index]! + BUCKET_WIDTH });
