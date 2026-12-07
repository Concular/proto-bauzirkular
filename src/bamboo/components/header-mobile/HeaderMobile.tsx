'use client'

import clsx from 'clsx'
import { useLayoutEffect, useRef, useState, type MouseEventHandler } from 'react'
import { IconChevronLeft, IconDotsVertical } from '../../icons'
import type { IconComponent } from '../../types/icon'
import { BottomSheet } from '../bottom-sheet/BottomSheet'
import { IconButton } from '../icon-button/IconButton'

export type HeaderMobileAction = {
  /** Unique within the header. */
  id: string
  /** Accessible name of the icon button and label in the Bottom sheet. */
  label: string
  /** Shown as an icon button when the icon is unambiguous (search, edit, add). Without an icon the action always goes into the Bottom sheet. */
  icon?: IconComponent
  /** Higher stays visible longer: when the icon buttons do not fit, the lowest priority moves into the Bottom sheet first. Default 0. */
  priority?: number
  onClick?: () => void
}

export type HeaderMobileProps = {
  /** Figma: title. The entity the page shows, e.g. the building or room name. Single line, truncated with "…". Figma has no text property yet. */
  title: string
  /** Figma: Show subtitle + Subtitle. The parent of the entity (e.g. the building of a room); on list pages it may also give the item count. */
  subtitle?: string
  /** Figma: Show back button. Goes back one screen; leave it out on top-level screens. */
  onBack?: MouseEventHandler<HTMLButtonElement>
  /** Accessible name of the back button. */
  backLabel?: string
  /** Figma: Actions. Page-wide actions; no fixed limit – what does not fit goes into a Bottom sheet behind dots-vertical. */
  actions?: HeaderMobileAction[]
  /** Accessible name of the dots-vertical button. */
  moreLabel?: string
  className?: string
}

// The title keeps at least this share of the header width; the icon buttons get the rest
const TITLE_MIN_SHARE = 0.5

/**
 * Page header of a mobile screen with the entity as title, its parent as subtitle, a back button and icon actions.
 * Fixed at the top; max. 1 per screen. Mobile only – on desktop use Header / Desktop (same title and actions).
 */
export function HeaderMobile({
  title,
  subtitle,
  onBack,
  backLabel = 'Back',
  actions = [],
  moreLabel = 'More actions',
  className,
}: HeaderMobileProps) {
  const rowRef = useRef<HTMLDivElement>(null)
  const probeRef = useRef<HTMLSpanElement>(null)
  const [slots, setSlots] = useState(Infinity)
  const [sheetOpen, setSheetOpen] = useState(false)

  // How many icon buttons fit into the part of the row the title does not need
  useLayoutEffect(() => {
    const row = rowRef.current
    const probe = probeRef.current
    if (!row || !probe) return
    const measure = () => {
      const button = probe.offsetWidth || 44
      const gap = parseFloat(getComputedStyle(probe.parentElement ?? probe).columnGap) || 0
      const rowGap = parseFloat(getComputedStyle(row).columnGap) || 0
      // Everything that is not the title: the back button and the gaps around the title come off the actions' share
      const space = row.clientWidth * (1 - TITLE_MIN_SHARE) - (onBack ? button + rowGap : 0) - rowGap
      setSlots(Math.max(1, Math.floor((space + gap) / (button + gap))))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(row)
    return () => observer.disconnect()
  }, [actions.length > 0, !!onBack])

  // Highest priority first; actions without an icon always go into the sheet
  const ranked = actions
    .map((action, index) => ({ action, index }))
    .sort((a, b) => (b.action.priority ?? 0) - (a.action.priority ?? 0) || a.index - b.index)
    .map(({ action }) => action)
  const withIcon = ranked.filter((a) => a.icon)
  const withoutIcon = ranked.filter((a) => !a.icon)
  const fitsAll = withoutIcon.length === 0 && withIcon.length <= slots
  const shownIds = new Set((fitsAll ? withIcon : withIcon.slice(0, Math.max(0, slots - 1))).map((a) => a.id))
  // Keep the screen's order for the visible buttons
  const shown = actions.filter((a) => shownIds.has(a.id))
  const overflow = ranked.filter((a) => !shownIds.has(a.id))

  return (
    // TODO: z-10 until the z-index layer tokens exist
    // Fixed header-height/lg; the bottom border sits inside it (HD-H-01, HD-B-01)
    <header className={clsx('sticky top-0 z-10 flex h-header-height-lg items-center border-b border-line-default bg-surface px-3', className)}>
      <div ref={rowRef} className="flex min-w-0 flex-1 items-center gap-gap-group">
        {onBack && <IconButton icon={IconChevronLeft} label={backLabel} variant="ghost" onClick={onBack} />}
        <div className="flex min-w-0 flex-1 flex-col justify-center">
          <h1 className="truncate typo-heading-page text-fg-default">{title}</h1>
          {subtitle && <p className="truncate typo-body-sm text-fg-subtlest">{subtitle}</p>}
        </div>
        {(shown.length > 0 || overflow.length > 0) && (
          <div className="relative flex shrink-0 items-center gap-gap-tight">
            {/* Invisible probe: the real size of one icon button for the fit calculation */}
            <span ref={probeRef} aria-hidden="true" className="pointer-events-none invisible absolute size-control-height-md" />
            {shown.map((a) => (
              <IconButton key={a.id} icon={a.icon!} label={a.label} variant="ghost" onClick={a.onClick} />
            ))}
            {overflow.length > 0 && (
              <IconButton icon={IconDotsVertical} label={moreLabel} variant="ghost" onClick={() => setSheetOpen(true)} />
            )}
          </div>
        )}
      </div>
      {overflow.length > 0 && (
        <BottomSheet
          open={sheetOpen}
          onClose={() => setSheetOpen(false)}
          // Action sheet from an icon button: no subtitle, no confirm button – the focus is on the actions
          title={title}
          groups={[{ items: overflow.map((a) => ({ id: a.id, label: a.label, icon: a.icon, onSelect: a.onClick })) }]}
        />
      )}
    </header>
  )
}
