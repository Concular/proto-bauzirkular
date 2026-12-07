'use client'

import clsx from 'clsx'
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import type { IconComponent } from '../../types/icon'
import { StatusModal } from '../status-modal/StatusModal'

export type ResourceListSwipeActionType = 'default' | 'danger'

export type ResourceListSwipeAction = {
  id: string
  /** Figma: Swipe button / Title. Always a short label. */
  label: string
  /** Figma: Show Icon + Icon. Optional. */
  icon?: IconComponent
  /** Figma: Type. Danger for a destructive action, e.g. "Löschen"; always placed rightmost. */
  type?: ResourceListSwipeActionType
  onAction: () => void
  /** Danger only: texts of the Status modal that asks after a tap. A full swipe runs the action without asking. */
  confirm?: { title: string; description: string; confirmLabel?: string; cancelLabel?: string }
}

const typeClasses: Record<ResourceListSwipeActionType, string> = {
  default: 'bg-brand-subtle text-fg-brand',
  danger: 'bg-danger text-fg-inverse',
}

// Movement before a gesture counts as a horizontal swipe (and not as a tap or a vertical scroll)
const SWIPE_SLOP = 8
// Share of the space beyond the open actions after which a full swipe runs the danger action
const FULL_SWIPE_SHARE = 0.5

type SwipeRowProps = {
  actions: ResourceListSwipeAction[]
  open: boolean
  onOpenChange: (open: boolean) => void
  children: ReactNode
}

/**
 * Figma: Ressource list / Swipe actions. Touch only: swiping the item to the left slides the actions in alongside it.
 * Swiping back, tapping the item or outside closes them; a full swipe runs the danger action directly.
 */
