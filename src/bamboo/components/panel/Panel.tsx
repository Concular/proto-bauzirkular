'use client'

import clsx from 'clsx'
import { useEffect, useId, useState, type MouseEventHandler, type PointerEventHandler, type ReactNode } from 'react'
import {
  IconArrowsMaximize,
  IconArrowsMinimize,
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconDots,
  IconGripVertical,
  IconX,
} from '../../icons'
import type { IconComponent } from '../../types/icon'
import { Button } from '../button/Button'
import { IconButton, type IconButtonSize } from '../icon-button/IconButton'
import { Menu, type MenuGroup } from '../menu/Menu'
import { Tabs, type TabsItem } from '../tabs/Tabs'

export type PanelVariant = 'embedded' | 'card' | 'docked' | 'floating'
export type PanelHeaderSize = 's' | 'm' | 'l'

export type PanelHeaderAction = {
  icon: IconComponent
  /** Accessible name, also shown as a tooltip. */
  label: string
  onClick: MouseEventHandler<HTMLButtonElement>
  disabled?: boolean
}

export type PanelFooterAction = {
  label: string
  onClick?: MouseEventHandler<HTMLElement>
  disabled?: boolean
  loading?: boolean
}

export type PanelTabs<T extends string = string> = {
  /** Accessible name of the tab list, e.g. "Ansicht". */
  label: string
  items: TabsItem<T>[]
  value?: T
  defaultValue?: T
  onChange?: (value: T) => void
}

export type PanelTexts = {
  more: string
  collapse: string
  expand: string
  maximize: string
  restore: string
  close: string
  move: string
}

const defaultTexts: PanelTexts = {
  more: 'Weitere Aktionen',
  collapse: 'Einklappen',
  expand: 'Ausklappen',
  maximize: 'Maximieren',
  restore: 'Verkleinern',
  close: 'Schließen',
  move: 'Verschieben',
}

export type PanelProps<T extends string = string> = {
  /** Figma: Variant. Set by the container: Embedded (app shell / panel group), Card (free on a page), Docked (dock zone, compact), Floating (above a canvas). */
  variant?: PanelVariant
  /** Figma: Title. One line, truncated with … */
  title: string
  /** Figma: Header / Show leading icon + Leading icon. */
  icon?: IconComponent
  /** Figma: Header / Size. Default per variant: Embedded and Card `m`, Docked and Floating `s`. Use `l` only when an Embedded Panel sits next to the page header. */
  headerSize?: PanelHeaderSize
  /** Figma: Header / Content. Only Ghost Icon buttons that run actions on the Panel content; shown before the header actions. */
  headerActions?: PanelHeaderAction[]
  /** Figma: Action/More. Actions on the Panel content, opened in a Menu. */
  menu?: MenuGroup[]
  /** Figma: Show tabs. Views of the Panel content; which and how many is defined per use case. */
  tabs?: PanelTabs<T>
  /** Figma: Content. Scrolls inside the Panel. */
  children?: ReactNode
  /** Figma: Panel / Footer – Primary. Only when the content is a form whose changes must be saved. */
  primaryAction?: PanelFooterAction
  /** Figma: Panel / Footer – Secondary (Tertiary Button, left of the Primary), e.g. "Abbrechen". */
  secondaryAction?: PanelFooterAction
  /** Figma: Show collapse action. Shows the collapse/expand button. */
  collapsible?: boolean
  /** Figma: State=Collapsed. Controlled. */
  collapsed?: boolean
  /** Initial state when uncontrolled. */
  defaultCollapsed?: boolean
  onCollapsedChange?: (collapsed: boolean) => void
  /** Remembers the collapsed state in the browser under this key, so it is restored when the user comes back. Only for uncontrolled Panels. */
  persistKey?: string
  /** Not in Figma yet (Show maximize action drives the close button there). Shows the maximize button; the screen renders the full-screen view. */
  maximized?: boolean
  onMaximizedChange?: (maximized: boolean) => void
  /** Not in Figma yet (Show close action is missing). Shows the close button. */
  onClose?: () => void
  /** Figma: Show drag handle. Shows the drag handle; moving, snapping into dock zones and dropping are handled by the screen. */
  onDragHandlePointerDown?: PointerEventHandler<HTMLButtonElement>
  /** Accessible names of the header buttons. */
  texts?: Partial<PanelTexts>
  className?: string
}

