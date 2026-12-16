'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { InputField, RadioGroup, type MenuGroup } from '@bamboo/components';
import { SelectField } from '@/components/app/select-field';
import { formatLocaleNumber, parseLocaleNumber } from '@/lib/format';
import type { PropertyValue } from '@/pipeline/contracts';
import type { PropertyChoice, PropertyInput } from '@/pipeline/drafts';
import type { PropertyField } from '@/server/queries/pipeline';

/** A property's value while it is edited: text for text, numbers and yes/no, a list for several choices. */
export type FieldValue = string | string[] | { text: string; unit: string | null };

const BOOLEAN_VALUES = ['true', 'false', 'not_specified'] as const;

/**
 * Is this property picked from its choices (rather than typed)? Also when people may add their own
 * value: the list offers "own value", which turns the field into a text field.
 */
const picked = (field: PropertyField) => !!field.choices && field.choices.length > 0 && (field.type === 'select' || field.type === 'multiselect');

/** The stored value as the form edits it. */
export function toFieldValue(field: PropertyField, locale: string): FieldValue {
  const value: PropertyValue | undefined = field.value;
  switch (field.type) {
    case 'number':
    case 'number_range':
      return value && typeof value === 'object' && !Array.isArray(value)
        ? { text: formatLocaleNumber(value.value, locale === 'en' ? 'en' : 'de'), unit: value.unit ?? null }
        : { text: '', unit: null };
    case 'boolean':
      return value === undefined ? '' : String(value);
    case 'multiselect':
      if (picked(field)) return value === undefined ? [] : Array.isArray(value) ? value : [String(value)];
      return Array.isArray(value) ? value.join('; ') : value === undefined ? '' : String(value);
    default:
      return value === undefined ? '' : String(value);
  }
}

/** The form's value as the server takes it; `undefined` when a number cannot be read. */
export function toPropertyInput(field: PropertyField, value: FieldValue, locale: string): PropertyInput | undefined {
  if (typeof value === 'object' && !Array.isArray(value)) {
    if (value.text.trim() === '') return null;
    const number = parseLocaleNumber(value.text, locale === 'en' ? 'en' : 'de');
    return number === null ? undefined : { value: number, unit: value.unit };
  }
  if (field.type === 'boolean') return value === '' ? null : value === 'not_specified' ? 'not_specified' : value === 'true';
  if (Array.isArray(value)) return value.length === 0 ? null : value;
  if (field.type === 'multiselect') {
    const values = value.split(';').map((part) => part.trim()).filter(Boolean);
    return values.length === 0 ? null : values;
  }
  return value.trim() === '' ? null : value;
}

/** A select's choices as Menu groups: one per parent (a product class's group), in their order. */
function choiceGroups(choices: PropertyChoice[], selected: string[], onPick?: (value: string) => void): MenuGroup[] {
  const groups = new Map<string, PropertyChoice[]>();
  for (const choice of choices) groups.set(choice.group ?? '', [...(groups.get(choice.group ?? '') ?? []), choice]);
  return [...groups].map(([title, members]) => ({
    ...(title ? { title } : {}),
    items: members.map((choice) => ({
      id: choice.value,
      label: choice.label,
      selected: selected.includes(choice.value),
      ...(onPick ? { onSelect: () => onPick(choice.value) } : {}),
    })),
  }));
}

/**
 * The editable properties of a draft, each with the field its type needs: text and dates as an
 * Input field, numbers with their unit as postfix, yes/no as a Radio group, choices from a list
 * (with search and groups) where the audit fixes them. A value the document gave under another
 * name says so below the field.
 */
