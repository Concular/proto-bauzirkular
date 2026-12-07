import type { MouseEventHandler, ReactNode } from 'react'
import clsx from 'clsx'
import { IconDotsVertical, IconMenu2 } from '../../icons'
import { Button } from '../button/Button'
import { Divider } from '../divider/Divider'
import { IconButton } from '../icon-button/IconButton'
import { Menu, type MenuGroup } from '../menu/Menu'

export type HeaderDesktopAction = {
  label: string
  onClick?: MouseEventHandler<HTMLElement>
  href?: string
}

export type HeaderDesktopProps = {
  /** Figma: Title. The page name as in the navigation, e.g. the project name. Single line, truncated with "…". */
  title: string
  /** Figma: Menu collapsed (to be renamed "Navigation open"). `true` = navigation is open and shows the logo, header shows the title only. */
  navigationOpen?: boolean
  /** Product logo, shown when the navigation is closed. Figma: logo. */
  logo?: ReactNode
  /** Menu button, shown when the navigation is closed. Opens the navigation on the left and pushes the content to the right – the screen then sets `navigationOpen`. */
  onOpenNavigation?: MouseEventHandler<HTMLButtonElement>
  /** Accessible name of the menu button. */
  openNavigationLabel?: string
  /** Figma: Content. One status or configuration element for the page, e.g. a percentage indicator or a mode dropdown. */
  children?: ReactNode
  /** Figma: Show secondary action. Max. 1, rendered as Button Tertiary. */
  secondaryAction?: HeaderDesktopAction
  /** Figma: Show primary action. Max. 1, rendered as Button Primary. */
  primaryAction?: HeaderDesktopAction
  /** Figma: Show context menu. All further page-wide actions, opened in a Menu. */
  contextMenu?: MenuGroup[]
  /** Accessible name of the context menu button and its Menu. */
  contextMenuLabel?: string
  className?: string
}

/**
 * Page header of a desktop screen with the page title and the actions that apply to the whole page. Max. 1 per screen.
 * Desktop only – on mobile use Header / Mobile. Title of a section inside the page → a section heading (`typo-heading-section`).
 */
export function HeaderDesktop({
  title,
  navigationOpen = true,
  logo,
  onOpenNavigation,
  openNavigationLabel = 'Open navigation',
  children,
  secondaryAction,
  primaryAction,
  contextMenu,
  contextMenuLabel = 'More actions',
  className,
}: HeaderDesktopProps) {
  return (
    // Fixed height from header-height/lg; the bottom border sits inside it (HD-H-01, HD-B-01)
    <header className={clsx('flex h-header-height-lg shrink-0 items-stretch border-b border-line-default bg-surface', className)}>
      {!navigationOpen && (
        <div className="flex w-shell-sidebar-width-collapsed shrink-0 items-center justify-center border-r border-line-default">
          <IconButton icon={IconMenu2} label={openNavigationLabel} variant="ghost" onClick={onOpenNavigation} />
        </div>
      )}
      <div className="flex min-w-0 flex-1 items-center gap-gap-group px-inset">
        <div className="flex h-control-height-md min-w-0 items-center gap-gap-group">
          {!navigationOpen && logo && (
            <>
              <span className="flex shrink-0 items-center">{logo}</span>
              <Divider type="line" orientation="vertical" />
            </>
          )}
          <h1 className="min-w-0 truncate typo-heading-page text-fg-default">{title}</h1>
        </div>
        <div className="flex min-w-0 flex-1 items-center justify-center gap-gap-cluster">{children}</div>
        {(secondaryAction || primaryAction || contextMenu) && (
          <div className="flex shrink-0 items-center gap-gap-cluster">
            {secondaryAction && (
              <Button variant="tertiary" onClick={secondaryAction.onClick} href={secondaryAction.href}>
                {secondaryAction.label}
              </Button>
            )}
            {primaryAction && (
              <Button variant="primary" onClick={primaryAction.onClick} href={primaryAction.href}>
                {primaryAction.label}
              </Button>
            )}
            {contextMenu && (
              <Menu
                label={contextMenuLabel}
                align="end"
                trigger={<IconButton icon={IconDotsVertical} label={contextMenuLabel} variant="ghost" />}
                groups={contextMenu}
              />
            )}
          </div>
        )}
      </div>
    </header>
  )
}
