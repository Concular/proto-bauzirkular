'use client';

import { useLocale, useTranslations } from 'next-intl';
import { IconSearchOff } from '@bamboo/icons';
import { AppHeader } from '@/components/app/app-header';
import { UrlTable } from '@/components/app/url-table';
import { usePipelineMessages } from '@/components/pipeline/use-pipeline-messages';
import { amountRange, formatDate, formatMoney, formatQuantity } from '@/lib/format';
import { chipStatus, type Tone } from '@/lib/marketplace';
import type { Page } from '@/lib/paging';
import { WANTED_STATUS, type WantedStatus } from '@/pipeline/wanted';
import type { WantedRow } from '@/server/queries/resources';
import { useLoadSamples } from './use-load-samples';

const STATUS_TONE: Record<WantedStatus, Tone> = { open: 'success', reserved: 'warning', closed: 'neutral' };

/**
 * Wanted records ("Gesuche"): what someone is trying to buy, how much, in which dimensions and
 * where. Sample data that drafts are matched against; the header loads it.
 */
export function WantedView({ page, search, status }: { page: Page<WantedRow>; search: string; status: string }) {
  const t = useTranslations();
  const locale = useLocale();
  const { unit } = usePipelineMessages();
  const samples = useLoadSamples();

  const amount = (row: WantedRow) => {
    const wanted = formatQuantity(row.amount, unit(row.unit), locale);
    return row.minAmount === undefined ? wanted : t('wanted.amountFrom', { amount: wanted, min: formatQuantity(row.minAmount, unit(row.unit), locale) });
  };

  return (
    <>
      <AppHeader title={t('wanted.title')} primaryAction={samples.action}>
        <span className="typo-body-sm text-fg-subtle">{samples.hint}</span>
      </AppHeader>
      <main className="flex min-h-0 flex-1 flex-col p-layout-margin">
        <UrlTable
          label={t('wanted.title')}
          page={page}
          getRowId={(row) => row.id}
          search={{ value: search, placeholder: t('wanted.searchPlaceholder') }}
          status={{ value: status, options: WANTED_STATUS.map((value) => ({ value, label: t(`wanted.statuses.${value}`) })) }}
          empty={{ icon: IconSearchOff, description: t('wanted.empty') }}
          noMatch={t('wanted.noMatch')}
          columns={[
            { id: 'title', header: t('wanted.name'), value: (row) => row.title, subtitle: (row) => row.description || undefined, width: 360 },
            { id: 'status', type: 'status', header: t('wanted.status'), value: (row) => t(`wanted.statuses.${row.status}`), status: (row) => chipStatus(STATUS_TONE[row.status]), width: 140 },
            { id: 'classes', header: t('resources.classes'), value: (row) => row.classes.map((entry) => [entry.code, entry.label].filter(Boolean).join(' ')).join(', '), width: 260 },
            // Formatted here, not by the Table: its number cells are de-DE only.
            { id: 'amount', header: t('wanted.amount'), value: amount, width: 200 },
            {
              id: 'dimensions',
              header: t('wanted.dimensions'),
              value: (row) => row.dimensions.map((entry) => `${t(`wanted.dimension.${entry.dimension}`)} ${amountRange(entry.min, entry.max, 0, locale) ?? ''}`).join(' · '),
              width: 220,
            },
            { id: 'requirements', header: t('wanted.requirements'), value: (row) => [row.materials.join(', '), row.conditions.join(', ')].filter(Boolean).join(' · '), width: 320 },
            {
              id: 'place',
              header: t('wanted.place'),
              value: (row) =>
                row.radiusKm === undefined
                  ? t('wanted.placeValue', { postalCode: row.postalCode ?? '', city: row.city })
                  : t('wanted.placeRadius', { postalCode: row.postalCode ?? '', city: row.city, km: row.radiusKm }),
              width: 280,
            },
            { id: 'neededBy', header: t('wanted.neededBy'), value: (row) => (row.neededBy ? formatDate(row.neededBy, locale) : ''), width: 140 },
            { id: 'maxPrice', header: t('wanted.maxPrice'), value: (row) => (row.maxPrice === undefined ? '' : formatMoney(row.maxPrice, {}, locale)), width: 200 },
            { id: 'requester', header: t('wanted.requester'), value: (row) => row.requester, width: 280 },
          ]}
        />
      </main>
    </>
  );
}
