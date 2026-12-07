'use client'

import { useLayoutEffect, useRef, useState } from 'react'
import { Button as HeadlessButton } from '@headlessui/react'
import clsx from 'clsx'
import { IconChevronRight } from '../../icons'
import { Menu } from '../menu/Menu'
import { Tooltip } from '../tooltip/Tooltip'

export type BreadcrumbSize = 'md' | 'sm'

export type BreadcrumbItem = {
  /** Name of the level exactly as in its title. No icons. */
  label: string
  /** Link to the level. Ignored for the last item (current level). */
  href?: string
  /** Click handler when the level is not reached by a link. Ignored for the last item. */
  onClick?: () => void
}

export type BreadcrumbProps = {
  /** Path from the top level to the current level. The last item is always the current level. */
  items: BreadcrumbItem[]
  /** Figma: Size. Md above the page title, Sm in the header of a Menu or a Panel. */
  size?: BreadcrumbSize
  /** Accessible name of the overflow item "…" and of the Menu it opens. */
  overflowLabel?: string
  className?: string
}

const sizeClasses: Record<BreadcrumbSize, { gap: string; text: string; icon: string }> = {
  md: { gap: 'gap-gap-cluster', text: 'typo-control-button-md', icon: 'size-icon-size-md' },
  sm: { gap: 'gap-gap-tight', text: 'typo-control-button-sm', icon: 'size-icon-size-sm' },
}

// Labels longer than this are cut with "…" and get a tooltip with the full name
const MAX_LABEL_LENGTH = 24

const itemClasses = clsx(
  'relative inline-flex h-control-height-xs shrink-0 cursor-pointer items-center rounded-md px-control-padding-x-xs whitespace-nowrap text-fg-subtle select-none',
  // Click area of at least target-min, also when the visible item is smaller
  'before:absolute before:inset-x-0 before:top-1/2 before:min-h-target-min before:h-full before:-translate-y-1/2',
  'after:pointer-events-none after:absolute after:inset-0 after:rounded-md after:opacity-0',
  'data-hover:text-fg-default data-hover:after:bg-overlay-hover data-hover:after:opacity-100',
  'data-active:after:bg-overlay-pressed data-active:after:opacity-100',
  'outline-none data-focus:outline-solid data-focus:outline-2 data-focus:outline-offset-2 data-focus:outline-line-brand',
)

function shorten(label: string) {
  return label.length > MAX_LABEL_LENGTH ? `${label.slice(0, MAX_LABEL_LENGTH - 1).trimEnd()}…` : label
}

function BreadcrumbSeparator({ size }: { size: BreadcrumbSize }) {
  return <IconChevronRight aria-hidden="true" className={clsx('shrink-0 text-fg-subtle', sizeClasses[size].icon)} />
}

function BreadcrumbLink({ item }: { item: BreadcrumbItem }) {
  const short = shorten(item.label)
  const link = (
    <HeadlessButton
      as={item.href ? 'a' : 'button'}
      {...(item.href ? { href: item.href } : {})}
      onClick={item.onClick}
      aria-label={short !== item.label ? item.label : undefined}
      className={itemClasses}
    >
      {short}
    </HeadlessButton>
  )
  return short !== item.label ? <Tooltip content={item.label}>{link}</Tooltip> : link
}

function BreadcrumbCurrent({ item, truncated }: { item: BreadcrumbItem; truncated: boolean }) {
  const short = shorten(item.label)
  const cut = truncated || short !== item.label
  const label = (
    <span
      aria-current="page"
      aria-label={cut ? item.label : undefined}
      className="inline-flex h-control-height-xs min-w-0 items-center px-control-padding-x-xs text-fg-default"
    >
      <span className="truncate">{short}</span>
    </span>
  )
  return cut ? <Tooltip content={item.label} className="min-w-0">{label}</Tooltip> : label
}

