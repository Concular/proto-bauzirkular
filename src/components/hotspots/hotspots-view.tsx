'use client';

import { useState, useTransition, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { AlertBox, Button, Card, EmptyState, InputField, KeyValue, SegmentedControl, Table } from '@bamboo/components';
import { IconChartBarOff } from '@bamboo/icons';
import { AppHeader } from '@/components/app/app-header';
import { useTableTexts } from '@/components/app/use-table-texts';
import { formatPercent, formatValue } from '@/lib/format';
import { AXIS_ABBREVIATION, buildHotspotView, MAX_REQUEST_ROWS, readQuality } from '@/lib/hotspots';
import { toSearch } from '@/lib/search-params';
import type { HotspotCertification, HotspotIndicator, LcaHotspots } from '@/server/queries/lca-hotspots';

type Query = { building: string; certification: HotspotCertification; indicator: HotspotIndicator; rows: number };

/**
 * LCA hotspots of one building: a form for building, certification and indicator (all in the
 * URL), then the ranking with the 80 % cut and the data-quality gaps.
 *
 * TODO: ChartCard missing from the design system: the Pareto chart from concular-frontend
 * (plotly) is not ported; the ranked table is the accessible view of the same data (DV-A11Y-03).
 */
export function HotspotsView({
  query,
  certifications,
  indicators,
  hotspots,
}: {
  query: Query;
  certifications: readonly HotspotCertification[];
  indicators: readonly HotspotIndicator[];
  /** `undefined` before a building is chosen, `null` when Concore has no report. */
  hotspots: LcaHotspots | null | undefined;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  const tableTexts = useTableTexts();
  const [pending, startTransition] = useTransition();
  const [form, setForm] = useState(query);

  const go = (next: Query) =>
    startTransition(() =>
      router.push(`/hotspots${toSearch({ ...next, rows: next.rows > 10 ? next.rows : undefined })}`, { scroll: false }),
    );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (form.building.trim()) go({ ...form, building: form.building.trim(), rows: 10 });
  };

  const view = hotspots ? buildHotspotView(hotspots.rows, hotspots.quality.datasetCount) : undefined;
  const quality = hotspots ? readQuality(hotspots.quality) : undefined;
  const number = (value: number | null | undefined) => formatValue(value, undefined, locale);

  return (
    <>
      <AppHeader title={t('hotspots.title')} />
      <main className="relative flex min-h-0 flex-1 flex-col gap-layout-section-gap overflow-y-auto p-layout-margin">
        <p className="typo-body-md max-w-content-prose-max-width shrink-0 text-fg-subtle">{t('hotspots.intro')}</p>

        <form onSubmit={submit} className="flex max-w-content-form-max-width shrink-0 flex-col gap-gap-stack">
          <InputField
            label={t('hotspots.buildingId')}
            helperText={t('hotspots.buildingIdHelp')}
            value={form.building}
            onChange={(event) => setForm({ ...form, building: event.target.value })}
          />
          <SegmentedControl
            label={t('hotspots.certification')}
            options={certifications.map((value) => ({ value, label: t(`hotspots.certifications.${value}`) }))}
            value={form.certification}
            onChange={(certification) => setForm({ ...form, certification })}
          />
          <SegmentedControl
            label={t('hotspots.indicator')}
            options={indicators.map((value) => ({ value, label: value }))}
            value={form.indicator}
            onChange={(indicator) => setForm({ ...form, indicator })}
          />
          <div>
            <Button type="submit" loading={pending} disabled={!form.building.trim()}>
              {t('hotspots.show')}
            </Button>
          </div>
        </form>

        {hotspots === null && <AlertBox type="warning" description={t('hotspots.notFound')} className="shrink-0" />}

        {hotspots && view && quality && (
          <>
            {hotspots.warnings.map((warning) => (
              <AlertBox key={warning} type="warning" description={warning} className="shrink-0" />
            ))}

            <Card appearance="outlined" title={`${hotspots.certification} · ${hotspots.indicator}`} className="max-w-content-form-max-width shrink-0">
              <dl className="flex flex-col gap-gap-stack">
                <KeyValue label={t('hotspots.total')} value={formatValue(hotspots.total, hotspots.unit, locale)} />
                <KeyValue label={t('hotspots.totalPerM2a')} value={formatValue(hotspots.totalPerM2a, hotspots.unit, locale)} />
                <KeyValue label={t('hotspots.hotspotCount')} value={number(view.hotspotCount)} />
                <KeyValue
                  label={t('hotspots.dataQuality')}
                  value={`${number(hotspots.quality.index)} (${t('hotspots.threshold', { threshold: number(hotspots.quality.threshold) })})`}
                />
              </dl>
            </Card>

            {(quality.gaps.length > 0 || quality.countryFixable || quality.cappedBelowThreshold) && (
              <section className="flex max-w-content-prose-max-width shrink-0 flex-col gap-gap-group">
                <h2 className="typo-heading-section text-fg-default">{t('hotspots.gapsHeading')}</h2>
                {quality.countryFixable && <AlertBox type="info" description={t('hotspots.countryFixable')} />}
                {quality.cappedBelowThreshold && <AlertBox type="warning" description={t('hotspots.capped')} />}
                <ul className="typo-body-md flex flex-col gap-gap-tight text-fg-default">
                  {quality.gaps.map((gap) => (
                    <li key={gap.axis}>
                      {t('hotspots.gap', {
                        axis: AXIS_ABBREVIATION[gap.axis],
                        missing: number(gap.missing),
                        total: number(gap.total),
                        share: formatPercent(gap.unassessedShare, locale),
                      })}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {view.truncated && (
              <AlertBox
                type="info"
                description={t('hotspots.truncated')}
                className="shrink-0"
                action={
                  query.rows < MAX_REQUEST_ROWS
                    ? { label: t('hotspots.loadMore', { count: MAX_REQUEST_ROWS }), onClick: () => go({ ...query, rows: MAX_REQUEST_ROWS }) }
                    : undefined
                }
              />
            )}

            <section className="flex shrink-0 flex-col gap-gap-group">
              <Table
                label={t('hotspots.title')}
                toolbar={false}
                data={view.visible}
                getRowId={(row) => `${row.rank}-${row.epdId}`}
                empty={{ icon: IconChartBarOff, description: t('hotspots.noRows') }}
                texts={tableTexts}
                columns={[
                  { id: 'rank', header: t('hotspots.rank'), value: (row) => number(row.rank), width: 120 },
                  { id: 'dataset', header: t('hotspots.dataset'), value: (row) => row.name, subtitle: (row) => (row.isCredit ? t('hotspots.credit') : undefined), width: 320 },
                  { id: 'value', header: t('hotspots.value'), unit: hotspots.unit, value: (row) => number(row.value) },
                  { id: 'share', header: t('hotspots.share'), value: (row) => formatPercent(row.share, locale) },
                  { id: 'cumulative', header: t('hotspots.cumulative'), value: (row) => formatPercent(row.cumulativeShare, locale) },
                  {
                    id: 'hotspot',
                    type: 'status',
                    header: t('hotspots.hotspot'),
                    value: (row) => (row.isHotspot ? t('hotspots.inCut') : t('hotspots.outsideCut')),
                    status: (row) => (row.isHotspot ? 'warning' : 'default'),
                  },
                  { id: 'quality', header: t('hotspots.quality'), value: (row) => number(row.quality) },
                ]}
              />
            </section>
          </>
        )}

        {hotspots === undefined && (
          <EmptyState icon={IconChartBarOff} description={t('hotspots.intro')} />
        )}
      </main>
    </>
  );
}
