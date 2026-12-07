'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { AlertBox, EmptyState, Panel, Table, useToast } from '@bamboo/components';
import { IconDownload, IconFilesOff } from '@bamboo/icons';
import { Textarea } from '@/components/app/textarea';
import { usePanelTexts } from '@/components/app/use-panel-texts';
import { useTableTexts } from '@/components/app/use-table-texts';
import { formatAmount } from '@/lib/format';
import { annotateDocumentAction } from '@/server/actions/pipeline';
import type { DocumentPreview, DocumentRow } from '@/server/queries/pipeline';
import { usePipelineMessages } from './use-pipeline-messages';

type Sheet = DocumentPreview['sheets'][number];

/**
 * A document in a Panel next to the documents table: a PDF in the browser's own viewer, an
 * image, or the first rows of a spreadsheet (one tab per sheet). The header action opens the
 * file itself; its link is Concore's and expires, so it is used as it is and never stored.
 */
export function DocumentReader({
  buildingId,
  preview,
  row,
  maximized,
  onMaximizedChange,
  onClose,
}: {
  buildingId: string;
  preview: DocumentPreview;
  /** The document's row of the list, with its description and notes. */
  row: DocumentRow | undefined;
  maximized: boolean;
  onMaximizedChange: (maximized: boolean) => void;
  onClose: () => void;
}) {
  const t = useTranslations();
  const router = useRouter();
  const showToast = useToast();
  const { failure, fieldError } = usePipelineMessages();
  const panelTexts = usePanelTexts();
  const [pending, startTransition] = useTransition();
  /** A sheet's index, `view` for a document without sheets, or `notes`. */
  const [tab, setTab] = useState('0');
  const sheets = preview.kind === 'table' ? preview.sheets : [];
  const sheet = sheets[Number(tab)] ?? sheets[0];
  const onNotes = tab === 'notes';

  const saved = { description: row?.description ?? '', notes: row?.notes ?? '' };
  const [values, setValues] = useState(saved);
  const [errors, setErrors] = useState<{ description?: string; notes?: string }>({});
  const [problem, setProblem] = useState<string | null>(null);
  const dirty = values.description !== saved.description || values.notes !== saved.notes;

  const save = () =>
    startTransition(async () => {
      setProblem(null);
      const result = await annotateDocumentAction({ buildingId, documentId: preview.id, ...values });
      if (result.ok) {
        setErrors({});
        showToast({ type: 'success', message: t('pipeline.documents.notesSaved') });
        router.refresh();
        return;
      }
      const fields = { description: fieldError(result, 'description'), notes: fieldError(result, 'notes') };
      setErrors(fields);
      if (!fields.description && !fields.notes) setProblem(failure(result.code));
    });

  return (
    <Panel
      variant="embedded"
      title={preview.name}
      headerActions={[
        {
          icon: IconDownload,
          label: t('pipeline.documents.openInNewTab'),
          onClick: () => window.open(preview.url, '_blank', 'noopener,noreferrer'),
        },
      ]}
      // The document itself (one tab per sheet for a spreadsheet), then the person's notes.
      tabs={{
        label: t('pipeline.documents.sheets'),
        items: [
          ...(sheets.length > 0
            ? sheets.map((item, index) => ({ value: String(index), label: item.name }))
            : [{ value: '0', label: t('pipeline.documents.documentTab') }]),
          { value: 'notes', label: t('pipeline.documents.notesTab') },
        ],
        value: tab,
        onChange: setTab,
      }}
      secondaryAction={
        onNotes
          ? { label: t('common.cancel'), disabled: !dirty || pending, onClick: () => { setValues(saved); setErrors({}); setProblem(null); } }
          : undefined
      }
      primaryAction={onNotes ? { label: t('pipeline.documents.notesSave'), disabled: !dirty, loading: pending, onClick: save } : undefined}
      maximized={maximized}
      onMaximizedChange={onMaximizedChange}
      onClose={onClose}
      texts={panelTexts}
    >
      {onNotes ? (
        <div className="flex flex-col gap-gap-stack p-inset">
          {problem && <AlertBox type="error" description={problem} />}
          <p className="typo-body-md text-fg-subtle">{t('pipeline.documents.notesHint')}</p>
          <Textarea
            label={t('pipeline.documents.description')}
            rows={3}
            value={values.description}
            onChange={(event) => setValues((current) => ({ ...current, description: event.target.value }))}
            error={errors.description}
            disabled={pending}
          />
          <Textarea
            label={t('pipeline.documents.notes')}
            rows={10}
            value={values.notes}
            onChange={(event) => setValues((current) => ({ ...current, notes: event.target.value }))}
            error={errors.notes}
            disabled={pending}
          />
        </div>
      ) : preview.kind === 'pdf' ? (
        <iframe src={preview.url} title={t('pipeline.documents.preview', { name: preview.name })} className="block size-full" />
      ) : preview.kind === 'image' ? (
        <div className="flex min-h-full items-start justify-center p-inset">
          {/* A plain img: the link is Concore's time-limited one, on a host next/image is not configured for. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={preview.url} alt={preview.name} className="max-w-full" />
        </div>
      ) : sheet ? (
        <SheetTable key={tab} sheet={sheet} />
      ) : (
        <div className="flex min-h-full items-center justify-center p-inset">
          <EmptyState
            icon={IconFilesOff}
            description={t('pipeline.documents.noPreview')}
            primaryAction={{ label: t('pipeline.documents.download'), href: preview.url }}
          />
        </div>
      )}
    </Panel>
  );
}

/**
 * The first rows of one sheet in a Bamboo `Table` without its toolbar: the first row is the
 * header, every cell is text. Read-only, so the columns are not sortable.
 */
function SheetTable({ sheet }: { sheet: Sheet }) {
  const t = useTranslations();
  const locale = useLocale();
  const texts = useTableTexts();
  const [header = [], ...rows] = sheet.rows;
  const width = sheet.rows.reduce((max, row) => Math.max(max, row.length), 0);
  const columns = Array.from({ length: width }, (_, index) => ({
    id: `c${index}`,
    header: header[index]?.trim() || t('pipeline.documents.column', { number: index + 1 }),
    value: (row: string[]) => row[index],
    sortable: false,
  }));

  if (width === 0) {
    return (
      <div className="flex min-h-full items-center justify-center p-inset">
        <EmptyState icon={IconFilesOff} description={t('pipeline.documents.sheetEmpty')} />
      </div>
    );
  }
  return (
    <div className="flex h-full flex-col gap-gap-group p-inset">
      {sheet.totalRows > sheet.rows.length && (
        <p className="typo-body-sm text-fg-subtle">
          {t('pipeline.documents.truncated', {
            // Without the header row
            shown: formatAmount(rows.length, 0, locale),
            total: formatAmount(sheet.totalRows - 1, 0, locale),
          })}
        </p>
      )}
      <Table
        label={sheet.name}
        className="min-h-0 flex-1"
        toolbar={false}
        data={rows}
        columns={columns}
        empty={{ icon: IconFilesOff, description: t('pipeline.documents.sheetEmpty') }}
        texts={texts}
      />
    </div>
  );
}
