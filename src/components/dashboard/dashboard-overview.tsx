'use client';

import { useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { Card, EmptyState, KeyValue, ProgressCircular, ProgressLinear, Table } from '@bamboo/components';
import { IconSearchOff } from '@bamboo/icons';
import { usePipelineMessages } from '@/components/pipeline/use-pipeline-messages';
import { useTableTexts } from '@/components/app/use-table-texts';
import { scoreStats, type ScoredProduct } from '@/lib/dashboard';
import { formatAmount, formatDateTime, formatPercent, formatQuantity } from '@/lib/format';
import { openDraftParam } from '@/lib/pipeline';
import type { BuildingDashboard } from '@/server/queries/dashboard';
import { ScoreBars } from './score-bars';

/** How many products the "highest scores" table lists. */
const TOP = 10;

/** The building's base numbers: documents, drafts, quantities, audits, and its drafts' scores. */
export function DashboardOverview({ buildingId, data }: { buildingId: string; data: BuildingDashboard }) {
  const t = useTranslations('dashboard');
  const locale = useLocale();
  const router = useRouter();
  const texts = useTableTexts();
  const { unit } = usePipelineMessages();
  const stats = useMemo(() => scoreStats(data.products, data.scoring.settings), [data]);
  const count = (value: number) => formatAmount(value, 0, locale);
  const { documents, drafts } = data;

  const top = stats.products
    .filter((product): product is ScoredProduct & { total: number } => product.total !== undefined)
    .sort((a, b) => b.total - a.total)
    .slice(0, TOP);
  const draftHref = (product: ScoredProduct) =>
    `/buildings/${buildingId}/drafts?audit=${product.auditId}&open=${encodeURIComponent(openDraftParam(product))}`;

  return (
    <div className="flex flex-col gap-layout-section-gap">
      <div className="flex flex-wrap gap-layout-gutter">
        <KeyValue label={t('kpi.documents')} value={count(documents.total)} />
        <KeyValue label={t('kpi.analysed')} value={count(documents.analysed)} />
        <KeyValue label={t('kpi.runs')} value={count(data.runs.total)} />
        <KeyValue label={t('kpi.products')} value={count(drafts.products)} />
        <KeyValue label={t('kpi.instances')} value={count(drafts.instances)} />
        <KeyValue label={t('kpi.committed')} value={count(drafts.committed)} />
      </div>

      <div className="grid grid-cols-1 gap-layout-gutter xl:grid-cols-2">
        <Card title={t('documents.title')} primaryAction={{ label: t('documents.open'), href: `/buildings/${buildingId}/documents` }}>
          <div className="flex flex-col gap-gap-stack">
            <ProgressLinear what={t('documents.analysedProgress')} done={documents.analysed} total={documents.total} />
            <div className="flex flex-col gap-gap-tight">
              <KeyValue orientation="horizontal" size="sm" label={t('documents.running')} value={count(documents.running)} />
              <KeyValue orientation="horizontal" size="sm" label={t('documents.failed')} value={count(documents.failed)} />
              <KeyValue orientation="horizontal" size="sm" label={t('documents.none')} value={count(documents.none)} />
              <KeyValue orientation="horizontal" size="sm" label={t('documents.lastRun')} value={data.runs.lastStartedAt ? formatDateTime(data.runs.lastStartedAt, locale) : null} />
            </div>
          </div>
        </Card>

        <Card title={t('drafts.title')} primaryAction={{ label: t('drafts.openDrafts'), href: `/buildings/${buildingId}/drafts` }}>
          <div className="flex flex-col gap-gap-stack">
            <ProgressLinear what={t('drafts.committedProgress')} done={drafts.committed} total={drafts.products - drafts.discarded} />
            <div className="flex flex-col gap-gap-tight">
              <KeyValue orientation="horizontal" size="sm" label={t('drafts.open')} value={count(drafts.open)} />
              <KeyValue orientation="horizontal" size="sm" label={t('drafts.review')} value={count(drafts.review)} />
              <KeyValue orientation="horizontal" size="sm" label={t('drafts.blocked')} value={count(drafts.blocked)} />
              <KeyValue orientation="horizontal" size="sm" label={t('drafts.edited')} value={count(drafts.edited)} />
              <KeyValue orientation="horizontal" size="sm" label={t('drafts.discarded')} value={count(drafts.discarded)} />
            </div>
          </div>
        </Card>

        <Card title={t('quantities.title')} subtitle={t('quantities.subtitle')}>
          {data.quantities.length === 0 ? (
            <p className="typo-body-sm text-fg-subtle">{t('quantities.empty')}</p>
          ) : (
            <div className="flex flex-col gap-gap-tight">
              {data.quantities.map((quantity) => (
                <KeyValue
                  key={quantity.unit}
                  orientation="horizontal"
                  size="sm"
                  label={t('quantities.products', { count: quantity.products })}
                  value={formatQuantity(quantity.amount, unit(quantity.unit), locale)}
                />
              ))}
            </div>
          )}
        </Card>

        <Card title={t('audits.title')}>
          {data.audits.length === 0 ? (
            <p className="typo-body-sm text-fg-subtle">{t('audits.empty')}</p>
          ) : (
            <div className="flex flex-col gap-gap-tight">
              {data.audits.map((audit) => (
                <KeyValue key={audit.id} orientation="horizontal" size="sm" label={audit.name} value={t('audits.line', { products: audit.products, instances: audit.instances })} />
              ))}
            </div>
          )}
        </Card>
      </div>

      <Card title={t('scores.title')} subtitle={t('scores.subtitle')}>
        {stats.scored === 0 ? (
          <EmptyState icon={IconSearchOff} description={data.products.length === 0 ? t('noProducts') : t('scores.none')} />
        ) : (
          <div className="grid grid-cols-1 gap-layout-gutter xl:grid-cols-3">
            <div className="flex flex-col gap-gap-stack">
              <div className="flex items-center gap-gap-cluster">
                <ProgressCircular value={Math.floor((stats.mean ?? 0) * 100)} size="l" label={t('scores.mean')} />
                <KeyValue label={t('scores.mean')} value={formatPercent(Math.round((stats.mean ?? 0) * 100) / 100, locale)} />
              </div>
              <div className="flex flex-col gap-gap-tight">
                <KeyValue orientation="horizontal" size="sm" label={t('scores.scored')} value={`${count(stats.scored)} / ${count(data.products.length)}`} />
                <KeyValue orientation="horizontal" size="sm" label={t('scores.withReference')} value={count(stats.withReference)} />
                <KeyValue orientation="horizontal" size="sm" label={t('scores.withTakeback')} value={count(stats.withTakeback)} />
                <KeyValue orientation="horizontal" size="sm" label={t('scores.withWanted')} value={count(stats.withWanted)} />
                <KeyValue orientation="horizontal" size="sm" label={t('scores.avoided')} value={formatQuantity(stats.avoidedKg / 1000, 't CO₂e', locale)} />
              </div>
            </div>
            <ScoreBars label={t('scores.subtitle')} series={stats.buckets} />
            <Table
              label={t('scores.top')}
              toolbar={false}
              data={top}
              getRowId={(row) => `${row.auditId}/${row.documentId}/${row.productId}`}
              rowLabel={(row) => row.name}
              onRowClick={(row) => router.push(draftHref(row))}
              empty={{ icon: IconSearchOff, description: t('scores.emptyTop') }}
              texts={texts}
              columns={[
                { id: 'name', header: t('scores.product'), value: (row) => row.name, width: 220 },
                { id: 'amount', header: t('scores.amount'), value: (row) => formatQuantity(row.amount, unit(row.unit), locale), width: 110 },
                // Formatted here, not by the Table: its number cells are de-DE only.
                { id: 'score', header: t('scores.score'), value: (row) => formatPercent(Math.round(row.total * 100) / 100, locale), width: 90 },
              ]}
            />
          </div>
        )}
      </Card>
    </div>
  );
}
