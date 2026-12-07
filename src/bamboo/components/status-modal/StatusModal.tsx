'use client'

import type { MouseEventHandler } from 'react'
import { Description, Dialog, DialogBackdrop, DialogPanel, DialogTitle } from '@headlessui/react'
import clsx from 'clsx'
import { IconX } from '../../icons'
import { BadgeStatus } from '../badge-status/BadgeStatus'
import { Button } from '../button/Button'
import { IconButton } from '../icon-button/IconButton'

export type StatusModalState = 'error' | 'warning' | 'info' | 'success'

export type StatusModalAction = {
  /** A verb that names the action, e.g. "Gebäude entfernen", not "OK". */
  label: string
  onClick?: MouseEventHandler<HTMLElement>
  /** Destructive action, e.g. removing a building → Button Type=Danger. Not in Figma yet. */
  destructive?: boolean
  /** Shows a spinner and blocks the button while the action is running. */
  loading?: boolean
}

export type StatusModalProps = {
  open: boolean
  /** Esc, a click on the overlay, the close button and action_secondary. Never runs the primary action. */
  onClose: () => void
  /** Figma: State. Error = failed or blocked, Warning = consequences or a risk, Info = neutral hint, Success = completed. */
  state?: StatusModalState
  /** States the result or the question; may wrap to several lines. */
  title: string
  /** Max. 3 sentences, no links. */
  description: string
  /** Figma: action_primary. */
  action: StatusModalAction
  /** Figma: action_secondary. Usually "Abbrechen"; omit when there is nothing to cancel. Closes like `onClose`. */
  secondaryLabel?: string
  /** Accessible name of the close button (not shown for Success). */
  closeLabel?: string
  className?: string
}

/**
 * Interrupts the user with a status message in a popup over an overlay until they confirm or decide,
 * e.g. before removing a building or after an import has finished.
 * Non-blocking message on the page → Alert / Box. Short feedback after an action → Toast.
 * Form fields, configuration or settings → Modal.
 */
export function StatusModal({
  open,
  onClose,
  state = 'error',
  title,
  description,
  action,
  secondaryLabel,
  closeLabel = 'Close',
  className,
}: StatusModalProps) {
  const success = state === 'success'

  const actions = (
    <>
      {secondaryLabel && (
        <Button variant="tertiary" size="m" onClick={onClose} className={clsx('w-full md:w-auto', success && 'md:flex-1')}>
          {secondaryLabel}
        </Button>
      )}
      <Button
        variant={action.destructive ? 'danger' : 'primary'}
        size="m"
        loading={action.loading}
        onClick={action.onClick}
        className={clsx('w-full md:w-auto', success && 'md:flex-1')}
      >
        {action.label}
      </Button>
    </>
  )

  return (
    // TODO: z-40 until the z-index layer tokens exist
    <Dialog open={open} onClose={onClose} className="relative z-40">
      <DialogBackdrop className="fixed inset-0 bg-blanket" />
      <div className="fixed inset-0 flex items-center justify-center p-layout-margin">
        <DialogPanel
          className={clsx(
            'flex w-full flex-col overflow-hidden rounded-lg border border-line-default bg-raised md:w-overlay-modal-width-sm',
            success && 'items-center gap-gap-stack p-inset',
            className,
          )}
        >
          {success ? (
            <>
              <BadgeStatus state="success" size="xl" />
              <div className="flex w-full flex-col items-center gap-gap-stack">
                <DialogTitle className="typo-heading-card text-fg-default">{title}</DialogTitle>
                <Description className="typo-body-md text-fg-default">{description}</Description>
              </div>
              <div className="flex w-full flex-col gap-gap-stack md:flex-row md:justify-end">{actions}</div>
            </>
          ) : (
            <>
              <div className="flex gap-gap-stack p-inset">
                <BadgeStatus state={state} size="l" />
                <div className="flex min-w-0 flex-1 flex-col justify-center gap-gap-stack">
                  <DialogTitle className="typo-heading-card text-fg-default">{title}</DialogTitle>
                  <Description className="typo-body-md text-fg-default">{description}</Description>
                </div>
                <IconButton icon={IconX} label={closeLabel} variant="ghost" size="m" onClick={onClose} />
              </div>
              <div className="flex flex-col gap-gap-stack bg-sunken p-inset md:flex-row md:items-center md:justify-end">
                {actions}
              </div>
            </>
          )}
        </DialogPanel>
      </div>
    </Dialog>
  )
}
