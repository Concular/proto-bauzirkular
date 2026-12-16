'use client';

import { useLocale, useTranslations } from 'next-intl';
import { AlertBox, Breadcrumb, Card, Chip, KeyValue, Table } from '@bamboo/components';
import { IconFilesOff } from '@bamboo/icons';
import { AppHeader } from '@/components/app/app-header';
import { useTableTexts } from '@/components/app/use-table-texts';
import { formatDateTime, formatMoney, formatValue } from '@/lib/format';
import { ALLOCATION_STATUS, chipStatus, PRICE_MODE, PURCHASE_REQUEST_STATUS, unitLabel } from '@/lib/marketplace';
import type { PurchaseRequestDetail } from '@/server/queries/purchase-requests';

export function PurchaseRequestDetailView({ request }: { request: PurchaseRequestDetail }) {
  const t = useTranslations();
  const locale = useLocale();
  const tableTexts = useTableTexts();
  const title = t('purchaseRequests.requestNumber', { id: request.id });
  const amount = (value: number | null, unit: string | undefined) => formatValue(value, unitLabel(unit) || undefined, locale);

  const facts: { label: string; value: string | undefined }[] = [
    { label: t('purchaseRequests.customer'), value: request.customer },
    { label: t('purchaseRequests.company'), value: request.company },
    { label: t('purchaseRequests.email'), value: request.email },
    {
      label: t('purchaseRequests.delivery'),
      value: request.deliveryMethod ? t(`marketplace.deliveryMethod.${request.deliveryMethod}`) : undefined,
    },
    { label: t('purchaseRequests.deliveryAddress'), value: request.deliveryAddress || undefined },
    { label: t('purchaseRequests.totalNet'), value: formatMoney(request.totalNet, {}, locale) },
    { label: t('purchaseRequests.acceptedTotalNet'), value: request.acceptedTotalNet !== null ? formatMoney(request.acceptedTotalNet, {}, locale) : undefined },
    { label: t('purchaseRequests.adjustmentNet'), value: request.adjustmentNet ? formatMoney(request.adjustmentNet, { signDisplay: 'always' }, locale) : undefined },
    { label: t('purchaseRequests.handledBy'), value: request.handledBy },
    { label: t('purchaseRequests.rejectReason'), value: request.rejectReason },
    { label: t('purchaseRequests.cancelReason'), value: request.cancelReason },
    { label: t('purchaseRequests.shop'), value: request.shopName },
    { label: t('common.created'), value: formatDateTime(request.createdAt, locale) },
    { label: t('common.updated'), value: formatDateTime(request.updatedAt, locale) },
  ].filter((fact) => fact.value);

  return (
    <>
      <AppHeader title={title} />
      <main className="relative flex min-h-0 flex-1 flex-col gap-layout-section-gap overflow-y-auto p-layout-margin">
        <Breadcrumb items={[{ label: t('purchaseRequests.title'), href: '/purchase-requests' }, { label: title }]} />

        <div className="flex flex-wrap items-center gap-gap-cluster">
          <Chip
            label={t(`marketplace.purchaseRequestStatus.${request.status}`)}
            status={chipStatus(PURCHASE_REQUEST_STATUS.tone(request.status))}
          />
          {request.allocation && (
            <Chip
              label={t(`marketplace.allocationStatus.${request.allocation}`)}
              status={chipStatus(ALLOCATION_STATUS.tone(request.allocation))}
            />
          )}
        </div>

        {request.hasOpenPrices && <AlertBox type="warning" description={t('purchaseRequests.openPrices')} className="shrink-0" />}

        <Card appearance="outlined" title={t('common.details')} className="max-w-content-form-max-width shrink-0">
          <dl className="flex flex-col gap-gap-stack">
            {facts.map((fact) => (
              <KeyValue key={fact.label} label={fact.label} value={fact.value} />
            ))}
          </dl>
        </Card>

        {request.notes && (
          <section className="flex max-w-content-prose-max-width shrink-0 flex-col gap-gap-group">
            <h2 className="typo-heading-section text-fg-default">{t('purchaseRequests.notes')}</h2>
            <p className="typo-body-md whitespace-pre-line text-fg-default">{request.notes}</p>
          </section>
        )}

        <section className="flex shrink-0 flex-col gap-gap-group">
          <h2 className="typo-heading-section text-fg-default">{t('purchaseRequests.positionsHeading')}</h2>
          <Table
            label={t('purchaseRequests.positionsHeading')}
            toolbar={false}
            data={request.items}
            getRowId={(row) => row.id}
            empty={{ icon: IconFilesOff, description: t('purchaseRequests.noPositions') }}
            texts={tableTexts}
            columns={[
              { id: 'product', header: t('purchaseRequests.product'), value: (row) => row.product, subtitle: (row) => row.variant, width: 280 },
              { id: 'condition', header: t('purchaseRequests.condition'), value: (row) => row.condition },
              { id: 'requested', header: t('purchaseRequests.requested'), value: (row) => amount(row.requested, row.unit) },
              { id: 'approved', header: t('purchaseRequests.approved'), value: (row) => amount(row.approved, row.unit) },
              { id: 'allocated', header: t('purchaseRequests.allocated'), value: (row) => amount(row.allocated, row.unit) },
              {
                id: 'price',
                header: t('purchaseRequests.priceNet'),
                value: (row) =>
                  row.priceNet !== null
                    ? formatMoney(row.priceNet, {}, locale)
                    : PRICE_MODE.is(row.priceMode)
                      ? t(`marketplace.priceMode.${row.priceMode}`)
                      : undefined,
              },
              { id: 'total', header: t('purchaseRequests.positionNet'), value: (row) => formatMoney(row.totalNet, {}, locale) },
            ]}
          />
        </section>
      </main>
    </>
  );
}
