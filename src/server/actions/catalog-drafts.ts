'use server';

import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import type { ActionResult } from '@/lib/action-result';
import {
  type CatalogDraft,
  type CatalogIssue,
  catalogBlockers,
  compactDraft,
  CPX_DIMENSIONS,
  type CpxKey,
  newCatalogDraft,
  toCatalogProduct,
  toComponentBody,
  toCreateBody,
  toDraftPath,
  validateCatalogDraft,
} from '@/pipeline/catalog-drafts';
import { StoreConflictError } from '@/pipeline/store';
import { actionFailure } from '@/server/action-failure';
import { ConcoreError, createBuildingProduct, createComponent, listCpxOptions, unwrap } from '@/server/concore';
import { catalogPartition, getPipeline, isAwsError } from '@/server/pipeline/config';

/**
 * Writes for catalogue drafts: store a product description (DynamoDB), change it, check it
 * against Concore (dry run) and commit it to Concore's product catalogue. The product belongs to
 * the organisation the request acts as; a draft never names one.
 */

const CATALOG_PATH = '/catalog-drafts';
/** A commit that has not finished after this long is taken to have died; the draft can be committed again. */
const COMMIT_LOCK_MS = 2 * 60 * 1000;

const DraftId = z.string().regex(/^\d{8}T\d{6}Z-[0-9a-f]{8}$/);
const Note = z.object({
  target: z.string().trim().min(1).max(200).optional(),
  text: z.string().trim().min(1).max(4000),
  author: z.string().trim().min(1).max(200),
  confidence: z.number().min(0).max(1).optional(),
});
const Source = z.object({
  kind: z.enum(['manual', 'extract', 'agent']),
  building_id: z.string().trim().min(1).max(128).optional(),
  document_id: z.string().trim().min(1).max(128).optional(),
  run_id: z.string().trim().min(1).max(128).optional(),
  position_id: z.string().trim().min(1).max(128).optional(),
  author: z.string().trim().min(1).max(200).optional(),
});
/** Concore's create body, a Concore product-draft payload, or the stored shape: `toCatalogProduct` reads all three. */
const Product = z.record(z.string(), z.unknown());

function failure(action: string, error: unknown): ActionResult<never> {
  if (error instanceof StoreConflictError) return { ok: false, code: 'transition_not_allowed' };
  if (isAwsError(error)) {
    console.error(`[action ${action}]`, error);
    return { ok: false, code: 'storage_unavailable' };
  }
  return actionFailure(action, error);
}

/** The next version of a draft, checked against the schema and the size limit before it is written. */
function next(draft: CatalogDraft, changes: Partial<CatalogDraft>): CatalogDraft | null {
  const changed = compactDraft({ ...draft, ...changes, version: draft.version + 1, updated_at: new Date().toISOString() });
  const validation = validateCatalogDraft(changed);
  if (!validation.ok) console.error('[catalog draft] not valid:', validation.problems.join('; '));
  return validation.ok ? changed : null;
}

// ---------------------------------------------------------------- create, change, remove

const Create = z.object({
  product: Product,
  /** Left out: a component when the product has layers, else a product. */
  kind: z.enum(['PRODUCT', 'COMPONENT']).optional(),
  confidence: z.number().min(0).max(1).optional(),
  notes: z.array(Note).max(200).optional(),
  sources: z.array(Source).max(50).optional(),
});

export async function createCatalogDraftAction(input: z.input<typeof Create>): Promise<ActionResult<{ id: string }>> {
  const parsed = Create.safeParse(input);
  if (!parsed.success) return { ok: false, code: 'invalid_input' };
  try {
    const draft = newCatalogDraft({ ...parsed.data, now: new Date(), random: randomUUID() });
    if (!validateCatalogDraft(draft).ok) return { ok: false, code: 'invalid_input' };
    const { store } = getPipeline();
    const { pk } = await catalogPartition();
    await store.putCatalogDrafts(pk, [draft]);
    revalidatePath(CATALOG_PATH);
    return { ok: true, data: { id: draft.draft_id } };
  } catch (error) {
    return failure('createCatalogDraft', error);
  }
}

const Save = z.object({ draftId: DraftId, version: z.number().int().min(1), product: Product.optional(), notes: z.array(Note).max(200).optional() });

