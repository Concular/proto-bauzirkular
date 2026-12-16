'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import type { ActionResult } from '@/lib/action-result';
import { CRITERIA, type Criterion } from '@/pipeline/matching';
import { SCORING_LIMITS, SCORING_STEPS, type ScoringSettings } from '@/pipeline/scoring';
import { actionFailure } from '@/server/action-failure';
import { buildingPartition, catalogProductsPartition, getPipeline, isAwsError, resourcesPartition } from '@/server/pipeline/config';
import { type CatalogRow, searchCatalogRows } from '@/server/queries/catalog';

/**
 * Writes of the organisation's scoring settings (`src/pipeline/scoring.ts`), kept with the
 * take-back systems and wanted records they score against, and of the reference product a person
 * chose for one product draft. Every draft score reads both.
 */

function failure(action: string, error: unknown): ActionResult<never> {
  if (isAwsError(error)) {
    console.error(`[action ${action}]`, error);
    return { ok: false, code: 'storage_unavailable' };
  }
  return actionFailure(action, error);
}

/** Every page that shows a draft's score. */
const revalidate = () => revalidatePath('/buildings', 'layout');

/** A value that is one of the steps the settings screen offers. */
const step = (steps: readonly number[]) => z.number().refine((value) => steps.includes(value));
const Weight = step(SCORING_STEPS.weight);

const Word = z.string().trim().min(1).max(SCORING_LIMITS.text);

const Settings = z.object({
  vetoes: z.array(z.object({ property: Word, value: Word, effect: z.enum(['exclude', 'check']) })).max(SCORING_LIMITS.vetoes),
  matching: z.object({
    min_reference_match: step(SCORING_STEPS.min_reference_match),
    criteria: z.object(Object.fromEntries(CRITERIA.map((criterion) => [criterion, Weight])) as Record<Criterion, typeof Weight>),
  }),
  routes: z.object({
    co2_price_eur_t: step(SCORING_STEPS.co2_price_eur_t),
    full_value_eur: step(SCORING_STEPS.full_value_eur),
    potential_cap: step(SCORING_STEPS.potential_cap),
  }),
  environment: z.object({
    full_gwp_kg: step(SCORING_STEPS.full_gwp_kg),
    gwp_weight: Weight,
    cpx_weight: Weight,
  }),
});

/** Make these the organisation's scoring settings. */
export async function saveScoringSettingsAction(input: ScoringSettings): Promise<ActionResult<{ updatedAt: string }>> {
  const parsed = Settings.safeParse(input);
  if (!parsed.success) return { ok: false, code: 'invalid_input', fieldErrors: { settings: ['invalidValue'] } };
  try {
    const { store } = getPipeline();
    const { pk } = await resourcesPartition();
    const updatedAt = new Date().toISOString();
    await store.putScoringSettings(pk, parsed.data, updatedAt);
    revalidate();
    return { ok: true, data: { updatedAt } };
  } catch (error) {
    return failure('saveScoringSettings', error);
  }
}

/** Go back to the default settings. */
export async function resetScoringSettingsAction(): Promise<ActionResult<null>> {
  try {
    const { store } = getPipeline();
    const { pk } = await resourcesPartition();
    await store.deleteScoringSettings(pk);
    revalidate();
    return { ok: true, data: null };
  } catch (error) {
    return failure('resetScoringSettings', error);
  }
}

// ---------------------------------------------------------------- one draft's choices

const Id = z.string().trim().min(1).max(128).regex(/^[\w-]+$/);

const Choice = z.object({
  buildingId: Id,
  auditId: Id,
  documentId: Id,
  productId: Id,
  /** A product of the synced catalogue; null lets matching find one by class or name again. */
  referenceId: Id.nullable(),
});

/** Choose the reference product a product draft is compared with, or go back to the one matching finds. */
export async function setScoringChoiceAction(input: z.input<typeof Choice>): Promise<ActionResult<null>> {
  const parsed = Choice.safeParse(input);
  if (!parsed.success) return { ok: false, code: 'invalid_input', fieldErrors: z.flattenError(parsed.error).fieldErrors };
  const { buildingId, auditId, documentId, productId, referenceId } = parsed.data;
  try {
    const { store } = getPipeline();
    const { pk } = await buildingPartition(buildingId);
    const draft = await store.getDraft(pk, { auditId, documentId, productId });
    if (!draft || draft.draft.item.type !== 'PRODUCT') return { ok: false, code: 'not_found' };
    if (referenceId) {
      const { pk: catalogPk } = await catalogProductsPartition();
      if (!(await store.listCatalogEntries(catalogPk)).some((entry) => entry.product_id === referenceId)) return { ok: false, code: 'not_found' };
    }
    await store.putScoringChoice(pk, {
      audit_id: auditId,
      document_id: documentId,
      product_id: productId,
      ...(referenceId ? { reference_product_id: referenceId } : {}),
      updated_at: new Date().toISOString(),
    });
    revalidatePath(`/buildings/${buildingId}`, 'layout');
    return { ok: true, data: null };
  } catch (error) {
    return failure('setScoringChoice', error);
  }
}

export type ReferenceCandidate = Pick<CatalogRow, 'id' | 'name' | 'type' | 'referenceUnit' | 'dinNumber' | 'dinName' | 'gwp' | 'gwpUnit' | 'cpx'>;

/** How many products a reference search returns. */
const CANDIDATES = 30;

/**
 * Products of the synced catalogue to choose a reference from, best match first. A read, but
 * asked as someone types in the panel, so a server function.
 */
export async function findReferenceCandidatesAction(text: string): Promise<ActionResult<ReferenceCandidate[]>> {
  const search = z.string().trim().max(200).safeParse(text);
  if (!search.success) return { ok: false, code: 'invalid_input' };
  try {
    const page = await searchCatalogRows({ search: search.data || undefined, page: 1 });
    return {
      ok: true,
      data: page.items.slice(0, CANDIDATES).map(({ id, name, type, referenceUnit, dinNumber, dinName, gwp, gwpUnit, cpx }) => ({ id, name, type, referenceUnit, dinNumber, dinName, gwp, gwpUnit, cpx })),
    };
  } catch (error) {
    return failure('findReferenceCandidates', error);
  }
}
