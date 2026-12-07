'use client';

import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { IconSearchOff } from '@bamboo/icons';
import { AppHeader } from '@/components/app/app-header';
import { UrlTable } from '@/components/app/url-table';
import { formatMoney, formatValue } from '@/lib/format';
import { chipStatus, LISTING_STATE, unitLabel, type ListingState } from '@/lib/marketplace';
import type { Page } from '@/lib/paging';
import type { ListingRow } from '@/server/queries/listings';

export function ListingList({ listings, search, state }: { listings: Page<ListingRow>; search: string; state: ListingState | '' }) {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  const missingLabel = (code: string) => (t.has(`marketplace.missing.${code}` as never) ? t(`marketplace.missing.${code}` as never) : code);

  return (
    <>
      <AppHeader title={t('listings.title')} />
      <main className="flex min-h-0 flex-1 flex-col p-layout-margin">
        <UrlTable
          label={t('listings.title')}
          page={listings}
          getRowId={(row) => row.id}
          onRowClick={(row) => router.push(`/listings/${row.id}`)}
          search={{ value: search, placeholder: t('listings.searchPlaceholder') }}
          status={{
            value: state,
            options: LISTING_STATE.values.map((value) => ({ value, label: t(`marketplace.listingState.${value}`) })),
          }}
          empty={{ icon: IconSearchOff, description: t('listings.empty') }}
          noMatch={t('listings.noMatch')}
          columns={[
            { id: 'material', header: t('listings.material'), value: (row) => row.title, subtitle: (row) => row.subtitle, width: 320 },
            {
              id: 'state',
              type: 'status',
              header: t('listings.state'),
              value: (row) => (row.unsellable ? t('listings.unsellable') : t(`marketplace.listingState.${row.state}`)),
              status: (row) => (row.unsellable ? 'error' : chipStatus(LISTING_STATE.tone(row.state))),
            },
            { id: 'available', header: t('listings.available'), value: (row) => formatValue(row.available, unitLabel(row.unit) || undefined, locale) },
            { id: 'free', header: t('listings.free'), value: (row) => formatValue(row.free, unitLabel(row.unit) || undefined, locale) },
            { id: 'price', header: t('listings.priceGross'), value: (row) => formatMoney(row.priceGross, {}, locale) },
            { id: 'missing', header: t('listings.missing'), value: (row) => row.missing.map(missingLabel).join(', ') || undefined },
          ]}
        />
      </main>
    </>
  );
}
