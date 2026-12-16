'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { InputField, RadioGroup } from '@bamboo/components';
import { Textarea } from '@/components/app/textarea';
import { usePipelineMessages } from '@/components/pipeline/use-pipeline-messages';
import { DRAFT_UNITS } from '@/lib/pipeline';
import type { ConcoreUnit } from '@/pipeline/contracts';
import { type Dimension, DIMENSIONS } from '@/pipeline/matching';
import { WANTED_STATUS, type WantedStatus } from '@/pipeline/wanted';
import { createWantedAction, updateWantedAction, type WantedInput } from '@/server/actions/resources';
import type { WantedDetail } from '@/server/queries/resources';
import { classesText, FieldRow, FormSection, namesOf, namesText, ResourcePanel, useFieldReader, useSaveResource } from './resource-panel';

type Values = {
  title: string;
  description: string;
  status: WantedStatus;
  classes: string;
  amount: string;
  unit: ConcoreUnit;
  minLot: string;
  dimensions: Record<Dimension, { min: string; max: string }>;
  materials: string;
  manufacturers: string;
  conditions: string;
  minYear: string;
  street: string;
  postalCode: string;
  city: string;
  lat: string;
  lon: string;
  radius: string;
  neededBy: string;
  maxPrice: string;
  requesterName: string;
  requesterOrganisation: string;
};

/** The empty form of a new wanted record: open, nothing filled in yet. */
const NEW_RECORD: WantedDetail = {
  id: '',
  title: '',
  product_classes: [],
  amount: { value: 0, unit: 'Stück' },
  location: { city: '', country: 'DE', lat: 0, lon: 0 },
  requester: { name: '' },
  status: 'open',
  created_at: '',
};

const createWanted = (input: WantedInput) => createWantedAction(input); // the action leaves the form's empty id out

/**
 * One wanted record's form in the Panel next to the list: what is wanted, how much, in which
 * dimensions, where and by whom. Saved as a whole through `updateWantedAction`, or, for a new one
 * (`record` is `null`), added through `createWantedAction`.
 */
