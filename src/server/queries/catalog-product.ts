import 'server-only';
import { cache } from 'react';
import { calculateBuildingProduct, ConcoreError, getBuildingProduct, type ProductCalculationSchema, unwrap } from '@/server/concore';

/**
 * One building product of Concore's catalogue with its circularity scores (CPX, DGNB ZI, BBSR ZI)
 * and its environmental results for one reference unit. Read live from Concore: the synced copy
 * (`catalog.ts`) holds none of this.
 *
 * The scores come from two calls. The product itself carries CPX per dimension, the DGNB ZI
 * Teilindikatoren and BBSR's RP and ZP. Concore's `/calculate` adds what needs a quantity and a
 * certification: the environmental indicators per life-cycle module, and the overall CPX score.
 * "Per unit" is a calculation for exactly 1 of the product's reference unit.
 */

export const CPX_SCORE_DIMENSIONS = ['preuse', 'deconstructability', 'separability', 'reusability', 'recyclability'] as const;
export type CpxScoreDimension = (typeof CPX_SCORE_DIMENSIONS)[number];

export type ProductScores = {
  id: string;
  name: string;
  type: 'PRODUCT' | 'COMPONENT';
  referenceUnit: string | undefined;
  lifeSpan: number | undefined;
  dinCategory: string | undefined;
  /** The certifications the product's EPDs hold, by EPD conformity. Only these pairs give results. */
  options: { conformity: string; certifications: string[] }[];
  /** The pair the results below are for; null when the product holds none. */
  selected: { certification: string; conformity: string } | null;
  cpx: {
    /** 0.5 × pre-use + 0.5 × post-use. Only with a calculation. */
    total: number | undefined;
    preuse: number | undefined;
    postuse: number | undefined;
    dimensions: { key: CpxScoreDimension; score: number | undefined; qualification: string | undefined }[];
  };
  /** DGNB's Teilindikatoren a single product can have (ZI1, ZI4 to ZI7); there is no index per product. */
  dgnbZi: { aspect: string; circularityClass: string | undefined; score: number | undefined; state: string; declared: number; relevant: number }[];
  bbsr: {
    rp: { value: number | undefined; coverage: number | undefined };
    zp: { value: number | undefined; coverage: number | undefined };
    unscored: { reason: string; share: number | undefined }[];
  } | null;
  /** Environmental results for 1 reference unit; null when there is no pair to calculate for or Concore refused. */
  lca: {
    compliant: boolean;
    /** Study period in years; drives the replacements (B4). */
    buildingLifeSpan: number;
    massKg: number;
    /** Global warming potential. `total` is what the certification counts; `dInTotal` says whether that includes module D. */
    gwp: { unit: string; total: number | undefined; dInTotal: boolean; modules: { module: GwpModule; value: number | undefined }[] } | null;
    epds: { id: string; name: string | undefined; material: string | undefined; massKg: number; lifeSpan: number | undefined; replacements: number; gwpTotal: number | undefined }[];
  } | null;
};

/** The life-cycle modules Concore reports per indicator, in their order. */
export const GWP_MODULES = ['a1_a3', 'b4', 'c3', 'c4', 'd'] as const;
export type GwpModule = (typeof GWP_MODULES)[number];

type Named = { id: string; name?: string | null };
type HeldConformity = { conformity: Named; held: boolean; certifications: { certification: Named; held: boolean }[] };

/** Concore's default study period. */
const BUILDING_LIFE_SPAN = 50;
const opt = <T,>(value: T | null | undefined): T | undefined => value ?? undefined;

/** Exactly 1 of the reference unit, as the product details of the Concular app ask for it. */
const ONE_UNIT: Record<string, { volume?: number; area?: number; length?: number; quantity?: number; object_mass?: number }> = {
  M: { length: 1 },
  M2: { area: 1 },
  M3: { volume: 1 },
  KG: { object_mass: 1 },
  PCS: { quantity: 1 },
};

