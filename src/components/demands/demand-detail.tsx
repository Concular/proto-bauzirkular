'use client';

import { useState, useTransition } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { AlertBox, Breadcrumb, Button, Card, CheckboxItem, Chip, KeyValue, useToast } from '@bamboo/components';
import { AppHeader } from '@/components/app/app-header';
import { useActionMessages } from '@/components/app/use-action-messages';
import { amountRange, formatDate, formatDateTime, formatMoneyRange, formatValue } from '@/lib/format';
import { chipStatus, DEMAND_STATUS, DEMAND_TRANSITIONS, MATCH_STATUS, unitLabel, type DemandStatus } from '@/lib/marketplace';
import { setDemandStatusAction } from '@/server/actions/demands';
import type { DemandDetail } from '@/server/queries/demands';

/**
 * PATTERN: a detail view with state-changing actions. The buttons offer only the moves
 * `DEMAND_TRANSITIONS` allows from the current status; the server function checks again.
 */
export function DemandDetailView({ demand }: { demand: DemandDetail }) {
  const t = useTranslations();
  const locale = useLocale();
  const messages = useActionMessages();
  const showToast = useToast();
  const [pending, startTransition] = useTransition();
  const [notifyCustomer, setNotifyCustomer] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const statusLabel = (status: DemandStatus) => t(`marketplace.demandStatus.${status}`);
  const amount = amountRange(demand.amountMin, demand.amountMax, 2, locale);

  const changeStatus = (status: DemandStatus) =>
    startTransition(async () => {
      setFailure(null);
      const result = await setDemandStatusAction({ demandId: demand.id, status, notifyCustomer });
      if (result.ok) showToast({ type: 'success', message: t('demands.statusChanged', { status: statusLabel(result.data.status) }) });
      else setFailure(messages.failure(result.code));
    });

  const facts: { label: string; value: string | undefined }[] = [
    { label: t('demands.amount'), value: amount ? [amount, unitLabel(demand.unit)].filter(Boolean).join(' ') : undefined },
    { label: t('demands.deliveryLocation'), value: demand.deliveryLocation },
    { label: t('demands.requiredBy'), value: demand.requiredBy ? formatDate(demand.requiredBy, locale) : undefined },
    { label: t('demands.category'), value: demand.category },
    {
      label: t('demands.targetPrice'),
      value: formatMoneyRange(demand.targetPriceMin, demand.targetPriceMax, locale) ?? undefined,
    },
    { label: t('demands.partial'), value: demand.partialFulfillmentAllowed ? t('demands.partialYes') : t('demands.partialNo') },
    { label: t('demands.match'), value: demand.matchStatus ? t(`marketplace.matchStatus.${demand.matchStatus}`) : undefined },
    { label: t('demands.matches'), value: demand.matchCount !== undefined ? formatValue(demand.matchCount, undefined, locale) : undefined },
    { label: t('demands.handledBy'), value: demand.handledBy },
    { label: t('demands.shop'), value: demand.shopName },
    { label: t('common.created'), value: formatDateTime(demand.createdAt, locale) },
    { label: t('common.updated'), value: formatDateTime(demand.updatedAt, locale) },
  ];
  const nextStatuses = DEMAND_TRANSITIONS[demand.status];

  return (
    <>
      <AppHeader title={demand.name} />
      <main className="relative flex min-h-0 flex-1 flex-col gap-layout-section-gap overflow-y-auto p-layout-margin">
        <Breadcrumb items={[{ label: t('demands.title'), href: '/demands' }, { label: demand.name }]} />

        <div className="flex flex-wrap items-center gap-gap-cluster">
          <Chip label={statusLabel(demand.status)} status={chipStatus(DEMAND_STATUS.tone(demand.status))} />
          {demand.matchStatus && (
            <Chip
              label={t(`marketplace.matchStatus.${demand.matchStatus}`)}
              status={chipStatus(MATCH_STATUS.tone(demand.matchStatus))}
            />
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-start gap-layout-gutter">
          <Card appearance="outlined" title={t('common.details')} className="min-w-0 flex-1">
            <dl className="flex flex-col gap-gap-stack">
              {facts.map((fact) => (
                <KeyValue key={fact.label} label={fact.label} value={fact.value ?? '—'} />
              ))}
            </dl>
          </Card>

          {nextStatuses.length > 0 && (
            <Card appearance="outlined" title={t('demands.statusActions')} className="min-w-0 flex-1">
              <div className="flex flex-col gap-gap-stack">
                <CheckboxItem label={t('marketplace.notifyCustomer')} checked={notifyCustomer} onChange={setNotifyCustomer} />
                <div className="flex flex-wrap gap-gap-group">
                  {nextStatuses.map((status) => (
                    <Button
                      key={status}
                      variant={status === 'cancelled' ? 'tertiary' : 'secondary'}
                      loading={pending}
                      onClick={() => changeStatus(status)}
                    >
                      {t('demands.moveTo', { status: statusLabel(status) })}
                    </Button>
                  ))}
                </div>
                {failure && <AlertBox type="error" description={failure} />}
              </div>
            </Card>
          )}
        </div>

        {demand.details && (
          <section className="flex max-w-content-prose-max-width shrink-0 flex-col gap-gap-group">
            <h2 className="typo-heading-section text-fg-default">{t('common.details')}</h2>
            <p className="typo-body-md whitespace-pre-line text-fg-default">{demand.details}</p>
          </section>
        )}
      </main>
    </>
  );
}
