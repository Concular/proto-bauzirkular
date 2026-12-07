'use client'

import { useEffect, useState, type MouseEventHandler, type ReactNode } from 'react'
import clsx from 'clsx'
import { IconLayoutSidebarLeftCollapse, IconLayoutSidebarLeftExpand, IconSelector } from '../../icons'
import type { IconComponent } from '../../types/icon'
import { Avatar } from '../avatar/Avatar'
import { Divider } from '../divider/Divider'
import { IconButton } from '../icon-button/IconButton'
import { Menu, type MenuGroup } from '../menu/Menu'
import { Tooltip } from '../tooltip/Tooltip'

export type NavigationItem = {
  /** Unique within the Navigation; compared with `currentId`. */
  id: string
  /** Figma: Item / Title. */
  label: string
  href?: string
  onClick?: MouseEventHandler<HTMLAnchorElement>
  /** Figma: Item / Type=Icon + Icon. For fixed pages of the product. */
  icon?: IconComponent
  /** Figma: Item / Type=Thumbnail. Image of an entity, e.g. a project or a building. Without `icon` and `image` the item is Type=Text only. */
  image?: string
  /** Figma: Item / Show subtitle. Only when titles in the section are the same or easily confused, e.g. the location. */
  subtitle?: string
}

export type NavigationSection = {
  /** Figma: Section / Title. Shown only when the Navigation has at least 2 sections. */
  title?: string
  items: NavigationItem[]
}

export type NavigationAccount = {
  /** Figma: Footer / Name. */
  name: string
  /** Figma: Footer / E-Mail. */
  email: string
  /** Photo for the Avatar; falls back to the initials. */
  avatarSrc?: string
  /** Account actions in the Menu opened by the account row. */
  menu: MenuGroup[]
}

export type NavigationProps = {
  /** Figma: Header / Logo. Product logo; hidden in the rail. */
  logo: ReactNode
  /** Figma: Sections. No maximum number of items; the area scrolls. */
  sections: NavigationSection[]
  /** Figma: Footer / Items. Help and settings, max. 3. */
  footerItems?: NavigationItem[]
  /** Figma: Footer / account. Always shown. */
  account: NavigationAccount
  /** Id of the item of the page that is currently open (Figma: Item / State=Open). */
  currentId?: string
  /** Rail at shell/sidebar/width-collapsed. Not in Figma yet. Without it the Navigation starts as a rail on Mittel, expanded on Breit, and remembers the user's choice. */
  collapsed?: boolean
  onCollapsedChange?: (collapsed: boolean) => void
  /** Figma: Header / Show toggle. */
  showToggle?: boolean
  /** Accessible name of the toggle while expanded. */
  collapseLabel?: string
  /** Accessible name of the toggle while a rail. */
  expandLabel?: string
  /** Accessible name of the navigation landmark. */
  label?: string
  className?: string
}

const STORAGE_KEY = 'bamboo-navigation-collapsed'
// Layout Breit starts at 1280 px
const WIDE_QUERY = '(min-width: 80rem)'

function initialCollapsed() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    if (stored !== null) return stored === 'true'
  } catch {
    // Storage may be blocked; fall back to the layout
  }
  return typeof window !== 'undefined' && !window.matchMedia(WIDE_QUERY).matches
}

function useCollapsed(controlled: boolean | undefined, onChange?: (collapsed: boolean) => void) {
  const [own, setOwn] = useState(initialCollapsed)
  const collapsed = controlled ?? own

  useEffect(() => {
    if (controlled !== undefined) return
    try {
      localStorage.setItem(STORAGE_KEY, String(own))
    } catch {
      // Storage may be blocked; the choice then lasts for the session only
    }
  }, [controlled, own])

  const toggle = () => {
    if (controlled === undefined) setOwn(!collapsed)
    onChange?.(!collapsed)
  }
  return [collapsed, toggle] as const
}

const itemBase = clsx(
  'flex min-h-target-min items-center gap-control-gap-md rounded-md py-row-padding-y',
  'outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-brand',
)

function Item({ item, current, collapsed }: { item: NavigationItem; current: boolean; collapsed: boolean }) {
  const Icon = item.icon
  const leading = Icon ? (
    <Icon aria-hidden="true" className={clsx('size-icon-size-md shrink-0', current ? 'text-fg-brand' : 'text-fg-subtlest')} />
  ) : item.image ? (
    <Avatar src={item.image} name={item.label} shape="square" size="s" className="shrink-0" />
  ) : null

  const link = (
    <a
      href={item.href}
      onClick={item.onClick}
      aria-current={current ? 'page' : undefined}
      aria-label={collapsed ? item.label : undefined}
      className={clsx(
        itemBase,
        collapsed ? 'size-control-height-md justify-center' : 'w-full px-control-padding-x-md',
        current ? 'bg-brand-subtle' : 'hover:bg-overlay-hover',
      )}
    >
      {collapsed ? (
        // Text only items show their initials in the rail
        (leading ?? <Avatar name={item.label} shape="square" size="s" className="shrink-0" />)
      ) : (
        <>
          {leading}
          <span className="flex min-w-0 flex-1 flex-col gap-gap-tight">
            <span className={clsx('truncate', current ? 'typo-body-md-strong text-fg-brand' : 'typo-control-button-md text-fg-default')}>
              {item.label}
            </span>
            {item.subtitle && <span className="truncate typo-body-sm text-fg-subtle">{item.subtitle}</span>}
          </span>
        </>
      )}
    </a>
  )

  return <li className="flex">{collapsed ? <Tooltip content={item.label} placement="right">{link}</Tooltip> : link}</li>
}

