'use client'

import { useState, type MouseEventHandler, type ReactNode } from 'react'
import { Description, Dialog, DialogBackdrop, DialogPanel, DialogTitle } from '@headlessui/react'
import clsx from 'clsx'
import { IconX } from '../../icons'
import { Button } from '../button/Button'
import { IconButton } from '../icon-button/IconButton'
import { StatusModal } from '../status-modal/StatusModal'

export type ModalSize = 'md' | 'lg' | 'xl'

export type ModalAction = {
  /** A verb plus the object, e.g. "Gebäude speichern" – never the verb alone. In multi-step tasks "Weiter" until the last step. */
  label: string
  onClick?: MouseEventHandler<HTMLElement>
  /** Disabled until all required fields of the current step are valid. */
  disabled?: boolean
  /** Shows a spinner while saving. Close the modal only after the action has succeeded. */
  loading?: boolean
  /** Destructive action, e.g. deleting a building → Button Type=Danger. Not in Figma yet. */
  destructive?: boolean
}

export type ModalSecondaryAction = {
  /** "Abbrechen", or "Zurück" from step 2 of a multi-step task. */
  label: string
  /** Without it the button cancels like the close button. */
  onClick?: () => void
}

export type ModalDiscardTexts = {
  title: string
  description: string
  confirmLabel: string
  cancelLabel: string
}

export type ModalProps = {
  open: boolean
  /** Close button, Esc, a click on the overlay and the cancel button. Asks first when `dirty`. */
  onClose: () => void
  /** Figma: Title. */
  title: string
  /** Figma: Show description + Description. Only when the title alone does not say what the task refers to; max. 1 sentence. */
  description?: string
  /** Figma: leading. Only the Avatar of the entity being edited, Size=L. */
  leading?: ReactNode
  /** Figma: trailing. Max. 1 element: a status Chip or a short meta text; no actions. */
  trailing?: ReactNode
  /** Figma: content. A form, a configuration or settings; in multi-step tasks a Stepper comes first. Scrolls when it is taller than the viewport. */
  children: ReactNode
  /** Width by content: md = single-column form, lg = two columns or a table, xl = wide table or preview. Figma has only lg yet. */
  size?: ModalSize
  /** Figma: action_primary. */
  action: ModalAction
  /** Figma: action_secondary. Defaults to a cancel button. */
  secondaryAction?: ModalSecondaryAction
  /** The form has unsaved changes – closing first asks with a Status modal whether to discard them. */
  dirty?: boolean
  /** Texts of the discard question. */
  discardTexts?: ModalDiscardTexts
  /** Accessible name of the close button. */
  closeLabel?: string
  className?: string
}

const sizeClasses: Record<ModalSize, string> = {
  md: 'max-w-overlay-modal-width-md',
  lg: 'max-w-overlay-modal-width-lg',
  xl: 'max-w-overlay-modal-width-xl',
}

const defaultDiscardTexts: ModalDiscardTexts = {
  title: 'Discard changes?',
  description: 'Your changes have not been saved and will be lost.',
  confirmLabel: 'Discard changes',
  cancelLabel: 'Keep editing',
}

/**
 * Lets the user complete a task with its own content – a form, a configuration or settings, also in several steps –
 * in a popup over the page and finish or cancel it without leaving the page.
 * Only confirming or deciding → Status modal. Context actions or a selection from a list → Menu.
 */
export function Modal({
  open,
  onClose,
  title,
  description,
  leading,
  trailing,
  children,
  size = 'md',
  action,
  secondaryAction = { label: 'Cancel' },
  dirty = false,
  discardTexts = defaultDiscardTexts,
  closeLabel = 'Close',
  className,
}: ModalProps) {
  const [confirmDiscard, setConfirmDiscard] = useState(false)

  const requestClose = () => {
    if (dirty) setConfirmDiscard(true)
    else onClose()
  }

  return (
    <>
      {/* TODO: z-40 until the z-index layer tokens exist */}
      <Dialog open={open} onClose={requestClose} className="relative z-40">
        <DialogBackdrop className="fixed inset-0 bg-blanket" />
        <div className="fixed inset-0 flex items-center justify-center p-layout-margin">
          <DialogPanel
            className={clsx(
              'flex max-h-full w-full flex-col overflow-hidden rounded-lg border border-line-default bg-raised',
              sizeClasses[size],
              className,
            )}
          >
            {/* Fixed header-height/lg, no vertical padding (HD-H-01) */}
            <div className="flex h-header-height-lg shrink-0 items-center gap-gap-group border-b border-line-default px-inset">
              {leading && <div className="flex shrink-0 items-center">{leading}</div>}
              <div className="flex min-w-0 flex-1 flex-col gap-gap-tight">
                <DialogTitle className="typo-heading-card text-fg-default">{title}</DialogTitle>
                {description && <Description className="typo-body-sm text-fg-subtle">{description}</Description>}
              </div>
              {trailing && <div className="flex shrink-0 items-center gap-2">{trailing}</div>}
              <IconButton icon={IconX} label={closeLabel} variant="ghost" size="m" onClick={requestClose} />
            </div>

            <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-inset">{children}</div>

            <div className="flex shrink-0 flex-col gap-4 bg-sunken p-inset md:flex-row md:items-center md:justify-end">
              <Button variant="tertiary" size="m" onClick={secondaryAction.onClick ?? requestClose} className="w-full md:w-auto">
                {secondaryAction.label}
              </Button>
              <Button
                variant={action.destructive ? 'danger' : 'primary'}
                size="m"
                disabled={action.disabled}
                loading={action.loading}
                onClick={action.onClick}
                className="w-full md:w-auto"
              >
                {action.label}
              </Button>
            </div>
          </DialogPanel>
        </div>
      </Dialog>

      <StatusModal
        open={confirmDiscard}
        onClose={() => setConfirmDiscard(false)}
        state="warning"
        title={discardTexts.title}
        description={discardTexts.description}
        secondaryLabel={discardTexts.cancelLabel}
        action={{
          label: discardTexts.confirmLabel,
          destructive: true,
          onClick: () => {
            setConfirmDiscard(false)
            onClose()
          },
        }}
      />
    </>
  )
}
