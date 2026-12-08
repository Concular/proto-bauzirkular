/**
 * Catalogue drafts: a building product that is described but not yet in Concore's product
 * catalogue. Contract: `contracts/catalog-draft/` (schema, example, rules).
 *
 * Not to be confused with the drafts in `drafts.ts`, which become audit items of one building.
 * A catalogue draft belongs to the organisation and becomes a product through Concore's
 * `POST /api/v2/building_product/`.
 *
 * The stored `product` is Concore's create body, reshaped so that it sits well in DynamoDB:
 *
 * - Order is the list order. Groups and rows carry no `position`, `ref` or `id`; `toCreateBody`
 *   numbers them (`g0`, `g0.r1`) when the draft is sent. Nothing to keep dense, nothing to clash.
 * - A row's EPD properties sit on the row (`properties`), not in a map keyed by a row ref.
 * - The graphic group is an index into `groups`, not a ref.
 * - Optional means absent: no `null`, no empty string, no empty map or list.
 * - Numbers are finite (DynamoDB has no NaN or Infinity).
 *
 * No AWS, no Concore, no environment variables in here.
 */
import Ajv2020 from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import catalogDraftSchema from '../../contracts/catalog-draft/catalog-draft.schema.json';

export const CATALOG_DRAFT_SCHEMA_VERSION = '1.1';

export const REFERENCE_UNITS = ['M', 'M2', 'M3', 'KG', 'PCS'] as const;
export type ReferenceUnit = (typeof REFERENCE_UNITS)[number];

export const CPX_DIMENSIONS = ['preuse', 'separability', 'deconstructability', 'reusability'] as const;
export type CpxDimension = (typeof CPX_DIMENSIONS)[number];
export type CpxKey = `${CpxDimension}_id`;

export type PropertyBag = Record<string, unknown>;

export interface CatalogContamination {
  compatibility_class?: string;
  contaminant_label?: string;
  /** Index of the row (in the same group) that is the contaminant. */
  contaminant_row_index?: number;
  reclassified_scenario?: string;
}

export interface CatalogEpdRow {
  epd_id?: string;
  material_id?: string;
  /** EPD unit per product reference unit. */
  factor?: number;
  contaminations?: CatalogContamination[];
  /** The row's EPD properties (`circularity:bbsr_density`…). */
  properties?: PropertyBag;
}

export interface CatalogEpdGroup {
  rows: CatalogEpdRow[];
}

/**
 * One layer of a component, in order. It either names a product of the catalogue (`product_id`)
 * or describes one (`product`) that the commit creates first.
 */
export interface CatalogLayer {
  product_id?: string;
  product?: CatalogProduct;
  /** Scales the layer into the component: layer reference units per component reference unit. */
  unit_conversion?: number;
  /** In mm. Drawn, never calculated with. */
  thickness?: number;
  life_span?: number;
  comment?: string;
}

export type CatalogDraftKind = 'PRODUCT' | 'COMPONENT';

export interface CatalogProduct {
  name?: string;
  classification?: {
    din_category_id?: string;
    reference_unit?: ReferenceUnit;
    life_span?: number;
    product_class_id?: string;
  };
  /** The CPX option ids a person or an extractor chose. Missing ones are filled at commit. */
  cpx?: Partial<Record<CpxKey, string>>;
  groups?: CatalogEpdGroup[];
  graphic_group_index?: number;
  file_ids?: string[];
  /** Product-level properties, keyed as Concore keys them. */
  properties?: PropertyBag;
  /** A component's layers. A component has no `cpx`, `groups` or `graphic_group_index` of its own. */
  layers?: CatalogLayer[];
}

export type CatalogDraftState = 'draft' | 'committing' | 'committed' | 'discarded';

export interface CatalogDraftNote {
  /** What the note is about: `product`, `classification.life_span`, `groups.0.rows.1`… */
  target?: string;
  text: string;
  author: string;
  confidence?: number;
}

export interface CatalogDraftSource {
  kind: 'manual' | 'extract' | 'agent';
  building_id?: string;
  document_id?: string;
  run_id?: string;
  position_id?: string;
  /** The extractor or agent that wrote the draft. */
  author?: string;
}

/** Why a draft cannot be committed: a path into `product` and a fixed code. */
export interface CatalogIssue {
  path: string;
  code: string;
}