const variantClasses: Record<PanelVariant, string> = {
  embedded: 'bg-surface',
  card: 'rounded-xl border border-line-default bg-surface',
  docked: 'bg-surface',
  floating: 'rounded-lg border border-line-default bg-raised shadow-lg',
}

const defaultHeaderSize: Record<PanelVariant, PanelHeaderSize> = {
  embedded: 'm',
  card: 'm',
  docked: 's',
  floating: 's',
}

const headerSizeClasses: Record<PanelHeaderSize, { root: string; button: IconButtonSize; icon: string }> = {
  s: { root: 'h-header-height-sm', button: 's', icon: 'size-icon-size-sm' },
  m: { root: 'h-header-height-md', button: 'm', icon: 'size-icon-size-md' },
  l: { root: 'h-header-height-lg', button: 'm', icon: 'size-icon-size-md' },
}

const storageKey = (key: string) => `bamboo-ui:panel:${key}`

function readStored(key: string | undefined): boolean | undefined {
  if (!key) return undefined
  try {
    const value = window.localStorage.getItem(storageKey(key))
    return value === null ? undefined : value === 'true'
  } catch {
    return undefined
  }
}

/**
 * Non-modal container for a tool or detail view next to or above the main content – header, optional tabs,
 * a scrolling content area and an optional footer. Never blocks the page: no backdrop, no focus trap.
 * Content must block the page until the user decides → Modal. Small, uniform tiles → Card.
 */
