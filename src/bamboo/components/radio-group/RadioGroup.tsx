'use client'

import { Description, Field, Label, Radio, RadioGroup as HeadlessRadioGroup } from '@headlessui/react'
import clsx from 'clsx'

export type RadioGroupOrientation = 'vertical' | 'horizontal'

export type RadioGroupOption<T extends string = string> = {
  value: T
  /** Figma: Radio / Item Label. */
  label: string
  /** Figma: Show description + Description. Only when the label alone is ambiguous, or the reason why the option is disabled; max. 1 sentence. Not shown with `horizontal`. */
  description?: string
  /** Figma: Radio / Item State=Disabled. Only when the option is not possible in the current context – give the reason in `description`. */
  disabled?: boolean
}

export type RadioGroupProps<T extends string = string> = {
  /** Figma: Legend. The question, e.g. "Lieferart". */
  legend: string
  /** Figma: Show legend = false. Only when a visible heading directly above asks the same question; the legend stays as the accessible name. */
  hideLegend?: boolean
  /** Figma: Items. 2–5 options in their natural order, otherwise the recommended one first. */
  options: RadioGroupOption<T>[]
  /** Selected value. Exactly one option is always selected – the saved value or the recommended option. */
  value?: T
  defaultValue?: T
  onChange?: (value: T) => void
  /** Figma: Orientation. A free choice of the screen. */
  orientation?: RadioGroupOrientation
  /** Figma: Show helper text + Helper text. A consequence the options do not make clear; max. 1 sentence. */
  helperText?: string
  /** The whole group, e.g. when the user has no write permission. */
  disabled?: boolean
  /** Form field name for native form submission. */
  name?: string
  className?: string
}

/**
 * Lets the user pick exactly one of 2–5 mutually exclusive options that are all visible at once.
 * More than 5 options → Dropdown (TODO: missing from the design system). Independent yes/no → Checkbox item.
 * Filter or sort order in a toolbar → Chip or Menu.
 */
export function RadioGroup<T extends string = string>({
  legend,
  hideLegend = false,
  options,
  value,
  defaultValue,
  onChange,
  orientation = 'vertical',
  helperText,
  disabled = false,
  name,
  className,
}: RadioGroupProps<T>) {
  const horizontal = orientation === 'horizontal'

  return (
    <HeadlessRadioGroup
      value={value}
      defaultValue={defaultValue ?? (value === undefined ? options.find((o) => !o.disabled)?.value : undefined)}
      onChange={onChange}
      disabled={disabled}
      name={name}
      className={clsx('flex flex-col gap-gap-tight', className)}
    >
      <Label className={clsx('typo-control-label text-fg-default', hideLegend && 'sr-only')}>{legend}</Label>
      <div className={clsx('flex', horizontal ? 'flex-wrap gap-x-gap-cluster gap-y-gap-tight' : 'flex-col gap-gap-tight')}>
        {options.map((option) => (
          <Field
            key={option.value}
            disabled={disabled || option.disabled}
            className="flex min-h-target-min items-start gap-control-gap-md py-0.5"
          >
            {/* Zero-width text gives the control the label's line height, so the circle stays on the first line */}
            <span className="flex items-center typo-control-input">
              &#8203;
              <Radio
                value={option.value}
                className={clsx(
                  'group relative flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-full border border-line-strong bg-surface',
                  'outline-none data-focus:outline-solid data-focus:outline-2 data-focus:outline-offset-2 data-focus:outline-line-brand',
                  'after:pointer-events-none after:absolute after:-inset-px after:rounded-full after:bg-overlay-hover after:opacity-0 data-hover:after:opacity-100',
                  'data-checked:border-transparent data-checked:bg-brand data-checked:after:bg-overlay-hover-on-bold',
                  'data-disabled:cursor-not-allowed data-disabled:bg-neutral data-disabled:after:hidden',
                  'data-checked:data-disabled:border-line-strong data-checked:data-disabled:bg-neutral',
                )}
              >
                <span className="hidden size-1.5 rounded-full bg-fg-inverse group-data-checked:block group-data-disabled:bg-fg-disabled" />
              </Radio>
            </span>
            <span className="flex min-w-0 flex-col gap-gap-tight">
              <Label className="cursor-pointer typo-control-input text-fg-default data-disabled:cursor-not-allowed data-disabled:text-fg-disabled">
                {option.label}
              </Label>
              {option.description && !horizontal && (
                <Description className="typo-body-sm text-fg-subtle data-disabled:text-fg-disabled">{option.description}</Description>
              )}
            </span>
          </Field>
        ))}
      </div>
      {helperText && <Description className="typo-body-sm text-fg-subtlest">{helperText}</Description>}
    </HeadlessRadioGroup>
  )
}
