'use client';

import { useLocale, useTranslations } from 'next-intl';
import { IconSearchOff } from '@bamboo/icons';
import { AppHeader } from '@/components/app/app-header';
import { UrlTable } from '@/components/app/url-table';
import { usePipelineMessages } from '@/components/pipeline/use-pipeline-messages';
import { formatQuantity } from '@/lib/format';
import type { Page } from '@/lib/paging';
import type { TakebackRow } from '@/server/queries/resources';
import { useLoadSamples } from './use-load-samples';

/**
 * Take-back systems: which manufacturer takes which product classes back, where, and under which
 * conditions. Sample data that drafts are matched against; the header loads it.
 */
export function TakebackView({ page, search }: { page: Page<TakebackRow>; search: string }) {
  const t = useTranslations();
  const locale = useLocale();
  const { unit } = usePipelineMessages();
  const samples = useLoadSamples();

  const accepts = (row: TakebackRow) =>
    [
      t(row.ownProductsOnly ? 'takeback.ownOnly' : 'takeback.anyMaker'),
      row.materials.join(', '),
      row.conditions.join(', '),
      row.minAmount && t('takeback.minAmount', { amount: formatQuantity(row.minAmount.value, unit(row.minAmount.unit), locale) }),
      row.maxAgeYears !== undefined && t('takeback.maxAge', { years: row.maxAgeYears }),
    ]
      .filter(Boolean)
      .join(' · ');

  return (
    <>
      <AppHeader title={t('takeback.title')} primaryAction={samples.action}>
        <span className="typo-body-sm text-fg-subtle">{samples.hint}</span>
      </AppHeader>
      <main className="flex min-h-0 flex-1 flex-col p-layout-margin">
        <UrlTable
          label={t('takeback.title')}
          page={page}
          getRowId={(row) => row.id}
          search={{ value: search, placeholder: t('takeback.searchPlaceholder') }}
          empty={{ icon: IconSearchOff, description: t('takeback.empty') }}
          noMatch={t('takeback.noMatch')}
          columns={[
            { id: 'name', header: t('takeback.name'), value: (row) => row.name, subtitle: (row) => row.description || undefined, width: 320 },
            { id: 'manufacturer', header: t('takeback.manufacturer'), value: (row) => row.manufacturer, width: 200 },
            { id: 'classes', header: t('resources.classes'), value: (row) => row.classes.map((entry) => [entry.code, entry.label].filter(Boolean).join(' ')).join(', '), width: 280 },
            {
              id: 'locations',
              header: t('takeback.locations'),
              value: (row) =>
                row.locations
                  .map((location) =>
                    location.pickupRadiusKm === undefined
                      ? t('takeback.location', { postalCode: location.postalCode ?? '', city: location.city })
                      : t('takeback.locationPickup', { postalCode: location.postalCode ?? '', city: location.city, km: location.pickupRadiusKm }),
                  )
                  .join(' · '),
              width: 340,
            },
            { id: 'accepts', header: t('takeback.accepts'), value: accepts, width: 420 },
            { id: 'cost', header: t('takeback.cost'), value: (row) => (row.cost ? t(`takeback.costs.${row.cost}`) : ''), width: 140 },
            { id: 'requirements', header: t('takeback.requirements'), value: (row) => row.requirements.join(' · '), width: 420 },
          ]}
        />
      </main>
    </>
  );
}
