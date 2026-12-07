'use client';

import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { IconSearchOff } from '@bamboo/icons';
import { AppHeader } from '@/components/app/app-header';
import { UrlTable } from '@/components/app/url-table';
import { amountRange, formatDate } from '@/lib/format';
import { chipStatus, DEMAND_STATUS, unitLabel, type DemandStatus } from '@/lib/marketplace';
import type { Page } from '@/lib/paging';
import type { DemandRow } from '@/server/queries/demands';

export function DemandList({ demands, search, status }: { demands: Page<DemandRow>; search: string; status: DemandStatus | '' }) {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();

  return (
    <>
      <AppHeader title={t('demands.title')} primaryAction={{ label: t('nav.postDemand'), href: '/demands/new' }} />
      <main className="flex min-h-0 flex-1 flex-col p-layout-margin">
        <UrlTable
          label={t('demands.title')}
          page={demands}
          getRowId={(row) => row.id}
          onRowClick={(row) => router.push(`/demands/${row.id}`)}
          search={{ value: search, placeholder: t('demands.searchPlaceholder') }}
          status={{
            value: status,
            options: DEMAND_STATUS.values.map((value) => ({ value, label: t(`marketplace.demandStatus.${value}`) })),
          }}
          empty={{ icon: IconSearchOff, description: t('demands.empty') }}
          noMatch={t('demands.noMatch')}
          columns={[
            { id: 'name', header: t('demands.name'), value: (row) => row.name, subtitle: (row) => `#${row.id}`, width: 280 },
            {
              id: 'status',
              type: 'status',
              header: t('common.status'),
              value: (row) => t(`marketplace.demandStatus.${row.status}`),
              status: (row) => chipStatus(DEMAND_STATUS.tone(row.status)),
            },
            {
              id: 'match',
              header: t('demands.match'),
              value: (row) => (row.matchStatus ? t(`marketplace.matchStatus.${row.matchStatus}`) : undefined),
            },
            {
              id: 'amount',
              header: t('demands.amount'),
              value: (row) => {
                const amount = amountRange(row.amountMin, row.amountMax, 2, locale);
                return amount ? [amount, unitLabel(row.unit)].filter(Boolean).join(' ') : undefined;
              },
            },
            { id: 'location', header: t('demands.deliveryLocation'), value: (row) => row.deliveryLocation },
            { id: 'requiredBy', header: t('demands.requiredBy'), value: (row) => (row.requiredBy ? formatDate(row.requiredBy, locale) : undefined) },
            { id: 'created', header: t('common.created'), value: (row) => formatDate(row.createdAt, locale) },
          ]}
        />
      </main>
    </>
  );
}
