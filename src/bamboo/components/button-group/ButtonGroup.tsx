'use client'

import { Fragment, type MouseEventHandler, type ReactNode } from 'react'
import { Popover, PopoverButton, PopoverPanel } from '@headlessui/react'
import clsx from 'clsx'
import type { IconComponent } from '../../types/icon'
import { Button, type ButtonSize } from '../button/Button'
import { IconButton } from '../icon-button/IconButton'
import { Menu, type MenuGroup, type MenuMultipleSelection } from '../menu/Menu'

export type ButtonGroupItem = {
  /** Visible text, or the accessible name and tooltip when `iconOnly`. */
  label: string
  onClick?: MouseEventHandler<HTMLElement>
  /** Links to another page instead of running an action (text buttons only). */
  href?: string
  /** Icon left of the text, or the icon of an icon button. */
  icon?: IconComponent
  /** Icon right of the text, e.g. an arrow for "Weiter". */
  iconRight?: IconComponent
  /** Renders an Icon button / Outline; requires `icon`. */
  iconOnly?: boolean
  /** The action is not possible at the moment, e.g. "Zurück" on the first page. The group stays complete. */
  disabled?: boolean
  /** Opens a Menu with further actions, e.g. more export formats next to "Als PDF exportieren". */
  menu?: MenuGroup[]
  /** With `menu`: a confirmed multiple selection in the Menu, e.g. the columns to group by. */
  menuMultiple?: MenuMultipleSelection
  /** Opens a custom panel instead of a Menu, e.g. the column list of a Table. Gets a function that closes it. */
  panel?: (close: () => void) => ReactNode
  /** A toggle that is on, e.g. "Details ausblenden" while details are shown (aria-pressed). */
  pressed?: boolean
}

export type ButtonGroupProps = {
  /** Accessible name of the group – what the actions belong to, e.g. "Seiten". */
  label: string
  /** Figma: Slot. 2–4 related actions of equal weight; text and icon buttons may be mixed. */
  items: ButtonGroupItem[]
  /** Size of every button in the group. */
  size?: ButtonSize
  className?: string
}

/**
 * Joins 2–4 related actions of equal weight into one unit, e.g. back and next or zoom in and out. Never wraps.
 * A choice that stays selected → Segmented control. Independent actions → separate buttons with a gap. More than 4 → Menu.
 */
export function ButtonGroup({ label, items, size = 'm', className }: ButtonGroupProps) {
  return (
    <div role="group" aria-label={label} className={clsx('inline-flex shrink-0 flex-nowrap', className)}>
      {items.map((item, i) => {
        // Only the outer corners stay rounded (one important class per item overrides the button's rounded-lg);
        // neighbours overlap by 1 px so they share one border line
        const first = i === 0
        const last = i === items.length - 1
        const position = clsx(
          'data-focus:z-10',
          first && !last && 'rounded-r-none! after:rounded-r-none!',
          last && !first && 'rounded-l-none! after:rounded-l-none! -ml-px',
          !first && !last && 'rounded-none! after:rounded-none! -ml-px',
        )
        const trigger = item.iconOnly && item.icon ? (
          <IconButton icon={item.icon} label={item.label} variant="tertiary" size={size} disabled={item.disabled} className={position} />
        ) : (
          <Button variant="tertiary" size={size} iconLeft={item.icon} iconRight={item.iconRight} disabled={item.disabled} className={position}>
            {item.label}
          </Button>
        )
        if (item.panel) {
          const panel = item.panel
          return (
            <Popover key={item.label} className="relative inline-flex">
              <PopoverButton as={Fragment}>{trigger}</PopoverButton>
              <PopoverPanel
                anchor={{ to: 'bottom end', gap: 4 }}
                className={clsx(
                  // TODO: z-20 until the z-index layer tokens exist (same layer as Menu)
                  'z-20 flex min-w-overlay-popover-min-width max-w-overlay-popover-max-width flex-col',
                  'rounded-lg border border-line-default bg-surface shadow-md',
                )}
              >
                {({ close }) => <>{panel(close)}</>}
              </PopoverPanel>
            </Popover>
          )
        }
        if (item.menu) {
          return (
            <Menu
              key={item.label}
              label={item.label}
              align="end"
              groups={item.menu}
              multiple={item.menuMultiple}
              trigger={trigger}
            />
          )
        }
        return item.iconOnly && item.icon ? (
          <IconButton
            key={item.label}
            icon={item.icon}
            label={item.label}
            variant="tertiary"
            size={size}
            disabled={item.disabled}
            onClick={item.onClick}
            className={position}
          />
        ) : (
          <Button
            key={item.label}
            variant="tertiary"
            size={size}
            iconLeft={item.icon}
            iconRight={item.iconRight}
            disabled={item.disabled}
            onClick={item.onClick}
            href={item.href}
            aria-pressed={item.pressed}
            className={position}
          >
            {item.label}
          </Button>
        )
      })}
    </div>
  )
}
