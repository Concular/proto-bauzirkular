'use client'

import { useRef, useState, type ComponentPropsWithoutRef, type ReactNode } from 'react'
import { Button as HeadlessButton } from '@headlessui/react'
import clsx from 'clsx'
import type { IconComponent } from '../../types/icon'
import { Spinner } from '../spinner/Spinner'
import { Tooltip } from '../tooltip/Tooltip'

export type ButtonVariant =
  | 'primary'
  | 'secondary'
  | 'tertiary'
  | 'danger'
  | 'ghost'
  | 'ghost-success'
  | 'ghost-warning'
  | 'ghost-error'
  | 'ghost-suggestion'

export type ButtonSize = 's' | 'm' | 'l'

type BaseProps = {
  /** Figma: Type. See the usage guidelines for meaning. `ghost-suggestion` starts an AI function. */
  variant?: ButtonVariant
  /** Figma: Size. Default in code is `m`. */
  size?: ButtonSize
  /** Figma: Show icon left + Select icon left */
  iconLeft?: IconComponent
  /** Figma: Show icon right + Select icon right */
  iconRight?: IconComponent
  /** Not in Figma yet. A spinner replaces the left icon, the label stays visible and the button is blocked while the action runs. */
  loading?: boolean
  /** Label. Stays on one line; a string label is cut off with … and shown in full in a Tooltip. */
  children: ReactNode
  className?: string
}

export type ButtonProps = BaseProps &
  Omit<ComponentPropsWithoutRef<'button'>, keyof BaseProps> & {
    /** Renders the button as a link to another page. */
    href?: string
  }

const variantClasses: Record<ButtonVariant, string> = {
  primary: 'bg-brand text-fg-inverse after:bg-overlay-hover-on-bold',
  secondary: 'bg-brand-subtle text-fg-brand after:bg-overlay-hover',
  tertiary: 'border border-line-strong text-fg-default after:bg-overlay-hover',
  danger: 'bg-danger text-fg-inverse after:bg-overlay-hover-on-bold',
  ghost: 'text-fg-brand after:bg-overlay-hover',
  'ghost-success': 'text-fg-success after:bg-overlay-hover',
  'ghost-warning': 'text-fg-warning after:bg-overlay-hover',
  'ghost-error': 'text-fg-danger after:bg-overlay-hover',
  'ghost-suggestion': 'text-fg-suggestion after:bg-overlay-hover',
}

const disabledClasses: Record<ButtonVariant, string> = {
  primary: 'bg-neutral text-fg-disabled',
  secondary: 'bg-neutral text-fg-disabled',
  tertiary: 'border border-line-default text-fg-disabled',
  danger: 'bg-neutral text-fg-disabled',
  ghost: 'text-fg-disabled',
  'ghost-success': 'text-fg-disabled',
  'ghost-warning': 'text-fg-disabled',
  'ghost-error': 'text-fg-disabled',
  'ghost-suggestion': 'text-fg-disabled',
}

const sizeClasses: Record<ButtonSize, { root: string; gap: string; icon: string }> = {
  s: { root: 'h-control-height-sm px-control-padding-x-sm typo-control-button-sm', gap: 'gap-control-gap-sm', icon: 'size-icon-size-sm' },
  m: { root: 'h-control-height-md px-control-padding-x-md typo-control-button-md', gap: 'gap-control-gap-md', icon: 'size-icon-size-md' },
  l: { root: 'h-control-height-lg px-control-padding-x-lg typo-control-button-lg', gap: 'gap-control-gap-md', icon: 'size-icon-size-lg' },
}

/**
 * Triggers an action or links to another page (`href`).
 * For buttons without a label → `IconButton`. For the main navigation → Navigation (Sidebar).
 */
export function Button({
  variant = 'primary',
  size = 'm',
  iconLeft: IconLeft,
  iconRight: IconRight,
  loading = false,
  href,
  disabled = false,
  children,
  className,
  ...props
}: ButtonProps) {
  const s = sizeClasses[size]
  const labelRef = useRef<HTMLSpanElement>(null)
  const [truncated, setTruncated] = useState(false)
  const linkProps: Record<string, string> = href ? { href } : {}

  return (
    <HeadlessButton
      as={href ? 'a' : 'button'}
      {...props}
      {...linkProps}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={clsx(
        'relative inline-flex max-w-full min-w-0 shrink-0 cursor-pointer items-center justify-center rounded-lg whitespace-nowrap select-none',
        'outline-none data-focus:outline-solid data-focus:outline-2 data-focus:outline-offset-2 data-focus:outline-line-brand',
        'after:pointer-events-none after:absolute after:inset-0 after:rounded-lg after:opacity-0',
        s.root,
        disabled ? clsx(disabledClasses[variant], 'cursor-not-allowed after:hidden') : variantClasses[variant],
        loading ? 'cursor-wait after:hidden' : 'data-hover:after:opacity-100',
        className,
      )}
    >
      <span className={clsx('inline-flex min-w-0 items-center', s.gap)}>
        {loading ? (
          <Spinner className={clsx('shrink-0', s.icon)} />
        ) : (
          IconLeft && <IconLeft aria-hidden="true" className={clsx('shrink-0', s.icon)} />
        )}
        {typeof children === 'string' ? (
          <Tooltip content={children} disabled={!truncated} className="min-w-0 max-w-full">
            <span
              ref={labelRef}
              onMouseEnter={() => setTruncated(!!labelRef.current && labelRef.current.scrollWidth > labelRef.current.clientWidth)}
              className="block truncate"
            >
              {children}
            </span>
          </Tooltip>
        ) : (
          <span className="min-w-0 truncate">{children}</span>
        )}
        {IconRight && <IconRight aria-hidden="true" className={clsx('shrink-0', s.icon)} />}
      </span>
    </HeadlessButton>
  )
}
