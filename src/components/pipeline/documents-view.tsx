'use client';

import { useRef, useState, useTransition } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { AlertBox, AlertText, Button, KeyValue, Modal, ProgressLinear, RadioGroup, StatusModal, Table, useToast, type TableSelection } from '@bamboo/components';
import { IconActivity, IconArrowRight, IconCopy, IconFilesOff, IconTrash } from '@bamboo/icons';
import { AppHeader } from '@/components/app/app-header';
import { Textarea } from '@/components/app/textarea';
import { useTableTexts } from '@/components/app/use-table-texts';
import { formatAmount, formatDateTime } from '@/lib/format';
import { chipStatus } from '@/lib/marketplace';
import type { ActionResult } from '@/lib/action-result';
import { analysisLabel, analysisTone, documentKind, formatFileSize, isAnalysable, MAX_PROXIED_UPLOAD_BYTES, MAX_RUN_DOCUMENTS, UPLOAD_ACCEPT } from '@/lib/pipeline';
import { deleteDocumentAction, finishUploadAction, importManualResultAction, type ImportOutcome, prepareManualRunAction, startRunAction, startUploadAction, uploadDocumentAction } from '@/server/actions/pipeline';
import type { AuditOption } from '@/server/queries/buildings';
import { toSearch } from '@/lib/search-params';
import type { DocumentPreview, DocumentRow } from '@/server/queries/pipeline';
import { DocumentReader } from './document-reader';
import { SidePanelLayout } from './side-panel-layout';
import { postToStore, sha256Hex, StoreUploadError } from './upload-file';
import { usePipelineMessages } from './use-pipeline-messages';

/**
 * A building's documents: read one in the Panel next to the list (`?open=<documentId>`), upload
 * one, select some and start an analysis run for an audit. The list is everything Concore
 * holds for the building, so the Table sorts and groups it here.
 */
