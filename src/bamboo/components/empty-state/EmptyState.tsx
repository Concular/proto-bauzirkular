import type { MouseEventHandler } from 'react'
import clsx from 'clsx'
import type { IconComponent } from '../../types/icon'
import { AlertText } from '../alert-text/AlertText'
import { Button } from '../button/Button'

export type EmptyStateType = 'info' | 'error'

export type EmptyStateAction = {
  label: string
  onClick?: MouseEventHandler<HTMLElement>
  href?: string
}

export type EmptyStateProps = {
  /** Any icon from `src/icons`, preferably an `…Off` icon. Figma: Status (recommendations, not a fixed list). */
  icon: IconComponent
  /** Rendered as Alert / Text. Max. 1 sentence. */
  description: string
  /** Info = nothing created yet or no results, Error = a technical error prevents showing the content. */
  type?: EmptyStateType
  /** The next sensible step, e.g. "Datei hochladen". Optional – not optional in Figma yet. */
  primaryAction?: EmptyStateAction
  /** An alternative to the primary step, e.g. "Filter zurücksetzen". Optional – not optional in Figma yet. */
  secondaryAction?: EmptyStateAction
  className?: string
}

/**
 * Shows that an area has no content or no results yet and what the user can do next.
 * Replaces the empty table, list or chart and centers itself in that area. Message about content that is shown → Alert / Box.
 */
export function EmptyState({ icon: Icon, description, type = 'info', primaryAction, secondaryAction, className }: EmptyStateProps) {
  return (
    <div className={clsx('flex size-full flex-col items-center justify-center gap-gap-stack text-center', className)}>
      {/* stroke 1.5 at 96 px matches the 6 px stroke in Figma */}
      <Icon aria-hidden="true" strokeWidth={1.5} className="size-24 shrink-0 text-fg-subtlest" />
      <AlertText type={type} description={description} />
      {(primaryAction || secondaryAction) && (
        <div className="flex flex-wrap justify-center gap-gap-stack">
          {secondaryAction && (
            <Button variant="secondary" onClick={secondaryAction.onClick} href={secondaryAction.href}>
              {secondaryAction.label}
            </Button>
          )}
          {primaryAction && (
            <Button variant="primary" onClick={primaryAction.onClick} href={primaryAction.href}>
              {primaryAction.label}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