export interface CatalogDraft {
  schema_version: string;
  /** Sorts by creation time. */
  draft_id: string;
  /** Absent on drafts of schema 1.0, which are products. */
  kind?: CatalogDraftKind;
  state: CatalogDraftState;
  version: number;
  product: CatalogProduct;
  confidence?: number;
  notes: CatalogDraftNote[];
  sources: CatalogDraftSource[];
  edited_by_user: boolean;
  commit: {
    concore_product_id?: string;
    committed_at?: string;
    /** When the draft was locked for a commit. */
    started_at?: string;
    /** CPX dimensions the commit filled with the least favourable option. */
    cpx_defaulted?: CpxDimension[];
    /** Products the commit of a component created for its layers. */
    layer_product_ids?: string[];
    error_code?: string;
    issues?: CatalogIssue[];
  };
  created_at: string;
  updated_at: string;
}

// ---------------------------------------------------------------- ids and validation

/** `20261208T101500Z-1a2b3c4d`: unique, and sorts by time. */
export function newCatalogDraftId(now: Date, random: string): string {
  return `${now.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')}-${random.replace(/-/g, '').slice(0, 8)}`;
}

/** DynamoDB refuses an item above 400 KB; a draft stays well below so state changes always fit. */
export const MAX_CATALOG_DRAFT_BYTES = 300 * 1024;

const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
const compiled = ajv.compile(catalogDraftSchema);

export function validateCatalogDraft(value: unknown): { ok: true; value: CatalogDraft } | { ok: false; problems: string[] } {
  if (compiled(value)) {
    const size = Buffer.byteLength(JSON.stringify(value), 'utf8');
    return size > MAX_CATALOG_DRAFT_BYTES ? { ok: false, problems: [`(root) is ${size} bytes, above ${MAX_CATALOG_DRAFT_BYTES}`] } : { ok: true, value: value as unknown as CatalogDraft };
  }
  return { ok: false, problems: (compiled.errors ?? []).slice(0, 10).map((error) => `${error.instancePath || '(root)'} ${error.message ?? 'is invalid'}`) };
}

// ---------------------------------------------------------------- in: Concore shape → stored shape

type Loose = Record<string, unknown>;

const isObject = (value: unknown): value is Loose => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
const finite = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);
const byPosition = (list: unknown): Loose[] =>
  (Array.isArray(list) ? list.filter(isObject) : [])
    .map((entry, index) => ({ entry, index, position: finite(entry.position) ?? index }))
    .sort((a, b) => a.position - b.position || a.index - b.index)
    .map(({ entry }) => entry);

/** Drop what DynamoDB or the schema would not take: null, undefined, '', NaN, empty maps and lists. */
export function compact<T>(value: T): T {
  if (Array.isArray(value)) {
    const entries = value.map((entry) => compact(entry)).filter((entry) => entry !== undefined);
    return (entries.length > 0 ? entries : undefined) as T;
  }
  if (isObject(value)) {
    const entries = Object.entries(value)
      .map(([key, entry]) => [key, compact(entry)] as const)
      .filter(([, entry]) => entry !== undefined);
    return (entries.length > 0 ? Object.fromEntries(entries) : undefined) as T;
  }
  if (value === null || value === '' || (typeof value === 'number' && !Number.isFinite(value))) return undefined as T;
  return value;
}

/**
 * Take a product in Concore's shape (a `ProductCreateIN` body, a Concore product-draft payload
 * with `epd_groups`, or the stored shape itself) and return the stored shape. Lenient on
 * purpose: a draft may be incomplete, `catalogBlockers` says what is missing.
 */
