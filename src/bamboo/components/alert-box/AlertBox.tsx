import type { MouseEventHandler } from 'react'
import clsx from 'clsx'
import { IconAlertCircle, IconAlertTriangle, IconCircleCheck, IconInfoCircle } from '../../icons'
import type { IconComponent } from '../../types/icon'
import { Button, type ButtonVariant } from '../button/Button'

export type AlertBoxType = 'warning' | 'error' | 'success' | 'info'

export type AlertBoxAction = {
  label: string
  onClick?: MouseEventHandler<HTMLElement>
  /** Navigates to the affected place instead of running an action. */
  href?: string
}

export type AlertBoxProps = {
  /** Figma: Type. Error = failed or blocked, Warning = risk, Success = done, Info = neutral hint. */
  type?: AlertBoxType
  /** Figma: Show headline. Only when the description is longer than one short sentence. */
  headline?: string
  /** Max. 3 sentences, no links – navigation goes through `action`. */
  description: string
  /** Figma: Show button left. Shows "Dismiss"; the screen removes the alert and keeps it closed for the session. */
  onDismiss?: MouseEventHandler<HTMLElement>
  /** Label of the dismiss button. */
  dismissLabel?: string
  /** Figma: Show button right. Exactly one action related to the message. */
  action?: AlertBoxAction
  className?: string
}

const typeClasses: Record<AlertBoxType, { root: string; accent: string; button: ButtonVariant; icon: IconComponent; role: 'alert' | 'status' }> = {
  warning: { root: 'bg-warning-subtle', accent: 'text-fg-warning', button: 'ghost-warning', icon: IconAlertTriangle, role: 'alert' },
  error: { root: 'bg-danger-subtle', accent: 'text-fg-danger', button: 'ghost-error', icon: IconAlertCircle, role: 'alert' },
  success: { root: 'bg-success-subtle', accent: 'text-fg-success', button: 'ghost-success', icon: IconCircleCheck, role: 'status' },
  info: { root: 'bg-brand-subtle', accent: 'text-fg-brand', button: 'ghost', icon: IconInfoCircle, role: 'status' },
}

/**
 * Shows an important message about a page or section directly in the content, e.g. a warning before saving.
 * Short feedback after an action → Toast. Hint inside another component → Alert / Text. Single field → helper text of the Input field.
 */
export function AlertBox({ type = 'warning', headline, description, onDismiss, dismissLabel = 'Dismiss', action, className }: AlertBoxProps) {
  const t = typeClasses[type]
  const Icon = t.icon

  return (
    <div role={t.role} className={clsx('flex w-full gap-inset rounded-md p-inset', t.root, className)}>
      <Icon aria-hidden="true" className={clsx('size-icon-size-md shrink-0', t.accent)} />
      <div className="flex min-w-0 flex-1 flex-col gap-control-gap-md">
        {headline && <p className={clsx('typo-body-md-strong', t.accent)}>{headline}</p>}
        <p className="typo-body-md text-fg-default">{description}</p>
        {(onDismiss || action) && (
          <div className="flex flex-wrap justify-end gap-control-padding-x-lg">
            {onDismiss && (
              <Button variant={t.button} size="s" onClick={onDismiss}>
                {dismissLabel}
              </Button>
            )}
            {action && (
              <Button variant={t.button} size="s" onClick={action.onClick} href={action.href}>
                {action.label}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
