'use client';

import { useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { Button, Card, EmptyState, KeyValue, Table } from '@bamboo/components';
import { IconSearchOff } from '@bamboo/icons';
import { usePipelineMessages } from '@/components/pipeline/use-pipeline-messages';
import { ConceptHeading } from '@/components/app/concepts';
import { useTableTexts } from '@/components/app/use-table-texts';
import { scoreStats, type ScoredProduct } from '@/lib/dashboard';
import { EMPTY_VALUE, formatAmount, formatDateTime, formatMoney, formatPercent, formatQuantity } from '@/lib/format';
import { openDraftParam } from '@/lib/pipeline';
import type { BuildingDashboard } from '@/server/queries/dashboard';
import { MeterList, SegmentBar, StatTile } from './figures';
import { ScoreBars } from './score-bars';

/** How many products the "highest scores" table lists. */
const TOP = 10;
/** How many products without a reference the matching card lists. */
const TODO = 5;

/**
 * The building's base numbers: four headline figures, then its drafts' scores (distribution, what
 * they rest on, how sure they are, the highest) beside what they are matched with and where the
 * drafts and documents stand.
 */
export function DashboardOverview({ buildingId, data }: { buildingId: string; data: BuildingDashboard }) {
  const t = useTranslations('dashboard');
  const tScore = useTranslations('pipeline.drafts.score');
  const locale = useLocale();
  const router = useRouter();
  const texts = useTableTexts();
  const { unit } = usePipelineMessages();
  const stats = useMemo(() => scoreStats(data.products, data.scoring.settings), [data]);
  const count = (value: number) => formatAmount(value, 0, locale);
  const { documents, drafts } = data;

  const top = stats.products
    .filter((product): product is ScoredProduct & { total: number } => product.total !== undefined && !product.excluded)
    .sort((a, b) => b.total - a.total)
    .slice(0, TOP);
  const draftHref = (product: ScoredProduct) =>
    `/buildings/${buildingId}/drafts?audit=${product.auditId}&open=${encodeURIComponent(openDraftParam(product))}`;

  const withoutReference = stats.products.filter((product) => product.reference === undefined);
  const outOf = (done: number, total: number) => t('kpi.outOf', { done: count(done), total: count(total) });
  const quantities = data.quantities.map((quantity) => formatQuantity(quantity.amount, unit(quantity.unit), locale)).join(' · ');
  const meanPercent = stats.mean === undefined ? EMPTY_VALUE : formatPercent(Math.round(stats.mean * 100) / 100, locale);
  const products = data.products.length;

  return (
    // In the order of the pipeline: documents, drafts, matching, scores; then the best products.
    <div className="flex flex-col gap-layout-gutter">
      <div className="grid grid-cols-1 gap-layout-gutter md:grid-cols-2 xl:grid-cols-4">
        <StatTile
          concept="documents"
          label={t('kpi.analysed')}
          value={outOf(documents.analysed, documents.total)}
          detail={
            data.runs.lastStartedAt
              ? t('kpi.runsDetail', { runs: data.runs.total, date: formatDateTime(data.runs.lastStartedAt, locale) })
              : t('kpi.noRun')
          }
        />
        <StatTile
          concept="drafts"
          label={t('kpi.products')}
          value={count(drafts.products)}
          detail={[t('kpi.reviewDetail', { count: drafts.review }), t('kpi.committedDetail', { count: drafts.committed })].join(' · ')}
        />
        <StatTile concept="reference" label={t('kpi.matched')} value={outOf(products - stats.matching.withoutReference, products)} detail={t('kpi.matchedDetail', { count: stats.matching.withTakers })} />
        <StatTile concept="score" label={t('kpi.mean')} value={meanPercent} detail={t('kpi.meanDetail', { scored: count(stats.scored), total: count(products) })} />
      </div>

      <div className="grid grid-cols-1 gap-layout-gutter lg:grid-cols-3">
        <Card title={t('documents.title')} secondaryAction={{ label: t('documents.open'), href: `/buildings/${buildingId}/documents` }}>
          <MeterList
            label={t('documents.title')}
            whole={documents.total}
            rows={[
              { key: 'analysed', label: t('kpi.analysedShort'), value: documents.analysed, text: count(documents.analysed) },
              { key: 'running', label: t('documents.running'), value: documents.running, text: count(documents.running) },
              { key: 'failed', label: t('documents.failed'), value: documents.failed, text: count(documents.failed) },
              { key: 'none', label: t('documents.none'), value: documents.none, text: count(documents.none) },
            ]}
          />
        </Card>

        <Card title={t('drafts.title')} secondaryAction={{ label: t('drafts.openDrafts'), href: `/buildings/${buildingId}/drafts` }}>
          <div className="flex flex-col gap-gap-stack">
            <MeterList
              label={t('drafts.title')}
              whole={drafts.products}
              rows={[
                { key: 'open', label: t('drafts.open'), value: drafts.open, text: count(drafts.open) },
                { key: 'review', label: t('drafts.review'), value: drafts.review, text: count(drafts.review) },
                { key: 'blocked', label: t('drafts.blocked'), value: drafts.blocked, text: count(drafts.blocked) },
                { key: 'edited', label: t('drafts.edited'), value: drafts.edited, text: count(drafts.edited) },
                { key: 'committed', label: t('kpi.committed'), value: drafts.committed, text: count(drafts.committed) },
                { key: 'discarded', label: t('drafts.discarded'), value: drafts.discarded, text: count(drafts.discarded) },
              ]}
            />
            {quantities && <KeyValue orientation="horizontal" size="sm" label={t('drafts.quantities')} value={[t('kpi.instances', { count: drafts.instances }), quantities].join(' · ')} />}
            {data.audits.length > 0 && (
              <div className="flex flex-col gap-gap-tight border-t border-line-default pt-gap-stack">
                {data.audits.map((audit) => (
                  <KeyValue key={audit.id} orientation="horizontal" size="sm" label={audit.name} value={t('audits.line', { products: audit.products, instances: audit.instances })} />
                ))}
              </div>
            )}
          </div>
        </Card>

        <Card title={t('matching.title')} subtitle={t('matching.subtitle')}>
          {products === 0 ? (
            <p className="typo-body-sm text-fg-subtle">{t('noProducts')}</p>
          ) : (
            <div className="flex flex-col gap-gap-stack">
              <MeterList
                label={t('matching.title')}
                whole={products}
                rows={[
                  { key: 'class', label: t('matching.withClass'), value: stats.matching.withClass, text: count(stats.matching.withClass) },
                  { key: 'byClass', label: t('matching.byClass'), value: stats.matching.byClass, text: count(stats.matching.byClass) },
                  { key: 'byName', label: t('matching.byName'), value: stats.matching.byName, text: count(stats.matching.byName) },
                  { key: 'chosen', label: t('matching.chosen'), value: stats.matching.chosen, text: count(stats.matching.chosen) },
                  { key: 'takers', label: t('matching.withTakers'), value: stats.matching.withTakers, text: count(stats.matching.withTakers) },
                ]}
              />
              {withoutReference.length > 0 && (
                <div className="flex flex-col gap-gap-tight border-t border-line-default pt-gap-stack">
                  <span className="typo-control-label text-fg-default">{t('matching.todo', { count: withoutReference.length })}</span>
                  <span className="typo-body-sm text-fg-subtle">{t('matching.todoHint')}</span>
                  <div className="flex flex-col items-start">
                    {withoutReference.slice(0, TODO).map((product) => (
                      <Button key={`${product.auditId}/${product.documentId}/${product.productId}`} variant="tertiary" size="s" onClick={() => router.push(draftHref(product))}>
                        {product.name}
                      </Button>
                    ))}
                  </div>
                  {withoutReference.length > TODO && <span className="typo-body-sm text-fg-subtle">{t('matching.more', { count: withoutReference.length - TODO })}</span>}
                </div>
              )}
            </div>
          )}
        </Card>
      </div>

        <Card title={t('scores.title')} subtitle={t('scores.subtitle')}>
          {stats.scored === 0 ? (
            <EmptyState icon={IconSearchOff} description={products === 0 ? t('noProducts') : t('scores.none')} />
          ) : (
            <div className="flex flex-col gap-layout-gutter">
              <div className="grid grid-cols-1 gap-layout-gutter lg:grid-cols-3">
                <section className="flex flex-col gap-gap-stack">
                  <ConceptHeading concept="score">{t('scores.distribution')}</ConceptHeading>
                  <ScoreBars label={t('scores.distribution')} series={stats.buckets} />
                </section>
                <section className="flex flex-col gap-gap-stack">
                  <h4 className="typo-heading-subsection text-fg-default">{t('scores.basis')}</h4>
                  <MeterList
                    label={t('scores.basis')}
                    whole={products}
                    rows={[
                      { key: 'route', label: t('scores.fromRoute'), value: stats.basis.route, text: count(stats.basis.route) },
                      { key: 'potential', label: t('scores.fromPotential'), value: stats.basis.potential, text: count(stats.basis.potential) },
                      { key: 'excluded', label: t('scores.excluded'), value: stats.basis.excluded, text: count(stats.basis.excluded) },
                      { key: 'unscored', label: t('scores.unscored'), value: stats.basis.unscored, text: count(stats.basis.unscored) },
                    ]}
                  />
                </section>
                <section className="flex flex-col gap-gap-stack">
                  <ConceptHeading concept="reliability">{t('scores.confidence')}</ConceptHeading>
                  <SegmentBar
                    label={t('scores.confidence')}
                    segments={[
                      { key: 'high', label: tScore('confidence.high'), value: stats.confidence.high, text: count(stats.confidence.high), tone: 'success' },
                      { key: 'medium', label: tScore('confidence.medium'), value: stats.confidence.medium, text: count(stats.confidence.medium), tone: 'warning' },
                      { key: 'low', label: tScore('confidence.low'), value: stats.confidence.low, text: count(stats.confidence.low), tone: 'danger' },
                    ]}
                  />
                </section>
              </div>
              <div className="grid grid-cols-1 gap-gap-stack border-t border-line-default pt-gap-stack md:grid-cols-3">
                <KeyValue label={t('scores.expected')} value={formatMoney(stats.expectedEur, {}, locale)} />
                <KeyValue label={t('scores.avoided')} value={formatQuantity(stats.avoidedKg / 1000, 't CO₂e', locale)} />
                <KeyValue label={t('scores.checks')} value={count(stats.checks)} />
              </div>
            </div>
          )}
        </Card>

      {top.length > 0 && (
        <Card title={t('scores.top')} subtitle={t('scores.topSubtitle')}>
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
              { id: 'amount', header: t('scores.amount'), value: (row) => formatQuantity(row.amount, unit(row.unit), locale), width: 100 },
              // Formatted here, not by the Table: its number cells are de-DE only.
              { id: 'score', header: t('scores.score'), value: (row) => formatPercent(Math.round(row.total * 100) / 100, locale), width: 100 },
              { id: 'basis', header: t('scores.basisColumn'), value: (row) => (row.basis ? t(`scores.basisShort.${row.basis}`) : EMPTY_VALUE), width: 100 },
              { id: 'expected', header: t('scores.expectedColumn'), value: (row) => (row.expected === undefined ? EMPTY_VALUE : formatMoney(row.expected, {}, locale)), width: 120 },
              { id: 'confidence', header: t('scores.confidence'), value: (row) => tScore(`confidence.${row.confidence}`), width: 120 },
            ]}
          />
        </Card>
      )}
    </div>
  );
}
