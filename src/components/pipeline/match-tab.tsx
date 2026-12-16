'use client';

import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { Button, InputField, Modal, Table, useToast } from '@bamboo/components';
import { IconSearch, IconSearchOff } from '@bamboo/icons';
import { useActionMessages } from '@/components/app/use-action-messages';
import { useTableTexts } from '@/components/app/use-table-texts';
import { formatAmount, formatIndicator, formatPercent, formatScore } from '@/lib/format';
import { findReferenceCandidatesAction, type ReferenceCandidate, setScoringChoiceAction } from '@/server/actions/scoring';
import type { ActionFailureCode } from '@/lib/action-result';
import type { DraftView } from '@/server/queries/pipeline';
import { CONCEPT_ICONS, ConceptIcon } from '@/components/app/concepts';
import { type RowStatus, StatusRow } from './status-row';

/** Wait this long after the last key before searching. */
const SEARCH_DELAY_MS = 250;

/**
 * The "Zuordnung" tab: what a product draft is matched with, before anything is valued. Three
 * rows, each with how it stands: the product class (the draft's own `produktklasse`, set on the
 * properties tab), the reference product (by class, by name, or chosen here), and the takers.
 * Only the reference can be chosen here: it is the prototype's own and never reaches Concore.
 */
export function MatchTab({ buildingId, product, onGoToProperties }: { buildingId: string; product: DraftView; onGoToProperties: () => void }) {
  const t = useTranslations('pipeline.drafts.match');
  const tKind = useTranslations('pipeline.drafts.score.routeKind');
  const locale = useLocale();
  const router = useRouter();
  const showToast = useToast();
  const { failure } = useActionMessages();
  const [pending, startTransition] = useTransition();
  const [picking, setPicking] = useState(false);
  const match = product.score?.match;
  if (!match) return null;

  const save = (referenceId: string | null, onSaved?: () => void) =>
    startTransition(async () => {
      const result = await setScoringChoiceAction({ buildingId, auditId: product.ref.auditId, documentId: product.ref.documentId, productId: product.ref.productId, referenceId });
      if (!result.ok) {
        showToast({ type: 'error', message: failure(result.code) });
        return;
      }
      showToast({ type: 'success', message: t('saved') });
      onSaved?.();
      router.refresh();
    });

  const percent = (value: number) => formatPercent(Math.round(value * 100) / 100, locale);
  const { reference } = match;
  const referenceStatus: RowStatus = !reference ? 'missing' : reference.source === 'name' || !reference.sameUnit ? 'weak' : 'ok';
  const referenceNote = reference
    ? [t(`source.${reference.source}`, { match: percent(reference.match) }), !reference.sameUnit && t('otherUnit')].filter(Boolean).join(' · ')
    : match.chosen
      ? t('chosenMissing')
      : match.matchable.catalog
        ? t('noReference')
        : t('noCatalog');
  const takerCount = match.takeback + match.wanted;
  const takersNote =
    takerCount > 0
      ? t('takersValue', { takeback: match.takeback, wanted: match.wanted })
      : !match.matchable.takeback && !match.matchable.wanted
        ? t('nothingLoaded')
        : match.productClass
          ? t('noTakers')
          : t('takersNeedClass');

  return (
    <div className="flex flex-col gap-gap-group">
      <div className="flex flex-col">
        <StatusRow
          status={match.productClass ? 'ok' : 'missing'}
          concept="productClass"
          label={t('productClass')}
          value={match.productClass ? [match.productClass.code, match.productClass.label].filter(Boolean).join(' · ') : t('noClass')}
          note={match.productClass ? undefined : t('classHint')}
        >
          <Button variant="tertiary" size="s" onClick={onGoToProperties}>
            {t(match.productClass ? 'changeClass' : 'setClass')}
          </Button>
        </StatusRow>
        <StatusRow status={referenceStatus} concept="reference" label={t('reference')} value={reference?.name ?? t('none')} note={referenceNote}>
          <Button variant="tertiary" size="s" iconLeft={CONCEPT_ICONS.reference} onClick={() => setPicking(true)} disabled={pending}>
            {t(reference ? 'chooseOther' : 'choose')}
          </Button>
          {match.chosen && (
            <Button variant="tertiary" size="s" onClick={() => save(null)} disabled={pending}>
              {t('automatic')}
            </Button>
          )}
        </StatusRow>
        <StatusRow status={takerCount > 0 ? 'ok' : 'missing'} concept="route" label={t('takers')} value={formatAmount(takerCount, 0, locale)} note={takersNote} />
      </div>

      {match.takers.length > 0 && (
        <ul className="flex flex-col gap-gap-tight">
          {match.takers.map((taker) => (
            <li key={`${taker.kind}-${taker.id}`} className="flex items-baseline justify-between gap-gap-cluster">
              <span className="flex min-w-0 items-center gap-gap-tight typo-body-sm text-fg-default">
                <ConceptIcon concept={taker.kind} label={tKind(taker.kind)} className="text-fg-subtle" />
                <span className="min-w-0">
                  {taker.name}
                  {taker.by && <span className="text-fg-subtle"> · {taker.by}</span>}
                </span>
              </span>
              <span className="shrink-0 typo-body-sm text-fg-subtle">{t('fit', { fit: percent(taker.fit) })}</span>
            </li>
          ))}
          {takerCount > match.takers.length && <li className="typo-body-sm text-fg-subtle">{t('moreTakers', { count: takerCount - match.takers.length })}</li>}
        </ul>
      )}

      {picking && <ReferencePicker draftName={product.name} pending={pending} onClose={() => setPicking(false)} onChoose={(id) => save(id, () => setPicking(false))} />}
    </div>
  );
}

