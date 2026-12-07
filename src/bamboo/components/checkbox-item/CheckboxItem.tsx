'use client'

import { Description, Field, Label } from '@headlessui/react'
import clsx from 'clsx'
import { Checkbox, type CheckboxProps } from '../checkbox/Checkbox'

export type CheckboxItemProps = Omit<CheckboxProps, 'aria-label' | 'indeterminate' | 'className'> & {
  /** Required. Figma: label. Wraps onto multiple lines, never truncated. */
  label: string
  /** Figma: Subline. Only when the label alone is ambiguous; max. 1 sentence. */
  description?: string
  /** Error message in fg/danger. Replaces the description. Not in Figma yet. */
  error?: string
  /** Figma: nested Checkbox Disabled. Label and description turn fg/disabled. Not in Figma yet. */
  disabled?: boolean
  className?: string
}

/**
 * Checkbox with a visible label and optional description, for yes/no choices in forms and settings that are saved together.
 * In Table, Option List, Menu or Resource list → Checkbox. Turning a feature or setting on/off → Toggle selection. Exactly one choice → Radio.
 * Several items for one question: stack vertically under a visible heading (TODO: Fieldset missing from the design system).
 */
export function CheckboxItem({ label, description, error, disabled = false, className, ...checkboxProps }: CheckboxItemProps) {
  const message = error ?? description

  return (
    <Field disabled={disabled} className={clsx('flex min-h-target-min items-center gap-2', className)}>
      <Checkbox {...checkboxProps} aria-invalid={error ? true : undefined} />
      <div className="flex min-w-0 flex-col">
        <Label className="cursor-pointer typo-control-label text-fg-default data-disabled:cursor-not-allowed data-disabled:text-fg-disabled">
          {label}
        </Label>
        {message && (
          <Description
            className={clsx('typo-body-md', error ? 'text-fg-danger' : 'text-fg-subtle', 'data-disabled:text-fg-disabled')}
          >
            {message}
          </Description>
        )}
      </div>
    </Field>
  )
}
