'use client'

import type { ComponentPropsWithoutRef } from 'react'
import { Button as HeadlessButton } from '@headlessui/react'
import clsx from 'clsx'
import type { IconComponent } from '../../types/icon'
import { Tooltip } from '../tooltip/Tooltip'

export type IconButtonVariant = 'primary' | 'secondary' | 'tertiary' | 'danger' | 'ghost' | 'ghost-error' | 'inverse'
export type IconButtonSize = 's' | 'm' | 'l'

export type IconButtonProps = Omit<ComponentPropsWithoutRef<'button'>, 'children' | 'aria-label'> & {
  /** Figma: Select icon. Only commonly understood icons (close, edit, delete, more, arrows). */
  icon: IconComponent
  /** Required: accessible name (aria-label), also shown as a tooltip. */
  label: string
  /** Figma: Type. `ghost` outside toolbars, `ghost-error` only on colored surfaces, `inverse` only on dark surfaces or images. */
  variant?: IconButtonVariant
  /** Figma: Size. Default in code is `m`. */
  size?: IconButtonSize
}

const variantClasses: Record<IconButtonVariant, string> = {
  primary: 'bg-brand text-fg-inverse after:bg-overlay-hover',
  secondary: 'bg-brand-subtle text-fg-brand after:bg-overlay-hover',
  tertiary: 'border border-line-strong text-fg-default after:bg-overlay-hover',
  danger: 'bg-danger text-fg-inverse after:bg-overlay-hover',
  ghost: 'text-fg-default after:bg-overlay-hover',
  'ghost-error': 'text-fg-danger after:bg-overlay-hover',
  inverse: 'text-fg-inverse after:bg-overlay-hover-on-bold',
}

const disabledClasses: Record<IconButtonVariant, string> = {
  primary: 'bg-neutral text-fg-disabled',
  secondary: 'bg-neutral text-fg-disabled',
  tertiary: 'border border-line-default text-fg-disabled',
  danger: 'bg-neutral text-fg-disabled',
  ghost: 'text-fg-disabled',
  'ghost-error': 'text-fg-disabled',
  inverse: 'text-fg-disabled',
}

const sizeClasses: Record<IconButtonSize, { root: string; icon: string }> = {
  s: { root: 'size-control-height-sm', icon: 'size-icon-size-sm' },
  m: { root: 'size-control-height-md', icon: 'size-icon-size-md' },
  l: { root: 'size-control-height-lg', icon: 'size-icon-size-lg' },
}

/**
 * Button without a visible label. Only for icons that are understandable without text –
 * otherwise use `Button` with a label. No loading state.
 */
export function IconButton({
  icon: Icon,
  label,
  variant = 'primary',
  size = 'm',
  disabled,
  className,
  ...props
}: IconButtonProps) {
  const s = sizeClasses[size]

  return (
    <Tooltip content={label}>
      <HeadlessButton
        {...props}
        disabled={disabled}
        aria-label={label}
        className={clsx(
          'relative inline-flex shrink-0 cursor-pointer items-center justify-center rounded-lg',
          'outline-none data-focus:outline-solid data-focus:outline-2 data-focus:outline-offset-2 data-focus:outline-line-brand',
          'after:pointer-events-none after:absolute after:inset-0 after:rounded-lg after:opacity-0 data-hover:after:opacity-100',
          s.root,
          disabled ? clsx(disabledClasses[variant], 'cursor-not-allowed after:hidden') : variantClasses[variant],
          className,
        )}
      >
        <Icon aria-hidden="true" className={s.icon} />
      </HeadlessButton>
    </Tooltip>
  )
}