export function DocumentsView({
  buildingId,
  documents,
  audits,
  preview,
}: {
  buildingId: string;
  documents: DocumentRow[];
  audits: AuditOption[];
  /** The document in the reader, loaded by the page for `?open=`. */
  preview: DocumentPreview | null;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const texts = useTableTexts();
  const { bulkTexts, failure } = usePipelineMessages();
  const showToast = useToast();
  const [navigating, startNavigation] = useTransition();
  /** The documents waiting for the "delete?" answer. */
  const [deleting, setDeleting] = useState<DocumentRow[] | null>(null);
  const [maximized, setMaximized] = useState(false);
  const [selection, setSelection] = useState<TableSelection>({ all: false, ids: [] });
  const [uploading, setUploading] = useState(false);
  const [analysing, setAnalysing] = useState(false);
  const [copying, setCopying] = useState(false);
  const [importing, setImporting] = useState(false);

  // Every row is loaded, so "all except" resolves to ids here.
  const selected = documents.filter((row) => (selection.all ? !selection.except.includes(row.id) : selection.ids.includes(row.id)));
  const count = (value: number | undefined) => (value === undefined ? undefined : formatAmount(value, 0, locale));

  const openDocument = (row: DocumentRow) =>
    startNavigation(() => {
      const url = `${pathname}${toSearch({ open: row.id })}`;
      // Going from one document to the next is not a step back in history.
      if (preview) router.replace(url, { scroll: false });
      else router.push(url, { scroll: false });
    });
  const closeDocument = () => {
    setMaximized(false);
    startNavigation(() => router.replace(pathname, { scroll: false }));
  };

  /** Delete the documents; the caller has already asked for confirmation. */
  const runDelete = async (targets: DocumentRow[]) => {
    let deleted = 0;
    let failed = 0;
    let lastFailure: string | null = null;
    for (const document of targets) {
      try {
        const result = await deleteDocumentAction({ buildingId, documentId: document.id });
        if (result.ok) deleted += 1;
        else {
          failed += 1;
          lastFailure = failure(result.code);
        }
      } catch {
        failed += 1;
      }
    }
    setSelection({ all: false, ids: [] });
    if (deleted > 0) showToast({ type: 'success', message: t('pipeline.documents.deleted', { count: deleted }) });
    if (failed > 0) showToast({ type: 'error', message: [t('pipeline.documents.deleteFailed', { failed }), lastFailure].filter(Boolean).join(' ') });
    // The reader shows a document that may be gone now.
    if (preview && targets.some((document) => document.id === preview.id)) closeDocument();
    router.refresh();
  };

  return (
    <>
      <AppHeader
        title={t('pipeline.documents.title')}
        secondaryAction={{ label: t('pipeline.documents.importAnswer'), onClick: () => setImporting(true) }}
        primaryAction={{ label: t('pipeline.documents.upload'), onClick: () => setUploading(true) }}
      />
      <SidePanelLayout
        maximized={maximized}
        panel={
          preview && (
            <DocumentReader
              key={preview.id}
              buildingId={buildingId}
              preview={preview}
              row={documents.find((row) => row.id === preview.id)}
              maximized={maximized}
              onMaximizedChange={setMaximized}
              onClose={closeDocument}
            />
          )
        }
      >
        <Table
          label={t('pipeline.documents.title')}
          className="min-h-0 flex-1"
          loading={navigating}
          onRowClick={openDocument}
          data={documents}
          getRowId={(row) => row.id}
          rowLabel={(row) => row.name}
          empty={{
            icon: IconFilesOff,
            description: t('pipeline.documents.empty'),
            action: { label: t('pipeline.documents.upload'), onClick: () => setUploading(true) },
          }}
          texts={texts}
          selectable
          selection={selection}
          onSelectionChange={setSelection}
          bulkActions={{
            instance: { singular: t('pipeline.documents.instance.singular'), plural: t('pipeline.documents.instance.plural') },
            // Every bulk action is an instant action (an icon button with a tooltip), so the bar has no menu.
            // Delete is asked about by the bar itself and goes last.
            instantActions: [
              { id: 'analyse', label: t('pipeline.documents.analyse'), icon: IconActivity, onSelect: () => setAnalysing(true) },
              { id: 'copy-for-ai', label: t('pipeline.documents.copyForAi'), icon: IconCopy, onSelect: () => setCopying(true) },
              {
                id: 'delete',
                label: t('pipeline.documents.delete'),
                icon: IconTrash,
                destructive: true,
                confirm: {
                  title: t('pipeline.documents.deleteTitle', { count: selected.length }),
                  description: t('pipeline.documents.deleteDescription', { count: selected.length }),
                  confirmLabel: t('pipeline.documents.deleteConfirm'),
                  cancelLabel: t('pipeline.documents.deleteCancel'),
                },
                onSelect: () => void runDelete(selected),
              },
            ],
            texts: bulkTexts,
          }}
          // A status cell cannot be a link: the row action leads to the run that produced the status.
          rowActions={(row) => [
            { id: 'open', label: t('pipeline.documents.open'), icon: IconArrowRight, onSelect: openDocument },
            { id: 'delete', label: t('pipeline.documents.delete'), icon: IconTrash, onSelect: (document: DocumentRow) => setDeleting([document]) },
            ...(row.runId
              ? [
                  {
                    id: 'run',
                    label: t('pipeline.documents.showRun'),
                    icon: IconActivity,
                    onSelect: (document: DocumentRow) => router.push(`/buildings/${buildingId}/runs/${document.runId}`),
                  },
                ]
              : []),
          ]}
          columns={[
            { id: 'name', header: t('pipeline.documents.name'), value: (row) => row.name, subtitle: (row) => row.description || undefined, width: 320 },
            {
              id: 'type',
              header: t('pipeline.documents.type'),
              value: (row) => {
                const kind = documentKind(row.name, row.contentType);
                return kind ? t(`pipeline.documents.kind.${kind}`) : row.contentType;
              },
            },
            // Formatted here, not by the Table: its number and date cells are de-DE only.
            { id: 'size', header: t('pipeline.documents.size'), value: (row) => formatFileSize(row.sizeBytes, locale), sortable: false },
            { id: 'uploaded', header: t('pipeline.documents.uploaded'), value: (row) => formatDateTime(row.uploadedAt, locale), sortable: false },
            {
              id: 'analysis',
              type: 'status',
              header: t('pipeline.documents.analysis'),
              value: (row) => t(`pipeline.analysisStatus.${analysisLabel(row.analysis)}`),
              status: (row) => chipStatus(analysisTone(row.analysis)),
            },
            { id: 'notes', header: t('pipeline.documents.notes'), value: (row) => row.notes || undefined, sortable: false, width: 240 },
            {
              id: 'items',
              header: t('pipeline.documents.items'),
              value: (row) => (row.products === undefined ? undefined : `${count(row.products)} / ${count(row.instances ?? 0)}`),
              sortable: false,
            },
          ]}
        />
      </SidePanelLayout>

      <StatusModal
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        state="warning"
        title={t('pipeline.documents.deleteTitle', { count: deleting?.length ?? 0 })}
        description={t('pipeline.documents.deleteDescription', { count: deleting?.length ?? 0 })}
        secondaryLabel={t('pipeline.documents.deleteCancel')}
        closeLabel={t('common.close')}
        action={{
          label: t('pipeline.documents.deleteConfirm'),
          destructive: true,
          onClick: () => {
            const targets = deleting ?? [];
            setDeleting(null);
            void runDelete(targets);
          },
        }}
      />

      {uploading && <UploadModal buildingId={buildingId} onClose={() => setUploading(false)} />}
      {copying && <CopyForAiModal buildingId={buildingId} audits={audits} documents={selected} onClose={() => setCopying(false)} />}
      {importing && <ImportAnswerModal buildingId={buildingId} onClose={() => setImporting(false)} />}
      {analysing && (
        <AnalyseModal
          buildingId={buildingId}
          audits={audits}
          documents={selected}
          onClose={() => setAnalysing(false)}
        />
      )}
    </>
  );
}

/** Upload one document through `uploadDocumentAction`. Mounted while open, so each opening starts clean. */
function UploadModal({ buildingId, onClose }: { buildingId: string; onClose: () => void }) {
  const t = useTranslations();
  const router = useRouter();
  const showToast = useToast();
  const { failure, fieldError } = usePipelineMessages();
  const [file, setFile] = useState<File | null>(null);
  const [state, setState] = useState<ActionResult<{ id: string }> | { ok: false; code: 'store' } | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const pending = progress !== null;
  const input = useRef<HTMLInputElement>(null);
  const fileName = file?.name ?? null;

  const failed = (result: ActionResult<unknown> | { ok: false; code: 'store' }) => {
    setProgress(null);
    setState(result as typeof state);
  };

  /**
   * Straight to S3 with the signed slot, then attach it to the building. If the browser cannot
   * reach the store (network, CORS) a small file takes the way through the server instead.
   */
  const upload = async () => {
    if (!file) return;
    setState(null);
    setProgress(0);
    try {
      const digest = await sha256Hex(file);
      const contentType = file.type || 'application/octet-stream';
      const slot = await startUploadAction({ buildingId, fileName: file.name, contentType, sizeBytes: file.size });
      if (!slot.ok) return failed(slot);
      try {
        await postToStore(slot.data.url, slot.data.fields, file, setProgress);
      } catch (error) {
        if (!(error instanceof StoreUploadError) || error.reason !== 'blocked' || file.size > MAX_PROXIED_UPLOAD_BYTES) return failed({ ok: false, code: 'store' });
        const body = new FormData();
        body.set('buildingId', buildingId);
        body.set('file', file);
        const proxied = await uploadDocumentAction(null, body);
        if (!proxied.ok) return failed(proxied);
        return done();
      }
      // The file is stored. Attaching it may be tried twice: a lost answer must not lose the upload.
      let finished = await finishUploadAction({ buildingId, fileId: slot.data.fileId, fileName: file.name, contentType, sizeBytes: file.size, sha256: digest });
      if (!finished.ok) finished = await finishUploadAction({ buildingId, fileId: slot.data.fileId, fileName: file.name, contentType, sizeBytes: file.size, sha256: digest });
      if (!finished.ok) return failed(finished);
      done();
    } catch {
      failed({ ok: false, code: 'unavailable' });
    }
  };
  const done = () => {
    showToast({ type: 'success', message: t('pipeline.documents.uploadedToast') });
    router.refresh();
    onClose();
  };

  const fileError = state && !state.ok && state.code !== 'store' ? fieldError(state, 'file') : undefined;
  // A field error is shown at the field; any other failure in a box above it.
  const problem = state && !state.ok && !fileError ? (state.code === 'store' ? t('pipeline.documents.uploadStoreFailed') : failure(state.code)) : null;

  return (
    <Modal
      open
      onClose={onClose}
      title={t('pipeline.documents.uploadTitle')}
      closeLabel={t('common.close')}
      secondaryAction={{ label: t('common.cancel') }}
      action={{
        label: t('pipeline.documents.uploadSubmit'),
        disabled: !fileName,
        loading: pending,
        onClick: () => void upload(),
      }}
    >
      <div className="flex flex-col gap-gap-stack">
        {problem && <AlertBox type="error" description={problem} />}
        <p className="typo-body-md text-fg-default">{t('pipeline.documents.uploadHint')}</p>
        {/* TODO: File input / drop zone missing from the design system */}
        <input
          ref={input}
          type="file"
          accept={UPLOAD_ACCEPT}
          aria-label={t('pipeline.documents.file')}
          className="sr-only"
          tabIndex={-1}
          onChange={(event) => {
            setFile(event.target.files?.[0] ?? null);
            setState(null);
          }}
        />
        <div className="flex flex-wrap items-center gap-gap-group">
          <Button type="button" variant="secondary" disabled={pending} onClick={() => input.current?.click()}>
            {fileName ? t('pipeline.documents.changeFile') : t('pipeline.documents.chooseFile')}
          </Button>
          <span className="min-w-0 truncate typo-body-md text-fg-subtle">{fileName ?? t('pipeline.documents.noFile')}</span>
        </div>
        {fileError && <AlertText type="error" description={fileError} />}
        {progress !== null && <ProgressLinear what={t('pipeline.documents.uploading')} done={Math.round(progress * 100)} total={100} running />}
      </div>
    </Modal>
  );
}

/** Pick the audit and start the run; on success the run's page opens. */
function AnalyseModal({
  buildingId,
  audits,
  documents,
  onClose,
}: {
  buildingId: string;
  audits: AuditOption[];
  documents: DocumentRow[];
  onClose: () => void;
}) {
  const t = useTranslations();
  const router = useRouter();
  const { failure } = usePipelineMessages();
  const [pending, startTransition] = useTransition();
  const [auditId, setAuditId] = useState(audits[0]?.id);
  const [problem, setProblem] = useState<string | null>(null);

  const notAnalysable = documents.filter((row) => !isAnalysable(row.name, row.contentType)).length;
  const tooMany = documents.length > MAX_RUN_DOCUMENTS;

  const start = () => {
    if (!auditId) return;
    startTransition(async () => {
      setProblem(null);
      const result = await startRunAction({ buildingId, auditId, documentIds: documents.map((row) => row.id) });
      if (result.ok) router.push(`/buildings/${buildingId}/runs/${result.data.runId}`);
      else setProblem(failure(result.code));
    });
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t('pipeline.documents.analyseTitle')}
      description={t('pipeline.documents.analyseDescription', { count: documents.length })}
      closeLabel={t('common.close')}
      secondaryAction={{ label: t('common.cancel') }}
      action={{ label: t('pipeline.documents.analyseSubmit'), disabled: !auditId || tooMany, loading: pending, onClick: start }}
    >
      {/* At most two alerts at once, the error first */}
      {(problem || tooMany) && <AlertBox type="error" description={problem ?? t('pipeline.documents.tooMany')} />}
      {notAnalysable > 0 && audits.length > 0 && (
        <AlertBox type="warning" description={t('pipeline.documents.notAnalysable', { count: notAnalysable })} />
      )}
      <AuditPicker audits={audits} auditId={auditId} onChange={setAuditId} disabled={pending} />
    </Modal>
  );
}

