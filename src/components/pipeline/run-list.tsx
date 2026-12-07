'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { Table, useToast, type TableSelection } from '@bamboo/components';
import { IconDownload, IconSearchOff, IconTrash } from '@bamboo/icons';
import { AppHeader } from '@/components/app/app-header';
import { useTableTexts } from '@/components/app/use-table-texts';
import { downloadText, toCsv } from '@/lib/csv';
import { formatAmount, formatDateTime, formatLocaleNumber } from '@/lib/format';
import { chipStatus } from '@/lib/marketplace';
import { runTone } from '@/lib/pipeline';
import type { ConcoreUnit } from '@/pipeline/contracts';
import { deleteRunsAction, exportRunsAction, type RunExport } from '@/server/actions/pipeline';
import type { RunRow } from '@/server/queries/pipeline';
import { usePipelineMessages } from './use-pipeline-messages';

const NO_SELECTION: TableSelection = { all: false, ids: [] };

/** The building's analysis runs, newest first; a row opens the run. Selected runs can be exported or deleted. */
export function RunList({ buildingId, runs }: { buildingId: string; runs: RunRow[] }) {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  const texts = useTableTexts();
  const showToast = useToast();
  const { bulkTexts, failure, unit } = usePipelineMessages();
  const [selection, setSelection] = useState<TableSelection>(NO_SELECTION);
  const count = (value: number) => formatAmount(value, 0, locale);
  // Every row is loaded, so "all except" resolves to ids here.
  const selected = runs.filter((row) => (selection.all ? !selection.except.includes(row.id) : selection.ids.includes(row.id)));

  const remove = async () => {
    try {
      const result = await deleteRunsAction({ buildingId, runIds: selected.map((run) => run.id) });
      if (result.ok) showToast({ type: 'success', message: t('pipeline.runs.deleted', { count: result.data.runs, drafts: result.data.drafts }) });
      else showToast({ type: 'error', message: failure(result.code) });
    } catch {
      showToast({ type: 'error', message: failure('unavailable') });
    }
    setSelection(NO_SELECTION);
    router.refresh();
  };

  /** The selected runs' drafts as a CSV in the UI language: one row per product and per instance. */
  const exportCsv = async () => {
    let data: RunExport;
    try {
      const result = await exportRunsAction({ buildingId, runIds: selected.map((run) => run.id) });
      if (!result.ok) {
        showToast({ type: 'error', message: failure(result.code) });
        return;
      }
      data = result.data;
    } catch {
      showToast({ type: 'error', message: failure('unavailable') });
      return;
    }
    const lang = locale === 'en' ? 'en' : 'de';
    const number = (value: number | null) => (value === null ? '' : formatLocaleNumber(value, lang, 6));
    const header = [
      t('pipeline.runs.started'),
      t('pipeline.runs.audit'),
      t('pipeline.runs.document'),
      t('pipeline.runs.csv.type'),
      t('pipeline.runs.csv.product'),
      t('pipeline.drafts.name'),
      t('pipeline.drafts.description'),
      t('pipeline.drafts.amount'),
      t('pipeline.drafts.unit'),
      t('common.status'),
      t('pipeline.runs.csv.review'),
      ...data.properties.map((property) => property.label),
    ];
    const rows = data.rows.map((row) => [
      formatDateTime(row.runStartedAt, lang),
      row.auditName,
      row.documentName,
      t(row.type === 'PRODUCT' ? 'pipeline.runs.csv.productType' : 'pipeline.runs.csv.instanceType'),
      row.productName,
      row.name,
      row.description,
      number(row.amount),
      unit(row.unit as ConcoreUnit),
      t(`pipeline.draftState.${row.state}`),
      row.reviewReasons.map((reason) => t(`pipeline.reviewReason.${reason}`)).join(', '),
      ...data.properties.map(({ slug }) => {
        const value = row.values[slug];
        if (value === undefined) return '';
        if (typeof value === 'number') return number(value);
        if (typeof value === 'boolean') return t(`pipeline.drafts.boolean.${value}`);
        if (value === 'not_specified') return t('pipeline.drafts.boolean.not_specified');
        if (typeof value === 'object') return [number(value.value), value.unit].filter(Boolean).join(' ');
        return value;
      }),
    ]);
    downloadText(toCsv([header, ...rows], lang), `${t('pipeline.runs.csv.fileName')}-${new Date().toISOString().slice(0, 10)}.csv`);
    showToast({ type: 'success', message: t('pipeline.runs.exported', { count: data.rows.length }) });
  };

  return (
    <>
      <AppHeader title={t('pipeline.runs.title')} />
      <main className="flex min-h-0 flex-1 flex-col p-layout-margin">
        <Table
          label={t('pipeline.runs.title')}
          className="min-h-0 flex-1"
          data={runs}
          getRowId={(row) => row.id}
          rowLabel={(row) => formatDateTime(row.startedAt, locale)}
          onRowClick={(row) => router.push(`/buildings/${buildingId}/runs/${row.id}`)}
          empty={{
            icon: IconSearchOff,
            description: t('pipeline.runs.empty'),
            action: { label: t('pipeline.runs.toDocuments'), href: `/buildings/${buildingId}/documents` },
          }}
          texts={texts}
          selectable
          selection={selection}
          onSelectionChange={setSelection}
          bulkActions={{
            instance: { singular: t('pipeline.runs.instance.singular'), plural: t('pipeline.runs.instance.plural') },
            // Instant actions only (icon buttons with a tooltip); delete is confirmed by the bar and goes last.
            instantActions: [
              { id: 'export', label: t('pipeline.runs.exportCsv'), icon: IconDownload, onSelect: () => void exportCsv() },
              {
                id: 'delete',
                label: t('pipeline.runs.delete'),
                icon: IconTrash,
                destructive: true,
                confirm: {
                  title: t('pipeline.runs.deleteTitle', { count: selected.length }),
                  description: t('pipeline.runs.deleteDescription', {
                    count: selected.length,
                    products: selected.reduce((sum, run) => sum + run.products, 0),
                    instances: selected.reduce((sum, run) => sum + run.instances, 0),
                  }),
                  confirmLabel: t('pipeline.runs.deleteConfirm'),
                  cancelLabel: t('common.cancel'),
                },
                onSelect: () => void remove(),
              },
            ],
            texts: bulkTexts,
          }}
          columns={[
            // Formatted here, not by the Table: its number and date cells are de-DE only.
            { id: 'started', header: t('pipeline.runs.started'), value: (row) => formatDateTime(row.startedAt, locale), sortable: false, width: 200 },
            { id: 'audit', header: t('pipeline.runs.audit'), value: (row) => row.auditName, width: 280 },
            {
              id: 'status',
              type: 'status',
              header: t('common.status'),
              value: (row) => t(`pipeline.runStatus.${row.status}`),
              status: (row) => chipStatus(runTone(row.status)),
            },
            {
              id: 'documents',
              header: t('pipeline.runs.documents'),
              value: (row) => t('pipeline.runs.documentsDone', { finished: count(row.finished), total: count(row.documents) }),
              sortable: false,
            },
            { id: 'products', header: t('pipeline.runs.products'), value: (row) => count(row.products), sortable: false },
            { id: 'instances', header: t('pipeline.runs.instances'), value: (row) => count(row.instances), sortable: false },
          ]}
        />
      </main>
    </>
  );
}
