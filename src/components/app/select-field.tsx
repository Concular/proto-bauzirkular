'use client';

import { forwardRef, type ComponentPropsWithoutRef } from 'react';
import clsx from 'clsx';
import { Menu, type MenuGroup } from '@bamboo/components';
import { IconChevronDown } from '@bamboo/icons';

/** The field's box: the Input field's look, as a button that opens the Menu. */
const Trigger = forwardRef<HTMLButtonElement, ComponentPropsWithoutRef<'button'> & { error?: boolean; empty: boolean }>(function Trigger(
  { error, empty, disabled, children, className, ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type="button"
      disabled={disabled}
      {...props}
      className={clsx(
        'relative flex h-control-height-md w-full items-center gap-control-gap-md rounded-lg border px-control-padding-x-sm text-left',
        'after:pointer-events-none after:absolute after:inset-0 after:rounded-lg after:bg-overlay-hover after:opacity-0',
        disabled
          ? 'cursor-not-allowed border-line-default bg-neutral text-fg-disabled' // check-ui-ignore bg-neutral is Bamboo's disabled-fill token, not a Tailwind colour
          : clsx(
              'bg-surface shadow-sm hover:after:opacity-100',
              'focus-visible:shadow-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:outline-none',
              error ? 'border-line-danger focus-visible:ring-line-danger' : 'border-line-strong focus-visible:border-line-brand focus-visible:ring-line-brand',
            ),
        className,
      )}
    >
      <span className={clsx('min-w-0 flex-1 truncate typo-control-input', !disabled && (empty ? 'text-fg-subtle' : 'text-fg-default'))}>{children}</span>
      <IconChevronDown aria-hidden="true" className="size-icon-size-md shrink-0 text-fg-subtle" />
    </button>
  );
});

/**
 * Picks one value (or, with `multiple`, several) from a list. Bamboo has no Dropdown with an
 * Option list yet (Menu's guidelines name both as TODO), and this prototype treats Bamboo as a
 * reference, so it lives here: the Input field's look (label, helper and error text, states) as
 * the trigger of a Bamboo Menu, which brings search, groups and confirmed multiple selection.
 * Replace it with Bamboo's Dropdown once there is one.
 */
export function SelectField({
  label,
  menuLabel,
  value,
  placeholder,
  groups,
  multiple,
  helperText,
  error,
  required,
  disabled,
  texts,
}: {
  label: string;
  /** The Menu's own label (its search and screen-reader title). */
  menuLabel: string;
  /** What the field shows: the chosen label(s), empty for none. */
  value: string;
  placeholder: string;
  groups: MenuGroup[];
  multiple?: { selected: string[]; onApply: (selected: string[]) => void };
  helperText?: string;
  error?: string;
  required?: boolean;
  disabled?: boolean;
  texts: { back: string; search: string; reset: string; apply: string };
}) {
  const message = error ?? helperText;
  return (
    <div className="flex w-full flex-col gap-2">
      <div className="flex flex-col gap-control-gap-xs">
        <span className={clsx('typo-control-label', disabled ? 'text-fg-disabled' : 'text-fg-default')}>
          {label}
          {required && <span aria-hidden="true"> *</span>}
        </span>
        <Menu
          label={menuLabel}
          groups={groups}
          multiple={multiple}
          backLabel={texts.back}
          searchLabel={texts.search}
          resetLabel={texts.reset}
          applyLabel={texts.apply}
          trigger={
            <Trigger aria-label={label} error={!!error} empty={!value} disabled={disabled}>
              {value || placeholder}
            </Trigger>
          }
        />
      </div>
      {message && <p className={clsx('typo-control-input', error ? 'text-fg-danger' : 'text-fg-subtle')}>{message}</p>}
    </div>
  );
}
