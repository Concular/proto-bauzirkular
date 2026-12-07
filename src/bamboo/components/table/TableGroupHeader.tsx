'use client'

import type { CSSProperties, Ref } from 'react'
import clsx from 'clsx'
import type { Row, RowData } from '@tanstack/react-table'
import { IconChevronDown, IconChevronRight, IconSum } from '../../icons'
import { Checkbox } from '../checkbox/Checkbox'
import { Chip } from '../chip/Chip'
import { IconButton } from '../icon-button/IconButton'
import { displayValue, formatNumber, TruncatedText } from './TableCell'
import type { TableAggregation, TableColumn, TableCoreFeatures, TableTexts } from './Table'

export type TableGroup<T extends RowData> = {
  /** Shared values of the grouped columns, e.g. "Beton · KG 330". */
  key: string
  rows: Row<TableCoreFeatures, T>[]
}

type TableGroupHeaderProps<T extends RowData> = {
  group: TableGroup<T>
  /** Visible columns in their current order, with their width. */
  columns: { column: TableColumn<T>; style: CSSProperties }[]
  /** Server values per column id for the whole group; `undefined` = still loading. Without `serverSide` the loaded rows are aggregated. */
  summary?: Record<string, number | null | undefined>
  serverSide: boolean
  collapsed: boolean
  onToggle: () => void
  selection?: { checked: boolean; indeterminate: boolean; onChange: () => void; style: CSSProperties }
  texts: TableTexts
  style: CSSProperties
  dataIndex: number
  measureRef: Ref<HTMLTableRowElement>
}

function aggregate(values: number[], fn: TableAggregation): number | null {
  if (values.length === 0) return null
  switch (fn) {
    case 'sum':
      return values.reduce((a, b) => a + b, 0)
    case 'average':
      return values.reduce((a, b) => a + b, 0) / values.length
    case 'min':
      return Math.min(...values)
    case 'max':
      return Math.max(...values)
    case 'median': {
      const sorted = [...values].sort((a, b) => a - b)
      const mid = Math.floor(sorted.length / 2)
      return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
    }
  }
}

/** Figma: Table / Group / Header – chevron, group selection and one aggregation per column. */
export function TableGroupHeader<T extends RowData>({
  group,
  columns,
  summary,
  serverSide,
  collapsed,
  onToggle,
  selection,
  texts,
  style,
  dataIndex,
  measureRef,
}: TableGroupHeaderProps<T>) {
  const originals = group.rows.map((r) => r.original)

  function renderCell(column: TableColumn<T>) {
    if (column.type === 'number' && column.aggregation) {
      const fn = column.aggregation
      if (serverSide && summary?.[column.id] === undefined) {
        return <span className="block h-4 w-1/2 rounded-sm bg-neutral motion-safe:animate-pulse" />
      }
      const value = serverSide
        ? summary?.[column.id]
        : aggregate(originals.map((r) => column.value(r)).filter((v): v is number => v != null), fn)
      if (value == null) return null
      return (
        <span className="flex items-center gap-gap-tight typo-data-header text-fg-default">
          <span className="sr-only">{texts.aggregation[fn]}:</span>
          {fn !== 'sum' && (
            <span aria-hidden="true" className="text-fg-subtle">
              {texts.aggregationShort[fn]}
            </span>
          )}
          <span className="tabular-nums">{formatNumber(value, column.fractionDigits ?? 2)}</span>
          {fn === 'sum' && <IconSum aria-hidden="true" className="size-icon-size-sm shrink-0 text-fg-subtle" />}
        </span>
      )
    }
    // Text, status, date and numbers without aggregation: only a value that all objects of the group share
    const first = displayValue(column, originals[0])
    if (!first || originals.some((r) => displayValue(column, r) !== first)) return null
    if (column.type === 'status') return <Chip label={first} status={column.status(originals[0])} size="xs" />
    return <TruncatedText text={first} className="typo-data-header text-fg-default" />
  }

  const ChevronIcon = collapsed ? IconChevronRight : IconChevronDown
  return (
    <tr ref={measureRef} data-index={dataIndex} style={style} className="flex w-full border-b border-line-default bg-sunken">
      {selection && (
        // Figma: Group / Header / Selection – selects every row of the group, also collapsed ones
        <td style={selection.style} className="sticky left-0 z-10 flex items-center justify-center border-r border-line-default bg-sunken [&+*]:border-l-0">
          <Checkbox
            aria-label={texts.selectGroup(group.key)}
            checked={selection.checked}
            indeterminate={selection.indeterminate}
            onChange={selection.onChange}
          />
        </td>
      )}
      {columns.map(({ column, style: cellStyle }, i) => (
        <td
          key={column.id}
          style={cellStyle}
          className={clsx(
            'flex min-h-row-height min-w-0 items-center gap-control-gap-md border-l border-line-default first:border-l-0',
            'px-control-padding-x-lg py-row-padding-y',
            column.type === 'number' && i > 0 && 'justify-end',
          )}
        >
          {i === 0 && (
            <IconButton
              icon={ChevronIcon}
              label={collapsed ? texts.expandGroup(group.key) : texts.collapseGroup(group.key)}
              aria-expanded={!collapsed}
              variant="ghost"
              size="s"
              onClick={onToggle}
            />
          )}
          <span className={clsx('flex min-w-0', column.type === 'number' && 'flex-1 justify-end')}>{renderCell(column)}</span>
        </td>
      ))}
    </tr>
  )
}
