'use client'

import type { MouseEventHandler, ReactNode } from 'react'
import { Button as HeadlessButton } from '@headlessui/react'
import clsx from 'clsx'
import { IconX } from '../../icons'
import type { IconComponent } from '../../types/icon'
import { Tooltip } from '../tooltip/Tooltip'

export type ChipStatus = 'default' | 'success' | 'warning' | 'error' | 'ghost'
export type ChipSize = 'md' | 'xs' | '2xs'

export type ChipProps = {
  /** Figma: {title}. Single line, truncated from 24 characters with a tooltip. */
  label: string
  /**
   * Figma: Status. Success/Warning/Error only for the status of a value.
   * Ghost = an option the user can activate but has not: always interactive, never the X; on tap the screen switches it to Default.
   */
  status?: ChipStatus
  /** Figma: Size. md in filter bars/forms, xs in table cells, 2xs in dense lists. */
  size?: ChipSize
  /** Shows the kind of selection (filter, sort order, entity type). */
  iconLeft?: IconComponent
  iconRight?: IconComponent
  /** Makes the chip clickable (e.g. open filter settings). */
  onClick?: MouseEventHandler<HTMLElement>
  /** Makes the chip a link (e.g. the entity's page). */
  href?: string
  /** Shows the X as a separate click target that removes the selection. Not in Figma yet. */
  onRemove?: MouseEventHandler<HTMLButtonElement>
  /** Accessible name of the X. Default: "Remove <label>". */
  removeLabel?: string
  className?: string
}

const MAX_LABEL_LENGTH = 24

const statusClasses: Record<ChipStatus, string> = {
  default: 'bg-brand-subtle text-fg-brand',
  success: 'bg-success-subtle text-fg-success',
  warning: 'bg-warning-subtle text-fg-warning',
  error: 'bg-danger-subtle text-fg-danger',
  ghost: 'border border-line-strong text-fg-default',
}

const sizeClasses: Record<ChipSize, { root: string; padding: string; gap: string; icon: string }> = {
  md: { root: 'h-control-height-md typo-body-md-strong', padding: 'px-control-padding-x-md', gap: 'gap-control-gap-sm', icon: 'size-icon-size-md' },
  xs: { root: 'h-control-height-sm typo-body-sm-strong', padding: 'px-control-padding-x-sm', gap: 'gap-control-gap-sm', icon: 'size-icon-size-sm' },
  '2xs': { root: 'h-control-height-xs typo-body-sm-strong', padding: 'px-control-padding-x-xs', gap: 'gap-control-gap-xs', icon: 'size-icon-size-sm' },
}

const interactiveClasses = clsx(
  'relative cursor-pointer outline-none',
  'data-focus:outline-solid data-focus:outline-2 data-focus:outline-offset-2 data-focus:outline-line-brand',
  'after:pointer-events-none after:absolute after:inset-0 after:rounded-full after:bg-overlay-hover after:opacity-0 data-hover:after:opacity-100',
)

/**
 * Shows a selection that was made (entity, filter, sort order) or a status.
 * Without `onClick`/`href` the chip is display-only, without hover.
 */
export function Chip({
  label,
  status = 'default',
  size = 'md',
  iconLeft: IconLeft,
  iconRight: IconRight,
  onClick,
  href,
  onRemove,
  removeLabel,
  className,
}: ChipProps) {
  const s = sizeClasses[size]
  const truncated = label.length > MAX_LABEL_LENGTH
  const text = truncated ? `${label.slice(0, MAX_LABEL_LENGTH - 1)}…` : label
  const interactive = !!(onClick || href)
  // Ghost is an option that is not active yet, so there is nothing to remove
  const removable = !!onRemove && status !== 'ghost'

  const content: ReactNode = (
    <>
      {IconLeft && <IconLeft aria-hidden="true" className={clsx('shrink-0', s.icon)} />}
      <span className="whitespace-nowrap">{text}</span>
      {IconRight && <IconRight aria-hidden="true" className={clsx('shrink-0', s.icon)} />}
    </>
  )

  const bodyClasses = clsx(
    'inline-flex h-full items-center rounded-full',
    s.gap,
    s.padding,
    removable && 'pr-0',
  )

  const chip = (
    <span className={clsx('inline-flex items-center rounded-full', statusClasses[status], s.root, className)}>
      {interactive ? (
        <HeadlessButton
          as={href ? 'a' : 'button'}
          {...(href ? ({ href } as Record<string, string>) : {})}
          onClick={onClick}
          aria-label={truncated ? label : undefined}
          className={clsx(bodyClasses, interactiveClasses)}
        >
          {content}
        </HeadlessButton>
      ) : (
        <span className={bodyClasses} aria-label={truncated ? label : undefined}>
          {content}
        </span>
      )}
      {removable && (
        <HeadlessButton
          onClick={onRemove}
          aria-label={removeLabel ?? `Remove ${label}`}
          className={clsx('mx-control-gap-xs inline-flex items-center justify-center rounded-full p-0.5', interactiveClasses)}
        >
          <IconX aria-hidden="true" className="size-icon-size-sm" />
        </HeadlessButton>
      )}
    </span>
  )

  return truncated ? <Tooltip content={label}>{chip}</Tooltip> : chip
}
