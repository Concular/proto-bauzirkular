'use client';

import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { IconSearchOff } from '@bamboo/icons';
import { AppHeader } from '@/components/app/app-header';
import { UrlTable } from '@/components/app/url-table';
import { formatDate, formatMoney, formatValue } from '@/lib/format';
import { ALLOCATION_STATUS, chipStatus, PURCHASE_REQUEST_STATUS, type PurchaseRequestStatus } from '@/lib/marketplace';
import type { Page } from '@/lib/paging';
import type { PurchaseRequestRow } from '@/server/queries/purchase-requests';

export function PurchaseRequestList({
  requests,
  search,
  status,
}: {
  requests: Page<PurchaseRequestRow>;
  search: string;
  status: PurchaseRequestStatus | '';
}) {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();

  return (
    <>
      <AppHeader title={t('purchaseRequests.title')} />
      <main className="flex min-h-0 flex-1 flex-col p-layout-margin">
        <UrlTable
          label={t('purchaseRequests.title')}
          page={requests}
          getRowId={(row) => row.id}
          onRowClick={(row) => router.push(`/purchase-requests/${row.id}`)}
          search={{ value: search, placeholder: t('purchaseRequests.searchPlaceholder') }}
          status={{
            value: status,
            options: PURCHASE_REQUEST_STATUS.values.map((value) => ({
              value,
              label: t(`marketplace.purchaseRequestStatus.${value}`),
            })),
          }}
          empty={{ icon: IconSearchOff, description: t('purchaseRequests.empty') }}
          noMatch={t('purchaseRequests.noMatch')}
          columns={[
            { id: 'id', header: t('purchaseRequests.id'), value: (row) => `#${row.id}`, width: 110 },
            { id: 'customer', header: t('purchaseRequests.customer'), value: (row) => row.customer, subtitle: (row) => row.company, width: 240 },
            {
              id: 'status',
              type: 'status',
              header: t('common.status'),
              value: (row) => t(`marketplace.purchaseRequestStatus.${row.status}`),
              status: (row) => chipStatus(PURCHASE_REQUEST_STATUS.tone(row.status)),
            },
            {
              id: 'allocation',
              type: 'status',
              header: t('purchaseRequests.allocation'),
              value: (row) => (row.allocation ? t(`marketplace.allocationStatus.${row.allocation}`) : undefined),
              status: (row) => chipStatus(row.allocation ? ALLOCATION_STATUS.tone(row.allocation) : 'neutral'),
            },
            { id: 'positions', header: t('purchaseRequests.positions'), value: (row) => formatValue(row.positions, undefined, locale) },
            { id: 'total', header: t('purchaseRequests.totalNet'), value: (row) => formatMoney(row.totalNet, {}, locale) },
            {
              id: 'delivery',
              header: t('purchaseRequests.delivery'),
              value: (row) => (row.deliveryMethod ? t(`marketplace.deliveryMethod.${row.deliveryMethod}`) : undefined),
            },
            { id: 'created', header: t('common.created'), value: (row) => formatDate(row.createdAt, locale) },
          ]}
        />
      </main>
    </>
  );
}
