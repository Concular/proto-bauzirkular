'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import clsx from 'clsx';
import { useLocale, useTranslations } from 'next-intl';
import { AlertBox, AlertText, Button, Card, Chip, InputField, KeyValue, Panel, RadioGroup, StatusModal, Tooltip, useToast } from '@bamboo/components';
import { IconChevronDown, IconChevronUp, IconTrash } from '@bamboo/icons';
import { Textarea } from '@/components/app/textarea';
import { usePanelTexts } from '@/components/app/use-panel-texts';
import { formatAmount, formatIndicator, formatLocaleNumber, formatPercent, formatQuantity, formatScore, parseLocaleNumber } from '@/lib/format';
import { chipStatus } from '@/lib/marketplace';
import { attributeLabel, DRAFT_UNITS, draftTone, orderedReasons, reviewTone } from '@/lib/pipeline';
import type { ConcoreUnit, ReviewReason } from '@/pipeline/contracts';
import type { PropertyInput } from '@/pipeline/drafts';
import type { Fit, MatchReason } from '@/pipeline/matching';
import { deleteDraftAction, updateDraftAction, type DraftField } from '@/server/actions/pipeline';
import type { DraftDetail, DraftView } from '@/server/queries/pipeline';
import { type FieldValue, PropertyFields, toFieldValue, toPropertyInput } from './property-fields';
import { ScoreChoices } from './score-choices';
import { usePipelineMessages } from './use-pipeline-messages';

type Values = { name: string; description: string; amount: string; unit: ConcoreUnit; properties: Record<string, FieldValue> };
type Errors = Partial<Record<DraftField, string>> & { properties?: Record<string, string | undefined> };

/**
 * The form state of one draft (a product or an instance) and its save through
 * `updateDraftAction`. The amount is typed in the UI language. A draft that changed on the
 * server in the meantime is reported and the page reloaded.
 */
function useDraftForm(buildingId: string, draft: DraftView) {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  const showToast = useToast();
  const { failure, fieldError } = usePipelineMessages();
  const [pending, startTransition] = useTransition();
  const [initial] = useState<Values>(() => ({
    name: draft.name,
    description: draft.description,
    amount: draft.amount === undefined ? '' : formatLocaleNumber(draft.amount, locale),
    unit: draft.unit,
    properties: Object.fromEntries(draft.fields.map((field) => [field.slug, toFieldValue(field, locale)])),
  }));
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<Errors>({});
  const [problem, setProblem] = useState<string | null>(null);

  const editable = draft.state === 'draft';
  const changedProperties = draft.fields.filter((field) => JSON.stringify(values.properties[field.slug]) !== JSON.stringify(initial.properties[field.slug]));
  const dirty = (['name', 'description', 'amount', 'unit'] as const).some((key) => values[key] !== initial[key]) || changedProperties.length > 0;
  // A draft whose unit the document wrote in a way Concore does not know shows a fallback unit.
  // Saving it as it is confirms that unit, so it must not need a change first.
  const confirmsUnit = draft.reviewReasons.includes('unit_unmapped');
  const canSave = dirty || confirmsUnit;
  const change = (patch: Partial<Values>) => setValues((current) => ({ ...current, ...patch }));
  const changeProperty = (slug: string, value: FieldValue) => setValues((current) => ({ ...current, properties: { ...current.properties, [slug]: value } }));
  const reset = () => {
    setValues(initial);
    setErrors({});
    setProblem(null);
  };

  const save = (onSaved?: () => void) => {
    const amount = values.amount.trim() === '' ? null : parseLocaleNumber(values.amount, locale);
    const local: Errors = {};
    if (values.name.trim() === '') local.name = t('validation.required');
    if (values.amount.trim() !== '' && (amount === null || amount < 0)) local.amount = t('validation.invalidNumber');
    // Only what changed is sent: an untouched value keeps its origin in the document.
    const properties: Record<string, PropertyInput> = {};
    const propertyErrors: Record<string, string> = {};
    for (const field of changedProperties) {
      const input = toPropertyInput(field, values.properties[field.slug], locale);
      if (input === undefined) propertyErrors[field.slug] = t('validation.invalidNumber');
      else properties[field.slug] = input;
    }
    if (Object.keys(propertyErrors).length > 0) local.properties = propertyErrors;
    setErrors(local);
    setProblem(null);
    if (Object.keys(local).length > 0) return;

    startTransition(async () => {
      const result = await updateDraftAction({
        buildingId,
        ref: draft.ref,
        version: draft.version,
        name: values.name,
        description: values.description,
        amount,
        unit: values.unit,
        ...(changedProperties.length > 0 ? { properties } : {}),
      });
      if (result.ok) {
        showToast({ type: 'success', message: t('pipeline.drafts.saved') });
        router.refresh();
        onSaved?.();
      } else if (result.code === 'transition_not_allowed') {
        // Someone else edited, discarded or committed it: show what is there now.
        showToast({ type: 'warning', message: t('pipeline.drafts.changed') });
        router.refresh();
        onSaved?.();
      } else {
        const fields: Errors = {};
        for (const field of ['name', 'description', 'amount', 'unit'] as const) fields[field] = fieldError(result, field);
        const propertyFields = Object.fromEntries(draft.fields.map((field) => [field.slug, fieldError(result, `property:${field.slug}`)]));
        setErrors({ ...fields, properties: propertyFields });
        if (![...Object.values(fields), ...Object.values(propertyFields)].some(Boolean)) setProblem(failure(result.code));
      }
    });
  };

  return { values, change, changeProperty, reset, errors, problem, editable, dirty, canSave, pending, save };
}

