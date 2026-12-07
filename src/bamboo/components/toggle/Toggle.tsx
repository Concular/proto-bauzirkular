'use client'

import type { ComponentPropsWithoutRef } from 'react'
import { Switch } from '@headlessui/react'
import clsx from 'clsx'

export type ToggleSize = 's' | 'm'

export type ToggleProps = Omit<ComponentPropsWithoutRef<typeof Switch>, 'className' | 'children'> & {
  /** Figma: State=On/Off. Controlled value; use `defaultChecked` for uncontrolled. */
  checked?: boolean
  /** Figma: State=Disabled. Works for On and Off – Figma has Disabled only for Off yet. */
  disabled?: boolean
  /** S in Tables and dense layouts, otherwise M. Not in Figma yet (only Size=M). */
  size?: ToggleSize
  /** Accessible name – the bare Toggle has no visible label, e.g. "Benachrichtigungen für {Projektname}". */
  'aria-label'?: string
  className?: string
}

const sizeClasses: Record<ToggleSize, { track: string; thumb: string }> = {
  s: { track: 'h-5 w-9', thumb: 'size-4.5 group-data-checked:translate-x-4' },
  m: { track: 'h-6 w-11', thumb: 'size-5.5 group-data-checked:translate-x-5' },
}

/**
 * Turns a single feature or setting on or off – immediately or as a form field. Bare, without a label:
 * only inside a Table row, on the right of a Menu, Option list or Resource list item, or in a Card or panel header.
 * On its own in a screen or form → Toggle selection.
 * Selecting items or confirming something → Checkbox item.
 * Immediate effect: if saving fails, set `checked` back to the previous value and show a Toast Type=Error with "Erneut versuchen".
 */
export function Toggle({ size = 'm', className, ...props }: ToggleProps) {
  const s = sizeClasses[size]

  return (
    <Switch
      {...props}
      className={clsx(
        'group inline-flex shrink-0 cursor-pointer items-center rounded-full bg-neutral p-px transition-colors',
        'outline-none data-focus:outline-solid data-focus:outline-2 data-focus:outline-offset-2 data-focus:outline-line-brand',
        'data-checked:bg-brand',
        'data-disabled:cursor-not-allowed data-disabled:bg-neutral',
        s.track,
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={clsx(
          'rounded-full bg-surface shadow-sm transition-transform group-data-disabled:bg-sunken group-data-disabled:shadow-none',
          s.thumb,
        )}
      />
    </Switch>
  )
}
