'use client'

import { Fragment, useMemo, useRef, useState, type ReactElement } from 'react'
import { Button as HeadlessButton, Popover, PopoverButton, PopoverPanel } from '@headlessui/react'
import clsx from 'clsx'
import { IconCheck, IconChevronLeft, IconChevronRight, IconSearch } from '../../icons'
import type { IconComponent } from '../../types/icon'
import { Breadcrumb } from '../breadcrumb/Breadcrumb'
import { Button } from '../button/Button'
import { Checkbox } from '../checkbox/Checkbox'
import { Divider } from '../divider/Divider'
import { IconButton } from '../icon-button/IconButton'
import { InputField } from '../input-field/InputField'
import { Tooltip } from '../tooltip/Tooltip'

export type MenuItem = {
  /** Unique within the Menu; used for the multiple selection. */
  id: string
  /** Figma: Label. */
  label: string
  /** Figma: Show leading + Leading icon. On one level either all items have an icon or none. */
  icon?: IconComponent
  /** Figma: Trailing. Number of entries on the next level or the chosen value; max. about 12 characters. */
  meta?: string
  /** Figma: Show description. */
  description?: string
  /** Figma: Selected (Selection=Single). Marks the current value, e.g. the active sort order. */
  selected?: boolean
  /** Figma: State=Disabled. */
  disabled?: boolean
  /** Why the item is disabled – shown in a tooltip on hover. */
  disabledReason?: string
  /** Destructive action, e.g. "Löschen". Shown last in fg/danger, separated by a Divider. Not in Figma yet. */
  danger?: boolean
  /** Action of the item. The Menu closes afterwards. */
  onSelect?: () => void
  /** Next level. The item shows a chevron and opens the level inside the Menu. */
  children?: MenuGroup[]
}

export type MenuGroup = {
  /** Figma: Menu / Section / Title. Shown only when a level has at least 2 groups. 1–3 words. */
  title?: string
  items: MenuItem[]
}

export type MenuMultipleSelection = {
  /** Ids that are selected when the Menu opens. */
  selected: string[]
  /** Called with the selected ids on "Anwenden {x}". */
  onApply: (selected: string[]) => void
}

export type MenuProps = {
  /** Element that opens the Menu, e.g. a Button or an IconButton. */
  trigger: ReactElement
  /** Name of the top level – accessible name of the Menu and first breadcrumb item. */
  label: string
  /** Content of the top level. */
  groups: MenuGroup[]
  /** Figma: Selection=Multiple + footer. Items become checkboxes; changes apply only on "Anwenden {x}". */
  multiple?: MenuMultipleSelection
  /** Figma footer: label of the reset button. */
  resetLabel?: string
  /** Figma footer: label of the apply button; the number of selected entries is appended. */
  applyLabel?: string
  /** Which edge of the trigger the Menu lines up with; `end` for triggers at the right edge, e.g. a context menu. */
  align?: 'start' | 'end'
  /** Side the Menu opens to. `top` for triggers near the bottom edge, e.g. in the Bulk action bar. */
  side?: 'bottom' | 'top'
  /** Accessible name of the back button in the header. */
  backLabel?: string
  /** Label of the search field in the header. */
  searchLabel?: string
  className?: string
}

// From this many items on one level, the top level shows a search
const SEARCH_THRESHOLD = 10

const itemClasses = clsx(
  'flex min-h-control-height-sm w-full cursor-pointer items-center gap-control-gap-md px-control-padding-x-md py-row-padding-y text-left',
  'outline-none data-hover:bg-overlay-hover data-focus:bg-overlay-hover',
  'data-disabled:cursor-not-allowed data-disabled:bg-transparent',
)

type ItemProps = {
  item: MenuItem
  multiple: boolean
  checked: boolean
  onActivate: (item: MenuItem) => void
}

