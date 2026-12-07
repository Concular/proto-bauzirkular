'use client'

import { useState, type ReactNode } from 'react'
import {
  autoUpdate,
  flip,
  FloatingPortal,
  offset,
  shift,
  useDismiss,
  useFloating,
  useFocus,
  useHover,
  useInteractions,
} from '@floating-ui/react'
import clsx from 'clsx'

type TooltipProps = {
  /** Text in the tooltip. */
  content: string
  /** Element the tooltip is attached to. Must be focusable so the tooltip also appears via keyboard. */
  children: ReactNode
  /** Preferred side; flips to the opposite side when there is no room. `right` for elements in a narrow column, e.g. the Navigation rail. */
  placement?: 'top' | 'right'
  /** Suppresses the tooltip, e.g. while a table cell's text is not truncated. */
  disabled?: boolean
  className?: string
}

/**
 * Provisional tooltip – not in Figma yet (see figma_gaps of the Icon Button).
 * Appears on hover and keyboard focus, above the element (or at `placement`), and flips or shifts to stay on screen.
 * Rendered in a portal so scroll containers and popups do not clip it. Purely visual (aria-hidden):
 * the accessible name must be on the element itself (aria-label).
 */
export function Tooltip({ content, children, placement = 'top', disabled = false, className }: TooltipProps) {
  const [open, setOpen] = useState(false)
  const { refs, floatingStyles, context } = useFloating({
    open,
    onOpenChange: setOpen,
    placement,
    middleware: [offset(6), flip(), shift({ padding: 8 })],
    whileElementsMounted: autoUpdate,
  })
  const { getReferenceProps, getFloatingProps } = useInteractions([useHover(context), useFocus(context), useDismiss(context)])

  return (
    <span ref={refs.setReference} {...getReferenceProps()} className={clsx('relative inline-flex', className)}>
      {children}
      {open && !disabled && (
        <FloatingPortal>
          <span
            ref={refs.setFloating}
            style={floatingStyles}
            {...getFloatingProps()}
            aria-hidden="true"
            className={clsx(
              // TODO: z-50 until the z-index layer tokens exist; above Menu (z-20) and Status modal (z-40)
              'pointer-events-none z-50 w-max max-w-overlay-tooltip-max-width',
              'rounded-md bg-inverse px-2 py-1 typo-body-sm text-fg-inverse shadow-md',
            )}
          >
            {content}
          </span>
        </FloatingPortal>
      )}
    </span>
  )
}
