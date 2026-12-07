'use client'

import { useVirtualizer } from '@tanstack/react-virtual'
import clsx from 'clsx'
import { useEffect, useRef, useState, type MouseEventHandler, type ReactNode } from 'react'
import { IconChevronRight, IconDatabaseOff, IconPhoto } from '../../icons'
import type { IconComponent } from '../../types/icon'
import { EmptyState, type EmptyStateAction } from '../empty-state/EmptyState'
import { Spinner } from '../spinner/Spinner'
import { Tooltip } from '../tooltip/Tooltip'
import { SwipeRow, type ResourceListSwipeAction } from './ResourceListSwipe'

export type { ResourceListSwipeAction, ResourceListSwipeActionType } from './ResourceListSwipe'

export type ResourceListItem = {
  /** Stable key of the object. */
  id: string
  /** Figma: Title ({headline}). One line, truncated with "…", so every item has the same height. */
  title: string
  /** Figma: Subtitle ({subline}). One line, truncated with "…"; without a subtitle the line stays empty, so the height does not change. */
  subtitle?: string
  /** Figma: Show leading image. Photo of the object; without one the placeholder icon shows (only when the list has `showImages`). */
  image?: { src: string; alt: string }
  /** Figma: content slot of the item, before the icon ({meta}): free content, e.g. a date, a number with unit or a status. */
  meta?: ReactNode
  /** Rightmost icon; it shows what a click does. Default chevron-right = opens the object's detail page. */
  trailingIcon?: IconComponent
  /** Opens the object's detail page. The whole item is the link. */
  href?: string
  /** Opens the object another way (e.g. a drawer). The whole item is the button. */
  onClick?: MouseEventHandler<HTMLElement>
  /** Figma: State=Disabled. The user may see the object but has no access to open it. */
  disabled?: boolean
  /** Reason for `disabled`, shown as a Tooltip on the item. */
  disabledReason?: string
  /**
   * Figma: Ressource list / Swipe actions. 1–3 quick actions, revealed by swiping the item to the left – touch only.
   * A danger action is always placed rightmost: a tap asks first, a full swipe runs it directly. Not on disabled items.
   */
  swipeActions?: ResourceListSwipeAction[]
}

export type ResourceListEmpty = {
  icon?: IconComponent
  description: string
  action?: EmptyStateAction
}

export type ResourceListProps = {
  /** Figma: content slot – one item per object. */
  items: ResourceListItem[]
  /** Figma: Show leading image. On for object types with photos (components, buildings), off for types without – always for the whole list. */
  showImages?: boolean
  /**
   * Figma: Show header – count "{number} {entity}", e.g. "128 Bauteile". Desktop only (Mittel and Breit with mouse):
   * leave it out on mobile screens: the count goes into the Header / Mobile subtitle, grouping, filtering and sorting into the
   * List toolbar.
   */
  header?: string
  /** Figma: header Actions slot – list actions such as sorting, as Button variant tertiary size s. */
  headerActions?: ReactNode
  /** Accessible name of the list, e.g. "Bauteile". */
  label: string
  /** First load: skeleton items at the final item height. Not in Figma yet. */
  loading?: boolean
  /** Endless scroll: called shortly before the end of the loaded items while `hasMore` is set. */
  onLoadMore?: () => void
  /** More items exist beyond the loaded ones. */
  hasMore?: boolean
  /** The next batch is loading: Spinner below the last item, loaded items stay. Not in Figma yet. */
  loadingMore?: boolean
  /** Shown in the list area when there are no items. */
  empty?: ResourceListEmpty
  /** Size of the list. Give it a height (e.g. `h-96`, `flex-1`) so it scrolls and virtualizes. */
  className?: string
}

const ESTIMATED_ITEM_HEIGHT = 61
const SKELETON_ITEMS = 6
const LOAD_MORE_THRESHOLD = 5

