'use server';

import { revalidatePath } from 'next/cache';
import type { ActionResult } from '@/lib/action-result';
import { SAMPLE_TAKEBACK, SAMPLE_WANTED } from '@/pipeline/sample-data';
import { actionFailure } from '@/server/action-failure';
import { getPipeline, isAwsError, resourcesPartition } from '@/server/pipeline/config';

/**
 * Fill the organisation's take-back systems and wanted records with the sample data
 * (`src/pipeline/sample-data.ts`). Replaces what is there: records that are not part of the
 * sample are removed.
 */
export async function loadSampleResourcesAction(): Promise<ActionResult<{ takeback: number; wanted: number }>> {
  try {
    const { store } = getPipeline();
    const { pk } = await resourcesPartition();
    await store.replaceResources(pk, SAMPLE_TAKEBACK, SAMPLE_WANTED);
    revalidatePath('/takeback');
    revalidatePath('/wanted');
    return { ok: true, data: { takeback: SAMPLE_TAKEBACK.length, wanted: SAMPLE_WANTED.length } };
  } catch (error) {
    if (isAwsError(error)) {
      console.error('[action loadSampleResources]', error);
      return { ok: false, code: 'storage_unavailable' };
    }
    return actionFailure('loadSampleResources', error);
  }
}
