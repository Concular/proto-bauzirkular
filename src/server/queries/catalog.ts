import 'server-only';
import { cache } from 'react';
import { type CatalogEntry, type CatalogEntryType, type CatalogScoreKey, type CatalogSync, catalogScore, searchCatalog } from '@/pipeline/catalog';
import { type Page, toPage } from '@/lib/paging';
import { catalogProductsPartition, getPipeline } from '@/server/pipeline/config';

/**
 * Reads of the synced product catalogue: the organisation's copy of Concore's building products
 * and components in the pipeline's DynamoDB table (`src/pipeline/catalog.ts`). Concore is not
 * called here; `syncCatalogStepAction` fills the copy.
 */

export const CATALOG_PAGE_SIZE = 50;

export type CatalogRow = {
  id: string;
  name: string;
  type: CatalogEntryType;
  referenceUnit: string | undefined;
  lifeSpan: number | undefined;
  dinNumber: string | undefined;
  dinName: string | undefined;
  materials: string[];
  /** Names of a component's parts, in order. */
  parts: string[];
  isPublic: boolean;
  modifiedAt: string;
  /** The overall scores as of the last sync: GWP of 1 reference unit, Concular CPX, BBSR RP and ZP. */
  gwp: number | undefined;
  gwpUnit: string | undefined;
  cpx: number | undefined;
  rp: number | undefined;
  zp: number | undefined;
};

/** `done` of `total` products while a sync runs (or was left unfinished). */
export type CatalogSyncStatus = { status: CatalogSync['status']; startedAt: string; finishedAt: string | undefined; count: number | undefined; done: number | undefined; total: number | undefined } | null;

/** The whole copy, read once per request. */
const loadEntries = cache(async (): Promise<CatalogEntry[]> => {
  const { store } = getPipeline();
  const { pk } = await catalogProductsPartition();
  return store.listCatalogEntries(pk);
});

function toRow(entry: CatalogEntry): CatalogRow {
  return {
    id: entry.product_id,
    name: entry.name,
    type: entry.type,
    referenceUnit: entry.reference_unit,
    lifeSpan: entry.life_span,
    dinNumber: entry.din?.number,
    dinName: entry.din?.name,
    materials: (entry.materials ?? []).flatMap((material) => material.name ?? []),
    parts: (entry.parts ?? []).flatMap((part) => part.name ?? []),
    isPublic: entry.is_public,
    modifiedAt: entry.modified_at,
    gwp: catalogScore(entry, 'gwp'),
    gwpUnit: entry.scores?.gwp?.unit,
    cpx: catalogScore(entry, 'cpx'),
    rp: catalogScore(entry, 'rp'),
    zp: catalogScore(entry, 'zp'),
  };
}

/** Search the copy: best match first, or by name without a search text. */
export async function searchCatalogRows({ search, type, sort, page }: { search?: string; type?: CatalogEntryType; sort?: CatalogScoreKey; page: number }): Promise<Page<CatalogRow>> {
  const hits = searchCatalog(await loadEntries(), { text: search, type, sort });
  const start = (page - 1) * CATALOG_PAGE_SIZE;
  return toPage(hits.slice(start, start + CATALOG_PAGE_SIZE).map((hit) => toRow(hit.entry)), hits.length, page, CATALOG_PAGE_SIZE);
}

export async function getCatalogSyncStatus(): Promise<CatalogSyncStatus> {
  const { store } = getPipeline();
  const { pk } = await catalogProductsPartition();
  const sync = await store.getCatalogSync(pk);
  return sync ? { status: sync.status, startedAt: sync.started_at, finishedAt: sync.finished_at, count: sync.count, done: sync.done, total: sync.total } : null;
}

/** Names for ids, as far as the copy knows them: products, DIN categories, EPDs and materials. For display only. */
export async function catalogNames(): Promise<{ products: Map<string, string>; din: Map<string, string>; epds: Map<string, string>; materials: Map<string, string> }> {
  const entries = await loadEntries();
  const din = new Map<string, string>();
  const epds = new Map<string, string>();
  const materials = new Map<string, string>();
  for (const entry of entries) {
    if (entry.din) din.set(entry.din.id, [entry.din.number, entry.din.name].filter(Boolean).join(' '));
    for (const epd of entry.epds ?? []) if (epd.name) epds.set(epd.id, epd.name);
    for (const material of entry.materials ?? []) if (material.name) materials.set(material.id, material.name);
  }
  return { products: new Map(entries.map((entry) => [entry.product_id, entry.name])), din, epds, materials };
}