export function WantedPanel({
  record: stored,
  maximized,
  onMaximizedChange,
  onClose,
  onDelete,
  onCreated,
}: {
  record: WantedDetail | null;
  maximized: boolean;
  onMaximizedChange: (maximized: boolean) => void;
  onClose: () => void;
  onDelete: () => void;
  onCreated: (id: string) => void;
}) {
  const t = useTranslations();
  const { unit } = usePipelineMessages();
  const { show, read } = useFieldReader();
  const record = stored ?? NEW_RECORD;
  // A new record's amount and coordinates start empty, not at 0.
  const shown = (value: number, fractionDigits?: number) => (stored ? show(value, fractionDigits) : '');
  const saving = useSaveResource(stored ? updateWantedAction : createWanted, stored ? undefined : onCreated);
  const [initial] = useState<Values>(() => ({
    title: record.title,
    description: record.description ?? '',
    status: record.status,
    classes: classesText(record.product_classes),
    amount: shown(record.amount.value),
    unit: record.amount.unit,
    minLot: show(record.amount.min),
    dimensions: Object.fromEntries(DIMENSIONS.map((dimension) => [dimension, { min: show(record.dimensions?.[dimension]?.min), max: show(record.dimensions?.[dimension]?.max) }])) as Values['dimensions'],
    materials: namesText(record.materials),
    manufacturers: namesText(record.manufacturers),
    conditions: namesText(record.conditions),
    // A year is not written with a thousands separator.
    minYear: record.min_year === undefined ? '' : String(record.min_year),
    street: record.location.street ?? '',
    postalCode: record.location.postal_code ?? '',
    city: record.location.city,
    lat: shown(record.location.lat, 6),
    lon: shown(record.location.lon, 6),
    radius: show(record.location.radius_km),
    neededBy: record.needed_by ?? '',
    maxPrice: show(record.max_price),
    requesterName: record.requester.name,
    requesterOrganisation: record.requester.organisation ?? '',
  }));
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const dirty = JSON.stringify(values) !== JSON.stringify(initial);
  const disabled = saving.pending;
  const change = (patch: Partial<Values>) => setValues((current) => ({ ...current, ...patch }));
  const changeDimension = (dimension: Dimension, patch: Partial<{ min: string; max: string }>) =>
    setValues((current) => ({ ...current, dimensions: { ...current.dimensions, [dimension]: { ...current.dimensions[dimension], ...patch } } }));
  const reset = () => {
    setValues(initial);
    setErrors({});
    saving.clearProblem();
  };

  const save = () => {
    const found: Record<string, string> = {};
    const field = read(found);
    const dimensions: Partial<Record<Dimension, { min?: number; max?: number }>> = {};
    for (const dimension of DIMENSIONS) {
      const min = field.number(`${dimension}.min`, values.dimensions[dimension].min);
      const max = field.number(`${dimension}.max`, values.dimensions[dimension].max);
      if (min !== undefined && max !== undefined && max < min) found[`${dimension}.max`] = t('validation.range');
      if (min !== undefined || max !== undefined) dimensions[dimension] = { min, max };
    }
    const amount = field.number('amount', values.amount, 'amount', true);
    if (amount === 0) found.amount = t('validation.positiveAmount');
    const minYear = values.minYear.trim();
    if (minYear && !/^(18|19|20|21)\d\d$/.test(minYear)) found.minYear = t('validation.year');
    const input = {
      id: record.id,
      title: field.required('title', values.title),
      description: values.description.trim() || undefined,
      status: values.status,
      product_classes: field.classes('classes', values.classes),
      amount: { value: amount ?? 0, unit: values.unit, min: field.number('minLot', values.minLot) },
      dimensions: Object.keys(dimensions).length > 0 ? dimensions : undefined,
      materials: namesOf(values.materials),
      manufacturers: namesOf(values.manufacturers),
      conditions: namesOf(values.conditions),
      min_year: minYear ? Number(minYear) : undefined,
      location: {
        street: values.street.trim() || undefined,
        postal_code: values.postalCode.trim() || undefined,
        city: field.required('city', values.city),
        country: record.location.country,
        lat: field.number('lat', values.lat, 'latitude', true) ?? 0,
        lon: field.number('lon', values.lon, 'longitude', true) ?? 0,
        radius_km: field.number('radius', values.radius),
      },
      needed_by: values.neededBy || undefined,
      max_price: field.number('maxPrice', values.maxPrice),
      requester: { name: field.required('requesterName', values.requesterName), organisation: values.requesterOrganisation.trim() || undefined },
    };
    setErrors(found);
    if (Object.keys(found).length === 0) saving.save(input);
  };

  return (
    <ResourcePanel
      title={stored ? record.title : t('wanted.new')}
      dirty={dirty}
      pending={saving.pending}
      problem={saving.problem}
      attributes={record.attributes}
      maximized={maximized}
      onMaximizedChange={onMaximizedChange}
      onSave={save}
      onReset={reset}
      onClose={onClose}
      onDelete={stored ? onDelete : undefined}
    >
      <div className="flex flex-col gap-gap-stack">
        <InputField label={t('wanted.name')} value={values.title} onChange={(event) => change({ title: event.target.value })} error={errors.title} disabled={disabled} required />
        <Textarea label={t('resources.description')} rows={3} value={values.description} onChange={(event) => change({ description: event.target.value })} disabled={disabled} />
        <RadioGroup
          legend={t('wanted.status')}
          orientation="horizontal"
          options={WANTED_STATUS.map((value) => ({ value, label: t(`wanted.statuses.${value}`) }))}
          value={values.status}
          onChange={(status) => change({ status })}
          helperText={t('wanted.form.statusHint')}
          disabled={disabled}
        />
        <Textarea
          label={t('resources.classes')}
          rows={3}
          value={values.classes}
          onChange={(event) => change({ classes: event.target.value })}
          helperText={t('resources.classesHint')}
          error={errors.classes}
          disabled={disabled}
        />
      </div>

      <FormSection title={t('wanted.amount')}>
        <div className="flex flex-col gap-gap-stack">
          <FieldRow>
            <InputField
              label={t('wanted.amount')}
              value={values.amount}
              onChange={(event) => change({ amount: event.target.value })}
              error={errors.amount}
              postfix={unit(values.unit)}
              inputMode="decimal"
              disabled={disabled}
              required
            />
            <InputField
              label={t('wanted.form.minLot')}
              value={values.minLot}
              onChange={(event) => change({ minLot: event.target.value })}
              error={errors.minLot}
              postfix={unit(values.unit)}
              inputMode="decimal"
              disabled={disabled}
            />
          </FieldRow>
          <RadioGroup
            legend={t('wanted.form.unit')}
            orientation="horizontal"
            options={DRAFT_UNITS.map((value) => ({ value, label: unit(value) }))}
            value={values.unit}
            onChange={(next) => change({ unit: next })}
            disabled={disabled}
          />
          <FieldRow>
            <InputField
              label={t('wanted.maxPrice')}
              value={values.maxPrice}
              onChange={(event) => change({ maxPrice: event.target.value })}
              error={errors.maxPrice}
              postfix="EUR"
              inputMode="decimal"
              disabled={disabled}
            />
            <InputField label={t('wanted.neededBy')} type="date" value={values.neededBy} onChange={(event) => change({ neededBy: event.target.value })} disabled={disabled} />
          </FieldRow>
        </div>
      </FormSection>

      <FormSection title={t('wanted.dimensions')}>
        <div className="flex flex-col gap-gap-stack">
          {DIMENSIONS.map((dimension) => (
            <FieldRow key={dimension}>
              <InputField
                label={t('wanted.form.dimensionMin', { dimension: t(`wanted.form.dimensionName.${dimension}`) })}
                value={values.dimensions[dimension].min}
                onChange={(event) => changeDimension(dimension, { min: event.target.value })}
                error={errors[`${dimension}.min`]}
                postfix="mm"
                inputMode="decimal"
                disabled={disabled}
              />
              <InputField
                label={t('wanted.form.dimensionMax', { dimension: t(`wanted.form.dimensionName.${dimension}`) })}
                value={values.dimensions[dimension].max}
                onChange={(event) => changeDimension(dimension, { max: event.target.value })}
                error={errors[`${dimension}.max`]}
                postfix="mm"
                inputMode="decimal"
                disabled={disabled}
              />
            </FieldRow>
          ))}
        </div>
      </FormSection>

      <FormSection title={t('wanted.form.requirements')}>
        <div className="flex flex-col gap-gap-stack">
          <InputField
            label={t('resources.materials')}
            value={values.materials}
            onChange={(event) => change({ materials: event.target.value })}
            helperText={t('resources.listHint')}
            disabled={disabled}
          />
          <InputField
            label={t('wanted.form.manufacturers')}
            value={values.manufacturers}
            onChange={(event) => change({ manufacturers: event.target.value })}
            helperText={t('resources.listHint')}
            disabled={disabled}
          />
          <InputField
            label={t('resources.conditions')}
            value={values.conditions}
            onChange={(event) => change({ conditions: event.target.value })}
            helperText={t('resources.conditionsHint')}
            disabled={disabled}
          />
          <InputField
            label={t('wanted.form.minYear')}
            value={values.minYear}
            onChange={(event) => change({ minYear: event.target.value })}
            error={errors.minYear}
            inputMode="numeric"
            disabled={disabled}
          />
        </div>
      </FormSection>

      <FormSection title={t('wanted.place')}>
        <div className="flex flex-col gap-gap-stack">
          <InputField label={t('resources.street')} value={values.street} onChange={(event) => change({ street: event.target.value })} disabled={disabled} />
          <FieldRow>
            <InputField label={t('resources.postalCode')} value={values.postalCode} onChange={(event) => change({ postalCode: event.target.value })} disabled={disabled} />
            <InputField label={t('resources.city')} value={values.city} onChange={(event) => change({ city: event.target.value })} error={errors.city} disabled={disabled} required />
          </FieldRow>
          <FieldRow>
            <InputField
              label={t('resources.latitude')}
              value={values.lat}
              onChange={(event) => change({ lat: event.target.value })}
              error={errors.lat}
              inputMode="decimal"
              disabled={disabled}
              required
            />
            <InputField
              label={t('resources.longitude')}
              value={values.lon}
              onChange={(event) => change({ lon: event.target.value })}
              error={errors.lon}
              inputMode="decimal"
              disabled={disabled}
              required
            />
          </FieldRow>
          <p className="typo-body-sm text-fg-subtle">{t('resources.coordinatesHint')}</p>
          <InputField
            label={t('wanted.form.radius')}
            value={values.radius}
            onChange={(event) => change({ radius: event.target.value })}
            helperText={t('wanted.form.radiusHint')}
            error={errors.radius}
            postfix="km"
            inputMode="decimal"
            disabled={disabled}
          />
        </div>
      </FormSection>

      <FormSection title={t('wanted.requester')}>
        <div className="flex flex-col gap-gap-stack">
          <InputField
            label={t('wanted.form.requesterName')}
            value={values.requesterName}
            onChange={(event) => change({ requesterName: event.target.value })}
            error={errors.requesterName}
            disabled={disabled}
            required
          />
          <InputField
            label={t('wanted.form.requesterOrganisation')}
            value={values.requesterOrganisation}
            onChange={(event) => change({ requesterOrganisation: event.target.value })}
            disabled={disabled}
          />
        </div>
      </FormSection>
    </ResourcePanel>
  );
}
