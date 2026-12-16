'use client';

import { useState, useTransition } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { Button, Chip, EmptyState, Menu, ProgressLinear, StatusModal, Table, useToast, type BulkActionBarInstantAction, type TableSelection } from '@bamboo/components';
import { IconArrowBackUp, IconArrowRight, IconCheck, IconChevronDown, IconSearchOff, IconTrash, IconX } from '@bamboo/icons';
import { AppHeader } from '@/components/app/app-header';
import { useTableTexts } from '@/components/app/use-table-texts';
import { formatAmount, formatDateTime, formatPercent, formatQuantity } from '@/lib/format';
import { chipStatus } from '@/lib/marketplace';
import { draftTone, openDraftParam } from '@/lib/pipeline';
import { toSearch } from '@/lib/search-params';
import { commitProductAction, deleteDraftAction, setDraftStateAction } from '@/server/actions/pipeline';
import type { AuditOption } from '@/server/queries/buildings';
import type { DraftDetail, DraftView } from '@/server/queries/pipeline';
import { DraftPanel } from './draft-panel';
import { SidePanelLayout } from './side-panel-layout';
import { usePipelineMessages } from './use-pipeline-messages';

const NO_SELECTION: TableSelection = { all: false, ids: [] };

/** The product part of a draft's key, as the server functions take it. */
const productRef = (draft: DraftView) => ({ auditId: draft.ref.auditId, documentId: draft.ref.documentId, productId: draft.ref.productId });

/**
 * The product drafts of one audit: review, edit, discard and commit them. The audit, the run and
 * the document the list is narrowed to and the product open in the Panel next to the list live in
 * the URL (`?audit=`, `?run=`, `?document=`, `?open=`); the page fetches accordingly.
 */
export type DraftRunOption = { id: string; startedAt: string; documents: number };