/** Which audit the analysis is for: nothing to pick with one audit, a Radio group with several. */
function AuditPicker({ audits, auditId, onChange, disabled }: { audits: AuditOption[]; auditId: string | undefined; onChange: (id: string) => void; disabled?: boolean }) {
  const t = useTranslations();
  return (
    <>
      {audits.length === 0 ? (
        <AlertBox type="info" description={t('pipeline.documents.noAudits')} />
      ) : audits.length === 1 ? (
        <dl>
          <KeyValue label={t('pipeline.documents.audit')} value={audits[0].name} orientation="horizontal" />
        </dl>
      ) : (
        // TODO: Dropdown missing from the design system (a Radio group is meant for up to 5 options; a building can have more audits).
        <RadioGroup
          legend={t('pipeline.documents.audit')}
          helperText={t('pipeline.documents.auditHelper')}
          options={audits.map((audit) => ({ value: audit.id, label: audit.name, description: audit.propertySetName }))}
          value={auditId}
          onChange={onChange}
          disabled={disabled}
        />
      )}
    </>
  );
}

/**
 * The manual extractor, step 1: pick the audit, open a run whose jobs wait for a person, and copy
 * the prompt with the download links to the clipboard, to be used in the person's own AI
 * environment. The prompt is also shown, because a browser may refuse to copy after the wait.
 */
