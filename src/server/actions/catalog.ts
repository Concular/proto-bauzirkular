'use server';

import { revalidatePath } from 'next/cache';
import type { ActionResult } from '@/lib/action-result';
import { type CatalogEntry, type CatalogScores, catalogEntry } from '@/pipeline/catalog';
import { actionFailure } from '@/server/action-failure';
import { calculateBuildingProducts, ConcoreError, type ProductCalculationSchema, type ProductDetailSchema, searchBuildingProducts, unwrap } from '@/server/concore';
import { catalogProductsPartition, getPipeline, isAwsError } from '@/server/pipeline/config';

/**
 * Sync the organisation's copy of Concore's product catalogue (`src/pipeline/catalog.ts`).
 *
 * Concore has no "changed since" filter and no feed of deletions, so a sync reads everything the
 * organisation sees through the product search, page by page (`syncCatalogStepAction`), writes
 * what differs and, once every page is read, removes what is gone.
 *
 * The scores come with it: the circularity scores are on the product, and the figures that need
 * a quantity (GWP, mass, the overall CPX) are calculated for 1 reference unit, in batches per
 * certification. A product Concore cannot calculate keeps its entry and misses those figures.
 */

const PAGE_SIZE = 100;
/** A stop for a search that never ends; far above any catalogue seen so far. */
const MAX_PAGES = 500;
/** How many batch calculations run side by side: enough to finish in time, few enough not to swamp Concore. */
const PARALLEL_CALLS = 6;
/** A running sync whose last step is older than this is not continued: its pages may be stale. */
const SYNC_RESUME_MS = 10 * 60 * 1000;

/** Run the tasks at most `PARALLEL_CALLS` at a time; results in the tasks' order. The first failure rejects. */
async function inParallel<T>(tasks: (() => Promise<T>)[]): Promise<T[]> {
  const results = new Array<T>(tasks.length);
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const index = next++;
      results[index] = await tasks[index]!();
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL_CALLS, tasks.length) }, worker));
  return results;
}

const unique = <T,>(values: (T | null | undefined)[]): T[] => [...new Set(values.filter((value): value is T => value !== null && value !== undefined && value !== ''))];

/** Concore's limit for one batch calculation. */
const BATCH_SIZE = 200;
/** Concore's default study period, as on the scores page. */
const BUILDING_LIFE_SPAN = 50;
/** The certification to calculate with where a product holds it; otherwise the first it holds. */
const PREFERRED_CERTIFICATION = 'DGNB 2023';
const DGNB_ASPECTS = ['ZI1', 'ZI4', 'ZI5', 'ZI6', 'ZI7'];

/** Exactly 1 of the reference unit. */
const ONE_UNIT: Record<string, { volume?: number; area?: number; length?: number; quantity?: number; object_mass?: number }> = {
  M: { length: 1 },
  M2: { area: 1 },
  M3: { volume: 1 },
  KG: { object_mass: 1 },
  PCS: { quantity: 1 },
};

type Scheme = { certification: string; conformity: string };
type Named = { name?: string | null };
type HeldConformity = { conformity: Named; held: boolean; certifications: { certification: Named; held: boolean }[] };

/** Stable figures: Concore's floats differ in their last digits from call to call. */
const figure = (value: number | null | undefined): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? Number(value.toPrecision(6)) : undefined);
/** An object without its empty fields, or nothing when none is left. */
function filled<T extends object>(value: T): T | undefined {
  const entries = Object.entries(value).filter(([, field]) => field !== undefined);
  return entries.length > 0 ? (Object.fromEntries(entries) as T) : undefined;
}

/** The pair to calculate a product with: one its EPDs hold. */
function schemeOf(product: ProductDetailSchema): Scheme | undefined {
  // `by_conformity` is served by staging but not in the generated spec yet; see `catalog-product.ts`.
  const compliance = product.environmental.compliance as typeof product.environmental.compliance & { by_conformity?: HeldConformity[] };
  const pairs = (compliance.by_conformity ?? [])
    .filter((entry) => entry.held && entry.conformity.name)
    .flatMap((entry) => entry.certifications.filter((c) => c.held && c.certification.name).map((c) => ({ certification: c.certification.name!, conformity: entry.conformity.name! })));
  return pairs.find((pair) => pair.certification === PREFERRED_CERTIFICATION) ?? pairs[0];
}

