'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { AlertBox, Breadcrumb, Button, Card, Chip, KeyValue, StatusModal, Table, useToast, type MenuGroup } from '@bamboo/components';
import { IconSearchOff } from '@bamboo/icons';
import { AppHeader } from '@/components/app/app-header';
import { Textarea } from '@/components/app/textarea';
import { useActionMessages } from '@/components/app/use-action-messages';
import { useTableTexts } from '@/components/app/use-table-texts';
import type { ActionResult } from '@/lib/action-result';
import { formatAmount, formatDateTime, formatLocaleNumber } from '@/lib/format';
import { chipStatus } from '@/lib/marketplace';
import type { CatalogIssue } from '@/pipeline/catalog-drafts';
import { checkCatalogDraftAction, commitCatalogDraftAction, deleteCatalogDraftAction, saveCatalogDraftAction, setCatalogDraftStateAction } from '@/server/actions/catalog-drafts';
import type { CatalogDraftDetail } from '@/server/queries/catalog-drafts';
import { catalogDraftTone } from './draft-list';
import { parseProductJson } from './new-draft';

/** Our own issue codes; anything else is Concore's code and is shown as it is. */
const KNOWN_CODES = ['missing', 'not_positive', 'not_an_id', 'ambiguous', 'out_of_range', 'not_allowed'] as const;

/**
 * One catalogue draft: what it describes, what stands between it and Concore, and the actions
 * (check against Concore, commit, set aside, delete). The description is edited as JSON: a form
 * with EPD and material pickers is Concore's product editor, which this prototype does not rebuild.
 */
