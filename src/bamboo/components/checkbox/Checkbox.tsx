'use client'

import type { ComponentPropsWithoutRef } from 'react'
import { Checkbox as HeadlessCheckbox } from '@headlessui/react'
import clsx from 'clsx'
import { IconCheck, IconMinus } from '../../icons'

export type CheckboxProps = Omit<ComponentPropsWithoutRef<typeof HeadlessCheckbox>, 'className' | 'children'> & {
  /** Figma: Checked. Controlled value; use `defaultChecked` for uncontrolled. */
  checked?: boolean
  /** Some but not all items are selected (Table select-all). Not in Figma yet. */
  indeterminate?: boolean
  /** Figma: Disabled. Border stays line/strong; the surrounding item shows the disabled state. */
  disabled?: boolean
  /** Accessible name when there is no visible label, e.g. "Alle auswählen" or "{Zeilenname} auswählen". */
  'aria-label'?: string
  className?: string
}

/**
 * Lets the user select or deselect one of several independent options inside Table, Option List, Menu or Resource list.
 * On its own in a form → Checkbox item. Turning a feature or setting on/off → Toggle. Exactly one choice → Radio.
 */
export function Checkbox({ indeterminate = false, className, ...props }: CheckboxProps) {
  return (
    <HeadlessCheckbox
      {...props}
      indeterminate={indeterminate}
      className={clsx(
        'group inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-sm border border-line-strong text-fg-inverse',
        'outline-none data-focus:outline-solid data-focus:outline-2 data-focus:outline-offset-2 data-focus:outline-line-brand',
        'data-checked:border-transparent data-checked:bg-brand data-indeterminate:border-transparent data-indeterminate:bg-brand',
        'data-disabled:cursor-not-allowed data-checked:data-disabled:bg-neutral data-indeterminate:data-disabled:bg-neutral',
        className,
      )}
    >
      {/* Heavier stroke so the 12 px glyph stays legible (≈ 1.5 px) */}
      <IconCheck aria-hidden="true" stroke={3} className="hidden size-3 group-data-checked:block group-data-indeterminate:hidden" />
      <IconMinus aria-hidden="true" stroke={3} className="hidden size-3 group-data-indeterminate:block" />
    </HeadlessCheckbox>
  )
}
