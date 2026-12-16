'use client';

import { useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { AlertBox, KeyValue, Panel, StatusModal, useToast } from '@bamboo/components';
import { IconTrash } from '@bamboo/icons';
import { usePanelTexts } from '@/components/app/use-panel-texts';
import { usePipelineMessages } from '@/components/pipeline/use-pipeline-messages';
import type { ActionResult } from '@/lib/action-result';
import { formatLocaleNumber, parseLocaleNumber } from '@/lib/format';
import { attributeLabel } from '@/lib/pipeline';
import { type Attributes, type ProductClassRef, PRODUCT_CLASS_CODE } from '@/pipeline/matching';

/**
 * What the edit forms of take-back systems and wanted records share: how lists and numbers are
 * typed and read, the save, and the Panel around the form.
 */

/** Several values in one field, separated by commas. */
export const namesText = (names: string[] | undefined) => (names ?? []).join(', ');
export const namesOf = (text: string): string[] | undefined => {
  const names = text.split(/[,\n]/).map((name) => name.trim()).filter(Boolean);
  return names.length > 0 ? names : undefined;
};

/** Several sentences in one field, one per line. */
export const linesText = (lines: string[] | undefined) => (lines ?? []).join('\n');
export const linesOf = (text: string): string[] | undefined => {
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
  return lines.length > 0 ? lines : undefined;
};

/** Product classes, one per line: the code, then its label. */
export const classesText = (classes: ProductClassRef[]) => classes.map((entry) => [entry.code, entry.label].filter(Boolean).join(' ')).join('\n');

export type NumberKind = 'amount' | 'whole' | 'latitude' | 'longitude';

/**
 * Typed text to values, in the UI language. `read(errors)` gives readers that return the value
 * and note under the field's key what is wrong with it; a field with an error reads as `undefined`.
 */
export function useFieldReader() {
  const t = useTranslations();
  const locale = useLocale();

  /** A stored number as it is typed. Coordinates keep their decimals. */
  const show = (value: number | undefined, fractionDigits = 3) => (value === undefined ? '' : formatLocaleNumber(value, locale, fractionDigits));

  const read = (errors: Record<string, string>) => ({
    required(key: string, text: string): string {
      const value = text.trim();
      if (!value) errors[key] = t('validation.required');
      return value;
    },
    number(key: string, text: string, kind: NumberKind = 'amount', required = false): number | undefined {
      if (!text.trim()) {
        if (required) errors[key] = t('validation.required');
        return undefined;
      }
      const value = parseLocaleNumber(text, locale);
      if (kind === 'latitude' || kind === 'longitude') {
        if (value === null || Math.abs(value) > (kind === 'latitude' ? 90 : 180)) errors[key] = t('validation.coordinate');
      } else if (value === null || value < 0) errors[key] = t('validation.invalidNumber');
      else if (kind === 'whole' && !Number.isInteger(value)) errors[key] = t('validation.wholeNumber');
      return errors[key] || value === null ? undefined : value;
    },
    classes(key: string, text: string): ProductClassRef[] {
      const classes = (linesOf(text) ?? []).map((line): ProductClassRef => {
        const [code = '', ...label] = line.split(/\s+/);
        return label.length > 0 ? { code, label: label.join(' ') } : { code };
      });
      if (classes.length === 0) errors[key] = t('validation.required');
      else if (classes.some((entry) => !PRODUCT_CLASS_CODE.test(entry.code))) errors[key] = t('validation.productClass');
      return classes;
    },
  });

  return { show, read };
}

/**
 * Send a form's record to its server function and say how it went. A record that is gone closes
 * the Panel. `onCreated` gets a new record's id, to open it in place of the empty form.
 */
export function useSaveResource<Input>(action: (input: Input) => Promise<ActionResult<{ id: string }>>, onCreated?: (id: string) => void) {
  const t = useTranslations();
  const router = useRouter();
  const showToast = useToast();
  const { failure } = usePipelineMessages();
  const [pending, startTransition] = useTransition();
  const [problem, setProblem] = useState<string | null>(null);

  const save = (input: Input) =>
    startTransition(async () => {
      setProblem(null);
      try {
        const result = await action(input);
        if (result.ok) {
          showToast({ type: 'success', message: t(onCreated ? 'resources.created' : 'resources.saved') });
          if (onCreated) onCreated(result.data.id);
          else router.refresh();
        } else if (result.code === 'not_found') {
          showToast({ type: 'warning', message: failure(result.code) });
          router.refresh();
        } else setProblem(failure(result.code));
      } catch {
        setProblem(failure('unavailable'));
      }
    });

  return { pending, problem, save, clearProblem: () => setProblem(null) };
}

/** A titled part of a form. */
export function FormSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-gap-group">
      <h3 className="typo-heading-section text-fg-default">{title}</h3>
      {children}
    </section>
  );
}

/** Two short fields side by side. */
export function FieldRow({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 items-start gap-gap-group">{children}</div>;
}

/**
 * One record's edit form in a Panel next to its list: the form, then the record's free
 * attributes (read-only), and a footer that saves or resets. Closing with unsaved changes asks
 * first, as the Panel does not guard them itself.
 */
export function ResourcePanel({
  title,
  dirty,
  pending,
  problem,
  attributes,
  maximized,
  onMaximizedChange,
  onSave,
  onReset,
  onClose,
  onDelete,
  children,
}: {
  title: string;
  dirty: boolean;
  pending: boolean;
  problem: string | null;
  attributes: Attributes | undefined;
  maximized: boolean;
  onMaximizedChange: (maximized: boolean) => void;
  onSave: () => void;
  onReset: () => void;
  onClose: () => void;
  /** Delete the record (asked about by the caller). Absent for a record not saved yet. */
  onDelete?: () => void;
  children: ReactNode;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const panelTexts = usePanelTexts();
  const [confirmClose, setConfirmClose] = useState(false);
  const facts = Object.entries(attributes ?? {});
  const factValue = (value: Attributes[string]) =>
    Array.isArray(value) ? value.join(', ') : typeof value === 'number' ? formatLocaleNumber(value, locale) : typeof value === 'boolean' ? t(value ? 'resources.yes' : 'resources.no') : value;

  return (
    <>
      <Panel
        variant="embedded"
        title={title}
        maximized={maximized}
        onMaximizedChange={onMaximizedChange}
        onClose={() => (dirty ? setConfirmClose(true) : onClose())}
        menu={onDelete && [{ items: [{ id: 'delete', label: t('resources.delete'), icon: IconTrash, danger: true, onSelect: onDelete }] }]}
        texts={panelTexts}
        secondaryAction={{ label: t('common.cancel'), disabled: !dirty || pending, onClick: onReset }}
        primaryAction={{ label: t('common.save'), disabled: !dirty, loading: pending, onClick: onSave }}
      >
        <div className="flex flex-col gap-layout-section-gap p-inset">
          {problem && <AlertBox type="error" description={problem} />}
          <div className="flex max-w-content-form-max-width flex-col gap-layout-section-gap">{children}</div>
          {facts.length > 0 && (
            <FormSection title={t('resources.attributes')}>
              <p className="typo-body-sm text-fg-subtle">{t('resources.attributesHint')}</p>
              <dl className="flex flex-col gap-gap-stack">
                {facts.map(([key, value]) => (
                  <KeyValue key={key} label={attributeLabel(key)} value={factValue(value)} size="sm" />
                ))}
              </dl>
            </FormSection>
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