/** Change a draft's product or notes. `version` is the version that was read. */
export async function saveCatalogDraftAction(input: z.input<typeof Save>): Promise<ActionResult<{ version: number }>> {
  const parsed = Save.safeParse(input);
  if (!parsed.success) return { ok: false, code: 'invalid_input' };
  const { draftId, version, product, notes } = parsed.data;
  try {
    const { store } = getPipeline();
    const { pk } = await catalogPartition();
    const draft = await store.getCatalogDraft(pk, draftId);
    if (!draft) return { ok: false, code: 'not_found' };
    if (draft.state !== 'draft' || draft.version !== version) return { ok: false, code: 'transition_not_allowed' };
    const { error_code: _code, issues: _issues, ...commit } = draft.commit;
    const stored = product ? toCatalogProduct(product) : undefined;
    // The kind follows the description: layers make a component, EPD groups or CPX a product.
    // A description that shows neither keeps the kind it had.
    const kind = stored?.layers ? 'COMPONENT' : stored?.groups || stored?.cpx ? 'PRODUCT' : draft.kind;
    const changed = next(draft, {
      ...(stored ? { product: stored, kind, edited_by_user: true, commit } : {}),
      ...(notes ? { notes } : {}),
    });
    if (!changed) return { ok: false, code: 'invalid_input' };
    await store.saveCatalogDraft(pk, changed);
    revalidatePath(CATALOG_PATH);
    return { ok: true, data: { version: changed.version } };
  } catch (error) {
    return failure('saveCatalogDraft', error);
  }
}

const SetState = z.object({ draftId: DraftId, state: z.enum(['draft', 'discarded']) });

/** Set a draft aside (`discarded`) or bring it back (`draft`). */
export async function setCatalogDraftStateAction(input: z.input<typeof SetState>): Promise<ActionResult<{ version: number }>> {
  const parsed = SetState.safeParse(input);
  if (!parsed.success) return { ok: false, code: 'invalid_input' };
  try {
    const { store } = getPipeline();
    const { pk } = await catalogPartition();
    const draft = await store.getCatalogDraft(pk, parsed.data.draftId);
    if (!draft) return { ok: false, code: 'not_found' };
    const from = parsed.data.state === 'discarded' ? 'draft' : 'discarded';
    if (draft.state !== from) return { ok: false, code: 'transition_not_allowed' };
    const changed = next(draft, { state: parsed.data.state });
    if (!changed) return { ok: false, code: 'invalid_input' };
    await store.saveCatalogDraft(pk, changed);
    revalidatePath(CATALOG_PATH);
    return { ok: true, data: { version: changed.version } };
  } catch (error) {
    return failure('setCatalogDraftState', error);
  }
}

/** Remove a draft for good. A committed draft stays: it is the record of where the product came from. */
export async function deleteCatalogDraftAction(input: { draftId: string }): Promise<ActionResult<null>> {
  const parsed = z.object({ draftId: DraftId }).safeParse(input);
  if (!parsed.success) return { ok: false, code: 'invalid_input' };
  try {
    const { store } = getPipeline();
    const { pk } = await catalogPartition();
    const draft = await store.getCatalogDraft(pk, parsed.data.draftId);
    if (!draft) return { ok: false, code: 'not_found' };
    if (draft.state === 'committed' || draft.state === 'committing') return { ok: false, code: 'transition_not_allowed' };
    await store.deleteCatalogDraft(pk, draft.draft_id);
    revalidatePath(CATALOG_PATH);
    return { ok: true, data: null };
  } catch (error) {
    return failure('deleteCatalogDraft', error);
  }
}

// ---------------------------------------------------------------- check and commit

/** For each CPX dimension the least favourable option, so an unreviewed draft never flatters itself. */
async function cpxDefaults(): Promise<Partial<Record<CpxKey, string>>> {
  const dimensions = await unwrap('listCpxOptions', listCpxOptions());
  const defaults: Partial<Record<CpxKey, string>> = {};
  for (const dimension of CPX_DIMENSIONS) {
    const options = (dimensions.find((entry) => entry.dimension === dimension)?.options ?? []).filter((option) => typeof option.score === 'number');
    const worst = options.sort((a, b) => (a.score ?? 0) - (b.score ?? 0))[0];
    if (worst) defaults[`${dimension}_id`] = worst.id;
  }
  return defaults;
}

/** Concore created a product, but the draft could not be told: the draft stays locked and the id is only in the log. */
class CreatedButNotRecordedError extends Error {
  constructor(what: string, productId: string, cause: unknown) {
    super(`Concore created product ${productId} for ${what}, but the draft could not be written. Record the id on the draft by hand before committing it again.`, { cause });
    this.name = 'CreatedButNotRecordedError';
  }
}

/**
 * Write the draft after Concore created something for it. Losing this write would let a later
 * commit create the same product again, so it is tried a few times; a conflict is not, because
 * someone else holds the draft then.
 */
async function recordCreated(what: string, productId: string, write: () => Promise<void>): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await write();
    } catch (error) {
      if (error instanceof StoreConflictError || attempt >= 3) throw new CreatedButNotRecordedError(what, productId, error);
      await new Promise((resolve) => setTimeout(resolve, 200 * 2 ** attempt));
    }
  }
}