export function toCatalogProduct(input: unknown): CatalogProduct {
  const source = isObject(input) ? input : {};
  const classification = isObject(source.classification) ? source.classification : {};
  const environmental = isObject(source.environmental) ? source.environmental : {};
  const properties = isObject(source.properties) ? source.properties : {};
  // Concore's shape nests product properties under `product` next to `epd`; the stored shape is flat.
  const nested = isObject(properties.product) || isObject(properties.epd);
  const epdProperties = nested && isObject(properties.epd) ? properties.epd : {};
  const rawGroups = byPosition(source.groups ?? environmental.groups ?? environmental.epd_groups);
  const cpxSource = isObject(source.cpx) ? source.cpx : isObject(source.circularity) && isObject(source.circularity.cpx) ? source.circularity.cpx : {};

  const rowProperties = (ref: string | undefined): PropertyBag | undefined => {
    const bag = ref ? epdProperties[ref] : undefined;
    return isObject(bag) ? bag : undefined;
  };

  const groups = rawGroups.map((group) => {
    const rawRows = byPosition(group.rows);
    const refs = rawRows.map((row) => text(row.ref) ?? text(row.id));
    return {
      rows: rawRows.map((row, index) => ({
        epd_id: text(row.epd_id),
        material_id: text(row.material_id),
        factor: finite(row.factor),
        contaminations: (Array.isArray(row.contaminations) ? row.contaminations.filter(isObject) : []).map((contamination) => {
          const pointer = text(contamination.contaminant_row_ref) ?? text(contamination.contaminant_row_id);
          const target = pointer ? refs.indexOf(pointer) : -1;
          return {
            compatibility_class: text(contamination.compatibility_class),
            contaminant_label: text(contamination.contaminant_label),
            contaminant_row_index: finite(contamination.contaminant_row_index) ?? (target >= 0 ? target : undefined),
            reclassified_scenario: text(contamination.reclassified_scenario),
          };
        }),
        properties: isObject(row.properties) ? row.properties : rowProperties(refs[index]),
      })),
    };
  });

  const graphicRef = text(environmental.graphic_group);
  const graphicFromRef = graphicRef ? rawGroups.findIndex((group) => text(group.ref) === graphicRef || text(group.id) === graphicRef) : -1;
  const graphicIndex = finite(source.graphic_group_index) ?? finite(environmental.graphic_group_position) ?? (graphicFromRef >= 0 ? graphicFromRef : undefined);
  const parts = isObject(source.component_parts) ? source.component_parts.items : undefined;
  const layers = (Array.isArray(source.layers) ? source.layers.filter(isObject) : byPosition(parts))
    .map((layer, index) => ({ layer, index, order: finite(layer.order) ?? finite(layer.position) ?? index }))
    .sort((a, b) => a.order - b.order || a.index - b.index)
    .map(({ layer }): CatalogLayer => {
      const inline = isObject(layer.product) ? layer.product : undefined;
      const { layers: _nested, ...described } = inline ? toCatalogProduct({ ...inline, name: text(layer.name) ?? inline.name }) : ({} as CatalogProduct);
      return {
        product_id: text(layer.product_id),
        product: inline ? described : undefined,
        unit_conversion: finite(layer.unit_conversion),
        thickness: finite(layer.thickness),
        life_span: finite(layer.life_span),
        comment: text(layer.comment),
      };
    });
  const unit = text(classification.reference_unit)?.toUpperCase();
  const media = isObject(source.media) ? source.media.file_ids : source.file_ids;

  return compactProduct({
      name: text(source.name),
      classification: {
        din_category_id: text(classification.din_category_id),
        reference_unit: (REFERENCE_UNITS as readonly string[]).includes(unit ?? '') ? (unit as ReferenceUnit) : undefined,
        life_span: finite(classification.life_span),
        product_class_id: text(classification.product_class_id),
      },
      cpx: Object.fromEntries(CPX_DIMENSIONS.map((dimension) => [`${dimension}_id`, text(cpxSource[`${dimension}_id`])])),
      groups: groups.length > 0 ? groups : undefined,
      layers: layers.length > 0 ? layers : undefined,
      graphic_group_index: graphicIndex,
      file_ids: (Array.isArray(media) ? media : []).flatMap((id) => text(id) ?? []),
      properties: nested ? (isObject(properties.product) ? properties.product : undefined) : properties,
  });
}

/**
 * `compact` for a product. Two things stay although they are empty: a row (`{}`: a row that
 * still needs its EPD) and a layer (`{}`: a layer that still needs its product).
 */
export function compactProduct(product: CatalogProduct): CatalogProduct {
  const { groups, layers, ...rest } = product;
  const slim: CatalogProduct = compact(rest) ?? {};
  if (groups && groups.length > 0) slim.groups = groups.map((group) => ({ rows: (group.rows ?? []).map((row) => compact(row) ?? {}) }));
  if (layers && layers.length > 0) {
    slim.layers = layers.map(({ product: inline, ...layer }) => ({ ...(compact(layer) ?? {}), ...(inline ? { product: compactProduct(inline) } : {}) }));
  }
  return slim;
}

