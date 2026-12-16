'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { Breadcrumb, Card, Chip, KeyValue, ProgressLinear, Table } from '@bamboo/components';
import { IconLayoutList, IconSearchOff } from '@bamboo/icons';
import { AppHeader } from '@/components/app/app-header';
import { useTableTexts } from '@/components/app/use-table-texts';
import { formatAmount, formatDateTime } from '@/lib/format';
import { chipStatus } from '@/lib/marketplace';
import { failureKey, jobTone, runTone } from '@/lib/pipeline';
import { toSearch } from '@/lib/search-params';
import type { RunDetail } from '@/server/queries/pipeline';

/** How often the page asks the server again while the run is running. */
const REFRESH_MS = 3000;

/** One analysis run: its progress and what each document produced. */
export function RunDetailView({ buildingId, run }: { buildingId: string; run: RunDetail }) {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  const texts = useTableTexts();
  const count = (value: number) => formatAmount(value, 0, locale);
  const started = formatDateTime(run.startedAt, locale);
  const running = run.status === 'running';

  // The extractor works in the background: re-fetch the page until every document has finished.
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => router.refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [running, router]);

  const draftsHref = (documentId?: string) => `/buildings/${buildingId}/drafts${toSearch({ audit: run.auditId, run: run.id, document: documentId })}`;

  return (
    <>
      <AppHeader title={t('pipeline.runs.detailTitle', { started })} primaryAction={{ label: t('pipeline.runs.reviewDrafts'), href: draftsHref() }}>
        <Chip label={t(`pipeline.runStatus.${run.status}`)} status={chipStatus(runTone(run.status))} />
      </AppHeader>
      <main className="relative flex min-h-0 flex-1 flex-col gap-layout-section-gap overflow-y-auto p-layout-margin">
        <Breadcrumb items={[{ label: t('pipeline.runs.title'), href: `/buildings/${buildingId}/runs` }, { label: started }]} />

        <Card appearance="outlined" title={t('pipeline.runs.summary')} subtitle={run.auditName} className="shrink-0">
          <div className="flex flex-col gap-gap-stack">
            <dl className="flex flex-wrap gap-layout-gutter">
              <KeyValue label={t('pipeline.runs.documents')} value={count(run.documents)} />
              <KeyValue label={t('pipeline.runs.finished')} value={count(run.finished)} />
              <KeyValue label={t('pipeline.runs.failed')} value={count(run.failed)} />
              <KeyValue label={t('pipeline.runs.products')} value={count(run.products)} />
              <KeyValue label={t('pipeline.runs.instances')} value={count(run.instances)} />
            </dl>
            {/* While the run is running the bar is a process (info tone); afterwards it is the share that finished */}
            <ProgressLinear what={t('pipeline.runs.progress')} done={run.finished} total={run.documents} running={running} />
          </div>
        </Card>

        <Table
          label={t('pipeline.runs.jobs')}
          title={t('pipeline.runs.jobs')}
          className="min-h-96 flex-1"
          data={run.jobs}
          getRowId={(row) => row.documentId}
          rowLabel={(row) => row.documentName}
          empty={{ icon: IconSearchOff, description: t('pipeline.runs.noJobs') }}
          texts={texts}
          rowActions={(row) =>
            row.products > 0
              ? [
                  {
                    id: 'drafts',
                    label: t('pipeline.runs.showDrafts'),
                    icon: IconLayoutList,
                    onSelect: (job) => router.push(draftsHref(job.documentId)),
                  },
                ]
              : []
          }
          columns={[
            { id: 'document', header: t('pipeline.runs.document'), value: (row) => row.documentName, width: 280 },
            {
              id: 'status',
              type: 'status',
              header: t('common.status'),
              value: (row) => t(`pipeline.jobStatus.${row.status}`),
              status: (row) => chipStatus(jobTone(row.status)),
            },
            // Formatted here, not by the Table: its number cells are de-DE only.
            { id: 'products', header: t('pipeline.runs.products'), value: (row) => count(row.products), sortable: false },
            { id: 'instances', header: t('pipeline.runs.instances'), value: (row) => count(row.instances), sortable: false },
            { id: 'extractor', header: t('pipeline.runs.extractor'), value: (row) => row.extractor },
            {
              id: 'message',
              header: t('pipeline.runs.message'),
              value: (row) => (row.failureCode ? t(`pipeline.failure.${failureKey(row.failureCode)}`) : undefined),
              // Warnings are the extractor's own log text (English), shown as they are.
              subtitle: (row) => (row.warnings.length > 0 ? row.warnings.join(' · ') : undefined),
              sortable: false,
              width: 400,
            },
          ]}
        />
      </main>
    </>
  );
}