/** What Concore refused, as paths into the stored product and Concore's own codes. Never its sentences. */
function concoreIssues(error: unknown): CatalogIssue[] | null {
  if (!(error instanceof ConcoreError) || (error.status !== 400 && error.status !== 422)) return null;
  const body = error.detail as { code?: unknown; errors?: unknown; detail?: unknown } | null;
  const coded = Array.isArray(body?.errors) ? body.errors : [];
  const issues = coded.flatMap((entry: { path?: unknown; code?: unknown }) => (typeof entry?.code === 'string' ? [{ path: toDraftPath(typeof entry.path === 'string' ? entry.path : ''), code: entry.code }] : []));
  if (issues.length > 0) return issues;
  // A request the schema refused: django-ninja's `{detail: [{loc, type}]}`.
  const shape = Array.isArray(body?.detail) ? body.detail : [];
  const located = shape.flatMap((entry: { loc?: unknown; type?: unknown }) =>
    Array.isArray(entry?.loc) && typeof entry.type === 'string' ? [{ path: toDraftPath(entry.loc.filter((part) => part !== 'body' && part !== 'payload').join('.')), code: entry.type }] : [],
  );
  if (located.length > 0) return located;
  return [{ path: '', code: typeof body?.code === 'string' ? body.code : 'rejected' }];
}

/**
 * Every reason the draft could not be created: first what shows without Concore, then, when
 * that is clean, Concore's own verdict from a dry run (unknown ids, EPDs the organisation may
 * not use). Nothing is written, here or there.
 */
export async function checkCatalogDraftAction(input: { draftId: string }): Promise<ActionResult<{ issues: CatalogIssue[]; /** Who found them: this prototype's own check, or Concore's dry run. */ source: 'draft' | 'concore' }>> {
  const parsed = z.object({ draftId: DraftId }).safeParse(input);
  if (!parsed.success) return { ok: false, code: 'invalid_input' };
  try {
    const { store } = getPipeline();
    const { pk } = await catalogPartition();
    const draft = await store.getCatalogDraft(pk, parsed.data.draftId);
    if (!draft) return { ok: false, code: 'not_found' };
    const blockers = catalogBlockers(draft.product, draft.kind);
    if (blockers.length > 0) return { ok: true, data: { issues: blockers, source: 'draft' } };

    // One dry run per thing a commit would create; `prefix` puts Concore's paths where the draft has them.
    const issues: CatalogIssue[] = [];
    const dryRun = async (prefix: string, call: () => Promise<unknown>) => {
      try {
        await call();
      } catch (error) {
        const refused = concoreIssues(error);
        if (!refused) throw error;
        issues.push(...refused.map((issue) => ({ path: [prefix, issue.path].filter(Boolean).join('.'), code: issue.code })));
      }
    };
    if (draft.kind !== 'COMPONENT') {
      const { body } = toCreateBody(draft.product, await cpxDefaults());
      await dryRun('', () => unwrap('createBuildingProduct', createBuildingProduct({ body, query: { dry_run: true } })));
      return { ok: true, data: { issues, source: 'concore' } };
    }
    const layers = draft.product.layers ?? [];
    const defaults = layers.some((layer) => layer.product) ? await cpxDefaults() : {};
    for (const [index, layer] of layers.entries()) {
      if (!layer.product) continue;
      const { body } = toCreateBody(layer.product, defaults);
      await dryRun(`layers.${index}.product`, () => unwrap('createBuildingProduct', createBuildingProduct({ body, query: { dry_run: true } })));
    }
    // The component itself can only be tried once every layer has a product in Concore.
    if (layers.every((layer) => layer.product_id)) {
      const body = toComponentBody(draft.product, []);
      await dryRun('', () => unwrap('createComponent', createComponent({ body, query: { dry_run: true } })));
    }
    return { ok: true, data: { issues, source: 'concore' } };
  } catch (error) {
    return failure('checkCatalogDraft', error);
  }
}

/**
 * Create the product or component in Concore's catalogue. A component's described layers are
 * created as products first, then the component from them. The draft is locked (`committing`) before anything
 * is sent, so a second click cannot create it twice. What Concore refuses is stored on the draft
 * (`commit.issues`) and the draft is a draft again.
 *
 * Concore's create takes no id from the caller, so a commit whose answer is lost (timeout) cannot
 * be told from one that failed: the draft then stays `committing` and can be committed again after
 * COMMIT_LOCK_MS. Check the catalogue for the product first.
 */