export function newCatalogDraft(options: {
  product: unknown;
  /** Left out: a component when the product has layers, else a product. */
  kind?: CatalogDraftKind;
  now: Date;
  random: string;
  confidence?: number;
  notes?: CatalogDraftNote[];
  sources?: CatalogDraftSource[];
}): CatalogDraft {
  const at = options.now.toISOString();
  const product = toCatalogProduct(options.product);
  return compactDraft({
    schema_version: CATALOG_DRAFT_SCHEMA_VERSION,
    draft_id: newCatalogDraftId(options.now, options.random),
    kind: options.kind ?? (product.layers ? 'COMPONENT' : 'PRODUCT'),
    state: 'draft',
    version: 1,
    product,
    confidence: options.confidence,
    notes: options.notes ?? [],
    sources: options.sources ?? [{ kind: 'manual' }],
    edited_by_user: false,
    commit: {},
    created_at: at,
    updated_at: at,
  });
}

/** `compact` for a whole draft: the containers the schema requires stay, even when empty. */
export function compactDraft(draft: CatalogDraft): CatalogDraft {
  const { product, notes, sources, commit, ...rest } = draft;
  return {
    ...(compact(rest) as typeof rest),
    product: compactProduct(product),
    notes: compact(notes) ?? [],
    sources: compact(sources) ?? [],
    commit: compact(commit) ?? {},
  };
}

// ---------------------------------------------------------------- checks

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * What stands between the draft and Concore's create, as far as it can be told without asking
 * Concore: the fields the create call and Concore's own product editor require. Whether an id
 * exists and may be used is Concore's answer (dry run, see the server function).
 *
 * CPX is not checked: missing dimensions are filled at commit.
 */
export function catalogBlockers(product: CatalogProduct, kind: CatalogDraftKind = 'PRODUCT'): CatalogIssue[] {
  return kind === 'COMPONENT' ? componentBlockers(product) : productBlockers(product);
}

/**
 * A component: a name, a unit and at least one layer. DIN category and life span may stay open
 * (Concore derives them from the layers). Each layer scales by a positive `unit_conversion` and
 * either names a product or describes one, which is then judged as a product.
 */
function componentBlockers(product: CatalogProduct): CatalogIssue[] {
  const issues: CatalogIssue[] = [];
  const need = (ok: boolean, path: string, code = 'missing') => {
    if (!ok) issues.push({ path, code });
  };
  const positive = (value: number | undefined, path: string, required: boolean, whole = false) => {
    if (value === undefined) need(!required, path);
    else need(value > 0 && (!whole || Number.isInteger(value)), path, 'not_positive');
  };
  need(Boolean(product.name), 'name');
  need(Boolean(product.classification?.reference_unit), 'classification.reference_unit');
  for (const key of ['din_category_id', 'product_class_id'] as const) {
    const value = product.classification?.[key];
    need(!value || UUID.test(value), `classification.${key}`, 'not_an_id');
  }
  positive(product.classification?.life_span, 'classification.life_span', false, true);
  for (const key of ['cpx', 'groups', 'graphic_group_index'] as const) need(product[key] === undefined, key, 'not_allowed');

  const layers = product.layers ?? [];
  need(layers.length > 0, 'layers');
  layers.forEach((layer, index) => {
    const base = `layers.${index}`;
    positive(layer.unit_conversion, `${base}.unit_conversion`, true);
    positive(layer.thickness, `${base}.thickness`, false);
    positive(layer.life_span, `${base}.life_span`, false, true);
    if (layer.product_id && layer.product) need(false, `${base}.product_id`, 'ambiguous');
    else if (layer.product_id) need(UUID.test(layer.product_id), `${base}.product_id`, 'not_an_id');
    else if (layer.product) issues.push(...productBlockers(layer.product).map((issue) => ({ path: `${base}.product.${issue.path}`, code: issue.code })));
    else need(false, `${base}.product`);
  });
  return issues;
}