function CopyForAiModal({ buildingId, audits, documents, onClose }: { buildingId: string; audits: AuditOption[]; documents: DocumentRow[]; onClose: () => void }) {
  const t = useTranslations();
  const router = useRouter();
  const showToast = useToast();
  const { failure } = usePipelineMessages();
  const [pending, startTransition] = useTransition();
  const [auditId, setAuditId] = useState(audits[0]?.id);
  const [problem, setProblem] = useState<string | null>(null);
  const [prompt, setPrompt] = useState<string | null>(null);
  const tooMany = documents.length > MAX_RUN_DOCUMENTS;

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast({ type: 'success', message: t('pipeline.documents.copiedToast') });
    } catch {
      showToast({ type: 'error', message: t('pipeline.documents.copyFailed') });
    }
  };

  const prepare = () => {
    if (!auditId) return;
    startTransition(async () => {
      setProblem(null);
      const result = await prepareManualRunAction({ buildingId, auditId, documentIds: documents.map((row) => row.id) });
      if (!result.ok) return setProblem(failure(result.code));
      setPrompt(result.data.prompt);
      router.refresh();
      await copy(result.data.prompt);
    });
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t('pipeline.documents.copyTitle')}
      description={t('pipeline.documents.copyDescription', { count: documents.length })}
      closeLabel={t('common.close')}
      secondaryAction={{ label: prompt ? t('common.close') : t('common.cancel') }}
      action={
        prompt === null
          ? { label: t('pipeline.documents.copySubmit'), disabled: !auditId || tooMany, loading: pending, onClick: prepare }
          : { label: t('pipeline.documents.copyAgain'), onClick: () => void copy(prompt) }
      }
    >
      {(problem || tooMany) && <AlertBox type="error" description={problem ?? t('pipeline.documents.tooMany')} />}
      {prompt === null ? (
        <>
          <AlertBox type="info" description={t('pipeline.documents.copyHint')} />
          <AuditPicker audits={audits} auditId={auditId} onChange={setAuditId} disabled={pending} />
        </>
      ) : (
        <div className="flex flex-col gap-gap-stack">
          <AlertBox type="success" description={t('pipeline.documents.copyNext')} />
          <Textarea label={t('pipeline.documents.copyPromptLabel')} value={prompt} readOnly rows={8} onFocus={(event) => event.currentTarget.select()} />
        </div>
      )}
    </Modal>
  );
}

