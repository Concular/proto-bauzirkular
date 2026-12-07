'use client';

import { useTranslations } from 'next-intl';
import { EmptyState } from '@bamboo/components';
import { IconBuilding } from '@bamboo/icons';
import { AppHeader } from '@/components/app/app-header';

/** The start page when the organisation has no building to work in. */
export function NoBuildings() {
  const t = useTranslations();
  return (
    <>
      <AppHeader title={t('app.title')} />
      <main className="flex min-h-0 flex-1 items-center justify-center p-layout-margin">
        <EmptyState icon={IconBuilding} description={t('pipeline.noBuildings')} />
      </main>
    </>
  );
}