export async function commitCatalogDraftAction(input: { draftId: string }): Promise<ActionResult<{ productId: string }>> {
  const parsed = z.object({ draftId: DraftId }).safeParse(input);
  if (!parsed.success) return { ok: false, code: 'invalid_input' };
  try {
    const { store } = getPipeline();
    const { pk } = await catalogPartition();
    const draft = await store.getCatalogDraft(pk, parsed.data.draftId);
    if (!draft) return { ok: false, code: 'not_found' };
    if (draft.state === 'committed' && draft.commit.concore_product_id) return { ok: true, data: { productId: draft.commit.concore_product_id } };
    // Measured from the last write, not from the lock: a commit that is still creating layers
    // writes after each one and so keeps its lock.
    const staleLock = draft.state === 'committing' && Date.now() - Date.parse(draft.updated_at) > COMMIT_LOCK_MS;
    if (draft.state !== 'draft' && !staleLock) return { ok: false, code: 'transition_not_allowed' };
    if (catalogBlockers(draft.product, draft.kind).length > 0) return { ok: false, code: 'rejected' };

    const isComponent = draft.kind === 'COMPONENT';
    const layers = draft.product.layers ?? [];
    const needsCpx = !isComponent || layers.some((layer) => layer.product);
    const defaults = needsCpx ? await cpxDefaults() : {};
    const single = isComponent ? undefined : toCreateBody(draft.product, defaults);
    // Built before the lock, so a draft that cannot be sent is never locked.
    const layerBodies = isComponent ? layers.map((layer) => (layer.product ? toCreateBody(layer.product, defaults) : undefined)) : [];

    // Lock. A conflict here means someone else is editing or committing: nothing has been sent.
    // Products an earlier, failed attempt created for the layers are kept and used again.
    let locked = next(draft, { state: 'committing', commit: { started_at: new Date().toISOString(), layer_product_ids: draft.commit.layer_product_ids } });
    if (!locked) return { ok: false, code: 'invalid_input' };
    await store.saveCatalogDraft(pk, locked);

    let productId: string;
    let failedAt = '';
    try {
      if (single) {
        productId = (await unwrap('createBuildingProduct', createBuildingProduct({ body: single.body }))).id as string;
      } else {
        // Concore has no call that creates a component with new products in it, so the layers go
        // first, one by one. Each new product becomes the layer's `product_id` at once: if a later
        // step fails, the next attempt names it instead of creating it again.
        const created = [...(locked.commit.layer_product_ids ?? [])];
        for (const [index, layerBody] of layerBodies.entries()) {
          if (!layerBody) continue;
          failedAt = `layers.${index}.product`;
          const id = (await unwrap('createBuildingProduct', createBuildingProduct({ body: layerBody.body }))).id as string;
          created.push(id);
          const product = { ...locked.product, layers: locked.product.layers?.map((layer, position) => (position === index ? { ...layer, product: undefined, product_id: id } : layer)) };
          const saved: CatalogDraft | null = next(locked, { product, commit: { ...locked.commit, layer_product_ids: created } });
          if (!saved) throw new Error(`The draft is not valid after a layer was created (layer ${index}, Concore product ${id})`);
          await recordCreated(`layer ${index}`, id, () => store.saveCatalogDraft(pk, saved));
          locked = saved;
        }
        failedAt = '';
        productId = (await unwrap('createComponent', createComponent({ body: toComponentBody(locked.product, []) }))).id as string;
      }
    } catch (error) {
      const issues = concoreIssues(error);
      const refused = error instanceof ConcoreError && error.status !== undefined && error.status >= 400 && error.status < 500;
      // Concore answered and said no: nothing was created, the draft is a draft again.
      if (refused) {
        const located = issues?.map((issue) => ({ path: [failedAt, issue.path].filter(Boolean).join('.'), code: issue.code }));
        const released = next(locked, { state: 'draft', commit: { layer_product_ids: locked.commit.layer_product_ids, error_code: error.serverCode ?? `http_${error.status}`, issues: located } });
        if (released) await store.saveCatalogDraft(pk, released);
        revalidatePath(CATALOG_PATH);
      }
      throw error;
    }

    const cpxDefaulted = single?.cpxDefaulted ?? [...new Set(layerBodies.flatMap((layerBody) => layerBody?.cpxDefaulted ?? []))];
    const committedAt = new Date().toISOString();
    // The product exists now, so the draft must end as committed. Should the full record not be
    // valid, the id alone is.
    const committed =
      next(locked, { state: 'committed', commit: { concore_product_id: productId, committed_at: committedAt, cpx_defaulted: cpxDefaulted, layer_product_ids: locked.commit.layer_product_ids } }) ??
      next(locked, { state: 'committed', commit: { concore_product_id: productId, committed_at: committedAt } });
    if (!committed) throw new CreatedButNotRecordedError('the draft', productId, new Error('The committed draft is not valid'));
    await recordCreated('the draft', productId, () => store.saveCatalogDraft(pk, committed));
    revalidatePath(CATALOG_PATH);
    return { ok: true, data: { productId } };
  } catch (error) {
    return failure('commitCatalogDraft', error);
  }
}