function toScores(product: ProductDetailSchema, scheme: Scheme | undefined, calculation: ProductCalculationSchema | undefined): CatalogScores | undefined {
  const circularity = product.circularity;
  const gwp = calculation?.indicators.GWP as Record<string, number | null | undefined> | undefined;
  const bbsr = calculation?.bbsr ?? circularity?.bbsr_zi;
  const aspects = circularity?.dgnb_zi?.aspects ?? {};
  return filled<CatalogScores>({
    scheme: calculation ? scheme : undefined,
    compliant: calculation?.is_compliant,
    mass_kg: figure(calculation?.mass),
    gwp: gwp && filled({ unit: calculation?.indicator_units.GWP ?? undefined, total: figure(gwp.total), a1_a3: figure(gwp.a1_a3), b4: figure(gwp.b4), c3: figure(gwp.c3), c4: figure(gwp.c4), d: figure(gwp.d) }),
    cpx: filled({ score: figure(calculation?.cpx?.score), preuse: figure(calculation?.cpx?.preuse_score), postuse: figure(calculation?.cpx?.postuse_score) }),
    bbsr: bbsr ? filled({ rp: figure(bbsr.rp.value), zp: figure(bbsr.zp.value), rp_coverage: figure(bbsr.rp.coverage), zp_coverage: figure(bbsr.zp.coverage) }) : undefined,
    dgnb_zi: filled(Object.fromEntries(DGNB_ASPECTS.map((aspect) => [aspect, figure(aspects[aspect]?.score)]))) as Record<string, number> | undefined,
  });
}

/**
 * Calculate 1 reference unit of each product under one scheme. Concore answers a batch as a
 * whole, so a batch it refuses is halved until the product it cannot calculate stands alone.
 */
async function calculateBatch(products: ProductDetailSchema[], scheme: Scheme, into: Map<string, ProductCalculationSchema>): Promise<void> {
  if (products.length === 0) return;
  try {
    const result = await unwrap(
      'calculateBuildingProducts',
      calculateBuildingProducts({
        query: { include: 'cpx,bbsr' },
        body: { ...scheme, building_life_span: BUILDING_LIFE_SPAN, items: products.map((product) => ({ product_id: product.id, dimensions: ONE_UNIT[product.classification.reference_unit ?? '']! })) },
      }),
    );
    result.items.forEach((item, index) => {
      const product = products[index];
      if (product) into.set(product.id, item);
    });
  } catch (error) {
    // Only a refusal of the request itself (not found, not calculable) is worth narrowing down.
    if (!(error instanceof ConcoreError) || ![400, 404, 409, 422].includes(error.status ?? 0)) throw error;
    if (products.length === 1) return;
    const half = Math.ceil(products.length / 2);
    await calculateBatch(products.slice(0, half), scheme, into);
    await calculateBatch(products.slice(half), scheme, into);
  }
}

/** The calculation of 1 reference unit for every product that has a scheme and a unit. */
async function calculateAll(products: ProductDetailSchema[]): Promise<{ schemes: Map<string, Scheme>; calculations: Map<string, ProductCalculationSchema> }> {
  const schemes = new Map<string, Scheme>();
  const groups = new Map<string, { scheme: Scheme; products: ProductDetailSchema[] }>();
  for (const product of products) {
    const scheme = schemeOf(product);
    if (!scheme || !ONE_UNIT[product.classification.reference_unit ?? '']) continue;
    schemes.set(product.id, scheme);
    const key = `${scheme.certification}|${scheme.conformity}`;
    const group = groups.get(key) ?? { scheme, products: [] };
    group.products.push(product);
    groups.set(key, group);
  }
  const calculations = new Map<string, ProductCalculationSchema>();
  const batches = [...groups.values()].flatMap((group) =>
    Array.from({ length: Math.ceil(group.products.length / BATCH_SIZE) }, (_, index) => () => calculateBatch(group.products.slice(index * BATCH_SIZE, (index + 1) * BATCH_SIZE), group.scheme, calculations)),
  );
  await inParallel(batches);
  return { schemes, calculations };
}

function toEntry(product: ProductDetailSchema, scores: CatalogScores | undefined): CatalogEntry {
  const rows = (product.environmental.groups ?? []).flatMap((group) => group.rows ?? []);
  const din = product.classification.din_category ?? product.classification.effective?.din_category;
  const epds = new Map(rows.map((row) => [row.epd_id, row.epd?.name_de ?? row.epd?.name_en ?? undefined]));
  const materials = new Map(rows.flatMap((row) => (row.material ? [[row.material.id, row.material.name ?? undefined] as const] : [])));
  const parts = (product.component_parts?.items ?? []).slice().sort((a, b) => a.position - b.position);
  return catalogEntry({
    product_id: product.id,
    revision: product.revision,
    type: product.type,
    name: product.name ?? '',
    reference_unit: product.classification.reference_unit || undefined,
    life_span: product.classification.life_span ?? product.classification.effective?.life_span ?? undefined,
    din: din ? { id: din.id, number: din.number ?? undefined, name: din.name_de ?? din.name ?? undefined } : undefined,
    product_class: product.classification.product_class ? { id: product.classification.product_class.id, name: product.classification.product_class.name ?? undefined } : undefined,
    organisation_id: product.ownership.organisation?.id,
    is_public: product.ownership.is_public,
    status: product.state.disabled_status,
    materials: [...materials].map(([id, name]) => ({ id, name })),
    epds: [...epds].map(([id, name]) => ({ id, name })),
    conformities: unique((product.environmental.compliance.conformities ?? []).map((conformity) => conformity.name)),
    parts: parts.map((part) => ({ product_id: part.product_id, name: part.product.name ?? undefined, unit_conversion: part.unit_conversion, thickness: part.thickness ?? undefined })),
    scores,
    modified_at: product.modified_at,
  });
}

