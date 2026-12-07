'use client'

import type { ComponentPropsWithoutRef } from 'react'
import { Description, Field, Input, Label } from '@headlessui/react'
import clsx from 'clsx'
import type { IconComponent } from '../../types/icon'

export type InputFieldProps = Omit<ComponentPropsWithoutRef<'input'>, 'size'> & {
  /** Required. Figma: {Label}. */
  label: string
  /** Hide the label – only in table cells and filter bars. It then becomes the aria-label. */
  hideLabel?: boolean
  /** Figma: {Helper text}. */
  helperText?: string
  /** Error message. Sets the error state and replaces the helper text. */
  error?: string
  /** Unit for numeric values, e.g. "kg", "m²", "kg CO₂e". Not editable. */
  postfix?: string
  iconLeft?: IconComponent
  /** No icon by default. No chevron – for selection from a list → Dropdown. */
  iconRight?: IconComponent
  className?: string
}

/** Free entry of text or numbers with label, optional unit and helper or error text. */
export function InputField({
  label,
  hideLabel = false,
  helperText,
  error,
  postfix,
  iconLeft: IconLeft,
  iconRight: IconRight,
  disabled,
  className,
  ...inputProps
}: InputFieldProps) {
  const message = error ?? helperText

  return (
    <Field disabled={disabled} className={clsx('flex w-full flex-col gap-2', className)}>
      <div className="flex flex-col gap-control-gap-xs">
        {!hideLabel && (
          <Label className="typo-control-label text-fg-default data-disabled:text-fg-disabled">{label}</Label>
        )}
        <div
          className={clsx(
            'relative flex h-control-height-md items-center gap-control-gap-md rounded-lg border px-control-padding-x-sm',
            'after:pointer-events-none after:absolute after:inset-0 after:rounded-lg after:bg-overlay-hover after:opacity-0',
            disabled
              ? 'border-line-default bg-neutral text-fg-disabled'
              : clsx(
                  'bg-surface shadow-sm hover:after:opacity-100',
                  'focus-within:shadow-none focus-within:ring-1 focus-within:ring-inset hover:focus-within:after:opacity-0',
                  error
                    ? 'border-line-danger focus-within:ring-line-danger'
                    : 'border-line-strong focus-within:border-line-brand focus-within:ring-line-brand',
                ),
          )}
        >
          {IconLeft && <IconLeft aria-hidden="true" className="size-icon-size-md shrink-0 text-fg-subtle" />}
          <Input
            {...inputProps}
            aria-label={hideLabel ? label : undefined}
            invalid={!!error}
            className={clsx(
              'min-w-0 flex-1 bg-transparent typo-control-input outline-none',
              'text-fg-default placeholder:text-fg-subtle data-disabled:cursor-not-allowed data-disabled:text-fg-disabled',
            )}
          />
          {postfix && <span className="shrink-0 typo-control-input text-fg-subtle">{postfix}</span>}
          {IconRight && <IconRight aria-hidden="true" className="size-icon-size-md shrink-0 text-fg-subtle" />}
        </div>
      </div>
      {message && (
        <Description
          className={clsx('typo-control-input', error ? 'text-fg-danger' : 'text-fg-subtle', 'data-disabled:text-fg-disabled')}
        >
          {message}
        </Description>
      )}
    </Field>
  )
}
