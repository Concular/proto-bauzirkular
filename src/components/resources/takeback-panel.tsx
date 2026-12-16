'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button, InputField, RadioGroup, ToggleSelection } from '@bamboo/components';
import { IconPlus, IconTrash } from '@bamboo/icons';
import { Textarea } from '@/components/app/textarea';
import { usePipelineMessages } from '@/components/pipeline/use-pipeline-messages';
import { DRAFT_UNITS } from '@/lib/pipeline';
import type { ConcoreUnit } from '@/pipeline/contracts';
import { createTakebackAction, type TakebackInput, updateTakebackAction } from '@/server/actions/resources';
import type { TakebackDetail } from '@/server/queries/resources';
import { classesText, FieldRow, FormSection, linesOf, linesText, namesOf, namesText, ResourcePanel, useFieldReader, useSaveResource } from './resource-panel';

type Cost = 'none' | 'free' | 'fee' | 'refund';
type LocationValues = { key: string; name: string; street: string; postalCode: string; city: string; country: string; lat: string; lon: string; pickup: string };
type Values = {
  name: string;
  manufacturer: string;
  description: string;
  url: string;
  classes: string;
  makers: 'own' | 'any';
  materials: string;
  conditions: string;
  minAmount: string;
  minUnit: ConcoreUnit;
  maxAge: string;
  cost: Cost;
  price: string;
  requirements: string;
  locations: LocationValues[];
};

/** The empty form of a new take-back system. */
const NEW_SYSTEM: TakebackDetail = { id: '', name: '', manufacturer: '', product_classes: [], locations: [], accepts: {} };

const createTakeback = (input: TakebackInput) => createTakebackAction(input); // the action leaves the form's empty id out

/**
 * One take-back system's form in the Panel next to the list: what it is, which classes it takes
 * back, what it accepts, and where. Saved as a whole through `updateTakebackAction`, or, for a
 * new one (`system` is `null`), added through `createTakebackAction`.
 */