const itemBase = clsx(
  'relative flex w-full items-stretch border-b border-line-default bg-surface text-left',
  'min-h-target-min',
)

const itemInteractive = clsx(
  'cursor-pointer outline-none',
  'after:pointer-events-none after:absolute after:inset-0 after:bg-overlay-hover after:opacity-0 hover:after:opacity-100',
  'focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-line-brand',
)

function ItemContent({ item, showImages }: { item: ResourceListItem; showImages: boolean }) {
  const TrailingIcon = item.trailingIcon ?? IconChevronRight
  const disabled = !!item.disabled
  return (
    <>
      {showImages && (
        <span className="flex aspect-square w-15 shrink-0 items-center justify-center self-stretch overflow-hidden bg-neutral">
          {item.image ? (
            <img src={item.image.src} alt={item.image.alt} className={clsx('size-full object-cover', disabled && 'opacity-50')} />
          ) : (
            <IconPhoto aria-hidden="true" className={clsx('size-icon-size-md', disabled ? 'text-fg-disabled' : 'text-fg-subtle')} />
          )}
        </span>
      )}
      <span className="flex min-w-0 flex-1 items-center gap-control-gap-lg px-control-padding-x-md py-control-padding-x-sm">
        <span className="flex min-w-0 flex-1 flex-col gap-gap-tight">
          <span className={clsx('truncate typo-data-cell-strong', disabled ? 'text-fg-disabled' : 'text-fg-default')}>{item.title}</span>
          {/* Every item has the same height: one line each, and the subtitle line stays even without a subtitle */}
          {item.subtitle ? (
            <span className={clsx('truncate typo-data-cell', disabled ? 'text-fg-disabled' : 'text-fg-subtle')}>{item.subtitle}</span>
          ) : (
            <span aria-hidden="true" className="typo-data-cell">{' '}</span>
          )}
        </span>
        <span className={clsx('flex shrink-0 items-center gap-control-gap-md typo-data-cell', disabled ? 'text-fg-disabled' : 'text-fg-subtle')}>
          {item.meta}
          <TrailingIcon aria-hidden="true" className={clsx('size-icon-size-md shrink-0', disabled ? 'text-fg-disabled' : 'text-fg-subtlest')} />
        </span>
      </span>
    </>
  )
}

type ItemProps = { item: ResourceListItem; showImages: boolean; swipeOpen: boolean; onSwipeOpenChange: (open: boolean) => void }

function Item({ item, showImages, swipeOpen, onSwipeOpenChange }: ItemProps) {
  const body = <ItemBody item={item} showImages={showImages} />
  if (!item.disabled && item.swipeActions?.length) {
    return (
      <SwipeRow actions={item.swipeActions} open={swipeOpen} onOpenChange={onSwipeOpenChange}>
        {body}
      </SwipeRow>
    )
  }
  return body
}

function ItemBody({ item, showImages }: { item: ResourceListItem; showImages: boolean }) {
  const content = <ItemContent item={item} showImages={showImages} />
  if (item.disabled) {
    const body = (
      // Focusable only when there is a reason to read, so keyboard users reach the Tooltip
      <div
        aria-disabled="true"
        tabIndex={item.disabledReason ? 0 : undefined}
        className={clsx(
          itemBase,
          'cursor-not-allowed outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-line-brand',
        )}
      >
        {content}
      </div>
    )
    return item.disabledReason ? <Tooltip content={item.disabledReason} className="w-full">{body}</Tooltip> : body
  }
  if (item.href) {
    return (
      <a href={item.href} onClick={item.onClick} className={clsx(itemBase, itemInteractive)}>
        {content}
      </a>
    )
  }
  return (
    <button type="button" onClick={item.onClick} className={clsx(itemBase, itemInteractive)}>
      {content}
    </button>
  )
}