export function SwipeRow({ actions: unsorted, open, onOpenChange, children }: SwipeRowProps) {
  // A danger action is always the rightmost; max. 3 actions
  const actions = [...unsorted.filter((a) => a.type !== 'danger'), ...unsorted.filter((a) => a.type === 'danger')].slice(0, 3)
  const danger = actions.find((a) => a.type === 'danger')

  const rootRef = useRef<HTMLDivElement>(null)
  const innerRef = useRef<HTMLDivElement>(null)
  const [actionsWidth, setActionsWidth] = useState(0)
  const [offset, setOffset] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [confirming, setConfirming] = useState<ResourceListSwipeAction | null>(null)
  const gesture = useRef<{ x: number; y: number; base: number; axis: 'x' | 'y' | null } | null>(null)
  const suppressClick = useRef(false)

  // Natural width of the buttons (they hug their content)
  useLayoutEffect(() => {
    const inner = innerRef.current
    if (!inner) return
    const measure = () => setActionsWidth([...inner.children].reduce((sum, el) => sum + (el as HTMLElement).offsetWidth, 0))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(inner)
    return () => observer.disconnect()
  }, [actions.length])

  // Follow the open state when no finger is on the item
  useEffect(() => {
    if (!dragging) setOffset(open ? -actionsWidth : 0)
  }, [open, dragging, actionsWidth])

  // A tap outside closes the actions
  useEffect(() => {
    if (!open) return
    const onDown = (e: globalThis.PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) onOpenChange(false)
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [open, onOpenChange])

  const rowWidth = () => rootRef.current?.offsetWidth ?? 0
  const fullSwipeAt = () => -(actionsWidth + (rowWidth() - actionsWidth) * FULL_SWIPE_SHARE)

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    // Touch only – mouse and keyboard users reach the actions on the detail page
    if (e.pointerType === 'mouse') return
    gesture.current = { x: e.clientX, y: e.clientY, base: open ? -actionsWidth : 0, axis: null }
  }

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const g = gesture.current
    if (!g) return
    const dx = e.clientX - g.x
    const dy = e.clientY - g.y
    if (!g.axis) {
      if (Math.abs(dx) > SWIPE_SLOP && Math.abs(dx) > Math.abs(dy)) {
        g.axis = 'x'
        e.currentTarget.setPointerCapture(e.pointerId)
        setDragging(true)
      } else if (Math.abs(dy) > SWIPE_SLOP) {
        g.axis = 'y'
      }
    }
    if (g.axis === 'x') {
      // Without a danger action the item stops at the open actions
      const min = danger ? -rowWidth() : -actionsWidth
      setOffset(Math.min(0, Math.max(min, g.base + dx)))
    }
  }

  const onPointerEnd = () => {
    const g = gesture.current
    gesture.current = null
    if (!g || g.axis !== 'x') return
    suppressClick.current = true
    setTimeout(() => (suppressClick.current = false), 0)
    setDragging(false)
    if (danger && offset <= fullSwipeAt()) {
      // Full swipe: the danger action runs directly, without asking
      setOffset(-rowWidth())
      onOpenChange(false)
      danger.onAction()
      return
    }
    onOpenChange(offset < -actionsWidth / 2)
    setOffset(offset < -actionsWidth / 2 ? -actionsWidth : 0)
  }

  // After a swipe, or while the actions are open, a tap on the item only closes them
  const onClickCapture = (e: MouseEvent<HTMLDivElement>) => {
    if (suppressClick.current) {
      e.preventDefault()
      e.stopPropagation()
      return
    }
    if (open && !innerRef.current?.contains(e.target as Node)) {
      e.preventDefault()
      e.stopPropagation()
      onOpenChange(false)
    }
  }

  const run = (action: ResourceListSwipeAction) => {
    if (action.type === 'danger') {
      setConfirming(action)
      return
    }
    onOpenChange(false)
    action.onAction()
  }

  const stretched = -offset > actionsWidth
  const revealed = open || offset < 0

  return (
    <div
      ref={rootRef}
      className="relative touch-pan-y overflow-hidden"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onClickCapture={onClickCapture}
    >
      <div className={clsx(!dragging && 'transition-transform duration-200 ease-out')} style={{ transform: `translateX(${offset}px)` }}>
        {children}
      </div>
      {/* The actions slide in from the right edge alongside the item; on a full swipe the danger button grows */}
      <div
        aria-hidden={!revealed}
        className={clsx('absolute inset-y-0 right-0 flex', !dragging && 'transition-transform duration-200 ease-out')}
        style={{ width: Math.max(actionsWidth, -offset), transform: `translateX(${Math.max(0, actionsWidth + offset)}px)` }}
      >
        <div ref={innerRef} className={clsx('flex h-full', stretched ? 'w-full' : 'w-max')}>
          {actions.map((action) => {
            const Icon = action.icon
            return (
              <button
                key={action.id}
                type="button"
                tabIndex={revealed ? 0 : -1}
                onClick={() => run(action)}
                className={clsx(
                  'flex h-full cursor-pointer flex-col items-center justify-center gap-0.5 px-control-padding-x-md typo-control-button-md whitespace-nowrap',
                  'outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-line-brand',
                  typeClasses[action.type ?? 'default'],
                  stretched && action === danger ? 'flex-1' : 'shrink-0',
                )}
              >
                {Icon && <Icon aria-hidden="true" className="size-icon-size-md shrink-0" />}
                {action.label}
              </button>
            )
          })}
        </div>
      </div>
      {confirming && (
        <StatusModal
          open
          state="warning"
          title={confirming.confirm?.title ?? `${confirming.label}?`}
          description={confirming.confirm?.description ?? ''}
          secondaryLabel={confirming.confirm?.cancelLabel}
          action={{
            label: confirming.confirm?.confirmLabel ?? confirming.label,
            destructive: true,
            onClick: () => {
              const action = confirming
              setConfirming(null)
              onOpenChange(false)
              action.onAction()
            },
          }}
          onClose={() => {
            setConfirming(null)
            onOpenChange(false)
          }}
        />
      )}
    </div>
  )
}
