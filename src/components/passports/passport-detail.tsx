'use client';

import { useLocale, useTranslations } from 'next-intl';
import { Breadcrumb, Card, Chip, KeyValue } from '@bamboo/components';
import { AppHeader } from '@/components/app/app-header';
import { EventTimeline } from '@/components/timeline/event-timeline';
import { formatDateTime, formatValue } from '@/lib/format';
import { chipStatus, LISTING_STATE } from '@/lib/marketplace';
import { PASSPORT_KIND_TONE } from '@/lib/passport';
import type { PassportDetail } from '@/server/queries/passports';
import { useOwnerLabel } from './passport-list';

export function PassportDetailView({ passport }: { passport: PassportDetail }) {
  const t = useTranslations();
  const locale = useLocale();
  const owner = useOwnerLabel();
  const market = passport.marketplace;

  const facts = [
    { label: t('passports.owner'), value: owner(passport) },
    { label: t('passports.location'), value: passport.locationType || undefined },
    { label: t('passports.blocks'), value: passport.blocks.join(', ') || undefined },
    { label: t('common.created'), value: formatDateTime(passport.createdAt, locale) },
    { label: t('passports.updated'), value: formatDateTime(passport.updatedAt, locale) },
  ];

  return (
    <>
      <AppHeader title={passport.name} />
      <main className="relative flex min-h-0 flex-1 flex-col gap-layout-section-gap overflow-y-auto p-layout-margin">
        <Breadcrumb items={[{ label: t('passports.title'), href: '/passports' }, { label: passport.name }]} />

        <div className="flex shrink-0 flex-wrap items-center gap-gap-cluster">
          <Chip label={t(`passports.kinds.${passport.kind}`)} status={chipStatus(PASSPORT_KIND_TONE[passport.kind])} />
        </div>

        <div className="flex shrink-0 flex-wrap items-start gap-layout-gutter">
          {passport.thumbnailUrl && (
            // Plain <img>: passport media come from many hosts, so next/image would need each one allowlisted.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={passport.thumbnailUrl}
              alt={passport.name}
              className="w-full max-w-content-form-max-width rounded-lg border border-line-default bg-surface object-contain"
            />
          )}
          <Card appearance="outlined" title={t('common.details')} className="min-w-0 flex-1">
            <dl className="flex flex-col gap-gap-stack">
              {facts.map((fact) => (
                <KeyValue key={fact.label} label={fact.label} value={fact.value ?? '—'} />
              ))}
            </dl>
          </Card>
          {market && (
            <Card appearance="outlined" title={t('passports.marketplaceHeading')} className="min-w-0 flex-1">
              <dl className="flex flex-col gap-gap-stack">
                <KeyValue label={t('passports.listingTitle')} value={market.title ?? '—'} />
                <KeyValue
                  label={t('passports.listingState')}
                  value={
                    market.archived
                      ? t('passports.archived')
                      : LISTING_STATE.is(market.state)
                        ? t(`marketplace.listingState.${market.state}`)
                        : '—'
                  }
                />
                <KeyValue label={t('passports.available')} value={formatValue(market.available, undefined, locale)} />
              </dl>
            </Card>
          )}
        </div>

        {passport.description && (
          <section className="flex max-w-content-prose-max-width shrink-0 flex-col gap-gap-group">
            <h2 className="typo-heading-section text-fg-default">{t('listings.description')}</h2>
            <p className="typo-body-md whitespace-pre-line text-fg-default">{passport.description}</p>
          </section>
        )}

        <section className="flex max-w-content-prose-max-width shrink-0 flex-col gap-gap-group">
          <h2 className="typo-heading-section text-fg-default">{t('timeline.heading')}</h2>
          <EventTimeline entries={passport.timeline} />
        </section>
      </main>
    </>
  );
}