export function CatalogDraftDetailView({ draft }: { draft: CatalogDraftDetail }) {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  const showToast = useToast();
  const texts = useTableTexts();
  const { failure } = useActionMessages();
  const [pending, startTransition] = useTransition();
  const [checked, setChecked] = useState<{ issues: CatalogIssue[]; source: 'draft' | 'concore' }>();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [json, setJson] = useState(() => JSON.stringify(draft.product, null, 2));
  const [jsonError, setJsonError] = useState<string>();

  const lang = locale === 'en' ? 'en' : 'de';
  const number = (value: number | undefined) => (value === undefined ? '' : formatLocaleNumber(value, lang, 4));
  const name = draft.name ?? t('catalogDrafts.unnamed');
  const editable = draft.state === 'draft';
  const issues = checked?.issues ?? (draft.blockers.length > 0 ? draft.blockers : draft.commitIssues);
  // Blockers are this prototype's own findings; anything else is what Concore said.
  const fromConcore = checked ? checked.source === 'concore' : draft.blockers.length === 0;
  const issueText = (issue: CatalogIssue) =>
    `${issue.path || t('catalogDrafts.wholeDraft')}: ${(KNOWN_CODES as readonly string[]).includes(issue.code) ? t(`catalogDrafts.issue.${issue.code as (typeof KNOWN_CODES)[number]}`) : issue.code}`;

  /** Run a server function, say what happened, and show the page again with the new state. */
  const run = <T,>(action: () => Promise<ActionResult<T>>, done: (data: T) => string | void) =>
    startTransition(async () => {
      try {
        const result = await action();
        if (result.ok) {
          const message = done(result.data);
          if (message) showToast({ type: 'success', message });
        } else showToast({ type: 'error', message: result.code === 'rejected' ? t('catalogDrafts.rejected') : failure(result.code) });
      } catch {
        showToast({ type: 'error', message: failure('unavailable') });
      }
      router.refresh();
    });

  const check = () =>
    run(
      () => checkCatalogDraftAction({ draftId: draft.id }),
      (data) => {
        // The verdict is shown on the page (AlertBox); a toast would say it twice.
        setChecked(data);
      },
    );
  const commit = () => {
    // An earlier check says nothing about this attempt: what Concore refuses now must show.
    setChecked(undefined);
    run(
      () => commitCatalogDraftAction({ draftId: draft.id }),
      () => t('catalogDrafts.committed'),
    );
  };
  const save = () => {
    const product = parseProductJson(json);
    if (!product) {
      setJsonError(t('catalogDrafts.invalidJson'));
      return;
    }
    run(
      () => saveCatalogDraftAction({ draftId: draft.id, version: draft.version, product }),
      () => {
        setChecked(undefined);
        return t('catalogDrafts.saved');
      },
    );
  };

  const menu: MenuGroup[] = [
    {
      items: [
        ...(draft.state === 'draft' ? [{ id: 'discard', label: t('catalogDrafts.discard'), onSelect: () => run(() => setCatalogDraftStateAction({ draftId: draft.id, state: 'discarded' }), () => undefined) }] : []),
        ...(draft.state === 'discarded' ? [{ id: 'restore', label: t('catalogDrafts.restore'), onSelect: () => run(() => setCatalogDraftStateAction({ draftId: draft.id, state: 'draft' }), () => undefined) }] : []),
        ...(draft.state === 'draft' || draft.state === 'discarded' ? [{ id: 'delete', label: t('catalogDrafts.delete'), danger: true, onSelect: () => setConfirmDelete(true) }] : []),
      ],
    },
  ];

  return (
    <>
      <AppHeader
        title={name}
        primaryAction={editable ? { label: t('catalogDrafts.commit'), onClick: pending ? undefined : commit } : undefined}
        secondaryAction={editable ? { label: t('catalogDrafts.check'), onClick: pending ? undefined : check } : undefined}
        contextMenu={menu[0].items.length > 0 ? menu : undefined}
      >
        <Chip label={t(`pipeline.draftState.${draft.state}`)} status={chipStatus(catalogDraftTone(draft.state))} />
      </AppHeader>
      <main className="relative flex min-h-0 flex-1 flex-col gap-layout-section-gap overflow-y-auto p-layout-margin">
        <Breadcrumb items={[{ label: t('catalogDrafts.title'), href: '/catalog-drafts' }, { label: name }]} />

        {draft.state === 'committed' && <AlertBox type="success" headline={t('catalogDrafts.committedHeadline')} description={t('catalogDrafts.committedDescription', { id: draft.productId ?? '' })} />}
        {editable && issues.length > 0 && (
          <AlertBox
            type="error"
            headline={t(fromConcore ? 'catalogDrafts.refusedHeadline' : 'catalogDrafts.blockersHeadline', { count: issues.length })}
            description={issues.map(issueText).join(' · ')}
          />
        )}
        {editable && checked?.issues.length === 0 && <AlertBox type="success" description={t('catalogDrafts.checkPassed')} />}
        {draft.cpxDefaulted.length > 0 && <AlertBox type="info" description={t('catalogDrafts.cpxDefaulted', { dimensions: draft.cpxDefaulted.map((dimension) => t(`catalogDrafts.cpx.${dimension}`)).join(', ') })} />}

        <Card appearance="outlined" title={t('catalogDrafts.classification')} className="shrink-0">
          <dl className="flex flex-wrap gap-layout-gutter">
            <KeyValue label={t('catalog.typeLabel')} value={t(`catalog.type.${draft.kind}`)} />
            <KeyValue label={t('catalog.din')} value={draft.dinCategory} />
            <KeyValue label={t('catalog.unit')} value={draft.referenceUnit ? t(`catalog.units.${draft.referenceUnit as 'M'}`) : undefined} />
            <KeyValue label={t('catalog.lifeSpan')} value={draft.lifeSpan === undefined ? undefined : formatAmount(draft.lifeSpan, 0, locale)} />
            <KeyValue label={t('catalogDrafts.source')} value={draft.source ? t(`catalogDrafts.sources.${draft.source}`) : undefined} />
            <KeyValue label={t('catalogDrafts.updated')} value={formatDateTime(draft.updatedAt, locale)} />
          </dl>
        </Card>

        {draft.kind === 'COMPONENT' ? (
          <Table
            label={t('catalogDrafts.layers')}
            title={t('catalogDrafts.layers')}
            className="min-h-72 shrink-0"
            data={draft.layers}
            getRowId={(row) => row.id}
            empty={{ icon: IconSearchOff, description: t('catalogDrafts.noLayers') }}
            texts={texts}
            columns={[
              { id: 'name', header: t('catalog.name'), value: (row) => row.name ?? '', sortable: false, width: 400 },
              { id: 'origin', header: t('catalogDrafts.origin'), value: (row) => t(`catalogDrafts.origins.${row.origin}`), sortable: false, width: 220 },
              // Formatted here, not by the Table: its number cells are de-DE only.
              { id: 'conversion', header: t('catalogDrafts.unitConversion'), value: (row) => number(row.unitConversion), sortable: false, width: 180 },
              { id: 'thickness', header: t('catalogDrafts.thickness'), value: (row) => number(row.thickness), sortable: false, width: 140 },
            ]}
          />
        ) : (
          <Table
            label={t('catalogDrafts.epdRows')}
            title={t('catalogDrafts.epdRows')}
            className="min-h-72 shrink-0"
            data={draft.rows}
            getRowId={(row) => row.id}
            empty={{ icon: IconSearchOff, description: t('catalogDrafts.noRows') }}
            texts={texts}
            columns={[
              { id: 'group', header: t('catalogDrafts.group'), value: (row) => formatAmount(row.group, 0, locale), sortable: false, width: 100 },
              { id: 'epd', header: t('catalogDrafts.epd'), value: (row) => row.epd ?? '', sortable: false, width: 420 },
              { id: 'material', header: t('catalogDrafts.material'), value: (row) => row.material ?? '', sortable: false, width: 320 },
              { id: 'factor', header: t('catalogDrafts.factor'), value: (row) => number(row.factor), sortable: false, width: 120 },
            ]}
          />
        )}

        {draft.notes.length > 0 && (
          <Card appearance="outlined" title={t('catalogDrafts.notes')} className="shrink-0">
            <ul className="flex flex-col gap-gap-stack">
              {draft.notes.map((note, index) => (
                <li key={index} className="flex flex-col">
                  <span className="typo-body-md text-fg-default">{note.text}</span>
                  <span className="typo-body-sm text-fg-subtle">{[note.author, note.target].filter(Boolean).join(' · ')}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}

        <div className="flex shrink-0 flex-col gap-gap-stack">
          <Textarea
            label={t('catalogDrafts.json')}
            helperText={editable ? t('catalogDrafts.jsonHelp') : t('catalogDrafts.jsonReadOnly')}
            error={jsonError}
            rows={16}
            value={json}
            spellCheck={false}
            disabled={!editable}
            onChange={(event) => {
              setJson(event.target.value);
              setJsonError(undefined);
            }}
          />
          {editable && (
            <div>
              <Button variant="secondary" onClick={save} disabled={pending}>
                {t('catalogDrafts.save')}
              </Button>
            </div>
          )}
        </div>
      </main>
      <StatusModal
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        state="warning"
        title={t('catalogDrafts.deleteTitle')}
        description={t('catalogDrafts.deleteDescription', { name })}
        secondaryLabel={t('common.cancel')}
        action={{
          label: t('catalogDrafts.delete'),
          destructive: true,
          onClick: () => {
            setConfirmDelete(false);
            startTransition(async () => {
              const result = await deleteCatalogDraftAction({ draftId: draft.id }).catch(() => null);
              if (result?.ok) router.push('/catalog-drafts');
              else showToast({ type: 'error', message: failure(result?.code ?? 'unavailable') });
            });
          },
        }}
      />
    </>
  );
}