function Items({ items, currentId, collapsed }: { items: NavigationItem[]; currentId?: string; collapsed: boolean }) {
  return (
    <ul className={clsx('flex flex-col gap-gap-tight', collapsed && 'items-center')}>
      {items.map((item) => (
        <Item key={item.id} item={item} current={item.id === currentId} collapsed={collapsed} />
      ))}
    </ul>
  )
}

/**
 * Main navigation between the pages of a product in the app sidebar, exactly one per app shell, on the left.
 * Desktop only – on mobile use a mobile navigation (TODO: missing from the design system).
 * Views inside one page → Tabs. Position in a hierarchy → Breadcrumb. Actions → Button or Menu.
 */
export function Navigation({
  logo,
  sections,
  footerItems,
  account,
  currentId,
  collapsed: collapsedProp,
  onCollapsedChange,
  showToggle = true,
  collapseLabel = 'Collapse navigation',
  expandLabel = 'Expand navigation',
  label = 'Main navigation',
  className,
}: NavigationProps) {
  const [collapsed, toggle] = useCollapsed(collapsedProp, onCollapsedChange)
  const showTitles = sections.length > 1

  return (
    <nav
      aria-label={label}
      className={clsx(
        'flex h-full shrink-0 flex-col border-r border-line-default bg-surface',
        collapsed ? 'w-shell-sidebar-width-collapsed' : 'w-shell-sidebar-width',
        className,
      )}
    >
      {/* Same height as Header / Desktop next to it: header-height/lg, border inside, no vertical padding (HD-H-01, HD-L-01) */}
      <div
        className={clsx(
          'flex h-header-height-lg shrink-0 items-center gap-gap-group border-b border-line-default',
          collapsed ? 'justify-center' : 'justify-between px-inset',
        )}
      >
        {!collapsed && <span className="flex min-w-0 items-center pl-control-padding-x-md">{logo}</span>}
        {showToggle && (
          <IconButton
            icon={collapsed ? IconLayoutSidebarLeftExpand : IconLayoutSidebarLeftCollapse}
            label={collapsed ? expandLabel : collapseLabel}
            variant="ghost"
            onClick={toggle}
          />
        )}
      </div>

      <div className={clsx('flex min-h-0 flex-1 flex-col gap-gap-stack overflow-y-auto py-inset', !collapsed && 'px-inset')}>
        {sections.map((section, i) => (
          <div key={section.title ?? i} className="flex flex-col gap-gap-tight">
            {collapsed
              ? i > 0 && (
                  <div className="mx-auto w-control-height-md">
                    <Divider type="line" />
                  </div>
                )
              : showTitles && section.title && <p className="px-control-padding-x-md typo-meta-overline text-fg-subtle">{section.title}</p>}
            <Items items={section.items} currentId={currentId} collapsed={collapsed} />
          </div>
        ))}
      </div>

      <div className={clsx('flex shrink-0 flex-col gap-gap-tight border-t border-line-default py-inset', collapsed ? 'items-center' : 'px-inset')}>
        {footerItems && footerItems.length > 0 && <Items items={footerItems.slice(0, 3)} currentId={currentId} collapsed={collapsed} />}
        <Menu
          className={collapsed ? undefined : 'w-full'}
          label={account.name}
          groups={account.menu}
          trigger={
            <button
              type="button"
              aria-label={collapsed ? account.name : undefined}
              className={clsx(
                itemBase,
                'cursor-pointer text-left hover:bg-overlay-hover',
                collapsed ? 'size-control-height-md justify-center' : 'w-full px-control-padding-x-md',
              )}
            >
              <Avatar name={account.name} src={account.avatarSrc} size="m" className="shrink-0" />
              {!collapsed && (
                <>
                  <span className="flex min-w-0 flex-1 flex-col gap-gap-tight">
                    <span className="truncate typo-body-md-strong text-fg-default">{account.name}</span>
                    <span className="truncate typo-body-sm text-fg-subtle">{account.email}</span>
                  </span>
                  <IconSelector aria-hidden="true" className="size-icon-size-md shrink-0 text-fg-subtle" />
                </>
              )}
            </button>
          }
        />
      </div>
    </nav>
  )
}
