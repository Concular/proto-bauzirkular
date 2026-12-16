'use client';

import { useLocale, useTranslations } from 'next-intl';
import { AlertBox, Breadcrumb, Card, Chip, KeyValue, Table } from '@bamboo/components';
import { IconFilesOff } from '@bamboo/icons';
import { AppHeader } from '@/components/app/app-header';
import { EventTimeline } from '@/components/timeline/event-timeline';
import { useTableTexts } from '@/components/app/use-table-texts';
import { formatDate, formatMoney, formatPercent, formatValue } from '@/lib/format';
import { chipStatus, LISTING_STATE, PRICE_MODE, priceOptional, unitLabel } from '@/lib/marketplace';
import type { TimelineEntry } from '@/server/queries/events';
import type { ListingDetail } from '@/server/queries/listings';

export function ListingDetailView({ listing, timeline }: { listing: ListingDetail; timeline: TimelineEntry[] | null }) {
  const t = useTranslations();
  const locale = useLocale();
  const tableTexts = useTableTexts();
  const unit = unitLabel(listing.unit) || undefined;

  const facts: { label: string; value: string | undefined }[] = [
    { label: t('listings.manufacturer'), value: listing.manufacturer },
    { label: t('listings.category'), value: listing.category },
    { label: t('listings.itemNumber'), value: listing.itemNumber },
    { label: t('listings.seller'), value: listing.seller },
    { label: t('listings.available'), value: formatValue(listing.available, unit, locale) },
    { label: t('listings.free'), value: formatValue(listing.free, unit, locale) },
    { label: t('listings.priceGross'), value: formatMoney(listing.priceGross, {}, locale) },
    { label: t('listings.availableFrom'), value: listing.availableFrom ? formatDate(listing.availableFrom, locale) : undefined },
    { label: t('listings.platforms'), value: listing.publishedPlatforms.join(', ') || undefined },
  ];

  return (
    <>
      <AppHeader title={listing.title} />
      <main className="relative flex min-h-0 flex-1 flex-col gap-layout-section-gap overflow-y-auto p-layout-margin">
        <Breadcrumb items={[{ label: t('listings.title'), href: '/listings' }, { label: listing.title }]} />

        <div className="flex flex-wrap items-center gap-gap-cluster">
          <Chip label={t(`marketplace.listingState.${listing.state}`)} status={chipStatus(LISTING_STATE.tone(listing.state))} />
          {listing.unsellable && <Chip label={t('listings.unsellable')} status="error" />}
        </div>

        <div className="flex shrink-0 flex-wrap items-start gap-layout-gutter">
          {listing.imageUrl && (
            // Plain <img>: listing images come from many hosts, so next/image would need each one allowlisted.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={listing.imageUrl}
              alt={listing.title}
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
        </div>

        {listing.description && (
          <section className="flex max-w-content-prose-max-width shrink-0 flex-col gap-gap-group">
            <h2 className="typo-heading-section text-fg-default">{t('listings.description')}</h2>
            <p className="typo-body-md whitespace-pre-line text-fg-default">{listing.description}</p>
          </section>
        )}

        <section className="flex shrink-0 flex-col gap-gap-group">
          <h2 className="typo-heading-section text-fg-default">{t('listings.variantsHeading')}</h2>
          <Table
            label={t('listings.variantsHeading')}
            toolbar={false}
            data={listing.variants}
            getRowId={(row) => row.id}
            empty={{ icon: IconFilesOff, description: t('listings.noVariants') }}
            texts={tableTexts}
            columns={[
              { id: 'variant', header: t('listings.variant'), value: (row) => row.name, subtitle: (row) => row.condition, width: 260 },
              {
                id: 'priceMode',
                header: t('listings.priceMode'),
                value: (row) => (PRICE_MODE.is(row.priceMode) ? t(`marketplace.priceMode.${row.priceMode}`) : row.priceMode),
              },
              {
                id: 'priceNet',
                header: t('listings.priceNet'),
                value: (row) => (priceOptional(row.priceMode) && !row.priceNet ? undefined : formatMoney(row.priceNet, {}, locale)),
              },
              {
                id: 'priceGross',
                header: t('listings.priceGross'),
                value: (row) => (priceOptional(row.priceMode) && !row.priceGross ? undefined : formatMoney(row.priceGross, {}, locale)),
              },
              {
                id: 'vat',
                header: t('listings.vat'),
                // Concore stores the RATE (`0.19`) in `vat_percentage`, not a percentage.
                value: (row) => (row.vatRate !== null ? formatPercent(row.vatRate, locale) : undefined),
              },
              { id: 'available', header: t('listings.available'), value: (row) => formatValue(row.available, unit, locale) },
              { id: 'free', header: t('listings.free'), value: (row) => formatValue(row.free, unit, locale) },
              { id: 'locations', header: t('listings.locations'), value: (row) => row.locations.join(', ') || undefined },
            ]}
          />
        </section>

        {listing.properties.length > 0 && (
          <section className="flex max-w-content-prose-max-width shrink-0 flex-col gap-gap-group">
            <h2 className="typo-heading-section text-fg-default">{t('listings.properties')}</h2>
            <dl className="flex flex-col gap-gap-cluster">
              {listing.properties.map((property) => (
                <KeyValue key={`${property.label}-${property.value}`} label={property.label} value={property.value} orientation="horizontal" size="sm" />
              ))}
            </dl>
          </section>
        )}

        <section className="flex max-w-content-prose-max-width shrink-0 flex-col gap-gap-group">
          <h2 className="typo-heading-section text-fg-default">{t('timeline.heading')}</h2>
          {timeline ? <EventTimeline entries={timeline} /> : <AlertBox type="warning" description={t('timeline.error')} />}
        </section>
      </main>
    </>
  );
}
