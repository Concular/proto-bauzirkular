'use client'

import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { Button as HeadlessButton, Description, Dialog, DialogBackdrop, DialogPanel, DialogTitle } from '@headlessui/react'
import clsx from 'clsx'
import { IconCheck, IconChevronLeft, IconChevronRight, IconPencil, IconX } from '../../icons'
import type { IconComponent } from '../../types/icon'
import { Checkbox } from '../checkbox/Checkbox'
import { IconButton } from '../icon-button/IconButton'
import { InputField } from '../input-field/InputField'
import type { ModalDiscardTexts } from '../modal/Modal'
import { StatusModal } from '../status-modal/StatusModal'

export type BottomSheetEdit = {
  /** Label of the input field on the edit level. */
  label: string
  /** Current value; shown as the item's meta text until it is changed. */
  value: string
}

export type BottomSheetItem = {
  /** Unique within the sheet; key for edits and the selection. */
  id: string
  /** Figma: Label. May wrap. */
  label: string
  /** Figma: Show leading + Leading icon. */
  icon?: IconComponent
  /** Figma: Show description + Description. */
  description?: string
  /** Figma: Show meta text + Meta text. The current value of a setting or a status, e.g. "Synchronisiert". */
  meta?: string
  /** Figma: Selected. Marks the current value on a sub-level, e.g. the chosen audit. With `selection`, the selection decides instead. */
  selected?: boolean
  /** Figma: State=Disabled. */
  disabled?: boolean
  /** Action of the item. The sheet stays open – the screen decides per case what follows, e.g. opening another view. */
  onSelect?: () => void
  /** Sub-level. The item shows chevron-right and replaces the sheet content; the header button becomes back. */
  children?: BottomSheetGroup[]
  /** Editable value. The item shows a pencil and opens a sub-level with an input field; applied with the confirm button. */
  edit?: BottomSheetEdit
}

export type BottomSheetGroup = {
  /** Figma: Bottom sheet / Section / Title. Shown only when a level has 2 or more groups. */
  title?: string
  items: BottomSheetItem[]
}

export type BottomSheetSelectionMode = 'single' | 'multiple'

export type BottomSheetSelection = {
  /** Figma: Selection. `single` sets the value on tap and closes; `multiple` applies with the confirm button. */
  mode: BottomSheetSelectionMode
  /** Selected item ids. */
  value: string[]
  onChange: (value: string[]) => void
}

export type BottomSheetProps = {
  open: boolean
  /** Close button, swipe down and a tap on the overlay. Asks first when `confirmDiscard` is set and there are unconfirmed adjustments. */
  onClose: () => void
  /** Figma: Bottom sheet / Header – Title. The same on every level. */
  title: string
  /** Figma: Bottom sheet / Header – Subtitle. On a sub-level it is replaced by the labels of the opened levels ("Audit › Gebäude zuordnen"). */
  subtitle?: string
  /** Figma: content. Items of the top level, grouped by topic. */
  groups: BottomSheetGroup[]
  /** Use the sheet as a dropdown on mobile: the items become options (Figma: Selection, Selected). */
  selection?: BottomSheetSelection
  /**
   * Confirm button: receives the changed values of all `edit` items (by id), then the sheet closes.
   * The button shows when the sheet has something to confirm: `onConfirm`, a `selection` or `edit` items.
   * An action sheet opened from an icon button (e.g. dots-vertical in Header / Mobile) leaves it out – and the subtitle too.
   * Not in Figma yet (Bottom sheet / Header always shows it).
   */
  onConfirm?: (edits: Record<string, string>) => void
  /** For critical settings: closing without confirming asks with a Status modal whether to discard the adjustments. */
  confirmDiscard?: boolean
  /** Opens the sheet directly on a sub-level: the ids of the items from the top level down, e.g. `['sort']`. Read when the sheet opens. */
  initialPath?: string[]
  /** Texts of the discard question. */
  discardTexts?: ModalDiscardTexts
  /** Accessible name of the close button. */
  closeLabel?: string
  /** Accessible name of the back button on a sub-level. */
  backLabel?: string
  /** Accessible name of the confirm button. */
  confirmLabel?: string
  className?: string
}

// Drag distance after which a swipe down closes the sheet
const SWIPE_CLOSE_DISTANCE = 80