/** Name, (description,) amount and unit of a draft. */
function DraftFields({
  form,
  withDescription,
}: {
  form: Pick<ReturnType<typeof useDraftForm>, 'values' | 'change' | 'errors' | 'editable' | 'pending'>;
  withDescription: boolean;
}) {
  const t = useTranslations();
  const { unit } = usePipelineMessages();
  const { values, change, errors } = form;
  const disabled = !form.editable || form.pending;

  return (
    <div className="flex max-w-content-form-max-width flex-col gap-gap-stack">
      <InputField
        label={t('pipeline.drafts.name')}
        value={values.name}
        onChange={(event) => change({ name: event.target.value })}
        error={errors.name}
        disabled={disabled}
        required
      />
      {withDescription && (
        <Textarea
          label={t('pipeline.drafts.description')}
          rows={4}
          value={values.description}
          onChange={(event) => change({ description: event.target.value })}
          error={errors.description}
          disabled={disabled}
        />
      )}
      <InputField
        label={t('pipeline.drafts.amount')}
        value={values.amount}
        onChange={(event) => change({ amount: event.target.value })}
        error={errors.amount}
        postfix={unit(values.unit)}
        inputMode="decimal"
        disabled={disabled}
      />
      <RadioGroup
        legend={t('pipeline.drafts.unit')}
        orientation="horizontal"
        options={DRAFT_UNITS.map((value) => ({ value, label: unit(value) }))}
        value={values.unit}
        onChange={(value) => change({ unit: value })}
        disabled={disabled}
      />
      {errors.unit && <AlertText type="error" description={errors.unit} />}
    </div>
  );
}

/** Read-only label/value pairs as one description list (Key value's guideline for a stacked group). */
function KeyValueList({ items }: { items: { key: string; label: string; value: string }[] }) {
  return (
    <dl className="flex flex-col gap-gap-stack">
      {items.map((item) => (
        <KeyValue key={item.key} label={item.label} value={item.value} size="sm" />
      ))}
    </dl>
  );
}

/**
 * One review reason as a Chip that says on hover why this draft has it, with the draft's own
 * numbers and names. The Tooltip is visual only, so the sentence is also there for screen readers.
 */
function ReviewChip({ draft, reason, size }: { draft: DraftView; reason: ReviewReason; size?: 'xs' }) {
  const { reviewDetail, reviewLabel } = usePipelineMessages();
  const detail = reviewDetail(draft, reason);
  return (
    <Tooltip content={detail}>
      <Chip size={size} label={reviewLabel(draft, reason)} status={chipStatus(reviewTone(reason, draft.blockers))} />
      <span className="sr-only">{detail}</span>
    </Tooltip>
  );
}

/** A titled part of the Details tab. */
function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-gap-group">
      <h3 className="typo-heading-section text-fg-default">{title}</h3>
      {children}
    </section>
  );
}

/** A match never carries a criterion that does not fit. */
const FIT_ORDER: readonly Exclude<Fit, 'no'>[] = ['yes', 'partial', 'unknown'];

/**
 * How much the product is worth keeping in use, and what the number is made of: the catalogue
 * product it is compared with, and the take-back systems and wanted records that fit, each with
 * the criteria that fit and those still open.
 */
