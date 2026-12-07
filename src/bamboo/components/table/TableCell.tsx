'use client'

import { useRef, useState } from 'react'
import clsx from 'clsx'
import { Chip } from '../chip/Chip'
import { Tooltip } from '../tooltip/Tooltip'
import type { TableColumn } from './Table'

const numberFormat = new Map<number, Intl.NumberFormat>()
function formatNumber(value: number, fractionDigits: number) {
  let format = numberFormat.get(fractionDigits)
  if (!format) {
    format = new Intl.NumberFormat('de-DE', { maximumFractionDigits: fractionDigits })
    numberFormat.set(fractionDigits, format)
  }
  return format.format(value)
}

const dateFormat = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })

/** Shown text of a cell, e.g. for group keys and the shared values in a group header. Empty string = no value. */
export function displayValue<T>(column: TableColumn<T>, row: T): string {
  switch (column.type) {
    case 'number': {
      const value = column.value(row)
      return value == null ? '' : formatNumber(value, column.fractionDigits ?? 2)
    }
    case 'date': {
      const value = column.value(row)
      return value == null ? '' : dateFormat.format(new Date(value))
    }
    default:
      return column.value(row) ?? ''
  }
}

export { formatNumber }

/** One line with … – the full text appears in a Tooltip, but only when it is actually cut off. */
export function TruncatedText({ text, className }: { text: string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [truncated, setTruncated] = useState(false)
  return (
    <Tooltip content={text} disabled={!truncated} className="min-w-0 max-w-full">
      <span
        ref={ref}
        onMouseEnter={() => setTruncated(!!ref.current && ref.current.scrollWidth > ref.current.clientWidth)}
        className={clsx('block truncate', className)}
      >
        {text}
      </span>
    </Tooltip>
  )
}

/** Figma: Table / Row / Cell / Text. Renders the value of one cell according to the column type. */
export function TableCellContent<T>({ column, row }: { column: TableColumn<T>; row: T }) {
  switch (column.type) {
    case 'number': {
      const value = column.value(row)
      return value == null ? null : (
        <span className="typo-data-numeric text-fg-default">{formatNumber(value, column.fractionDigits ?? 2)}</span>
      )
    }
    case 'status': {
      const label = column.value(row)
      return label ? <Chip label={label} status={column.status(row)} size="xs" /> : null
    }
    case 'date': {
      const value = column.value(row)
      return value == null ? null : <span className="typo-data-cell text-fg-default">{dateFormat.format(new Date(value))}</span>
    }
    default: {
      const value = column.value(row)
      const subtitle = column.subtitle?.(row)
      return (
        <>
          {value && <TruncatedText text={value} className="typo-data-cell-strong text-fg-default" />}
          {subtitle && <TruncatedText text={subtitle} className="typo-data-cell text-fg-subtle" />}
        </>
      )
    }
  }
}

/** Value TanStack sorts by: text and status by their label, numbers as numbers, dates as Date. */
export function sortValue<T>(column: TableColumn<T>, row: T): string | number | Date | undefined {
  switch (column.type) {
    case 'number':
      return column.value(row) ?? undefined
    case 'date': {
      const value = column.value(row)
      return value == null ? undefined : new Date(value)
    }
    default:
      return column.value(row) || undefined
  }
}