/**
 * The manual extractor, step 2: paste what the AI environment answered. One answer or several, with
 * or without prose and code fences around them. A good answer opens its run; anything the import
 * could not use is listed so the person can ask the AI to correct it and paste again.
 */
function ImportAnswerModal({ buildingId, onClose }: { buildingId: string; onClose: () => void }) {
  const t = useTranslations();
  const router = useRouter();
  const showToast = useToast();
  const { failure, fieldError } = usePipelineMessages();
  const [pending, startTransition] = useTransition();
  const [text, setText] = useState('');
  const [state, setState] = useState<ActionResult<ImportOutcome> | null>(null);

  const outcome = state?.ok ? state.data : null;
  const textError = fieldError(state, 'text');
  const problem = state && !state.ok && !textError ? failure(state.code) : null;

  const submit = () =>
    startTransition(async () => {
      const result = await importManualResultAction({ buildingId, text });
      setState(result);
      if (!result.ok) return;
      router.refresh();
      if (result.data.imported > 0 && result.data.failed === 0 && result.data.ignored === 0 && result.data.runId) {
        showToast({ type: 'success', message: t('pipeline.documents.importedToast', { count: result.data.imported }) });
        router.push(`/buildings/${buildingId}/drafts`);
        onClose();
      }
    });

  return (
    <Modal
      open
      onClose={onClose}
      title={t('pipeline.documents.importTitle')}
      description={t('pipeline.documents.importDescription')}
      closeLabel={t('common.close')}
      secondaryAction={{ label: t('common.cancel') }}
      action={{ label: t('pipeline.documents.importSubmit'), disabled: text.trim() === '', loading: pending, onClick: submit }}
    >
      {problem && <AlertBox type="error" description={problem} />}
      {outcome && (
        <AlertBox
          type="warning"
          description={t('pipeline.documents.importPartial', { imported: outcome.imported, failed: outcome.failed, ignored: outcome.ignored })}
        />
      )}
      {outcome && outcome.problems.length > 0 && (
        <ul className="list-disc pl-6 typo-body-sm text-fg-subtle">
          {outcome.problems.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      <Textarea
        label={t('pipeline.documents.importLabel')}
        helperText={t('pipeline.documents.importHelper')}
        error={textError ? (state && !state.ok && state.fieldErrors?.text?.[0] === 'noJson' ? t('pipeline.documents.importNoJson') : textError) : undefined}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setState(null);
        }}
        rows={12}
        disabled={pending}
      />
    </Modal>
  );
}