function SkeletonItem({ showImages }: { showImages: boolean }) {
  return (
    <div aria-hidden="true" className={clsx(itemBase, 'items-stretch')}>
      {showImages && <span className="aspect-square w-15 shrink-0 self-stretch bg-neutral motion-safe:animate-pulse" />}
      <span className="flex flex-1 flex-col justify-center gap-gap-tight px-control-padding-x-md py-control-padding-x-sm">
        <span className="block h-4 w-2/3 rounded-sm bg-neutral motion-safe:animate-pulse" />
        <span className="block h-4 w-1/3 rounded-sm bg-neutral motion-safe:animate-pulse" />
      </span>
    </div>
  )
}

/**
 * Shows a long list of objects (components, buildings, projects) as compact rows with title and subtitle;
 * each row opens the object. Endless scroll, virtualized.
 * Comparing several attributes on desktop → Table. On mobile the Resource list replaces the Table.
 */
export function ResourceList({
  items,
  showImages = true,
  header,
  headerActions,
  label,
  loading = false,
  onLoadMore,
  hasMore = false,
  loadingMore = false,
  empty,
  className,
}: ResourceListProps) {
  const scrollRef = useRef<HTMLDivElement>(null)
  // Only one item shows its swipe actions at a time
  const [swipeOpenId, setSwipeOpenId] = useState<string | null>(null)

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ESTIMATED_ITEM_HEIGHT,
    getItemKey: (index) => items[index].id,
    overscan: 8,
  })
  const virtualItems = virtualizer.getVirtualItems()

  // Loads the next batch shortly before the end of the loaded items
  const lastVisibleIndex = virtualItems[virtualItems.length - 1]?.index ?? -1
  const canLoadMore = !!onLoadMore && hasMore && !loading && !loadingMore
  useEffect(() => {
    if (canLoadMore && items.length > 0 && lastVisibleIndex >= items.length - LOAD_MORE_THRESHOLD) onLoadMore?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canLoadMore, lastVisibleIndex, items.length])

  const firstLoad = loading && items.length === 0
  const showEmpty = !loading && items.length === 0 && !!empty

  return (
    <section aria-label={label} aria-busy={loading || loadingMore} className={clsx('flex min-h-0 flex-col bg-surface', className)}>
      {header && (
        <div className="flex h-header-height-md shrink-0 items-center gap-control-gap-lg border-b border-line-default px-inset">
          <span className="min-w-0 flex-1 typo-data-header text-fg-default">{header}</span>
          {headerActions}
        </div>
      )}
      {/* Scrolling the list closes open swipe actions */}
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto" onScroll={() => swipeOpenId && setSwipeOpenId(null)}>
        {firstLoad ? (
          Array.from({ length: SKELETON_ITEMS }, (_, i) => <SkeletonItem key={i} showImages={showImages} />)
        ) : showEmpty && empty ? (
          <div className="flex justify-center p-inset">
            <EmptyState icon={empty.icon ?? IconDatabaseOff} description={empty.description} primaryAction={empty.action} />
          </div>
        ) : (
          <>
            <ul className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
              {virtualItems.map((v) => (
                <li
                  key={v.key}
                  data-index={v.index}
                  ref={virtualizer.measureElement}
                  aria-setsize={hasMore ? -1 : items.length}
                  aria-posinset={v.index + 1}
                  className="absolute top-0 left-0 w-full"
                  style={{ transform: `translateY(${v.start}px)` }}
                >
                  <Item
                    item={items[v.index]}
                    showImages={showImages}
                    swipeOpen={swipeOpenId === items[v.index].id}
                    onSwipeOpenChange={(open) => {
                      const id = items[v.index].id
                      setSwipeOpenId((current) => (open ? id : current === id ? null : current))
                    }}
                  />
                </li>
              ))}
            </ul>
            {loadingMore && (
              <div className="flex justify-center p-inset text-fg-subtle">
                <Spinner className="size-icon-size-md" />
              </div>
            )}
          </>
        )}
      </div>
    </section>
  )
}