function productBlockers(product: CatalogProduct): CatalogIssue[] {
  const issues: CatalogIssue[] = [];
  const need = (ok: boolean, path: string, code = 'missing') => {
    if (!ok) issues.push({ path, code });
  };
  const id = (value: string | undefined, path: string, required: boolean) => {
    if (!value) need(!required, path);
    else need(UUID.test(value), path, 'not_an_id');
  };

  need(Boolean(product.name), 'name');
  id(product.classification?.din_category_id, 'classification.din_category_id', true);
  need(Boolean(product.classification?.reference_unit), 'classification.reference_unit');
  const lifeSpan = product.classification?.life_span;
  if (lifeSpan === undefined) need(false, 'classification.life_span');
  else need(Number.isInteger(lifeSpan) && lifeSpan > 0, 'classification.life_span', 'not_positive');
  id(product.classification?.product_class_id, 'classification.product_class_id', false);
  for (const dimension of CPX_DIMENSIONS) id(product.cpx?.[`${dimension}_id`], `cpx.${dimension}_id`, false);

  const groups = product.groups ?? [];
  need(groups.some((group) => group.rows.length > 0), 'groups');
  groups.forEach((group, g) => {
    need(group.rows.length > 0, `groups.${g}.rows`);
    group.rows.forEach((row, r) => {
      const base = `groups.${g}.rows.${r}`;
      id(row.epd_id, `${base}.epd_id`, true);
      id(row.material_id, `${base}.material_id`, true);
      if (row.factor === undefined) need(false, `${base}.factor`);
      else need(row.factor > 0, `${base}.factor`, 'not_positive');
      (row.contaminations ?? []).forEach((contamination, c) => {
        const index = contamination.contaminant_row_index;
        need(index === undefined || (Number.isInteger(index) && index >= 0 && index < group.rows.length && index !== r), `${base}.contaminations.${c}.contaminant_row_index`, 'out_of_range');
        const labelled = contamination.contaminant_label !== undefined;
        // It names a row or carries a label: neither is nothing to go on, both is one too many.
        if (index === undefined && !labelled) need(false, `${base}.contaminations.${c}`);
        else need(index === undefined || !labelled, `${base}.contaminations.${c}`, 'ambiguous');
      });
    });
  });
  const graphic = product.graphic_group_index;
  need(graphic === undefined || (Number.isInteger(graphic) && graphic >= 0 && graphic < groups.length), 'graphic_group_index', 'out_of_range');
  need(product.layers === undefined, 'layers', 'not_allowed');
  return issues;
}

// ---------------------------------------------------------------- out: stored shape → Concore

/** Concore's `ProductCreateIN`, as far as this module needs to know it. */
export interface CatalogCreateBody {
  name: string;
  classification: { din_category_id: string; reference_unit: ReferenceUnit; life_span: number; product_class_id?: string | null };
  circularity: { cpx: Record<CpxKey, string> };
  environmental: {
    groups: {
      ref: string;
      position: number;
      rows: {
        ref: string;
        position: number;
        epd_id: string;
        material_id?: string | null;
        factor?: number;
        contaminations?: { compatibility_class?: string | null; contaminant_label?: string | null; contaminant_row_ref?: string | null; reclassified_scenario?: string | null }[];
      }[];
    }[];
    graphic_group: string | null;
  };
  media: { file_ids: string[] };
  properties: { product: PropertyBag; epd: Record<string, PropertyBag> };
}

const groupRef = (group: number) => `g${group}`;
const rowRef = (group: number, row: number) => `g${group}.r${row}`;

/**
 * The create body for a draft without blockers. `cpxDefaults` answers the dimensions the draft
 * leaves open; a dimension neither answers throws, because Concore refuses a create without it.
 */