function MenuItemRow({ item, multiple, checked, onActivate }: ItemProps) {
  const Icon = item.icon
  const toggles = multiple && !item.children
  const textColor = item.disabled ? 'text-fg-disabled' : item.danger ? 'text-fg-danger' : item.selected ? 'text-fg-brand' : 'text-fg-default'

  const row = (
    <HeadlessButton
      role={toggles ? 'menuitemcheckbox' : 'menuitem'}
      aria-checked={toggles ? checked : undefined}
      aria-haspopup={item.children ? 'menu' : undefined}
      disabled={item.disabled}
      onClick={() => onActivate(item)}
      className={clsx(itemClasses, item.selected && !multiple && 'bg-overlay-selected')}
    >
      {toggles && <Checkbox checked={checked} disabled={item.disabled} tabIndex={-1} aria-hidden className="pointer-events-none" />}
      {Icon && <Icon aria-hidden="true" className={clsx('size-icon-size-sm shrink-0', item.disabled ? 'text-fg-disabled' : 'text-fg-subtle')} />}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={clsx('typo-control-button-md', textColor)}>{item.label}</span>
        {item.description && (
          <span className={clsx('typo-body-sm', item.disabled ? 'text-fg-disabled' : 'text-fg-subtle')}>{item.description}</span>
        )}
      </span>
      {item.meta && (
        <span className={clsx('shrink-0 typo-body-sm', item.disabled ? 'text-fg-disabled' : 'text-fg-subtle')}>{item.meta}</span>
      )}
      {item.selected && !multiple && <IconCheck aria-hidden="true" className="size-icon-size-sm shrink-0 text-fg-brand" />}
      {item.children && <IconChevronRight aria-hidden="true" className="size-icon-size-sm shrink-0 text-fg-subtlest" />}
    </HeadlessButton>
  )

  return item.disabled && item.disabledReason ? (
    <Tooltip content={item.disabledReason} className="flex w-full">
      {row}
    </Tooltip>
  ) : (
    row
  )
}

function MenuSectionTitle({ title }: { title: string }) {
  return (
    <div role="presentation" className="px-control-padding-x-md py-row-padding-y typo-meta-overline text-fg-subtlest">
      {title}
    </div>
  )
}

type ContentProps = Omit<MenuProps, 'trigger' | 'align' | 'side' | 'className'> & { close: () => void }

