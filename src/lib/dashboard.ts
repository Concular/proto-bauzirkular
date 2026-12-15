/**
 * Figures of the building dashboard that depend on the scoring settings: the same product
 * drafts scored with the saved settings and with settings someone is trying. Isomorphic and pure;
 * the scoring itself is `scoreFromInputs` (`src/pipeline/scoring.ts`), so the dashboard shows
 * what the drafts list will show once the settings are saved.
 */
import { type Confidence, type ScoreResult, type ScoringSettings, scoreFromInputs } from '@/pipeline/scoring';
import type { DashboardProduct } from '@/server/queries/dashboard';

/** Score buckets of the distribution, in percent: 0–20, 20–40, … 80–100. */
export const SCORE_BUCKETS = [0, 20, 40, 60, 80] as const;
const BUCKET_WIDTH = 20;

export type ScoredProduct = DashboardProduct & {
  total: number | undefined;
  confidence: Confidence['level'];
  basis: ScoreResult['basis'];
  excluded: boolean;
  check: boolean;
  /** The best route's expected value in EUR, when the score comes from a route. */
  expected: number | undefined;
};

export type ScoreStats = {
  products: ScoredProduct[];
  /** Products with a total. */
  scored: number;
  mean: number | undefined;
  /** How many scored products fall into each of `SCORE_BUCKETS`. */
  buckets: number[];
  excluded: number;
  checks: number;
  confidence: Record<Confidence['level'], number>;
  /** Scored from a route that pays off, or from the potential alone. */
  fromRoute: number;
  fromPotential: number;
  withReference: number;
  withTakeback: number;
  withWanted: number;
  /** Avoided GWP of the products with a reference in their unit, kg CO₂e. */
  avoidedKg: number;
  /** The best routes' expected values added up, EUR. */
  expectedEur: number;
};

export function scoreStats(products: DashboardProduct[], settings: ScoringSettings): ScoreStats {
  const results = products.map((product) => scoreFromInputs(product.inputs, settings));
  const scored: ScoredProduct[] = products.map((product, index) => {
    const result = results[index]!;
    const excluded = result.excluded.length > 0;
    return {
      ...product,
      total: result.total,
      confidence: result.confidence.level,
      basis: result.basis,
      excluded,
      check: result.checks.length > 0,
      expected: result.basis === 'route' && !excluded ? result.routes[0]?.expected : undefined,
    };
  });
  const totals = scored.flatMap((product) => (product.total === undefined ? [] : [product.total]));
  const buckets = SCORE_BUCKETS.map(() => 0);
  for (const total of totals) buckets[Math.min(SCORE_BUCKETS.length - 1, Math.floor((total * 100) / BUCKET_WIDTH))]! += 1;
  const count = (test: (product: ScoredProduct) => boolean) => scored.filter(test).length;
  return {
    products: scored,
    scored: totals.length,
    mean: totals.length > 0 ? totals.reduce((sum, total) => sum + total, 0) / totals.length : undefined,
    buckets,
    excluded: count((product) => product.excluded),
    checks: count((product) => product.check),
    confidence: { high: count((p) => p.confidence === 'high'), medium: count((p) => p.confidence === 'medium'), low: count((p) => p.confidence === 'low') },
    fromRoute: count((product) => product.basis === 'route' && (product.expected ?? 0) > 0),
    fromPotential: count((product) => product.basis === 'potential' && !product.excluded),
    withReference: count((product) => product.inputs.environment !== undefined && product.inputs.environment.match >= settings.environment.min_reference_match),
    withTakeback: count((product) => product.inputs.routes.some((route) => route.kind === 'takeback')),
    withWanted: count((product) => product.inputs.routes.some((route) => route.kind === 'wanted')),
    avoidedKg: results.reduce((sum, result) => sum + (result.gwp_avoided ?? 0), 0),
    expectedEur: scored.reduce((sum, product) => sum + Math.max(0, product.expected ?? 0), 0),
  };
}

export const bucketRange = (index: number) => ({ from: SCORE_BUCKETS[index]!, to: SCORE_BUCKETS[index]! + BUCKET_WIDTH });
