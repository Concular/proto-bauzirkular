import clsx from 'clsx'
import { IconAlertCircle, IconAlertTriangle, IconCircleCheck, IconInfoCircle } from '../../icons'
import type { IconComponent } from '../../types/icon'

export type AlertTextType = 'info' | 'warning' | 'error' | 'success'

export type AlertTextProps = {
  /** Figma: Type. Error = failed or blocked, Warning = risk, Success = done, Info = neutral hint. */
  type?: AlertTextType
  /** Max. 1 sentence (about 120 characters), no links. Not a text property in Figma yet. */
  description: string
  className?: string
}

const typeClasses: Record<AlertTextType, { text: string; icon: IconComponent; role: 'alert' | 'status' }> = {
  info: { text: 'text-fg-brand', icon: IconInfoCircle, role: 'status' },
  warning: { text: 'text-fg-warning', icon: IconAlertTriangle, role: 'alert' },
  error: { text: 'text-fg-danger', icon: IconAlertCircle, role: 'alert' },
  success: { text: 'text-fg-success', icon: IconCircleCheck, role: 'status' },
}

/**
 * Shows a short hint inside another component, e.g. in an empty state, a card or a dialog. Display only.
 * Message on its own in the content or with an action → Alert / Box. Single field → helper text of the Input field.
 */
export function AlertText({ type = 'info', description, className }: AlertTextProps) {
  const t = typeClasses[type]
  const Icon = t.icon

  return (
    <div role={t.role} className={clsx('flex w-fit max-w-full items-center gap-control-gap-md', t.text, className)}>
      <Icon aria-hidden="true" className="size-icon-size-md shrink-0" />
      <p className="min-w-0 typo-body-sm-strong">{description}</p>
    </div>
  )
}
