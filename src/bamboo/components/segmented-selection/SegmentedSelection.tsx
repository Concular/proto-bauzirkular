'use client'

import { Description, Label, Radio, RadioGroup } from '@headlessui/react'
import clsx from 'clsx'
import type { IconComponent } from '../../types/icon'

export type SegmentedSelectionOption<T extends string = string> = {
  value: T
  /** 1–2 words. Not a text property in Figma yet. */
  label: string
  /** Figma: Show Icon + Icon. Either every option has an icon or none. */
  icon?: IconComponent
}

export type SegmentedSelectionProps<T extends string = string> = {
  /** Figma: label. The question, e.g. "Referenzeinheit". */
  label: string
  /** Figma: Show label = false. Only when a visible heading directly above asks the same question; the label stays as the accessible name. */
  hideLabel?: boolean
  /** Figma: content. 2–4 short options. Options that are not possible are left out, never disabled. */
  options: SegmentedSelectionOption<T>[]
  /** Selected value. Exactly one option is always selected – the saved value or the recommended option. */
  value?: T
  defaultValue?: T
  onChange?: (value: T) => void
  /** Full width with equally wide segments – only in a single-column form where every field takes the full width. */
  fullWidth?: boolean
  /** Figma: Show helper text. A consequence the options do not make clear; max. 1 sentence. */
  helperText?: string
  /** The whole selection, e.g. when the user has no write permission. Not in Figma yet. */
  disabled?: boolean
  /** Form field name for native form submission. */
  name?: string
  className?: string
}

/**
 * Lets the user pick one value of a form field from 2–4 short options shown side by side as segments.
 * Options with descriptions, longer labels or 5 options → Radio group.
 * Exactly two opposite values (on/off, yes/no) → Toggle selection.
 * Switching how an area is shown → Segmented control; switching the whole content of a container → Tabs.
 */
export function SegmentedSelection<T extends string = string>({
  label,
  hideLabel = false,
  options,
  value,
  defaultValue,
  onChange,
  fullWidth = false,
  helperText,
  disabled = false,
  name,
  className,
}: SegmentedSelectionProps<T>) {
  return (
    <RadioGroup
      value={value}
      defaultValue={defaultValue ?? (value === undefined ? options[0]?.value : undefined)}
      onChange={onChange}
      disabled={disabled}
      name={name}
      className={clsx('flex flex-col gap-2', fullWidth ? 'w-full' : 'w-fit max-w-full', className)}
    >
      <div className="flex flex-col">
        <Label className={clsx('typo-control-label text-fg-default', hideLabel && 'sr-only')}>{label}</Label>
        {/* Outer border as an overlay above the segments, so the selected segment's fill meets the rounded corner exactly */}
        <div
          className={clsx(
            'relative flex divide-x divide-line-default rounded-md bg-surface shadow-sm',
            // Without this the bar stretches to a wider helper text and the border runs past the last segment
            fullWidth ? 'w-full' : 'w-fit max-w-full',
            'after:pointer-events-none after:absolute after:inset-0 after:rounded-md after:border after:border-line-strong',
          )}
        >
          {options.map((option) => {
            const Icon = option.icon
            return (
              <Radio
                key={option.value}
                value={option.value}
                className={clsx(
                  'relative flex h-control-height-md cursor-pointer items-center justify-center gap-2.5 px-control-padding-x-md typo-control-button-md text-fg-subtle',
                  // No overflow-hidden on the container, so the focus ring can sit outside the segment
                  'first:rounded-l-md last:rounded-r-md',
                  'outline-none data-focus:z-10 data-focus:outline-solid data-focus:outline-2 data-focus:outline-offset-2 data-focus:outline-line-brand',
                  'data-hover:not-data-checked:bg-overlay-hover data-checked:bg-brand data-checked:text-fg-inverse',
                  'data-disabled:cursor-not-allowed data-disabled:bg-transparent data-disabled:text-fg-disabled data-checked:data-disabled:bg-neutral',
                  fullWidth && 'flex-1',
                )}
              >
                {Icon && <Icon aria-hidden="true" className="size-icon-size-sm shrink-0" />}
                <span className="truncate">{option.label}</span>
              </Radio>
            )
          })}
        </div>
      </div>
      {helperText && <Description className="typo-body-sm text-fg-subtle">{helperText}</Description>}
    </RadioGroup>
  )
}