const defaultDiscardTexts: ModalDiscardTexts = {
  title: 'Discard changes?',
  description: 'Your changes have not been confirmed and will be lost.',
  confirmLabel: 'Discard changes',
  cancelLabel: 'Keep editing',
}

const iconClasses = 'size-icon-size-sm shrink-0'

type ItemRowProps = {
  item: BottomSheetItem
  selectionMode?: BottomSheetSelectionMode
  selected: boolean
  meta?: string
  onActivate: (item: BottomSheetItem) => void
}

function BottomSheetItemRow({ item, selectionMode, selected, meta, onActivate }: ItemRowProps) {
  const Icon = item.icon
  const isOption = !!selectionMode && !item.children && !item.edit
  const isMultipleOption = isOption && selectionMode === 'multiple'
  // Selected=True: an option in a dropdown (single or multiple), or the current value on a sub-level
  const isSelected = isOption ? selected : !!item.selected
  const TrailingIcon = item.children ? IconChevronRight : item.edit ? IconPencil : undefined
  const fgColor = item.disabled ? 'text-fg-disabled' : isSelected ? 'text-fg-brand' : 'text-fg-default'

  return (
    <HeadlessButton
      role={isOption ? 'option' : undefined}
      aria-selected={isOption ? selected : undefined}
      aria-current={!isOption && item.selected ? 'true' : undefined}
      disabled={item.disabled}
      onClick={() => onActivate(item)}
      className={clsx(
        'flex min-h-control-height-md w-full cursor-pointer items-center gap-control-gap-md border-b border-line-default',
        'px-control-padding-x-md py-row-padding-y text-left',
        'outline-none data-hover:bg-overlay-hover data-focus:bg-overlay-hover data-disabled:cursor-not-allowed',
        isSelected ? 'bg-overlay-selected data-disabled:bg-overlay-selected' : 'data-disabled:bg-transparent',
      )}
    >
      {isMultipleOption && (
        <Checkbox checked={selected} disabled={item.disabled} tabIndex={-1} aria-hidden className="pointer-events-none" />
      )}
      {Icon && <Icon aria-hidden="true" className={clsx(iconClasses, fgColor)} />}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={clsx('typo-control-button-md', fgColor)}>{item.label}</span>
        {item.description && (
          <span className={clsx('typo-body-sm', item.disabled ? 'text-fg-disabled' : 'text-fg-subtle')}>{item.description}</span>
        )}
      </span>
      {/* One line, truncated; capped at half the row so the label keeps priority */}
      {meta && (
        <span title={meta} className={clsx('min-w-0 max-w-1/2 truncate typo-body-sm', item.disabled ? 'text-fg-disabled' : 'text-fg-subtle')}>
          {meta}
        </span>
      )}
      {isSelected && !isMultipleOption && <IconCheck aria-hidden="true" className={clsx(iconClasses, fgColor)} />}
      {TrailingIcon && <TrailingIcon aria-hidden="true" className={clsx(iconClasses, fgColor)} />}
    </HeadlessButton>
  )
}

function BottomSheetSectionTitle({ title }: { title: string }) {
  return (
    <div
      role="presentation"
      className="border-b border-line-default bg-sunken px-control-padding-x-md py-row-padding-y typo-meta-overline text-fg-subtlest"
    >
      {title}
    </div>
  )
}

type ContentProps = Omit<BottomSheetProps, 'open' | 'className'> & {
  registerRequestClose: (requestClose: () => void) => void
  /** Swipe offset of the whole panel (background included), owned by BottomSheet. */
  dragY: number
  onDrag: (y: number, dragging: boolean) => void
}