function ScoreSection({ buildingId, product, classOptions }: { buildingId: string; product: DraftView; classOptions: DraftDetail['classOptions'] }) {
  const t = useTranslations();
  const locale = useLocale();
  const { unit } = usePipelineMessages();
  const score = product.score;
  if (!score) return null;
  const percent = (value: number) => formatPercent(Math.round(value * 100) / 100, locale);
  const titled = (title: string, value: number | undefined) => (value === undefined ? title : `${title} · ${percent(value)}`);
  const reasons = (all: MatchReason[]) =>
    FIT_ORDER.flatMap((fit) => {
      const criteria = all.filter((reason) => reason.fit === fit).map((reason) => t(`pipeline.drafts.score.criterion.${reason.criterion}`));
      return criteria.length > 0 ? [t(`pipeline.drafts.score.fit.${fit}`, { criteria: criteria.join(', ') })] : [];
    }).join(' · ');
  const matchValue = (value: number, all: MatchReason[]) => t('pipeline.drafts.score.matchValue', { score: percent(value), reasons: reasons(all) });
  const environment = score.environment;

  return (
    <Section title={titled(t('pipeline.drafts.score.title'), score.total)}>
      <p className="typo-body-sm text-fg-subtle">{t('pipeline.drafts.score.hint')}</p>
      <ScoreChoices buildingId={buildingId} product={product} classOptions={classOptions} />

      <h4 className="typo-heading-subsection text-fg-default">{titled(t('pipeline.drafts.score.environment'), environment?.score)}</h4>
      {environment ? (
        <KeyValueList
          items={[
            {
              key: 'reference',
              label: t('pipeline.drafts.score.reference'),
              value: environment.chosen
                ? t('pipeline.drafts.score.referenceChosen', { name: environment.referenceName })
                : t('pipeline.drafts.score.referenceValue', { name: environment.referenceName, match: percent(environment.match) }),
            },
            ...(environment.gwpAvoided === undefined
              ? []
              : [{ key: 'gwpAvoided', label: t('pipeline.drafts.score.gwpAvoided'), value: `${formatIndicator(environment.gwpAvoided, locale)} ${environment.gwpUnit ?? ''}`.trim() }]),
            ...(environment.gwpPerUnit === undefined
              ? []
              : [{ key: 'gwpPerUnit', label: t('pipeline.drafts.score.gwpPerUnit'), value: `${formatIndicator(environment.gwpPerUnit, locale)} ${environment.gwpUnit ?? ''}`.trim() }]),
            ...(environment.cpx === undefined ? [] : [{ key: 'cpx', label: t('pipeline.drafts.score.cpx'), value: formatScore(environment.cpx, 2, locale) }]),
          ]}
        />
      ) : (
        <p className="typo-body-md text-fg-subtle">{t('pipeline.drafts.score.noReference')}</p>
      )}

      <h4 className="typo-heading-subsection text-fg-default">{titled(t('pipeline.drafts.score.wanted'), score.wanted?.score)}</h4>
      {score.wanted && score.wanted.matches.length > 0 ? (
        <KeyValueList
          items={score.wanted.matches.map((match) => ({
            key: match.id,
            label: `${match.title} (${t('pipeline.drafts.score.wantedMatch', { amount: formatQuantity(match.amount, unit(match.unit), locale), city: match.city })})`,
            value: matchValue(match.score, match.reasons),
          }))}
        />
      ) : (
        <p className="typo-body-md text-fg-subtle">{t(score.wanted ? 'pipeline.drafts.score.noWanted' : score.missingClass ? 'pipeline.drafts.score.noClass' : 'pipeline.drafts.score.wantedNotLoaded')}</p>
      )}

      <h4 className="typo-heading-subsection text-fg-default">{titled(t('pipeline.drafts.score.takeback'), score.takeback?.score)}</h4>
      {score.takeback && score.takeback.matches.length > 0 ? (
        <KeyValueList
          items={score.takeback.matches.map((match) => ({
            key: match.id,
            label: `${match.name} (${[match.manufacturer, match.city].filter(Boolean).join(', ')})`,
            value: matchValue(match.score, match.reasons),
          }))}
        />
      ) : (
        <p className="typo-body-md text-fg-subtle">{t(score.takeback ? 'pipeline.drafts.score.noTakeback' : score.missingClass ? 'pipeline.drafts.score.noClass' : 'pipeline.drafts.score.takebackNotLoaded')}</p>
      )}
    </Section>
  );
}

/** Reasons a person can act on first (a property exists, the value did not fit), the bulk last. */
const UNMAPPED_ORDER = ['value_invalid', 'no_choice', 'unit', 'location', 'no_property', 'other'] as const;