export function TakebackPanel({
  system: stored,
  maximized,
  onMaximizedChange,
  onClose,
  onDelete,
  onCreated,
}: {
  system: TakebackDetail | null;
  maximized: boolean;
  onMaximizedChange: (maximized: boolean) => void;
  onClose: () => void;
  onDelete: () => void;
  onCreated: (id: string) => void;
}) {
  const t = useTranslations();
  const { unit } = usePipelineMessages();
  const { show, read } = useFieldReader();
  const system = stored ?? NEW_SYSTEM;
  const saving = useSaveResource(stored ? updateTakebackAction : createTakeback, stored ? undefined : onCreated);
  const [initial] = useState<Values>(() => ({
    name: system.name,
    manufacturer: system.manufacturer,
    description: system.description ?? '',
    url: system.url ?? '',
    classes: classesText(system.product_classes),
    makers: system.accepts.own_products_only ? 'own' : 'any',
    materials: namesText(system.accepts.materials),
    conditions: namesText(system.accepts.conditions),
    minAmount: show(system.accepts.min_amount?.value),
    minUnit: system.accepts.min_amount?.unit ?? 'm²',
    maxAge: show(system.accepts.max_age_years),
    cost: system.accepts.cost ?? 'none',
    price: show(system.accepts.price?.eur),
    requirements: linesText(system.accepts.requirements),
    locations: system.locations.map((location, index) => ({
      key: `stored-${index}`,
      name: location.name,
      street: location.street ?? '',
      postalCode: location.postal_code ?? '',
      city: location.city,
      country: location.country,
      lat: show(location.lat, 6),
      lon: show(location.lon, 6),
      pickup: show(location.pickup_radius_km),
    })),
  }));
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [added, setAdded] = useState(0);

  const dirty = JSON.stringify(values) !== JSON.stringify(initial);
  const disabled = saving.pending;
  const change = (patch: Partial<Values>) => setValues((current) => ({ ...current, ...patch }));
  const changeLocation = (key: string, patch: Partial<LocationValues>) =>
    setValues((current) => ({ ...current, locations: current.locations.map((location) => (location.key === key ? { ...location, ...patch } : location)) }));
  const addLocation = () => {
    setAdded(added + 1);
    change({ locations: [...values.locations, { key: `new-${added}`, name: '', street: '', postalCode: '', city: '', country: 'DE', lat: '', lon: '', pickup: '' }] });
  };
  const reset = () => {
    setValues(initial);
    setErrors({});
    saving.clearProblem();
  };

  const save = () => {
    const found: Record<string, string> = {};
    const field = read(found);
    const minAmount = field.number('minAmount', values.minAmount);
    const price = values.cost === 'fee' || values.cost === 'refund' ? field.number('price', values.price) : undefined;
    const url = values.url.trim();
    if (url && !/^https?:\/\/\S+$/.test(url)) found.url = t('validation.url');
    const input = {
      id: system.id,
      name: field.required('name', values.name),
      manufacturer: field.required('manufacturer', values.manufacturer),
      description: values.description.trim() || undefined,
      url: url || undefined,
      product_classes: field.classes('classes', values.classes),
      locations: values.locations.map((location) => ({
        name: field.required(`${location.key}.name`, location.name),
        street: location.street.trim() || undefined,
        postal_code: location.postalCode.trim() || undefined,
        city: field.required(`${location.key}.city`, location.city),
        country: location.country,
        lat: field.number(`${location.key}.lat`, location.lat, 'latitude', true) ?? 0,
        lon: field.number(`${location.key}.lon`, location.lon, 'longitude', true) ?? 0,
        pickup_radius_km: field.number(`${location.key}.pickup`, location.pickup),
      })),
      accepts: {
        own_products_only: values.makers === 'own' ? true : undefined,
        materials: namesOf(values.materials),
        conditions: namesOf(values.conditions),
        min_amount: minAmount === undefined ? undefined : { value: minAmount, unit: values.minUnit },
        max_age_years: field.number('maxAge', values.maxAge, 'whole'),
        cost: values.cost === 'none' ? undefined : values.cost,
        price: price === undefined ? undefined : { eur: price, unit: values.minUnit },
        requirements: linesOf(values.requirements),
      },
    };
    setErrors(found);
    if (Object.keys(found).length === 0) saving.save(input);
  };

  return (
    <ResourcePanel
      title={stored ? system.name : t('takeback.new')}
      dirty={dirty}
      pending={saving.pending}
      problem={saving.problem}
      attributes={system.attributes}
      maximized={maximized}
      onMaximizedChange={onMaximizedChange}
      onSave={save}
      onReset={reset}
      onClose={onClose}
      onDelete={stored ? onDelete : undefined}
    >
      <div className="flex flex-col gap-gap-stack">
        <InputField label={t('takeback.name')} value={values.name} onChange={(event) => change({ name: event.target.value })} error={errors.name} disabled={disabled} required />
        <InputField
          label={t('takeback.manufacturer')}
          value={values.manufacturer}
          onChange={(event) => change({ manufacturer: event.target.value })}
          helperText={t('takeback.form.manufacturerHint')}
          error={errors.manufacturer}
          disabled={disabled}
          required
        />
        <Textarea label={t('resources.description')} rows={3} value={values.description} onChange={(event) => change({ description: event.target.value })} disabled={disabled} />
        <InputField label={t('takeback.form.url')} type="url" value={values.url} onChange={(event) => change({ url: event.target.value })} error={errors.url} disabled={disabled} />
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

      <FormSection title={t('takeback.accepts')}>
        <div className="flex flex-col gap-gap-stack">
          <ToggleSelection
            label={t('takeback.form.makers')}
            options={[
              { value: 'own', label: t('takeback.ownOnly') },
              { value: 'any', label: t('takeback.anyMaker') },
            ]}
            value={values.makers}
            onChange={(makers) => change({ makers })}
          />
          <InputField
            label={t('resources.materials')}
            value={values.materials}
            onChange={(event) => change({ materials: event.target.value })}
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
          <FieldRow>
            <InputField
              label={t('takeback.form.minAmount')}
              value={values.minAmount}
              onChange={(event) => change({ minAmount: event.target.value })}
              error={errors.minAmount}
              postfix={unit(values.minUnit)}
              inputMode="decimal"
              disabled={disabled}
            />
            <InputField
              label={t('takeback.form.maxAge')}
              value={values.maxAge}
              onChange={(event) => change({ maxAge: event.target.value })}
              error={errors.maxAge}
              postfix={t('takeback.form.years')}
              inputMode="numeric"
              disabled={disabled}
            />
          </FieldRow>
          <RadioGroup
            legend={t('takeback.form.minUnit')}
            orientation="horizontal"
            options={DRAFT_UNITS.map((value) => ({ value, label: unit(value) }))}
            value={values.minUnit}
            onChange={(minUnit) => change({ minUnit })}
            disabled={disabled}
          />
          <RadioGroup
            legend={t('takeback.cost')}
            orientation="horizontal"
            options={(['none', 'free', 'fee', 'refund'] as const).map((value) => ({ value, label: value === 'none' ? t('resources.notStated') : t(`takeback.costs.${value}`) }))}
            value={values.cost}
            onChange={(cost) => change({ cost })}
            disabled={disabled}
          />
          {(values.cost === 'fee' || values.cost === 'refund') && (
            <InputField
              label={t('takeback.form.price', { unit: unit(values.minUnit) })}
              helperText={t('takeback.form.priceHelp')}
              inputMode="decimal"
              postfix="€"
              value={values.price}
              onChange={(event) => change({ price: event.target.value })}
              error={errors.price}
              disabled={disabled}
            />
          )}
          <Textarea
            label={t('takeback.requirements')}
            rows={3}
            value={values.requirements}
            onChange={(event) => change({ requirements: event.target.value })}
            helperText={t('resources.linesHint')}
            disabled={disabled}
          />
        </div>
      </FormSection>

      <FormSection title={t('takeback.locations')}>
        {values.locations.length === 0 && <p className="typo-body-md text-fg-subtle">{t('takeback.form.noLocations')}</p>}
        {values.locations.map((location, index) => (
          <fieldset key={location.key} className="flex flex-col gap-gap-stack border-t border-line-default pt-4">
            <div className="flex items-center justify-between gap-gap-group">
              <legend className="float-left typo-heading-subsection text-fg-default">{location.name.trim() || t('takeback.form.location', { number: index + 1 })}</legend>
              <Button variant="ghost-error" size="s" iconLeft={IconTrash} disabled={disabled} onClick={() => change({ locations: values.locations.filter((entry) => entry.key !== location.key) })}>
                {t('takeback.form.removeLocation')}
              </Button>
            </div>
            <InputField
              label={t('common.name')}
              value={location.name}
              onChange={(event) => changeLocation(location.key, { name: event.target.value })}
              error={errors[`${location.key}.name`]}
              disabled={disabled}
              required
            />
            <InputField label={t('resources.street')} value={location.street} onChange={(event) => changeLocation(location.key, { street: event.target.value })} disabled={disabled} />
            <FieldRow>
              <InputField label={t('resources.postalCode')} value={location.postalCode} onChange={(event) => changeLocation(location.key, { postalCode: event.target.value })} disabled={disabled} />
              <InputField
                label={t('resources.city')}
                value={location.city}
                onChange={(event) => changeLocation(location.key, { city: event.target.value })}
                error={errors[`${location.key}.city`]}
                disabled={disabled}
                required
              />
            </FieldRow>
            <FieldRow>
              <InputField
                label={t('resources.latitude')}
                value={location.lat}
                onChange={(event) => changeLocation(location.key, { lat: event.target.value })}
                error={errors[`${location.key}.lat`]}
                inputMode="decimal"
                disabled={disabled}
                required
              />
              <InputField
                label={t('resources.longitude')}
                value={location.lon}
                onChange={(event) => changeLocation(location.key, { lon: event.target.value })}
                error={errors[`${location.key}.lon`]}
                inputMode="decimal"
                disabled={disabled}
                required
              />
            </FieldRow>
            <InputField
              label={t('takeback.form.pickup')}
              value={location.pickup}
              onChange={(event) => changeLocation(location.key, { pickup: event.target.value })}
              helperText={t('takeback.form.pickupHint')}
              error={errors[`${location.key}.pickup`]}
              postfix="km"
              inputMode="decimal"
              disabled={disabled}
            />
          </fieldset>
        ))}
        <p className="typo-body-sm text-fg-subtle">{t('resources.coordinatesHint')}</p>
        <div>
          <Button variant="tertiary" iconLeft={IconPlus} disabled={disabled} onClick={addLocation}>
            {t('takeback.form.addLocation')}
          </Button>
        </div>
      </FormSection>
    </ResourcePanel>
  );
}
