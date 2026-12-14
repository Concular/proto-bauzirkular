'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import type { ActionResult } from '@/lib/action-result';
import { CRITERIA, type Criterion } from '@/pipeline/matching';
import { SCORING_LIMITS, type ScoringSettings } from '@/pipeline/scoring';
import { actionFailure } from '@/server/action-failure';
import { getPipeline, isAwsError, resourcesPartition } from '@/server/pipeline/config';

/**
 * Writes of the organisation's scoring settings (`src/pipeline/scoring.ts`), kept with the
 * take-back systems and wanted records they score against. Every draft score reads them.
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

const Weight = z.number().finite().min(SCORING_LIMITS.weight.min).max(SCORING_LIMITS.weight.max);

const Settings = z.object({
  parts: z.object({ environment: Weight, wanted: Weight, takeback: Weight }),
  environment: z.object({
    full_gwp_kg: z.number().finite().min(SCORING_LIMITS.full_gwp_kg.min).max(SCORING_LIMITS.full_gwp_kg.max),
    min_reference_match: z.number().finite().min(SCORING_LIMITS.min_reference_match.min).max(SCORING_LIMITS.min_reference_match.max),
    gwp_weight: Weight,
    cpx_weight: Weight,
  }),
  criteria: z.object(Object.fromEntries(CRITERIA.map((criterion) => [criterion, Weight])) as Record<Criterion, typeof Weight>),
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