export function toCreateBody(product: CatalogProduct, cpxDefaults: Partial<Record<CpxKey, string>>): { body: CatalogCreateBody; cpxDefaulted: CpxDimension[] } {
  const blockers = catalogBlockers(product);
  if (blockers.length > 0) throw new Error(`The draft is not complete: ${blockers.map((issue) => `${issue.path} ${issue.code}`).join(', ')}`);

  const cpxDefaulted = CPX_DIMENSIONS.filter((dimension) => !product.cpx?.[`${dimension}_id`]);
  const cpx = Object.fromEntries(
    CPX_DIMENSIONS.map((dimension) => {
      const key: CpxKey = `${dimension}_id`;
      const value = product.cpx?.[key] ?? cpxDefaults[key];
      if (!value) throw new Error(`No CPX option for ${dimension}`);
      return [key, value];
    }),
  ) as Record<CpxKey, string>;

  const groups = product.groups ?? [];
  const epd: Record<string, PropertyBag> = {};
  groups.forEach((group, g) =>
    group.rows.forEach((row, r) => {
      if (row.properties && Object.keys(row.properties).length > 0) epd[rowRef(g, r)] = row.properties;
    }),
  );
  const classification = product.classification!;
  return {
    cpxDefaulted,
    body: {
      name: product.name!,
      classification: {
        din_category_id: classification.din_category_id!,
        reference_unit: classification.reference_unit!,
        life_span: classification.life_span!,
        product_class_id: classification.product_class_id ?? null,
      },
      circularity: { cpx },
      environmental: {
        groups: groups.map((group, g) => ({
          ref: groupRef(g),
          position: g,
          rows: group.rows.map((row, r) => ({
            ref: rowRef(g, r),
            position: r,
            epd_id: row.epd_id!,
            material_id: row.material_id ?? null,
            factor: row.factor,
            ...(row.contaminations && row.contaminations.length > 0
              ? {
                  contaminations: row.contaminations.map((contamination) => ({
                    compatibility_class: contamination.compatibility_class ?? null,
                    contaminant_label: contamination.contaminant_label ?? null,
                    contaminant_row_ref: contamination.contaminant_row_index === undefined ? null : rowRef(g, contamination.contaminant_row_index),
                    reclassified_scenario: contamination.reclassified_scenario ?? null,
                  })),
                }
              : {}),
          })),
        })),
        graphic_group: product.graphic_group_index === undefined ? null : groupRef(product.graphic_group_index),
      },
      media: { file_ids: product.file_ids ?? [] },
      properties: { product: product.properties ?? {}, epd },
    },
  };
}

/** Concore's `ComponentCreateIN`, as far as this module needs to know it. */
export interface CatalogComponentBody {
  name: string;
  classification: { din_category_id: string | null; reference_unit: ReferenceUnit; life_span: number | null; product_class_id: string | null };
  component_parts: { items: { ref: string; position: number; product_id: string; unit_conversion: number; thickness: number | null; life_span: number | null; comment: string | null }[] };
  media: { file_ids: string[] };
  properties: { product: PropertyBag };
}

/**
 * The create body for a component without blockers. `layerProductIds[i]` is the product of layer
 * `i`: the one it names, or the one that was created for it.
 */
export function toComponentBody(product: CatalogProduct, layerProductIds: (string | undefined)[]): CatalogComponentBody {
  const blockers = componentBlockers(product);
  if (blockers.length > 0) throw new Error(`The draft is not complete: ${blockers.map((issue) => `${issue.path} ${issue.code}`).join(', ')}`);
  return {
    name: product.name!,
    classification: {
      din_category_id: product.classification?.din_category_id ?? null,
      reference_unit: product.classification!.reference_unit!,
      life_span: product.classification?.life_span ?? null,
      product_class_id: product.classification?.product_class_id ?? null,
    },
    component_parts: {
      items: (product.layers ?? []).map((layer, position) => {
        const productId = layer.product_id ?? layerProductIds[position];
        if (!productId) throw new Error(`Layer ${position} has no product yet`);
        return {
          ref: `part-${position}`,
          position,
          product_id: productId,
          unit_conversion: layer.unit_conversion!,
          thickness: layer.thickness ?? null,
          life_span: layer.life_span ?? null,
          comment: layer.comment ?? null,
        };
      }),
    },
    media: { file_ids: product.file_ids ?? [] },
    properties: { product: product.properties ?? {} },
  };
}

/** Turn a path Concore reports (`environmental.groups[0].rows[1].epd_id`) into a path of the stored shape. */
export function toDraftPath(concorePath: string): string {
  return concorePath
    .replace(/\[(\d+)\]/g, '.$1')
    .replace(/^component_parts\.items/, 'layers')
    .replace(/^environmental\.groups/, 'groups')
    .replace(/^environmental\.graphic_group$/, 'graphic_group_index')
    .replace(/^circularity\.cpx/, 'cpx')
    .replace(/^media\.file_ids/, 'file_ids')
    .replace(/^properties\.epd\.g(\d+)\.r(\d+)/, 'groups.$1.rows.$2.properties')
    .replace(/^properties\.product/, 'properties')
    .replace(/^\./, '');
}
