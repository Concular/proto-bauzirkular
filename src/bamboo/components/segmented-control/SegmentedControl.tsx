'use client'

import { Radio, RadioGroup } from '@headlessui/react'
import clsx from 'clsx'
import type { IconComponent } from '../../types/icon'
import { Tooltip } from '../tooltip/Tooltip'

export type SegmentedControlSize = 's' | 'm'

export type SegmentedControlOption<T extends string = string> = {
  value: T
  /** Figma: Label. Accessible name and tooltip when `iconOnly`. */
  label: string
  /** Figma: Show icon + Select icon. */
  icon?: IconComponent
  /** Figma: State=Disabled. Only when the view or filter is not possible for the current data. */
  disabled?: boolean
  /** Why the option is disabled – shown as a tooltip. */
  disabledReason?: string
}

export type SegmentedControlProps<T extends string = string> = {
  /** Accessible name of the control, e.g. "Ansicht". */
  label: string
  /** Figma: Items. 2–5 options. */
  options: SegmentedControlOption<T>[]
  /** Selected value. Not remembered – screens start from the default option on every visit. */
  value?: T
  defaultValue?: T
  /** Applies immediately to the controlled component. */
  onChange?: (value: T) => void
  /** Figma: Segment / Size. M next to buttons of Size M in page and section headers, S in dense toolbars and card or panel headers. */
  size?: SegmentedControlSize
  /** Figma: Show label = false on all segments. Only in toolbars where every option has a commonly understood icon. */
  iconOnly?: boolean
  /** Full width with equally wide segments – only in a narrow panel or in Layout Schmal. */
  fullWidth?: boolean
  /** Id of the component whose content the control switches (aria-controls). */
  controls?: string
  className?: string
}

const sizeClasses: Record<SegmentedControlSize, { root: string; segment: string; icon: string }> = {
  s: { root: 'h-control-height-sm', segment: 'gap-control-gap-sm px-control-padding-x-sm typo-control-button-sm', icon: 'size-icon-size-sm' },
  m: { root: 'h-control-height-md', segment: 'gap-control-gap-md px-control-padding-x-md typo-control-button-md', icon: 'size-icon-size-md' },
}

/**
 * Switches how another component shows its content – a view (list, map, table) or a filter – from 2–5 options. Not a form field.
 * Value of a form field → Segmented selection. Switching the whole content of a container → Tabs.
 * 6 or more options → Select (both TODO: missing from the design system).
 */
export function SegmentedControl<T extends string = string>({
  label,
  options,
  value,
  defaultValue,
  onChange,
  size = 'm',
  iconOnly = false,
  fullWidth = false,
  controls,
  className,
}: SegmentedControlProps<T>) {
  const s = sizeClasses[size]

  return (
    <RadioGroup
      value={value}
      defaultValue={defaultValue ?? (value === undefined ? options.find((o) => !o.disabled)?.value : undefined)}
      onChange={onChange}
      aria-label={label}
      aria-controls={controls}
      className={clsx('flex gap-0.5 rounded-lg bg-neutral p-0.5', s.root, fullWidth ? 'w-full' : 'w-fit max-w-full', className)}
    >
      {options.map((option) => {
        const Icon = option.icon
        const tooltip = option.disabled ? option.disabledReason : iconOnly ? option.label : undefined
        const segment = (
          <Radio
            value={option.value}
            disabled={option.disabled}
            aria-label={iconOnly ? option.label : undefined}
            className={clsx(
              'relative flex h-full min-w-0 cursor-pointer items-center justify-center rounded-md text-fg-subtle',
              'outline-none data-focus:outline-solid data-focus:outline-2 data-focus:outline-offset-2 data-focus:outline-line-brand',
              'after:pointer-events-none after:absolute after:inset-0 after:rounded-md after:bg-overlay-hover after:opacity-0 data-hover:after:opacity-100',
              'data-checked:bg-overlay-selected data-checked:text-fg-brand',
              'data-disabled:cursor-not-allowed data-disabled:text-fg-disabled data-disabled:after:hidden',
              s.segment,
              fullWidth && 'w-full',
            )}
          >
            {Icon && <Icon aria-hidden="true" className={clsx('shrink-0', s.icon)} />}
            {!iconOnly && <span className="truncate">{option.label}</span>}
          </Radio>
        )
        return tooltip ? (
          <Tooltip key={option.value} content={tooltip} className={clsx('h-full', fullWidth && 'min-w-0 flex-1')}>
            {segment}
          </Tooltip>
        ) : (
          <span key={option.value} className={clsx('flex h-full', fullWidth && 'min-w-0 flex-1')}>
            {segment}
          </span>
        )
      })}
    </RadioGroup>
  )
}