/** The search text a picker starts with: the words of the draft's name that say what it is. */
const startingSearch = (name: string) =>
  name
    .split(/\s+/)
    .filter((word) => word.length >= 3 && !/\d/.test(word))
    .join(' ');

/** Search the synced catalogue and pick the product a draft is compared with. */
function ReferencePicker({ draftName, pending, onClose, onChoose }: { draftName: string; pending: boolean; onClose: () => void; onChoose: (id: string) => void }) {
  const t = useTranslations('pipeline.drafts.match');
  const tCatalog = useTranslations('catalog');
  const locale = useLocale();
  const texts = useTableTexts();
  const { failure } = useActionMessages();
  const [search, setSearch] = useState(() => startingSearch(draftName));
  const [candidates, setCandidates] = useState<ReferenceCandidate[] | null>(null);
  const [problem, setProblem] = useState<ActionFailureCode | null>(null);
  const [selected, setSelected] = useState<ReferenceCandidate | null>(null);

  useEffect(() => {
    let current = true;
    const timer = setTimeout(async () => {
      const result = await findReferenceCandidatesAction(search);
      if (!current) return;
      if (result.ok) {
        setCandidates(result.data);
        setProblem(null);
      } else setProblem(result.code);
    }, SEARCH_DELAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [search]);

  const unitLabel = (unit: string | undefined) => (unit ? tCatalog(`units.${unit as 'M'}`) : '');

  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title={t('pickerTitle')}
      description={t('pickerDescription')}
      action={{ label: t('apply'), disabled: !selected || pending, loading: pending, onClick: () => selected && onChoose(selected.id) }}
      secondaryAction={{ label: t('cancel') }}
      closeLabel={t('cancel')}
    >
      <div className="flex flex-col gap-gap-stack">
        <InputField label={t('search')} placeholder={t('searchPlaceholder')} iconLeft={IconSearch} value={search} onChange={(event) => setSearch(event.target.value)} error={problem ? failure(problem) : undefined} />
        <p className="typo-body-sm text-fg-subtle">{selected ? t('selected', { name: selected.name }) : t('selectHint')}</p>
        <div className="h-shell-panel-width">
          <Table
            label={t('pickerTitle')}
            className="h-full"
            toolbar={false}
            data={candidates ?? []}
            getRowId={(row) => row.id}
            rowLabel={(row) => row.name}
            onRowClick={(row) => setSelected(row)}
            empty={{ icon: IconSearchOff, description: candidates === null ? t('searching') : t('noneMatch') }}
            texts={texts}
            columns={[
              { id: 'name', header: tCatalog('name'), value: (row) => row.name, subtitle: (row) => [row.dinNumber, row.dinName].filter(Boolean).join(' '), width: 360 },
              { id: 'unit', header: tCatalog('unit'), value: (row) => unitLabel(row.referenceUnit), width: 80 },
              // Formatted here, not by the Table: its number cells are de-DE only.
              { id: 'gwp', header: tCatalog('gwp'), value: (row) => (row.gwp === undefined ? '' : `${formatIndicator(row.gwp, locale)} ${row.gwpUnit ?? ''}`.trim()), width: 150 },
              { id: 'cpx', header: tCatalog('cpx'), value: (row) => (row.cpx === undefined ? '' : formatScore(row.cpx, 2, locale)), width: 80 },
            ]}
          />
        </div>
      </div>
    </Modal>
  );
}