export const getProductScores = cache(async (id: string, wanted: { certification?: string; conformity?: string }): Promise<ProductScores | null> => {
  let product;
  try {
    product = await unwrap('getBuildingProduct', getBuildingProduct({ path: { product_id: id }, query: { include: 'circularity,environmental' } }));
  } catch (error) {
    if (error instanceof ConcoreError && (error.status === 404 || error.status === 422)) return null;
    throw error;
  }

  // `by_conformity` is served by staging but not in the generated spec yet (openapi/ is older);
  // read it as its own small type until `npm run api:update` brings it in.
  const compliance = product.environmental.compliance as typeof product.environmental.compliance & { by_conformity?: HeldConformity[] };
  const options = (compliance.by_conformity ?? [])
    .filter((entry) => entry.held)
    .map((entry) => ({ conformity: entry.conformity.name ?? '', certifications: entry.certifications.filter((c) => c.held).flatMap((c) => c.certification.name ?? []) }))
    .filter((entry) => entry.conformity && entry.certifications.length > 0);
  const pairs = options.flatMap((entry) => entry.certifications.map((certification) => ({ certification, conformity: entry.conformity })));
  const selected =
    pairs.find((pair) => pair.certification === wanted.certification && pair.conformity === wanted.conformity) ??
    pairs.find((pair) => pair.certification === wanted.certification) ??
    pairs.find((pair) => pair.certification === 'DGNB 2023') ??
    pairs[0] ??
    null;

  let calculation: ProductCalculationSchema | undefined;
  const dimensions = ONE_UNIT[product.classification.reference_unit ?? ''];
  if (selected && dimensions) {
    try {
      calculation = await unwrap(
        'calculateBuildingProduct',
        calculateBuildingProduct({ path: { product_id: id }, query: { include: 'cpx,bbsr' }, body: { dimensions, building_life_span: BUILDING_LIFE_SPAN, ...selected } }),
      );
    } catch (error) {
      // The scores of the product itself are still worth showing.
      if (!(error instanceof ConcoreError)) throw error;
    }
  }

  const circularity = product.circularity;
  const din = product.classification.din_category ?? product.classification.effective?.din_category;
  const bbsr = calculation?.bbsr ?? circularity?.bbsr_zi;
  const gwp = calculation?.indicators.GWP as Record<string, number | null | undefined> | undefined;
  return {
    id: product.id,
    name: product.name ?? '',
    type: product.type,
    referenceUnit: product.classification.reference_unit || undefined,
    lifeSpan: opt(product.classification.life_span ?? product.classification.effective?.life_span),
    dinCategory: din ? [din.number, din.name_de ?? din.name].filter(Boolean).join(' ') : undefined,
    options,
    selected,
    cpx: {
      total: calculation?.cpx?.score,
      preuse: calculation?.cpx?.preuse_score,
      postuse: calculation?.cpx?.postuse_score,
      dimensions: CPX_SCORE_DIMENSIONS.map((key) => {
        const dimension = calculation?.cpx?.[key] ?? circularity?.cpx[key];
        return { key, score: opt(dimension?.score), qualification: opt(dimension?.qualification) };
      }),
    },
    dgnbZi: Object.entries(circularity?.dgnb_zi?.aspects ?? {})
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([aspect, value]) => ({
        aspect,
        circularityClass: opt(value.circularity_class),
        score: opt(value.score),
        state: value.readiness.state,
        declared: value.readiness.declared,
        relevant: value.readiness.relevant,
      })),
    bbsr: bbsr
      ? {
          rp: { value: opt(bbsr.rp.value), coverage: opt(bbsr.rp.coverage) },
          zp: { value: opt(bbsr.zp.value), coverage: opt(bbsr.zp.coverage) },
          unscored: (bbsr.unscored ?? []).map((entry) => ({ reason: entry.reason, share: opt(entry.share) })),
        }
      : null,
    lca: calculation
      ? {
          compliant: calculation.is_compliant,
          buildingLifeSpan: BUILDING_LIFE_SPAN,
          massKg: calculation.mass,
          gwp: gwp
            ? {
                unit: calculation.indicator_units.GWP ?? '',
                total: opt(gwp.total),
                dInTotal: calculation.rules.d_in_total,
                modules: GWP_MODULES.map((module) => ({ module, value: opt(gwp[module]) })),
              }
            : null,
          epds: calculation.per_epd.map((epd) => ({
            id: epd.product_epd_id,
            name: opt(epd.epd_name),
            material: opt(epd.material),
            massKg: epd.mass,
            lifeSpan: opt(epd.life_span),
            replacements: epd.num_replacements,
            gwpTotal: opt((epd.indicators as Record<string, Record<string, number | null> | undefined>).GWP?.total),
          })),
        }
      : null,
  };
});