// Overflow item "…": opens a Menu with the hidden levels in their order
function BreadcrumbOverflow({ label, hidden }: { label: string; hidden: BreadcrumbItem[] }) {
  return (
    <Menu
      label={label}
      trigger={
        <HeadlessButton aria-label={label} className={itemClasses}>
          …
        </HeadlessButton>
      }
      groups={[
        {
          items: hidden.map((item, index) => ({
            id: String(index),
            label: item.label,
            onSelect: item.onClick ?? (item.href ? () => window.location.assign(item.href!) : undefined),
          })),
        },
      ]}
    />
  )
}

/**
 * Shows where the current level sits in a hierarchy and links to its parent levels – on pages,
 * in menus and in panels. When the path does not fit, middle levels collapse into "…".
 * For the steps of a process → a step indicator (TODO: missing from the design system).
 */
export function Breadcrumb({
  items,
  size = 'md',
  overflowLabel = 'Show hidden levels',
  className,
}: BreadcrumbProps) {
  const s = sizeClasses[size]
  const navRef = useRef<HTMLElement>(null)
  const measureRef = useRef<HTMLOListElement>(null)
  // Index of the first item shown after the first one; items 1 … start-1 sit behind "…"
  const [start, setStart] = useState(1)
  const [truncated, setTruncated] = useState(false)

  useLayoutEffect(() => {
    const nav = navRef.current
    const measure = measureRef.current
    if (!nav || !measure) return

    const update = () => {
      const lis = Array.from(measure.children) as HTMLElement[]
      const widths = lis.map((li) => li.getBoundingClientRect().width)
      const overflowWidth = widths.pop() ?? 0
      const gap = parseFloat(getComputedStyle(measure).columnGap) || 0
      const available = nav.clientWidth
      const n = items.length

      const widthFor = (from: number) => {
        const visible = [widths[0], ...(from > 1 ? [overflowWidth] : []), ...widths.slice(from)]
        return visible.reduce((sum, w) => sum + w, 0) + gap * (visible.length - 1)
      }

      // Collapse step by step: second item first, then onwards, until only first, "…" and current are left
      let next = 1
      while (next < n - 1 && widthFor(next) > available) next++
      setStart(n > 2 ? next : 1)
      setTruncated(widthFor(n > 2 ? next : 1) > available)
    }

    update()
    const observer = new ResizeObserver(update)
    observer.observe(nav)
    return () => observer.disconnect()
  }, [items, size])

  if (items.length === 0) return null

  const last = items.length - 1
  const hidden = items.slice(1, start)
  const visible = items.map((item, index) => ({ item, index })).filter(({ index }) => index === 0 || index >= start)

  return (
    <nav ref={navRef} aria-label="Breadcrumb" className={clsx('relative min-w-0', className)}>
      <ol className={clsx('flex min-w-0 items-center', s.gap, s.text)}>
        {visible.map(({ item, index }, position) => (
          <li key={index} className={clsx('flex items-center', s.gap, index === last ? 'min-w-0' : 'shrink-0')}>
            {position > 0 && <BreadcrumbSeparator size={size} />}
            {index === last ? <BreadcrumbCurrent item={item} truncated={truncated} /> : <BreadcrumbLink item={item} />}
            {index === 0 && hidden.length > 0 && (
              <>
                <BreadcrumbSeparator size={size} />
                <BreadcrumbOverflow label={overflowLabel} hidden={hidden} />
              </>
            )}
          </li>
        ))}
      </ol>

      {/* Invisible copy of the full path to measure each item; the last entry is the overflow item */}
      <ol
        ref={measureRef}
        aria-hidden="true"
        className={clsx('invisible pointer-events-none absolute top-0 left-0 flex w-max items-center', s.gap, s.text)}
      >
        {items.map((item, index) => (
          <li key={index} className={clsx('flex items-center', s.gap)}>
            {index > 0 && <BreadcrumbSeparator size={size} />}
            <span className="inline-flex h-control-height-xs items-center px-control-padding-x-xs whitespace-nowrap">
              {shorten(item.label)}
            </span>
          </li>
        ))}
        <li className={clsx('flex items-center', s.gap)}>
          <BreadcrumbSeparator size={size} />
          <span className="inline-flex h-control-height-xs items-center px-control-padding-x-xs">…</span>
        </li>
      </ol>
    </nav>
  )
}
