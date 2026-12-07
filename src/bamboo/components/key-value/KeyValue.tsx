'use client'

import { useLayoutEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import type { IconComponent } from '../../types/icon'
import { Tooltip } from '../tooltip/Tooltip'

export type KeyValueOrientation = 'vertical' | 'horizontal'
export type KeyValueSize = 'md' | 'sm'

export type KeyValueProps = {
  /** Figma: Label. */
  label: string
  /** Figma: Value. Empty values are shown as "–". */
  value?: string | number | null
  /** Figma: Orientation. Vertical when Key values stand side by side, Horizontal when they are stacked as a list. */
  orientation?: KeyValueOrientation
  /** Figma: Size. Md on pages, Sm in cards and areas with little space. */
  size?: KeyValueSize
  /** Figma: Show icon + Icon. Describes the kind of value; in a group either all Key values have one or none. */
  icon?: IconComponent
  className?: string
}

const sizeClasses: Record<KeyValueSize, { label: string; value: string }> = {
  md: { label: 'typo-body-md-strong', value: 'typo-body-md' },
  sm: { label: 'typo-body-sm-strong', value: 'typo-body-sm' },
}

const orientationClasses: Record<KeyValueOrientation, Record<KeyValueSize, string>> = {
  vertical: { md: 'flex-col gap-gap-tight', sm: 'flex-col gap-gap-tight' },
  horizontal: { md: 'items-center gap-gap-group', sm: 'items-center gap-gap-cluster' },
}

/**
 * Shows a single read-only value with its label, e.g. in a card or in a row of key figures.
 * Place a group of Key values inside one `<dl>`. Several records with the same fields or values
 * in a Panel → Table. Editable values → InputField.
 */
export function KeyValue({ label, value, orientation = 'vertical', size = 'md', icon: Icon, className }: KeyValueProps) {
  const s = sizeClasses[size]
  const horizontal = orientation === 'horizontal'
  const text = value === undefined || value === null || value === '' ? '–' : String(value)

  // Horizontal values stay on one line; show the full value in a tooltip only when it is cut
  const valueRef = useRef<HTMLElement>(null)
  const [cut, setCut] = useState(false)
  useLayoutEffect(() => {
    const el = valueRef.current
    if (!el || !horizontal) {
      setCut(false)
      return
    }
    const update = () => setCut(el.scrollWidth > el.clientWidth)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
    // The value element is re-mounted when the tooltip is added, so observe it again
  }, [horizontal, text, cut])

  const line = (
    <span ref={valueRef} className="min-w-0 truncate">
      {text}
    </span>
  )

  return (
    <div className={clsx('flex min-w-0 text-fg-default', orientationClasses[orientation][size], className)}>
      <dt className={clsx('flex shrink-0 items-center gap-gap-tight', s.label)}>
        {Icon && <Icon aria-hidden="true" className="size-icon-size-sm shrink-0 text-fg-subtle" />}
        {label}
      </dt>
      <dd className={clsx('min-w-0', s.value, horizontal ? 'flex' : 'break-words')}>
        {!horizontal ? text : cut ? <Tooltip content={text} className="min-w-0">{line}</Tooltip> : line}
      </dd>
    </div>
  )
}
