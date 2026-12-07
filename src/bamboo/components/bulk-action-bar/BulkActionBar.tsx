'use client'

import { useState } from 'react'
import clsx from 'clsx'
import type { IconComponent } from '../../types/icon'
import { IconChevronUp, IconX } from '../../icons'
import { Button } from '../button/Button'
import { IconButton } from '../icon-button/IconButton'
import { Menu, type MenuGroup } from '../menu/Menu'
import { StatusModal } from '../status-modal/StatusModal'

export type BulkActionBarConfirm = { title: string; description: string; confirmLabel: string; cancelLabel?: string }

export type BulkActionBarInstantAction = {
  id: string
  /** Accessible name and Tooltip, e.g. "Duplizieren". */
  label: string
  icon: IconComponent
  onSelect: () => void
} & (
  | { destructive?: false; confirm?: never }
  | {
      /** Removes data, e.g. delete: danger color, always placed last, confirmed with a Status modal; the selection is cleared afterwards. */
      destructive: true
      /** Texts of the Status modal, e.g. title "12 Bauteile löschen?". */
      confirm: BulkActionBarConfirm
    }
)

export type BulkActionBarTexts = {
  /** Text of the main button. `all` = the header checkbox selected every object. */
  action: (amount: string, instance: string, all: boolean) => string
  clear: string
}

export type BulkActionBarProps = {
  /** Number of selected objects. */
  amount: number
  /** Every object is selected (header checkbox), including the ones not loaded yet. */
  all?: boolean
  /** Name of the objects, singular for 1 and plural otherwise, e.g. Bauteil / Bauteile. */
  instance: { singular: string; plural: string }
  /**
   * All actions for the selection, in the Menu of the main button. Without any (omitted, or no
   * items), the main segment is plain text, the count of the selection, and `instantActions`
   * do the work.
   */
  actions?: MenuGroup[]
  /** Figma: Instant actions. Any number of Icon buttons; each screen decides which. */
  instantActions?: BulkActionBarInstantAction[]
  /** "Auswahl aufheben" – clears the selection and hides the bar. */
  onClear: () => void
  texts?: Partial<BulkActionBarTexts>
  className?: string
}

const defaultTexts: BulkActionBarTexts = {
  action: (amount, instance, all) => (all ? `Aktion für alle ${amount} ${instance} ausführen` : `Aktion für ${amount} ${instance} ausführen`),
  clear: 'Auswahl aufheben',
}

const countFormat = new Intl.NumberFormat('de-DE')

/**
 * Runs actions on the rows selected in a Table or Data grid: one Menu with all actions, optional instant actions next to it.
 * Only inside Table and Data grid, which show it while at least one row is selected.
 * Desktop only – on mobile: TODO: Mobile counterpart of Bulk action bar missing from the design system.
 */
export function BulkActionBar({ amount, all = false, instance, actions = [], instantActions = [], onClear, texts: customTexts, className }: BulkActionBarProps) {
  const hasMenu = actions.some((group) => group.items.length > 0)
  const texts = { ...defaultTexts, ...customTexts }
  const label = texts.action(countFormat.format(amount), amount === 1 ? instance.singular : instance.plural, all)
  const [confirming, setConfirming] = useState<BulkActionBarInstantAction | null>(null)
  // A destructive action always comes last, right before "Auswahl aufheben"
  const ordered = [...instantActions.filter((a) => !a.destructive), ...instantActions.filter((a) => a.destructive)]
  const instantButtons = ordered.map((action) => ({
    key: action.id,
    label: action.label,
    icon: action.icon,
    variant: action.destructive ? ('danger' as const) : ('primary' as const),
    onClick: () => (action.destructive ? setConfirming(action) : action.onSelect()),
  }))

  function runConfirmed() {
    if (!confirming) return
    confirming.onSelect()
    setConfirming(null)
    onClear()
  }

  return (
    // Three segments with a gap: main button, instant actions, "Auswahl aufheben". Only the outer corners of the bar are
    // rounded, so it reads as one element; each segment casts its own shadow, so the gaps stay clear
    <div role="toolbar" aria-label={label} className={clsx('inline-flex gap-gap-tight', className)}>
      {hasMenu ? (
        <Menu
          label={label}
          side="top"
          groups={actions}
          trigger={
            <Button variant="primary" size="m" iconRight={IconChevronUp} className="rounded-r-none! shadow after:rounded-r-none!">
              {label}
            </Button>
          }
        />
      ) : (
        // Without a Menu the label only says how many are selected, so it is not a button: the main
        // button's look (same height, padding and type) without the chevron
        <span className="inline-flex h-control-height-md items-center rounded-lg rounded-r-none bg-brand px-control-padding-x-md typo-control-button-md whitespace-nowrap text-fg-inverse shadow">
          {label}
        </span>
      )}
      {instantButtons.length > 0 && (
        <div className="flex shadow">
          {instantButtons.map((button) => (
            <IconButton
              key={button.key}
              icon={button.icon}
              label={button.label}
              variant={button.variant}
              size="m"
              onClick={button.onClick}
              className="rounded-none! after:rounded-none! data-focus:z-10"
            />
          ))}
        </div>
      )}
      <IconButton
        icon={IconX}
        label={texts.clear}
        variant="primary"
        size="m"
        onClick={onClear}
        className="rounded-l-none! shadow after:rounded-l-none!"
      />
      {confirming?.confirm && (
        <StatusModal
          open
          state="warning"
          onClose={() => setConfirming(null)}
          title={confirming.confirm.title}
          description={confirming.confirm.description}
          secondaryLabel={confirming.confirm.cancelLabel ?? 'Abbrechen'}
          closeLabel={confirming.confirm.cancelLabel ?? 'Abbrechen'}
          action={{ label: confirming.confirm.confirmLabel, destructive: true, onClick: runConfirmed }}
        />
      )}
    </div>
  )
}