export function Panel<T extends string = string>({
  variant = 'embedded',
  title,
  icon: Icon,
  headerSize,
  headerActions,
  menu,
  tabs,
  children,
  primaryAction,
  secondaryAction,
  collapsible = false,
  collapsed,
  defaultCollapsed = false,
  onCollapsedChange,
  persistKey,
  maximized,
  onMaximizedChange,
  onClose,
  onDragHandlePointerDown,
  texts,
  className,
}: PanelProps<T>) {
  const t = { ...defaultTexts, ...texts }
  const titleId = useId()
  const bodyId = useId()
  const [innerCollapsed, setInnerCollapsed] = useState(() => readStored(persistKey) ?? defaultCollapsed)
  const isCollapsed = collapsed ?? innerCollapsed

  useEffect(() => {
    if (!persistKey || collapsed !== undefined) return
    try {
      window.localStorage.setItem(storageKey(persistKey), String(innerCollapsed))
    } catch {
      // Storage blocked – the state is simply not remembered
    }
  }, [persistKey, collapsed, innerCollapsed])

  const toggleCollapsed = () => {
    const next = !isCollapsed
    if (collapsed === undefined) setInnerCollapsed(next)
    onCollapsedChange?.(next)
  }

  const size = headerSizeClasses[headerSize ?? defaultHeaderSize[variant]]
  const hasFooter = Boolean(primaryAction || secondaryAction)

  // Figma: Variant=Embedded, State=Collapsed – a narrow vertical bar with the expand button and the rotated title
  if (variant === 'embedded' && isCollapsed) {
    return (
      <section
        aria-labelledby={titleId}
        className={clsx('flex h-full w-header-height-sm flex-col items-center gap-gap-stack bg-surface py-1', className)}
      >
        <IconButton
          icon={IconChevronRight}
          label={t.expand}
          variant="ghost"
          size="s"
          aria-expanded={false}
          onClick={toggleCollapsed}
        />
        <h2 id={titleId} className="truncate typo-body-sm text-fg-subtle [writing-mode:vertical-rl]">
          {title}
        </h2>
      </section>
    )
  }

  const collapseIcon = isCollapsed ? IconChevronRight : variant === 'embedded' ? IconChevronLeft : IconChevronDown

  return (
    <section
      aria-labelledby={titleId}
      className={clsx(
        'flex min-h-0 flex-col overflow-hidden',
        variantClasses[variant],
        // Collapsed (Card, Docked, Floating): only the header stays
        !isCollapsed && 'h-full',
        className,
      )}
    >
      <header
        className={clsx(
          'flex shrink-0 items-center gap-gap-group px-inset',
          size.root,
          !isCollapsed && 'border-b border-line-default',
        )}
      >
        {onDragHandlePointerDown && (
          <IconButton
            icon={IconGripVertical}
            label={t.move}
            variant="ghost"
            size={size.button}
            onPointerDown={onDragHandlePointerDown}
            className="cursor-grab touch-none active:cursor-grabbing"
          />
        )}
        <div className="flex min-w-0 flex-1 items-center gap-gap-tight">
          {Icon && <Icon aria-hidden="true" className={clsx('shrink-0 text-fg-default', size.icon)} />}
          <h2 id={titleId} className="truncate typo-heading-card text-fg-default">
            {title}
          </h2>
        </div>
        <div className="flex shrink-0 items-center">
          {headerActions?.map((action) => (
            <IconButton
              key={action.label}
              icon={action.icon}
              label={action.label}
              variant="ghost"
              size={size.button}
              disabled={action.disabled}
              onClick={action.onClick}
            />
          ))}
          {menu && (
            <Menu
              label={t.more}
              groups={menu}
              align="end"
              trigger={<IconButton icon={IconDots} label={t.more} variant="ghost" size={size.button} />}
            />
          )}
          {collapsible && (
            <IconButton
              icon={collapseIcon}
              label={isCollapsed ? t.expand : t.collapse}
              variant="ghost"
              size={size.button}
              aria-expanded={!isCollapsed}
              aria-controls={bodyId}
              onClick={toggleCollapsed}
            />
          )}
          {onMaximizedChange && (
            <IconButton
              icon={maximized ? IconArrowsMinimize : IconArrowsMaximize}
              label={maximized ? t.restore : t.maximize}
              variant="ghost"
              size={size.button}
              aria-pressed={Boolean(maximized)}
              onClick={() => onMaximizedChange(!maximized)}
            />
          )}
          {onClose && <IconButton icon={IconX} label={t.close} variant="ghost" size={size.button} onClick={onClose} />}
        </div>
      </header>

      <div id={bodyId} hidden={isCollapsed} className={clsx('min-h-0 flex-1 flex-col', isCollapsed ? 'hidden' : 'flex')}>
        {tabs && (
          // Tabs span the full width; the first tab starts at inset so its label lines up with the header title
          <div className="shrink-0 [&_[role=tablist]>:first-child_[role=tab]]:pl-inset">
            <Tabs
              label={tabs.label}
              items={tabs.items}
              value={tabs.value}
              defaultValue={tabs.defaultValue}
              onChange={tabs.onChange}
            />
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
        {hasFooter && (
          <footer className="flex shrink-0 items-center justify-end gap-gap-group border-t border-line-default px-inset py-2">
            {secondaryAction && (
              <Button
                variant="tertiary"
                size="m"
                onClick={secondaryAction.onClick}
                disabled={secondaryAction.disabled}
                loading={secondaryAction.loading}
              >
                {secondaryAction.label}
              </Button>
            )}
            {primaryAction && (
              <Button
                variant="primary"
                size="m"
                onClick={primaryAction.onClick}
                disabled={primaryAction.disabled}
                loading={primaryAction.loading}
              >
                {primaryAction.label}
              </Button>
            )}
          </footer>
        )}
      </div>
    </section>
  )
}