export function DraftsView({
  buildingId,
  audits,
  audit,
  runs,
  run,
  drafts,
  document,
  open,
}: {
  buildingId: string;
  audits: AuditOption[];
  /** The audit shown; `null` when the building has none. */
  audit: AuditOption | null;
  /** The audit's analysis runs, newest first. */
  runs: DraftRunOption[];
  /** The run the list is narrowed to. */
  run: DraftRunOption | null;
  drafts: DraftView[];
  /** The document the list is narrowed to. */
  document: { id: string; name: string } | null;
  /** The product in the Panel, loaded by the page for `?open=`. */
  open: DraftDetail | null;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const texts = useTableTexts();
  const showToast = useToast();
  const { bulkTexts, failure, unit, reviewChip } = usePipelineMessages();
  const [navigating, startNavigation] = useTransition();
  const [selection, setSelection] = useState<TableSelection>(NO_SELECTION);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [working, setWorking] = useState(false);
  const [maximized, setMaximized] = useState(false);
  /** The products waiting for the "delete?" answer. */
  const [deleting, setDeleting] = useState<DraftView[] | null>(null);

  if (!audit) {
    return (
      <>
        <AppHeader title={t('pipeline.drafts.title')} />
        <main className="flex min-h-0 flex-1 items-center justify-center p-layout-margin">
          <EmptyState
            icon={IconSearchOff}
            description={t('pipeline.drafts.noAudits')}
            primaryAction={{ label: t('pipeline.runs.toDocuments'), href: `/buildings/${buildingId}/documents` }}
          />
        </main>
      </>
    );
  }

  const go = (next: { audit?: string; run?: string | null; document?: string | null; open?: string | null }, mode: 'push' | 'replace' = 'replace') => {
    const url = `${pathname}${toSearch({
      audit: next.audit ?? audit.id,
      run: next.run === undefined ? run?.id : next.run,
      document: next.document === undefined ? document?.id : next.document,
      open: next.open === undefined ? (open ? openDraftParam(open.product.ref) : undefined) : next.open,
    })}`;
    startNavigation(() => (mode === 'push' ? router.push(url, { scroll: false }) : router.replace(url, { scroll: false })));
  };

  // Every row is loaded, so "all except" resolves to ids here.
  const selected = drafts.filter((row) => (selection.all ? !selection.except.includes(row.id) : selection.ids.includes(row.id)));
  const busy = working || progress !== null;

  /** One product after the other: each commit locks its drafts and writes to Concore. */
  const commit = async () => {
    const ready = selected.filter((draft) => draft.state === 'draft' && draft.blockers.length === 0);
    const skipped = selected.length - ready.length;
    if (ready.length === 0) {
      showToast({ type: 'warning', message: t('pipeline.drafts.nothingToCommit') });
      return;
    }
    let committed = 0;
    let failed = 0;
    setProgress({ done: 0, total: ready.length });
    for (const [index, draft] of ready.entries()) {
      try {
        const result = await commitProductAction({ buildingId, ref: productRef(draft) });
        if (result.ok) {
          committed += result.data.committed;
          failed += result.data.failed;
        } else {
          failed += 1;
        }
      } catch {
        failed += 1;
      }
      setProgress({ done: index + 1, total: ready.length });
    }
    setProgress(null);
    setSelection(NO_SELECTION);
    showToast({
      type: committed === 0 ? 'error' : failed > 0 || skipped > 0 ? 'warning' : 'success',
      message: t('pipeline.drafts.commitDone', { committed, failed, skipped }),
    });
    router.refresh();
  };

  /** Discard products with their instances, or bring discarded ones back. */
  const setState = async (to: 'discarded' | 'draft') => {
    const from = to === 'discarded' ? 'draft' : 'discarded';
    setWorking(true);
    let changed = 0;
    let failed = 0;
    let lastFailure: string | null = null;
    for (const draft of selected.filter((row) => row.state === from)) {
      try {
        const result = await setDraftStateAction({ buildingId, ref: productRef(draft), to });
        if (result.ok) changed += result.data.changed;
        else {
          failed += 1;
          lastFailure = failure(result.code);
        }
      } catch {
        failed += 1;
      }
    }
    setWorking(false);
    setSelection(NO_SELECTION);
    if (changed > 0 || failed === 0) {
      showToast({ type: 'success', message: t(to === 'discarded' ? 'pipeline.drafts.discarded' : 'pipeline.drafts.restored', { count: changed }) });
    }
    if (failed > 0) showToast({ type: 'error', message: [t('pipeline.drafts.partFailed', { failed }), lastFailure].filter(Boolean).join(' ') });
    router.refresh();
  };

  /** Delete products with their instances for good. Committed ones are not offered. */
  const runDelete = async (targets: DraftView[]) => {
    setWorking(true);
    let deleted = 0;
    let failed = 0;
    let lastFailure: string | null = null;
    for (const draft of targets) {
      try {
        const result = await deleteDraftAction({ buildingId, ref: productRef(draft) });
        if (result.ok) deleted += result.data.deleted;
        else {
          failed += 1;
          lastFailure = failure(result.code);
        }
      } catch {
        failed += 1;
      }
    }
    setWorking(false);
    setSelection(NO_SELECTION);
    if (deleted > 0) showToast({ type: 'success', message: t('pipeline.drafts.deleted', { count: deleted }) });
    if (failed > 0) showToast({ type: 'error', message: [t('pipeline.drafts.deleteFailed', { failed }), lastFailure].filter(Boolean).join(' ') });
    // The panel may show a draft that is gone now.
    if (open && targets.some((draft) => draft.id === open.product.id)) closeDraft();
    router.refresh();
  };
  const deletable = (rows: DraftView[]) => rows.filter((draft) => draft.state === 'draft' || draft.state === 'discarded');
  /** Title and description of the delete confirmation: how many products and instances go, how many are skipped. */
  const deleteTexts = (rows: DraftView[]) => {
    const going = deletable(rows);
    return {
      title: t('pipeline.drafts.deleteTitle', { count: going.length }),
      description: t('pipeline.drafts.deleteCounts', {
        products: going.length,
        instances: going.reduce((sum, draft) => sum + draft.positions, 0),
        edited: going.filter((draft) => draft.edited).length,
        skipped: rows.length - going.length,
      }),
    };
  };

  // Every bulk action is an instant action (an icon button with a tooltip); the bar's menu is empty.
  // Not offered while something runs. Discarding only sets aside ("Restore" undoes it); delete asks
  // for confirmation itself and, as the destructive one, goes last.
  const removable = deletable(selected);
  const instantActions: BulkActionBarInstantAction[] = busy
    ? []
    : [
        { id: 'commit', label: t('pipeline.drafts.commitTo', { audit: audit.name }), icon: IconCheck, onSelect: () => void commit() },
        ...(selected.some((draft) => draft.state === 'draft')
          ? [{ id: 'discard', label: t('pipeline.drafts.discard'), icon: IconX, onSelect: () => void setState('discarded') }]
          : []),
        ...(selected.some((draft) => draft.state === 'discarded')
          ? [{ id: 'restore', label: t('pipeline.drafts.restore'), icon: IconArrowBackUp, onSelect: () => void setState('draft') }]
          : []),
        // Always there and red, so delete is found; the confirmation counts what goes, and says so when
        // nothing in the selection can go (only committed products).
        removable.length > 0
          ? {
              id: 'delete',
              label: t('pipeline.drafts.delete'),
              icon: IconTrash,
              destructive: true as const,
              confirm: { ...deleteTexts(selected), confirmLabel: t('pipeline.drafts.deleteConfirm'), cancelLabel: t('pipeline.drafts.deleteCancel') },
              onSelect: () => void runDelete(removable),
            }
          : {
              id: 'delete',
              label: t('pipeline.drafts.delete'),
              icon: IconTrash,
              destructive: true as const,
              confirm: {
                title: t('pipeline.drafts.nothingToDeleteTitle'),
                description: t('pipeline.drafts.nothingToDelete'),
                confirmLabel: t('pipeline.drafts.nothingToDeleteConfirm'),
                cancelLabel: t('pipeline.drafts.deleteCancel'),
              },
              onSelect: () => setSelection(NO_SELECTION),
            },
      ];

  const openDraft = (draft: DraftView) => go({ open: openDraftParam(draft.ref) }, open ? 'replace' : 'push');
  const closeDraft = () => {
    setMaximized(false);
    go({ open: null });
  };

  return (
    <>
      <AppHeader title={t('pipeline.drafts.title')}>
        {/* TODO: Dropdown missing from the design system; a Button that opens a Menu stands in for it. */}
        <Menu
          label={t('pipeline.drafts.chooseAudit')}
          backLabel={t('common.back')}
          searchLabel={t('common.search')}
          groups={[
            {
              items: audits.map((option) => ({
                id: option.id,
                label: option.name,
                description: option.propertySetName,
                selected: option.id === audit.id,
                // Another audit has other drafts: the document filter and the open product do not carry over.
                onSelect: () => {
                  setSelection(NO_SELECTION);
                  go({ audit: option.id, run: null, document: null, open: null });
                },
              })),
            },
          ]}
          trigger={
            <Button variant="tertiary" iconRight={IconChevronDown} disabled={busy}>
              {t('pipeline.drafts.audit', { name: audit.name })}
            </Button>
          }
        />
        <Menu
          label={t('pipeline.drafts.chooseRun')}
          backLabel={t('common.back')}
          searchLabel={t('common.search')}
          groups={[
            {
              items: [
                { id: 'all-runs', label: t('pipeline.drafts.allRuns'), selected: !run, onSelect: () => go({ run: null, open: null }) },
                ...runs.map((option) => ({
                  id: option.id,
                  label: formatDateTime(option.startedAt, locale),
                  description: t('pipeline.drafts.runDocuments', { count: option.documents }),
                  selected: option.id === run?.id,
                  // Another run has other products: the open one may not be among them.
                  onSelect: () => {
                    setSelection(NO_SELECTION);
                    go({ run: option.id, open: null });
                  },
                })),
              ],
            },
          ]}
          trigger={
            <Button variant="tertiary" iconRight={IconChevronDown} disabled={busy || runs.length === 0}>
              {run ? t('pipeline.drafts.run', { started: formatDateTime(run.startedAt, locale) }) : t('pipeline.drafts.allRuns')}
            </Button>
          }
        />
      </AppHeader>
      <SidePanelLayout
        className="gap-gap-stack"
        maximized={maximized}
        panel={
          open && (
            <DraftPanel
              // Another product, or the same one saved (new version): start the form from it again.
              key={`${open.product.id}:${open.product.version}`}
              buildingId={buildingId}
              detail={open}
              maximized={maximized}
              onMaximizedChange={setMaximized}
              onClose={closeDraft}
              // Asked about with the same dialog as the table's delete.
              onDelete={deletable([open.product]).length > 0 ? () => setDeleting([open.product]) : undefined}
            />
          )
        }
      >
        <p className="max-w-content-prose-max-width typo-body-md text-fg-subtle">
          {t('pipeline.drafts.hint')} {t('pipeline.drafts.instancesHint')}
        </p>
        {(document || run) && (
          <div className="flex flex-wrap gap-gap-cluster">
            {run && (
              <Chip
                label={t('pipeline.drafts.run', { started: formatDateTime(run.startedAt, locale) })}
                onRemove={() => go({ run: null })}
                removeLabel={t('pipeline.drafts.removeRunFilter')}
              />
            )}
            {document && (
              <Chip
                label={t('pipeline.drafts.documentFilter', { name: document.name })}
                onRemove={() => go({ document: null })}
                removeLabel={t('pipeline.drafts.removeDocumentFilter')}
              />
            )}
          </div>
        )}
        {progress && <ProgressLinear what={t('pipeline.drafts.committing')} done={progress.done} total={progress.total} running />}
        <Table
          label={t('pipeline.drafts.title')}
          className="min-h-0 flex-1"
          data={drafts}
          getRowId={(row) => row.id}
          rowLabel={(row) => row.name}
          loading={navigating}
          onRowClick={openDraft}
          rowActions={(row) => [
            { id: 'open', label: t('pipeline.drafts.open'), icon: IconArrowRight, onSelect: openDraft },
            ...(deletable([row]).length > 0 ? [{ id: 'delete', label: t('pipeline.drafts.delete'), icon: IconTrash, onSelect: (draft: DraftView) => setDeleting([draft]) }] : []),
          ]}
          empty={{ icon: IconSearchOff, description: t('pipeline.drafts.empty') }}
          texts={texts}
          selectable
          selection={selection}
          onSelectionChange={setSelection}
          bulkActions={{
            instance: { singular: t('pipeline.drafts.instance.singular'), plural: t('pipeline.drafts.instance.plural') },
            instantActions,
            texts: bulkTexts,
          }}
          columns={[
            { id: 'name', header: t('pipeline.drafts.name'), value: (row) => row.name, subtitle: (row) => row.description || undefined, width: 320 },
            // Formatted here, not by the Table: its number cells are de-DE only.
            {
              id: 'amount',
              header: t('pipeline.drafts.amount'),
              value: (row) => formatQuantity(row.amount, unit(row.unit), locale),
              sortable: false,
            },
            { id: 'instances', header: t('pipeline.drafts.instances'), value: (row) => formatAmount(row.positions, 0, locale), sortable: false },
            // What the product is matched with: its class, and below it the reference and the takers.
            {
              id: 'match',
              header: t('pipeline.drafts.match.column'),
              value: (row) => (row.score ? (row.score.match.productClass?.code ?? t('pipeline.drafts.match.noClassShort')) : ''),
              subtitle: (row) => {
                const match = row.score?.match;
                if (!match) return undefined;
                const reference = t(`pipeline.drafts.match.referenceShort.${match.reference?.source ?? 'none'}`);
                return `${reference} · ${t('pipeline.drafts.match.takersShort', { count: match.takeback + match.wanted })}`;
              },
              sortable: false,
              width: 220,
            },
            // How relevant it is to get the product out, and how far to trust that; the Panel says what it is made of.
            {
              id: 'score',
              header: t('pipeline.drafts.score.column'),
              value: (row) =>
                !row.score
                  ? ''
                  : row.score.total === undefined
                  ? t('pipeline.drafts.score.noBasis')
                  : row.score.excluded.length > 0
                    ? t('pipeline.drafts.score.excludedShort')
                    : t('pipeline.drafts.score.columnValue', { score: formatPercent(Math.round(row.score.total * 100) / 100, locale), confidence: t(`pipeline.drafts.score.confidence.${row.score.confidence.level}`) }),
              sortable: false,
            },
            {
              id: 'state',
              type: 'status',
              header: t('pipeline.drafts.state'),
              value: (row) => t(`pipeline.draftState.${row.state}`),
              status: (row) => chipStatus(draftTone(row.state)),
            },
            {
              id: 'review',
              type: 'status',
              header: t('pipeline.drafts.review'),
              value: (row) => reviewChip(row)?.label,
              status: (row) => chipStatus(reviewChip(row)?.tone ?? 'neutral'),
              width: 240,
            },
          ]}
        />
      </SidePanelLayout>

      <StatusModal
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        state="warning"
        {...deleteTexts(deleting ?? [])}
        secondaryLabel={t('pipeline.drafts.deleteCancel')}
        closeLabel={t('common.close')}
        action={{
          label: t('pipeline.drafts.deleteConfirm'),
          destructive: true,
          onClick: () => {
            const targets = deleting ?? [];
            setDeleting(null);
            void runDelete(targets);
          },
        }}
      />
    </>
  );
}
