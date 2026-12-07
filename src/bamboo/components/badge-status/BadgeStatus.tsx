import clsx from 'clsx'
import { IconAlertCircle, IconAlertTriangle, IconCircleCheck, IconInfoCircle } from '../../icons'
import type { IconComponent } from '../../types/icon'

export type BadgeStatusState = 'error' | 'warning' | 'success' | 'info'
export type BadgeStatusSize = 'xs' | 's' | 'm' | 'l' | 'xl'

export type BadgeStatusProps = {
  /** Figma: State. Same icons per state as Alert / Box and Alert / Text. */
  state?: BadgeStatusState
  /** Figma: Size. XS/S = lists and table rows, M = cards, L/XL = result or completion pages. */
  size?: BadgeStatusSize
  /** Accessible name. Defaults to the state, e.g. "Error". */
  label?: string
  /** Hides the badge from screen readers – only when a visible text right next to it states the same status. */
  decorative?: boolean
  className?: string
}

const stateClasses: Record<BadgeStatusState, { root: string; icon: IconComponent; label: string }> = {
  error: { root: 'bg-danger-subtle text-fg-danger', icon: IconAlertCircle, label: 'Error' },
  warning: { root: 'bg-warning-subtle text-fg-warning', icon: IconAlertTriangle, label: 'Warning' },
  success: { root: 'bg-success-subtle text-fg-success', icon: IconCircleCheck, label: 'Success' },
  info: { root: 'bg-brand-subtle text-fg-brand', icon: IconInfoCircle, label: 'Info' },
}

// Fixed sizes from the spacing scale, matching Avatar
const sizeClasses: Record<BadgeStatusSize, { root: string; icon: string }> = {
  xs: { root: 'size-5', icon: 'size-3' },
  s: { root: 'size-6', icon: 'size-3' },
  m: { root: 'size-8', icon: 'size-4' },
  l: { root: 'size-10', icon: 'size-5' },
  xl: { root: 'size-16', icon: 'size-8' },
}

/**
 * Shows the status of an item as a round icon, e.g. next to a list entry or in a step overview.
 * Status that needs words → Alert / Text. Status of a value, e.g. in a table cell → Chip.
 */
export function BadgeStatus({ state = 'error', size = 'xl', label, decorative = false, className }: BadgeStatusProps) {
  const t = stateClasses[state]
  const s = sizeClasses[size]
  const Icon = t.icon

  return (
    <span
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : (label ?? t.label)}
      aria-hidden={decorative || undefined}
      className={clsx('inline-flex shrink-0 items-center justify-center rounded-full', t.root, s.root, className)}
    >
      <Icon aria-hidden="true" className={s.icon} />
    </span>
  )
}