function BottomSheetContent({
  onClose,
  title,
  subtitle,
  groups,
  selection,
  onConfirm,
  confirmDiscard = false,
  discardTexts = defaultDiscardTexts,
  closeLabel = 'Close',
  backLabel = 'Back',
  confirmLabel = 'Confirm',
  registerRequestClose,
  dragY,
  onDrag,
  initialPath,
}: ContentProps) {
  // The path is kept as item ids and resolved against the current groups, so a sub-level shows fresh data
  // (e.g. a selection the screen just changed) instead of the item objects from when it was opened
  const [pathIds, setPathIds] = useState<string[]>(initialPath ?? [])
  const path = resolvePath(groups, pathIds)
  const [edits, setEdits] = useState<Record<string, string>>({})
  const [draftSelection, setDraftSelection] = useState<string[]>(selection?.value ?? [])
  const [askDiscard, setAskDiscard] = useState(false)
  const dragStart = useRef<number | null>(null)
  // Keep the height while moving between levels: the sheet may grow, but never shrinks, so the view does not jump
  const rootRef = useRef<HTMLDivElement>(null)
  const [minHeight, setMinHeight] = useState<number>()
  const go = (next: BottomSheetItem[]) => {
    setMinHeight((h) => Math.max(h ?? 0, rootRef.current?.offsetHeight ?? 0))
    setPathIds(next.map((item) => item.id))
  }

  const current = path.at(-1)
  const level = current?.children ?? (current ? [] : groups)
  const showTitles = level.length >= 2

  const changedEdits = Object.fromEntries(Object.entries(edits).filter(([id, value]) => value !== findEdit(groups, id)?.value))
  const selectionChanged =
    selection?.mode === 'multiple' &&
    (draftSelection.length !== selection.value.length || draftSelection.some((id) => !selection.value.includes(id)))
  const dirty = Object.keys(changedEdits).length > 0 || selectionChanged
  // Settings, editable values and dropdowns get the confirm button; a pure action sheet does not
  const hasConfirm = !!onConfirm || !!selection || hasEditItems(groups)

  const requestClose = () => {
    if (confirmDiscard && dirty) setAskDiscard(true)
    else onClose()
  }
  useEffect(() => registerRequestClose(requestClose))

  const confirm = () => {
    onConfirm?.(changedEdits)
    if (selection?.mode === 'multiple') selection.onChange(draftSelection)
    onClose()
  }

  const activate = (item: BottomSheetItem) => {
    if (item.children || item.edit) {
      go([...path, item])
    } else if (selection?.mode === 'single') {
      selection.onChange([item.id])
      onClose()
    } else if (selection?.mode === 'multiple') {
      setDraftSelection(draftSelection.includes(item.id) ? draftSelection.filter((id) => id !== item.id) : [...draftSelection, item.id])
    } else {
      item.onSelect?.()
    }
  }

  // Swipe down on the header closes the sheet
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return
    dragStart.current = e.clientY
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (dragStart.current !== null) onDrag(Math.max(0, e.clientY - dragStart.current), true)
  }
  const onPointerUp = () => {
    if (dragStart.current === null) return
    dragStart.current = null
    if (dragY > SWIPE_CLOSE_DISTANCE && !(confirmDiscard && dirty)) {
      // Closes from where the finger let go: the offset stays and the exit transition slides the panel out from there
      onDrag(dragY, false)
      onClose()
      return
    }
    if (dragY > SWIPE_CLOSE_DISTANCE) requestClose()
    // Not far enough (or the discard question opens): the panel slides back
    onDrag(0, false)
  }

  const renderItem = (item: BottomSheetItem) => (
    <BottomSheetItemRow
      key={item.id}
      item={item}
      selectionMode={selection?.mode}
      selected={selection?.mode === 'single' ? selection.value.includes(item.id) : draftSelection.includes(item.id)}
      meta={item.edit ? (edits[item.id] ?? item.edit.value) : item.meta}
      onActivate={activate}
    />
  )

  return (
    <div
      ref={rootRef}
      className="flex min-h-0 flex-1 flex-col"
      style={{ minHeight }}
    >
      <div
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        className="flex shrink-0 touch-none flex-col items-center select-none"
      >
        {/* Figma: Ziehgriff – decorative hint that the sheet can be swiped down to close; sits above the title row, outside its height */}
        <span aria-hidden="true" className="mt-inset h-1.25 w-10 shrink-0 rounded-full bg-line-default" />
        {/* Title row: fixed header-height/lg with the border inside it, content centered (HD-H-01, HD-B-01).
            When header_search is added, it becomes the last row and takes over the border. */}
        <div className="flex h-header-height-lg w-full items-center gap-gap-group border-b border-line-default px-control-padding-x-md">
          {current ? (
            <IconButton icon={IconChevronLeft} label={backLabel} variant="tertiary" size="m" onClick={() => go(path.slice(0, -1))} />
          ) : (
            <IconButton icon={IconX} label={closeLabel} variant="tertiary" size="m" onClick={requestClose} />
          )}
          <div className="flex min-w-0 flex-1 flex-col">
            <DialogTitle className="typo-heading-card text-fg-default">{title}</DialogTitle>
            {/* Top level: the subtitle; on a sub-level: the labels of the opened levels */}
            {(current || subtitle) && (
              <Description className="truncate typo-body-sm text-fg-subtle">
                {current ? path.map((p) => p.label).join(' › ') : subtitle}
              </Description>
            )}
          </div>
          {hasConfirm && <IconButton icon={IconCheck} label={confirmLabel} variant="primary" size="m" onClick={confirm} />}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {current?.edit ? (
          <div className="p-inset">
            <InputField
              label={current.edit.label}
              value={edits[current.id] ?? current.edit.value}
              onChange={(e) => setEdits({ ...edits, [current.id]: e.target.value })}
              autoFocus
            />
          </div>
        ) : (
          <div
            role={selection ? 'listbox' : undefined}
            aria-label={selection ? (current?.label ?? title) : undefined}
            aria-multiselectable={selection?.mode === 'multiple' || undefined}
          >
            {level.map((group, index) => (
              <div key={group.title ?? index} role="group" aria-label={showTitles ? group.title : undefined}>
                {showTitles && group.title && <BottomSheetSectionTitle title={group.title} />}
                {group.items.map(renderItem)}
              </div>
            ))}
          </div>
        )}
      </div>

      <StatusModal
        open={askDiscard}
        onClose={() => setAskDiscard(false)}
        state="warning"
        title={discardTexts.title}
        description={discardTexts.description}
        secondaryLabel={discardTexts.cancelLabel}
        action={{
          label: discardTexts.confirmLabel,
          destructive: true,
          onClick: () => {
            setAskDiscard(false)
            onClose()
          },
        }}
      />
    </div>
  )
}