/**
 * What the document says that no property took: closed until asked for, then grouped by the
 * reason, so the reason is said once and not on every line. Not a Bamboo Key value list: the
 * keys are the extractor's own and there can be dozens, so label and value share one line.
 */
function UnmappedSection({ product }: { product: DraftView }) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const groups = UNMAPPED_ORDER.map((reason) => ({
    reason,
    attributes: product.unmapped.filter((attribute) => (attribute.reason ?? 'other') === reason),
  })).filter((group) => group.attributes.length > 0);

  return (
    <section className="flex flex-col gap-gap-group">
      <div className="flex items-center justify-between gap-gap-group">
        <h3 className="typo-heading-section text-fg-default">{t('pipeline.drafts.unmappedTitle', { count: product.unmapped.length })}</h3>
        <Button
          variant="ghost"
          size="s"
          iconRight={open ? IconChevronUp : IconChevronDown}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? t('pipeline.drafts.unmappedHide') : t('pipeline.drafts.unmappedShow')}
        </Button>
      </div>
      <AlertText type="info" description={t('pipeline.drafts.unmappedHint')} />
      {open &&
        groups.map((group) => (
          <div key={group.reason} className="flex flex-col gap-gap-tight">
            <h4 className="typo-body-sm-strong text-fg-default">{t(`pipeline.drafts.unmappedReason.${group.reason}`)}</h4>
            <dl className="grid grid-cols-3 gap-x-gap-group gap-y-gap-tight">
              {group.attributes.map((attribute, index) => (
                <div key={`${attribute.key}:${index}`} className="col-span-3 grid grid-cols-subgrid">
                  {/* The extractor's key made readable; the key as written stays in the tooltip */}
                  <dt className="typo-body-sm break-words text-fg-subtle" title={attribute.key}>
                    {attributeLabel(attribute.key)}
                  </dt>
                  <dd className="col-span-2 typo-body-sm break-words text-fg-default">
                    {attribute.value}
                    {/* For a product of several positions: how many said it */}
                    {product.positions > 1 && <span className="text-fg-subtle"> · {t('pipeline.drafts.positionCount', { count: attribute.positions })}</span>}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
    </section>
  );
}

type PanelTab = 'details' | 'instances';

/**
 * One product draft in a Panel next to the drafts table: "Details" (the form, then what the
 * extractor found) and "Instances". The page loads the product for `?open=`; closing removes
 * the parameter. Everything is read-only unless the draft's state is `draft`.
 */
export function DraftPanel({
  buildingId,
  detail,
  maximized,
  onMaximizedChange,
  onClose,
  onDelete,
}: {
  buildingId: string;
  detail: DraftDetail;
  maximized: boolean;
  onMaximizedChange: (maximized: boolean) => void;
  onClose: () => void;
  /** Delete the product with its instances (asked about by the caller); absent when it cannot be deleted. */
  onDelete?: () => void;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const panelTexts = usePanelTexts();
  const { product, instances } = detail;
  const form = useDraftForm(buildingId, product);
  const [tab, setTab] = useState<PanelTab>('details');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const reasons = orderedReasons(product.reviewReasons, product.blockers);
  // The footer belongs to the product form only (Panel: a footer only for a form that must be saved).
  const footer = tab === 'details' && form.editable;
  // A Panel does not guard unsaved work itself, so closing asks first.
  const unsaved = form.dirty || instances.some((instance) => instance.id === editingId);

  return (
    <>
      <Panel
        variant="embedded"
        title={product.name}
        tabs={{
          label: t('pipeline.drafts.views'),
          items: [
            { value: 'details', label: t('pipeline.drafts.tabDetails') },
            { value: 'instances', label: t('pipeline.drafts.tabInstances', { count: formatAmount(instances.length, 0, locale) }) },
          ],
          value: tab,
          onChange: setTab,
        }}
        maximized={maximized}
        onMaximizedChange={onMaximizedChange}
        onClose={() => (unsaved ? setConfirmClose(true) : onClose())}
        menu={onDelete ? [{ items: [{ id: 'delete', label: t('pipeline.drafts.deleteProduct'), icon: IconTrash, danger: true, onSelect: onDelete }] }] : undefined}
        texts={panelTexts}
        secondaryAction={footer ? { label: t('common.cancel'), disabled: !form.dirty || form.pending, onClick: form.reset } : undefined}
        primaryAction={
          footer
            ? {
                label: t('pipeline.drafts.saveProduct'),
                disabled: !form.canSave || form.values.name.trim() === '',
                loading: form.pending,
                onClick: () => form.save(),
              }
            : undefined
        }
      >
        <div className="flex flex-col gap-layout-section-gap p-inset">
          {/* TODO: Panel / Header trailing slot (status Chip) missing from the design system; the state stands first in the content. */}
          <div className="flex flex-wrap gap-gap-cluster">
            <Chip label={t(`pipeline.draftState.${product.state}`)} status={chipStatus(draftTone(product.state))} />
            {reasons.map((reason) => (
              <ReviewChip key={reason} draft={product} reason={reason} />
            ))}
          </div>

          {tab === 'details' ? (
            <DetailsTab buildingId={buildingId} form={form} product={product} classOptions={detail.classOptions} />
          ) : instances.length === 0 ? (
            <p className="typo-body-md text-fg-subtle">{t('pipeline.drafts.noInstances')}</p>
          ) : (
            // Maximized, the entries use the width as a grid; docked they are one column.
            <ul className={clsx('grid items-start gap-gap-stack', maximized && 'md:grid-cols-2 xl:grid-cols-3')}>
              {instances.map((instance) => (
                <li key={instance.id} className="flex min-w-0">
                  <InstanceEntry
                    buildingId={buildingId}
                    instance={instance}
                    editing={instance.id === editingId}
                    onEdit={() => setEditingId(instance.id)}
                    onDone={() => setEditingId(null)}
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
      </Panel>

      <StatusModal
        open={confirmClose}
        onClose={() => setConfirmClose(false)}
        state="warning"
        title={t('pipeline.drafts.discardTitle')}
        description={t('pipeline.drafts.discardDescription')}
        secondaryLabel={t('pipeline.drafts.discardCancel')}
        closeLabel={t('common.close')}
        action={{
          label: t('pipeline.drafts.discardConfirm'),
          destructive: true,
          onClick: () => {
            setConfirmClose(false);
            onClose();
          },
        }}
      />
    </>
  );
}

/** The product form, then what the extractor found: properties, unmapped attributes, sources. */
function DetailsTab({
  buildingId,
  form,
  product,
  classOptions,
}: {
  buildingId: string;
  form: ReturnType<typeof useDraftForm>;
  product: DraftView;
  classOptions: DraftDetail['classOptions'];
}) {
  const t = useTranslations();
  const locale = useLocale();

  return (
    <>
      <div className="flex flex-col gap-gap-stack">
        {/* At most two alerts at once, the error first */}
        {form.problem && <AlertBox type="error" description={form.problem} />}
        {!form.editable ? (
          <AlertBox type="info" description={t('pipeline.drafts.notEditable')} />
        ) : (
          product.commitError && !form.problem && <AlertBox type="warning" description={t('pipeline.drafts.commitError')} />
        )}
        <DraftFields form={form} withDescription />
      </div>

      <Section title={t('pipeline.drafts.properties')}>
        {form.editable && product.fields.length > 0 ? (
          <PropertyFields
            fields={product.fields}
            values={form.values.properties}
            onChange={form.changeProperty}
            errors={form.errors.properties ?? {}}
            disabled={form.pending}
          />
        ) : product.properties.length === 0 ? (
          <p className="typo-body-md text-fg-subtle">{t('pipeline.drafts.noProperties')}</p>
        ) : (
          <KeyValueList items={product.properties.map((property) => ({ key: property.slug, label: property.label, value: property.value }))} />
        )}
      </Section>

      <ScoreSection buildingId={buildingId} product={product} classOptions={classOptions} />

      {product.conflicts.length > 0 && (
        <Section title={t('pipeline.drafts.conflicts')}>
          <AlertText type="warning" description={t('pipeline.drafts.conflictsHint')} />
          <KeyValueList
            items={product.conflicts.map((conflict) => ({
              key: conflict.slug,
              label: conflict.label,
              value: conflict.values
                .map((option) => t('pipeline.drafts.conflictValue', { value: option.value, positions: t('pipeline.drafts.positionCount', { count: option.positions }) }))
                .join(' · '),
            }))}
          />
        </Section>
      )}

      {product.unmapped.length > 0 && <UnmappedSection product={product} />}

      {product.sources.length > 0 && (
        <Section title={t('pipeline.drafts.sources')}>
          {/* The place is the extractor's own reference (sheet, row, page), shown as it is */}
          <ul className="flex flex-col gap-gap-tight">
            {product.sources.map((source, index) => {
              const confidence = formatPercent(source.confidence, locale);
              return (
                <li key={index} className="typo-body-sm text-fg-default">
                  {source.place
                    ? t('pipeline.drafts.confidence', { place: source.place, confidence })
                    : t('pipeline.drafts.confidenceOnly', { confidence })}
                </li>
              );
            })}
          </ul>
        </Section>
      )}
    </>
  );
}

/**
 * One instance as a Card: the name, then amount and place in the document, then its state and
 * review Chips. A draft's Card is one click target that turns it into the small edit form in
 * place. (Resource list does not fit: its items only open an object, they cannot hold a form.)
 */
function InstanceEntry({
  buildingId,
  instance,
  editing,
  onEdit,
  onDone,
}: {
  buildingId: string;
  instance: DraftView;
  editing: boolean;
  onEdit: () => void;
  onDone: () => void;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const { unit } = usePipelineMessages();
  const reasons = orderedReasons(instance.reviewReasons, instance.blockers);
  const place = instance.sources[0]?.place;
  const facts = [formatQuantity(instance.amount, unit(instance.unit), locale), place].filter(Boolean).join(' · ');

  if (editing && instance.state === 'draft') {
    return (
      <Card appearance="outlined" title={instance.name} subtitle={facts}>
        <InstanceEditor key={`${instance.id}:${instance.version}`} buildingId={buildingId} instance={instance} onDone={onDone} />
      </Card>
    );
  }
  return (
    <Card appearance="outlined" title={instance.name} subtitle={facts} onClick={instance.state === 'draft' ? onEdit : undefined}>
      <div className="flex flex-wrap gap-gap-cluster">
        <Chip size="xs" label={t(`pipeline.draftState.${instance.state}`)} status={chipStatus(draftTone(instance.state))} />
        {reasons.map((reason) => (
          <ReviewChip key={reason} draft={instance} reason={reason} size="xs" />
        ))}
      </div>
    </Card>
  );
}

/** The same small form for one instance, inside its Card, and deleting the instance. */
function InstanceEditor({ buildingId, instance, onDone }: { buildingId: string; instance: DraftView; onDone: () => void }) {
  const t = useTranslations();
  const router = useRouter();
  const showToast = useToast();
  const { failure } = usePipelineMessages();
  const form = useDraftForm(buildingId, instance);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, startDelete] = useTransition();

  const remove = () =>
    startDelete(async () => {
      setConfirmDelete(false);
      try {
        const result = await deleteDraftAction({ buildingId, ref: instance.ref });
        if (result.ok) {
          showToast({ type: 'success', message: t('pipeline.drafts.instanceDeleted') });
          onDone();
          router.refresh();
        } else showToast({ type: 'error', message: failure(result.code) });
      } catch {
        showToast({ type: 'error', message: failure('unavailable') });
      }
    });

  return (
    <div className="flex flex-col gap-gap-stack">
      {form.problem && <AlertBox type="error" description={form.problem} />}
      <DraftFields form={form} withDescription={false} />
      {instance.fields.length > 0 && (
        <PropertyFields
          fields={instance.fields}
          values={form.values.properties}
          onChange={form.changeProperty}
          errors={form.errors.properties ?? {}}
          disabled={form.pending}
        />
      )}
      <div className="flex flex-wrap justify-end gap-gap-group">
        {/* Destructive and rare: on the far side of the form's own buttons. */}
        <Button variant="ghost-error" iconLeft={IconTrash} className="mr-auto" loading={deleting} disabled={form.pending} onClick={() => setConfirmDelete(true)}>
          {t('pipeline.drafts.deleteInstance')}
        </Button>
        <Button variant="tertiary" disabled={form.pending || deleting} onClick={onDone}>
          {t('common.cancel')}
        </Button>
        <Button
          variant="secondary"
          loading={form.pending}
          disabled={!form.editable || !form.canSave || form.values.name.trim() === ''}
          onClick={() => form.save(onDone)}
        >
          {t('pipeline.drafts.saveInstance')}
        </Button>
      </div>
      <StatusModal
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        state="warning"
        title={t('pipeline.drafts.deleteInstanceTitle')}
        description={t('pipeline.drafts.deleteInstanceDescription', { name: instance.name })}
        secondaryLabel={t('common.cancel')}
        closeLabel={t('common.close')}
        action={{ label: t('pipeline.drafts.deleteInstanceConfirm'), destructive: true, onClick: remove }}
      />
    </div>
  );
}