export type CatalogSyncStep = { status: 'running'; done: number; total: number } | { status: 'complete'; count: number; written: number; removed: number };

const searchPage = (page: number) =>
  // By name, so that a product created during the read moves no other product across a page border.
  unwrap('searchBuildingProducts', searchBuildingProducts({ body: { sort_by: 'name', sort_order: 'asc' }, query: { page, page_size: PAGE_SIZE, include: 'environmental,component_parts,circularity' } }));

/**
 * One step of a sync: read one page of Concore's product search, calculate its products and
 * write what differs. The catalogue page calls this until it answers `complete`.
 *
 * In steps because the host ends a request after 28 seconds and one page alone can take 9. A
 * step that fails or is cut off changes nothing, so the next call reads the same page again; a
 * sync nobody continued for `SYNC_RESUME_MS` starts over. Two callers at once read the same page
 * twice, which writes the same entries twice and does no harm.
 */
export async function syncCatalogStepAction(): Promise<ActionResult<CatalogSyncStep>> {
  try {
    const { store } = getPipeline();
    const { pk } = await catalogProductsPartition();
    const previous = await store.getCatalogSync(pk);
    const resumed = previous?.status === 'running' && previous.next_page !== undefined && Date.now() - Date.parse(previous.updated_at ?? previous.started_at) < SYNC_RESUME_MS ? previous : undefined;
    const startedAt = resumed?.started_at ?? new Date().toISOString();
    const page = resumed?.next_page ?? 1;
    try {
      if (!resumed) await store.clearCatalogSeen(pk);
      const result = await searchPage(page);
      const total = result.count;
      // A count that moves during the read means products came or went, and the pages shifted.
      const steady = !resumed || (resumed.steady !== false && resumed.total === total);
      const { schemes, calculations } = await calculateAll(result.items);
      const fresh = result.items.map((product) => toEntry(product, toScores(product, schemes.get(product.id), calculations.get(product.id))));
      const written = (resumed?.written ?? 0) + (await store.writeCatalogEntries(pk, fresh));
      await store.putCatalogSeen(pk, page, fresh.map((entry) => entry.product_id));
      const done = (resumed?.done ?? 0) + fresh.length;

      if (fresh.length > 0 && done < total && page < MAX_PAGES) {
        await store.putCatalogSync(pk, { status: 'running', started_at: startedAt, updated_at: new Date().toISOString(), count: previous?.count, total, done, next_page: page + 1, written, steady });
        return { ok: true, data: { status: 'running', done, total } };
      }

      // Fewer distinct products than Concore counted, or a catalogue that changed under the read:
      // the read may not be everything, so nothing may be removed.
      const seen = new Set(await store.listCatalogSeen(pk));
      const complete = steady && seen.size >= total;
      const { removed, count } = complete ? await store.removeCatalogEntriesExcept(pk, seen) : { removed: 0, count: (await store.listCatalogEntries(pk)).length };
      await store.putCatalogSync(pk, { status: complete ? 'complete' : 'failed', started_at: startedAt, finished_at: new Date().toISOString(), count, written, removed });
      await store.clearCatalogSeen(pk);
      revalidatePath('/catalog');
      if (!complete) return { ok: false, code: 'unavailable' };
      return { ok: true, data: { status: 'complete', count, written, removed } };
    } catch (error) {
      // A sync that fails on its first page has nothing to continue from.
      if (!resumed) await store.putCatalogSync(pk, { status: 'failed', started_at: startedAt, finished_at: new Date().toISOString(), count: previous?.count }).catch(() => undefined);
      throw error;
    }
  } catch (error) {
    if (isAwsError(error)) {
      console.error('[action syncCatalogStep]', error);
      return { ok: false, code: 'storage_unavailable' };
    }
    return actionFailure('syncCatalogStep', error);
  }
}