export function PropertyFields({
  fields,
  values,
  onChange,
  errors,
  disabled,
}: {
  fields: PropertyField[];
  values: Record<string, FieldValue>;
  onChange: (slug: string, value: FieldValue) => void;
  errors: Record<string, string | undefined>;
  disabled: boolean;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const texts = { back: t('common.back'), search: t('common.search'), reset: t('pipeline.drafts.choiceReset'), apply: t('pipeline.drafts.choiceApply') };
  /** Properties with open choices where the person chose to type a value of their own. */
  const [typed, setTyped] = useState<ReadonlySet<string>>(new Set());
  const typeOwn = (field: PropertyField) => {
    setTyped((current) => new Set(current).add(field.slug));
    // The text field edits a single-choice value as it is, several as "a; b".
    if (Array.isArray(values[field.slug])) onChange(field.slug, (values[field.slug] as string[]).join('; '));
  };

  return (
    <div className="flex max-w-content-form-max-width flex-col gap-gap-stack">
      {fields.map((field) => {
        const value = values[field.slug] ?? toFieldValue(field, locale);
        const helperText = field.origin ? t('pipeline.drafts.origin', { key: field.origin }) : undefined;
        const error = errors[field.slug];
        const common = { label: field.label, helperText, error, disabled, required: field.required };

        if (field.type === 'boolean') {
          return (
            <RadioGroup
              key={field.slug}
              legend={field.required ? `${field.label} *` : field.label}
              orientation="horizontal"
              options={BOOLEAN_VALUES.map((option) => ({ value: option, label: t(`pipeline.drafts.boolean.${option}`) }))}
              // Bamboo's RadioGroup always shows one option checked, the first ("Ja") when it has no
              // value: an unanswered property shows "Keine Angabe" instead, and stays unset until changed.
              value={typeof value === 'string' && value !== '' ? (value as (typeof BOOLEAN_VALUES)[number]) : 'not_specified'}
              onChange={(next) => onChange(field.slug, next)}
              helperText={error ?? helperText}
              disabled={disabled}
            />
          );
        }

        if (picked(field) && field.choices && !typed.has(field.slug)) {
          const own = field.openChoices ? [{ items: [{ id: '__own', label: t('pipeline.drafts.ownValue'), onSelect: () => typeOwn(field) }] }] : [];
          const labelOf = (choice: string) => field.choices?.find((option) => option.value === choice)?.label ?? choice;
          if (field.type === 'multiselect') {
            const selected = Array.isArray(value) ? value : [];
            return (
              <SelectField
                key={field.slug}
                {...common}
                menuLabel={field.label}
                value={selected.map(labelOf).join(', ')}
                placeholder={t('pipeline.drafts.choose')}
                groups={[...choiceGroups(field.choices, selected)]}
                multiple={{ selected, onApply: (next) => onChange(field.slug, next) }}
                texts={texts}
              />
            );
          }
          const selected = typeof value === 'string' ? value : '';
          return (
            <SelectField
              key={field.slug}
              {...common}
              menuLabel={field.label}
              value={selected ? labelOf(selected) : ''}
              placeholder={t('pipeline.drafts.choose')}
              groups={[
                ...(selected ? [{ items: [{ id: '__clear', label: t('pipeline.drafts.clearChoice'), onSelect: () => onChange(field.slug, '') }] }] : []),
                ...own,
                ...choiceGroups(field.choices, selected ? [selected] : [], (next) => onChange(field.slug, next)),
              ]}
              texts={texts}
            />
          );
        }

        if (typeof value === 'object' && !Array.isArray(value)) {
          return (
            <InputField
              key={field.slug}
              {...common}
              value={value.text}
              onChange={(event) => onChange(field.slug, { ...value, text: event.target.value })}
              postfix={value.unit ?? undefined}
              inputMode="decimal"
            />
          );
        }

        return (
          <InputField
            key={field.slug}
            {...common}
            helperText={field.type === 'multiselect' && !helperText ? t('pipeline.drafts.severalHint') : helperText}
            value={typeof value === 'string' ? value : value.join('; ')}
            onChange={(event) => onChange(field.slug, event.target.value)}
          />
        );
      })}
    </div>
  );
}