function MenuContent({
  label,
  groups,
  multiple,
  resetLabel = 'Zurücksetzen',
  applyLabel = 'Anwenden',
  backLabel = 'Back',
  searchLabel = 'Search',
  close,
}: ContentProps) {
  const [path, setPath] = useState<MenuItem[]>([])
  const [query, setQuery] = useState('')
  const [draft, setDraft] = useState<string[]>(multiple?.selected ?? [])
  // Keep the width while drilling into levels so the Menu does not jump
  const rootRef = useRef<HTMLDivElement>(null)
  const [minWidth, setMinWidth] = useState<number>()
  const go = (next: MenuItem[]) => {
    setMinWidth((w) => Math.max(w ?? 0, rootRef.current?.offsetWidth ?? 0))
    setPath(next)
  }

  const level = path.length > 0 ? (path[path.length - 1].children ?? []) : groups
  const itemCount = level.reduce((sum, g) => sum + g.items.length, 0)
  const showBreadcrumb = path.length > 0
  // Never both headers: the breadcrumb wins from the second level on
  const showSearch = !showBreadcrumb && itemCount >= SEARCH_THRESHOLD

  const { visibleGroups, dangerItems } = useMemo(() => {
    const q = showSearch ? query.trim().toLowerCase() : ''
    const match = (item: MenuItem) => !q || item.label.toLowerCase().includes(q)
    return {
      visibleGroups: level
        .map((g) => ({ ...g, items: g.items.filter((item) => !item.danger && match(item)) }))
        .filter((g) => g.items.length > 0),
      dangerItems: level.flatMap((g) => g.items.filter((item) => item.danger && match(item))),
    }
  }, [level, query, showSearch])
  const showTitles = visibleGroups.filter((g) => g.title).length >= 2

  const activate = (item: MenuItem) => {
    if (item.children) {
      go([...path, item])
      setQuery('')
    } else if (multiple) {
      setDraft(draft.includes(item.id) ? draft.filter((id) => id !== item.id) : [...draft, item.id])
    } else {
      item.onSelect?.()
      close()
    }
  }

  const renderItem = (item: MenuItem) => (
    <MenuItemRow key={item.id} item={item} multiple={!!multiple} checked={draft.includes(item.id)} onActivate={activate} />
  )

  return (
    <div ref={rootRef} style={{ minWidth }} className="flex flex-col">
      {showBreadcrumb && (
        // Fixed header-height/sm (HD-H-01)
        <div className="flex h-header-height-sm shrink-0 items-center gap-gap-cluster border-b border-line-default px-control-padding-x-md">
          <IconButton icon={IconChevronLeft} label={backLabel} variant="ghost" size="s" onClick={() => go(path.slice(0, -1))} />
          <Divider type="line" orientation="vertical" />
          <Breadcrumb
            size="sm"
            className="flex-1"
            items={[
              { label, onClick: () => go([]) },
              ...path.map((item, index) => ({ label: item.label, onClick: () => go(path.slice(0, index + 1)) })),
            ]}
          />
        </div>
      )}
      {showSearch && (
        // Search row: fixed toolbar-height/md (HD-C-03)
        <div className="flex h-toolbar-height-md shrink-0 flex-col justify-center border-b border-line-default px-control-padding-x-md">
          <InputField
            label={searchLabel}
            hideLabel
            iconLeft={IconSearch}
            placeholder={searchLabel}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoFocus
          />
        </div>
      )}

      <div role="menu" aria-label={path.length ? path[path.length - 1].label : label} className="max-h-80 overflow-y-auto py-row-padding-y">
        {visibleGroups.map((group, index) => (
          <div key={group.title ?? index} role="group" aria-label={showTitles ? group.title : undefined}>
            {showTitles && group.title && <MenuSectionTitle title={group.title} />}
            {group.items.map(renderItem)}
          </div>
        ))}
        {dangerItems.length > 0 && (
          <>
            {visibleGroups.length > 0 && <Divider type="line" className="my-row-padding-y" />}
            {dangerItems.map(renderItem)}
          </>
        )}
      </div>

      {multiple && (
        <div className="flex justify-between gap-control-gap-sm border-t border-line-default bg-sunken px-control-padding-x-md py-row-padding-y">
          <Button variant="tertiary" size="s" onClick={() => setDraft([])}>
            {resetLabel}
          </Button>
          <Button
            variant="primary"
            size="s"
            onClick={() => {
              multiple.onApply(draft)
              close()
            }}
          >
            {draft.length > 0 ? `${applyLabel} ${draft.length}` : applyLabel}
          </Button>
        </div>
      )}
    </div>
  )
}

/**
 * Floating layer that opens from a trigger and offers context-related interactions: actions,
 * levels to drill into, a search or a confirmed multiple selection.
 * Desktop only – on mobile use BottomSheet.
 * Picking one value from a list → Option List (TODO: missing from the design system).
 */
export function Menu({ trigger, align = 'start', side = 'bottom', className, ...props }: MenuProps) {
  return (
    <Popover className={clsx('relative inline-flex', className)}>
      <PopoverButton as={Fragment}>{trigger}</PopoverButton>
      <PopoverPanel
        anchor={{ to: `${side} ${align}`, gap: 4 }}
        className={clsx(
          'z-20 flex min-w-overlay-popover-min-width max-w-overlay-popover-max-width flex-col overflow-hidden',
          'rounded-lg border border-line-default bg-surface shadow-md',
        )}
      >
        {({ close }) => <MenuContent {...props} close={close} />}
      </PopoverPanel>
    </Popover>
  )
}
