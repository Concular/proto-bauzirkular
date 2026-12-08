import 'server-only';
import { type CatalogDraft, type CatalogDraftKind, type CatalogDraftNote, type CatalogDraftSource, type CatalogDraftState, type CatalogIssue, type CatalogProduct, catalogBlockers, type CpxDimension } from '@/pipeline/catalog-drafts';
import type { CatalogDraftSummary } from '@/pipeline/store';
import { catalogPartition, getPipeline } from '@/server/pipeline/config';
import { catalogNames } from '@/server/queries/catalog';

/**
 * Reads for catalogue drafts: building products that are described here and not yet in
 * Concore's product catalogue. They live in the pipeline's DynamoDB table, one partition per
 * organisation (`currentScope()`). View models only.
 */

export type CatalogDraftRow = {
  id: string;
  name: string | undefined;
  kind: CatalogDraftKind;
  state: CatalogDraftState;
  referenceUnit: string | undefined;
  lifeSpan: number | undefined;
  dinCategoryId: string | undefined;
  confidence: number | undefined;
  source: CatalogDraftSource['kind'] | undefined;
  editedByUser: boolean;
  /** The Concore product, once committed. */
  productId: string | undefined;
  /** The failure code of the last commit attempt. */
  commitError: string | undefined;
  createdAt: string;
  updatedAt: string;
};

export type CatalogDraftDetail = CatalogDraftRow & {
  /** Sent back with every change, so two people cannot overwrite each other. */
  version: number;
  product: CatalogProduct;
  notes: CatalogDraftNote[];
  sources: CatalogDraftSource[];
  /** The DIN category by number and name, when the synced catalogue knows it; else its id. */
  dinCategory: string | undefined;
  /** A product's EPD rows, group by group. */
  rows: CatalogDraftEpdRow[];
  /** A component's layers, in order. */
  layers: CatalogDraftLayerRow[];
  /** What is missing before a commit, as far as it shows without asking Concore. */
  blockers: CatalogIssue[];
  /** What Concore refused at the last commit attempt. */
  commitIssues: CatalogIssue[];
  cpxDefaulted: CpxDimension[];
};

export type CatalogDraftEpdRow = { id: string; group: number; epd: string | undefined; material: string | undefined; factor: number | undefined };

export type CatalogDraftLayerRow = {
  id: string;
  name: string | undefined;
  /** In the catalogue already, or described here and created at commit. */
  origin: 'catalogue' | 'described' | 'open';
  unitConversion: number | undefined;
  thickness: number | undefined;
  /** EPD rows of a described layer. */
  epdRows: number;
};

function toRow(draft: CatalogDraftSummary | CatalogDraft): CatalogDraftRow {
  return {
    id: draft.draft_id,
    name: draft.product.name,
    kind: draft.kind ?? 'PRODUCT',
    state: draft.state,
    referenceUnit: draft.product.classification?.reference_unit,
    lifeSpan: draft.product.classification?.life_span,
    dinCategoryId: draft.product.classification?.din_category_id,
    confidence: draft.confidence,
    source: draft.sources[0]?.kind,
    editedByUser: draft.edited_by_user,
    productId: draft.commit.concore_product_id,
    commitError: draft.commit.error_code,
    createdAt: draft.created_at,
    updatedAt: draft.updated_at,
  };
}

/** The organisation's catalogue drafts, newest first. */
export async function listCatalogDrafts(state?: CatalogDraftState): Promise<CatalogDraftRow[]> {
  const { store } = getPipeline();
  const { pk } = await catalogPartition();
  return (await store.listCatalogDrafts(pk, state)).map(toRow);
}

export async function getCatalogDraft(draftId: string): Promise<CatalogDraftDetail | null> {
  const { store } = getPipeline();
  const { pk } = await catalogPartition();
  const draft = await store.getCatalogDraft(pk, draftId);
  if (!draft) return null;
  // Names come from the synced catalogue; an id it does not know is shown as it is.
  const names = await catalogNames().catch(() => ({ products: new Map<string, string>(), din: new Map<string, string>(), epds: new Map<string, string>(), materials: new Map<string, string>() }));
  const dinId = draft.product.classification?.din_category_id;
  return {
    ...toRow(draft),
    dinCategory: dinId ? (names.din.get(dinId) ?? dinId) : undefined,
    rows: (draft.product.groups ?? []).flatMap((group, g) =>
      group.rows.map((row, r) => ({ id: `${g}.${r}`, group: g + 1, epd: row.epd_id ? (names.epds.get(row.epd_id) ?? row.epd_id) : undefined, material: row.material_id ? (names.materials.get(row.material_id) ?? row.material_id) : undefined, factor: row.factor })),
    ),
    layers: (draft.product.layers ?? []).map((layer, index) => ({
      id: String(index),
      name: layer.product_id ? (names.products.get(layer.product_id) ?? layer.product_id) : layer.product?.name,
      origin: layer.product_id ? 'catalogue' : layer.product ? 'described' : 'open',
      unitConversion: layer.unit_conversion,
      thickness: layer.thickness,
      epdRows: (layer.product?.groups ?? []).reduce((sum, group) => sum + group.rows.length, 0),
    })),
    version: draft.version,
    product: draft.product,
    notes: draft.notes,
    sources: draft.sources,
    blockers: catalogBlockers(draft.product, draft.kind),
    commitIssues: draft.commit.issues ?? [],
    cpxDefaulted: draft.commit.cpx_defaulted ?? [],
  };
}
