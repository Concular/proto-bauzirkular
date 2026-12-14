'use client';

import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { Button, InputField, Modal, Table, useToast } from '@bamboo/components';
import { IconSearch, IconSearchOff } from '@bamboo/icons';
import { SelectField } from '@/components/app/select-field';
import { useActionMessages } from '@/components/app/use-action-messages';
import { useTableTexts } from '@/components/app/use-table-texts';
import { formatIndicator, formatScore } from '@/lib/format';
import { findReferenceCandidatesAction, type ReferenceCandidate, setScoringChoiceAction } from '@/server/actions/scoring';
import type { ActionFailureCode } from '@/lib/action-result';
import type { DraftDetail, DraftView } from '@/server/queries/pipeline';

/** Wait this long after the last key before searching. */
const SEARCH_DELAY_MS = 250;

type Choice = { referenceId: string | null; productClass: string | null };

/**
 * What a person can decide for a product draft's score where the automatic guess is wrong or has
 * nothing to go on: the catalogue product it is compared with, and the product class it is
 * matched with. Both are the prototype's own and never reach Concore. Each change is saved at once.
 */
export function ScoreChoices({ buildingId, product, classOptions }: { buildingId: string; product: DraftView; classOptions: DraftDetail['classOptions'] }) {
  const t = useTranslations('pipeline.drafts.score.choice');
  const tCommon = useTranslations();
  const router = useRouter();
  const showToast = useToast();
  const { failure } = useActionMessages();
  const [pending, startTransition] = useTransition();
  const [picking, setPicking] = useState(false);
  const choice = product.score?.choice;
  const current: Choice = { referenceId: choice?.referenceId ?? null, productClass: choice?.productClass ?? null };

  const save = (patch: Partial<Choice>, onSaved?: () => void) =>
    startTransition(async () => {
      const result = await setScoringChoiceAction({
        buildingId,
        auditId: product.ref.auditId,
        documentId: product.ref.documentId,
        productId: product.ref.productId,
        ...current,
        ...patch,
      });
      if (!result.ok) {
        showToast({ type: 'error', message: failure(result.code) });
        return;
      }
      showToast({ type: 'success', message: t('saved') });
      onSaved?.();
      router.refresh();
    });

  const reference = choice?.referenceId
    ? (choice.referenceName ?? t('chosenMissing'))
    : product.score?.environment
      ? t('foundByName', { name: product.score.environment.referenceName })
      : t('noneFound');
  const classLabel = (code: string) => {
    const label = classOptions.find((option) => option.code === code)?.label;
    return label ? `${code} ${label}` : code;
  };

  return (
    <div className="flex flex-col gap-gap-stack rounded-lg border border-line-default p-inset">
      <div className="flex flex-col gap-gap-tight">
        <span className="typo-control-label text-fg-default">{t('reference')}</span>
        <span className="typo-body-md text-fg-default">{reference}</span>
        <span className="typo-body-sm text-fg-subtle">{choice?.referenceId ? t('chosenHint') : t('autoHint')}</span>
        <div className="flex flex-wrap gap-gap-cluster">
          <Button variant="tertiary" size="s" iconLeft={IconSearch} onClick={() => setPicking(true)} disabled={pending}>
            {t('chooseReference')}
          </Button>
          {choice?.referenceId && (
            <Button variant="tertiary" size="s" onClick={() => save({ referenceId: null })} disabled={pending}>
              {t('automatic')}
            </Button>
          )}
        </div>
      </div>

      <SelectField
        label={t('productClass')}
        menuLabel={t('productClass')}
        value={choice?.productClass ? classLabel(choice.productClass) : ''}
        placeholder={t('productClassNone')}
        helperText={t('productClassHelp')}
        disabled={pending || classOptions.length === 0}
        groups={[
          ...(choice?.productClass ? [{ items: [{ id: '__clear', label: t('productClassClear'), onSelect: () => save({ productClass: null }) }] }] : []),
          {
            items: classOptions.map((option) => ({
              id: option.code,
              label: classLabel(option.code),
              selected: option.code === choice?.productClass,
              onSelect: () => save({ productClass: option.code }),
            })),
          },
        ]}
        texts={{ back: tCommon('common.back'), search: tCommon('common.search'), reset: tCommon('pipeline.drafts.choiceReset'), apply: tCommon('pipeline.drafts.choiceApply') }}
      />

      {picking && (
        <ReferencePicker
          draftName={product.name}
          pending={pending}
          onClose={() => setPicking(false)}
          onChoose={(id) => save({ referenceId: id }, () => setPicking(false))}
        />
      )}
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
  const t = useTranslations('pipeline.drafts.score.choice');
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
