'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useToast } from '@bamboo/components';
import { usePipelineMessages } from '@/components/pipeline/use-pipeline-messages';
import { loadSampleResourcesAction } from '@/server/actions/resources';

/** The header action both resource lists share: replace take-back systems and wanted records with the sample data. */
export function useLoadSamples() {
  const t = useTranslations();
  const router = useRouter();
  const showToast = useToast();
  const { failure } = usePipelineMessages();
  const [loading, startLoading] = useTransition();

  const load = () =>
    startLoading(async () => {
      try {
        const result = await loadSampleResourcesAction();
        showToast(result.ok ? { type: 'success', message: t('resources.loaded', result.data) } : { type: 'error', message: failure(result.code) });
      } catch {
        showToast({ type: 'error', message: failure('unavailable') });
      }
      router.refresh();
    });

  return { loading, action: { label: t('resources.loadSamples'), onClick: loading ? undefined : load }, hint: loading ? t('resources.loading') : t('resources.sampleHint') };
}
