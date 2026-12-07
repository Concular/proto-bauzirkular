'use client'

import { Tab, TabGroup, TabList, TabPanel, TabPanels } from '@headlessui/react'
import clsx from 'clsx'
import { useEffect, useRef, type ReactNode, type RefObject } from 'react'
import type { IconComponent } from '../../types/icon'
import { Tooltip } from '../tooltip/Tooltip'

export type TabsItem<T extends string = string> = {
  value: T
  /** Label of the tab. 1–3 words; never wraps or truncates. Not in Figma yet (Tab / Item has no text property). */
  label: string
  /** Figma: Show icon left. Shown only when every item has an icon. */
  icon?: IconComponent
  /** Figma: State=Disabled. The subpage exists but is currently unavailable, e.g. missing data or permissions. */
  disabled?: boolean
  /** Why the tab is disabled – shown as a tooltip. */
  disabledReason?: string
  /** Content of the view. Only for views inside a container (Modal, Drawer); subpages render their own page instead. */
  panel?: ReactNode
}

export type TabsProps<T extends string = string> = {
  /** Accessible name of the tab list, e.g. "Projektbereiche". */
  label: string
  /** Figma: Slot. Min. 2 items. */
  items: TabsItem<T>[]
  /** Active item (Figma: State=Active). Below the page header, take it from the route so every subpage has its own URL. */
  value?: T
  defaultValue?: T
  /** Below the page header: navigate to the subpage's URL here. */
  onChange?: (value: T) => void
  className?: string
}

/**
 * Navigates between the subpages of one object or, inside a container such as a Modal or Drawer, between views of that container.
 * Full width with a baseline; scrolls horizontally when the items do not fit.
 * View or filter of another component → Segmented control. Form field value → Segmented selection.
 * Main areas of the app → Navigation. Path back up the hierarchy → Breadcrumb.
 */
export function Tabs<T extends string = string>({ label, items, value, defaultValue, onChange, className }: TabsProps<T>) {
  const showIcons = items.length > 0 && items.every((item) => item.icon)
  const hasPanels = items.some((item) => item.panel !== undefined)
  const firstEnabled = Math.max(0, items.findIndex((item) => !item.disabled))
  const indexOf = (v: T | undefined) => (v === undefined ? -1 : items.findIndex((item) => item.value === v))
  const selectedIndex = value === undefined ? undefined : Math.max(0, indexOf(value))
  const defaultIndex = indexOf(defaultValue) >= 0 ? indexOf(defaultValue) : firstEnabled

  const tabRefs = useRef<(HTMLElement | null)[]>([])
  // stable ref callbacks: a new callback on every render makes Headless UI re-register the tab
  const refSetters = useRef<((el: HTMLElement | null) => void)[]>([])
  const refSetter = (index: number) =>
    (refSetters.current[index] ??= (el) => {
      tabRefs.current[index] = el
    })

  return (
    <TabGroup
      selectedIndex={selectedIndex}
      defaultIndex={defaultIndex}
      onChange={(index) => onChange?.(items[index].value)}
      className={clsx('flex w-full flex-col', className)}
    >
      {({ selectedIndex: current }) => (
        <>
          <ScrollActiveIntoView index={current} tabs={tabRefs} />
          <TabList aria-label={label} className="flex w-full overflow-x-auto">
            {items.map((item, index) => {
              const Icon = item.icon
              const tab = (
                <Tab
                  ref={refSetter(index)}
                  disabled={item.disabled}
                  className={clsx(
                    'relative flex h-control-height-md shrink-0 cursor-pointer items-center gap-control-gap-md whitespace-nowrap px-control-padding-x-md',
                    'border-b border-line-default text-fg-subtle typo-control-button-md',
                    'outline-none data-focus:outline-solid data-focus:outline-2 data-focus:-outline-offset-2 data-focus:outline-line-brand',
                    'after:pointer-events-none after:absolute after:inset-0 after:bg-overlay-hover after:opacity-0 data-hover:after:opacity-100',
                    'data-selected:border-b-2 data-selected:border-line-brand data-selected:bg-brand-subtle data-selected:text-fg-brand',
                    'data-disabled:cursor-not-allowed data-disabled:text-fg-disabled data-disabled:after:hidden',
                  )}
                >
                  {showIcons && Icon && <Icon aria-hidden="true" className="size-icon-size-md shrink-0" />}
                  {item.label}
                </Tab>
              )
              return item.disabled && item.disabledReason ? (
                <Tooltip key={item.value} content={item.disabledReason} className="shrink-0">
                  {tab}
                </Tooltip>
              ) : (
                <span key={item.value} className="flex shrink-0">
                  {tab}
                </span>
              )
            })}
            {/* continues the baseline across the full width */}
            <span aria-hidden="true" className="min-w-0 flex-1 border-b border-line-default" />
          </TabList>
          {hasPanels && (
            <TabPanels>
              {items.map((item) => (
                <TabPanel key={item.value} className="outline-none">
                  {item.panel}
                </TabPanel>
              ))}
            </TabPanels>
          )}
        </>
      )}
    </TabGroup>
  )
}

/** Scrolls the active tab into view on mount and whenever it changes, e.g. from the route. Scrolls only the tab list, never the page. */
function ScrollActiveIntoView({ index, tabs }: { index: number; tabs: RefObject<(HTMLElement | null)[]> }) {
  useEffect(() => {
    const tab = tabs.current[index]
    const list = tab?.closest('[role="tablist"]')
    if (!tab || !list) return
    const t = tab.getBoundingClientRect()
    const l = list.getBoundingClientRect()
    if (t.left < l.left) list.scrollLeft -= l.left - t.left
    else if (t.right > l.right) list.scrollLeft += t.right - l.right
  }, [index, tabs])
  return null
}
