import type { ComponentPropsWithoutRef } from 'react';
import { Description, Field, Label, Textarea as HeadlessTextarea } from '@headlessui/react'; // check-ui-ignore Bamboo's own basis library; Bamboo has no Textarea to import
import clsx from 'clsx';

/**
 * A multi-line text field for descriptions and notes. Bamboo has no Textarea (yet), and this
 * prototype treats Bamboo as a reference, not a hard requirement, so it lives here: the Input
 * field's look (same tokens, label, helper and error text, states), over several lines, and
 * draggable taller. If Bamboo gets a Textarea, replace this file with it.
 */
export function Textarea({
  label,
  helperText,
  error,
  rows = 4,
  disabled,
  className,
  ...textareaProps
}: Omit<ComponentPropsWithoutRef<'textarea'>, 'rows'> & {
  label: string;
  helperText?: string;
  /** Error message: sets the error state and replaces the helper text. */
  error?: string;
  /** Visible lines; the person can drag the field taller. */
  rows?: number;
}) {
  const message = error ?? helperText;

  return (
    <Field disabled={disabled} className={clsx('flex w-full flex-col gap-2', className)}>
      <div className="flex flex-col gap-control-gap-xs">
        <Label className="typo-control-label text-fg-default data-disabled:text-fg-disabled">{label}</Label>
        <div
          className={clsx(
            'relative flex rounded-lg border px-control-padding-x-sm py-2',
            'after:pointer-events-none after:absolute after:inset-0 after:rounded-lg after:bg-overlay-hover after:opacity-0',
            disabled
              ? 'border-line-default bg-neutral text-fg-disabled' // check-ui-ignore bg-neutral is Bamboo's disabled-fill token, not a Tailwind colour
              : clsx(
                  'bg-surface shadow-sm hover:after:opacity-100',
                  'focus-within:shadow-none focus-within:ring-1 focus-within:ring-inset hover:focus-within:after:opacity-0',
                  error
                    ? 'border-line-danger focus-within:ring-line-danger'
                    : 'border-line-strong focus-within:border-line-brand focus-within:ring-line-brand',
                ),
          )}
        >
          <HeadlessTextarea
            {...textareaProps}
            rows={rows}
            invalid={!!error}
            className={clsx(
              'min-w-0 flex-1 resize-y bg-transparent typo-control-input outline-none',
              'text-fg-default placeholder:text-fg-subtle data-disabled:cursor-not-allowed data-disabled:text-fg-disabled',
            )}
          />
        </div>
      </div>
      {message && (
        <Description className={clsx('typo-control-input', error ? 'text-fg-danger' : 'text-fg-subtle', 'data-disabled:text-fg-disabled')}>
          {message}
        </Description>
      )}
    </Field>
  );
}