function resolvePath(groups: BottomSheetGroup[], ids: string[]): BottomSheetItem[] {
  const path: BottomSheetItem[] = []
  let level = groups
  for (const id of ids) {
    const item = level.flatMap((group) => group.items).find((i) => i.id === id)
    if (!item) break
    path.push(item)
    level = item.children ?? []
  }
  return path
}

function hasEditItems(groups: BottomSheetGroup[]): boolean {
  return groups.some((group) => group.items.some((item) => !!item.edit || (!!item.children && hasEditItems(item.children))))
}

function findEdit(groups: BottomSheetGroup[], id: string): BottomSheetEdit | undefined {
  for (const group of groups) {
    for (const item of group.items) {
      if (item.id === id) return item.edit
      const nested = item.children && findEdit(item.children, id)
      if (nested) return nested
    }
  }
  return undefined
}

/**
 * Panel that slides up from the bottom of the screen and offers context-related actions, settings and sub-levels
 * in sections – a header with close and confirm, and a list of items. Also replaces a dropdown on mobile (`selection`).
 * Mobile only – on desktop use Menu for actions and sub-levels, a Dropdown for picking a value (TODO: missing from the design system).
 */
export function BottomSheet({ open, onClose, className, ...props }: BottomSheetProps) {
  const requestCloseRef = useRef(onClose)
  // Swipe offset of the whole panel. Applied as `transform`, so it adds to the `translate` of the enter/exit transition
  const [drag, setDrag] = useState({ y: 0, dragging: false })
  // Reset the offset of the last swipe-close while rendering the reopen, so the enter transition starts from the bottom edge
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setDrag({ y: 0, dragging: false })
  }

  return (
    // TODO: z-40 until the z-index layer tokens exist
    <Dialog open={open} onClose={() => requestCloseRef.current()} className="relative z-40">
      <DialogBackdrop transition className="fixed inset-0 bg-blanket transition-opacity duration-200 data-closed:opacity-0" />
      <DialogPanel
        transition
        className={clsx(
          'fixed inset-x-0 bottom-0 flex max-h-9/10 flex-col overflow-hidden rounded-t-3xl bg-surface',
          // While the finger moves the panel follows it directly; on release it animates back or out
          drag.dragging ? 'transition-none' : 'transition-transform duration-200 ease-out',
          'data-closed:translate-y-full',
          className,
        )}
        style={drag.y ? { transform: `translateY(${drag.y}px)` } : undefined}
      >
        <BottomSheetContent
          {...props}
          onClose={onClose}
          dragY={drag.y}
          onDrag={(y, dragging) => setDrag({ y, dragging })}
          registerRequestClose={(requestClose) => {
            requestCloseRef.current = requestClose
          }}
        />
      </DialogPanel>
    </Dialog>
  )
}
