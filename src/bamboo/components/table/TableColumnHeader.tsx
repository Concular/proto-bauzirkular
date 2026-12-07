'use client'

import { useState, type CSSProperties } from 'react'
import clsx from 'clsx'
import type { Header, RowData } from '@tanstack/react-table'
import { IconArrowDown, IconArrowUp, IconChevronDown, IconCustomGrouping, IconEyeOff, IconSortAscending, IconSortDescending } from '../../icons'
import { IconButton } from '../icon-button/IconButton'
import { Menu } from '../menu/Menu'
import { TruncatedText } from './TableCell'
import type { TableColumn, TableCoreFeatures, TableTexts } from './Table'

const DRAG_TYPE = 'application/x-bamboo-table-column'

type TableColumnHeaderProps<T extends RowData> = {
  header: Header<TableCoreFeatures, T, unknown>
  column: TableColumn<T>
  /** The only visible column cannot be hidden. */
  lastVisible: boolean
  /** The rows are grouped by this column. */
  grouped: boolean
  onToggleGrouping: () => void
  /** A column header was dropped on this one; `after` = on its right half. */
  onDropColumn: (id: string, after: boolean) => void
  texts: TableTexts
  style: CSSProperties
}

/** Figma: Table / Header / Column header / Text – name, unit, sort arrow, column Menu and the resize edge. */
export function TableColumnHeader<T extends RowData>({
  header,
  column,
  lastVisible,
  grouped,
  onToggleGrouping,
  onDropColumn,
  texts,
  style,
}: TableColumnHeaderProps<T>) {
  // Reorder by dragging the name; the drop side shows as a brand line
  const [drop, setDrop] = useState<'before' | 'after' | null>(null)
  const sorted = header.column.getIsSorted()
  const resizing = header.column.getIsResizing()
  const SortIcon = sorted === 'asc' ? IconArrowUp : IconArrowDown
  const resizeHandler = header.getResizeHandler()

  return (
    <th
      scope="col"
      aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : undefined}
      style={style}
      data-drop={drop ?? undefined}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(DRAG_TYPE)) return
        e.preventDefault()
        const rect = e.currentTarget.getBoundingClientRect()
        setDrop(e.clientX > rect.left + rect.width / 2 ? 'after' : 'before')
      }}
      onDragLeave={() => setDrop(null)}
      onDrop={(e) => {
        const id = e.dataTransfer.getData(DRAG_TYPE)
        if (id && id !== header.column.id) onDropColumn(id, drop === 'after')
        setDrop(null)
      }}
      className={clsx(
        'relative flex min-h-row-height min-w-0 items-center gap-control-gap-md border-l border-line-default first:border-l-0',
        'px-control-padding-x-lg py-row-padding-y text-left',
        'before:pointer-events-none before:absolute before:inset-y-0 before:z-10 before:hidden before:w-0.5 before:bg-(--color-line-brand)',
        'data-[drop=before]:before:block data-[drop=before]:before:-left-px data-[drop=after]:before:block data-[drop=after]:before:-right-px',
      )}
    >
      <span
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(DRAG_TYPE, header.column.id)
          e.dataTransfer.effectAllowed = 'move'
        }}
        className={clsx('flex min-w-0 flex-1 cursor-grab flex-col gap-control-gap-xs', column.type === 'number' && 'items-end text-right')}
      >
        <span className="flex max-w-full items-center gap-gap-tight typo-data-header text-fg-default">
          <TruncatedText text={column.header} />
          {sorted && <SortIcon aria-hidden="true" className="size-icon-size-sm shrink-0" />}
        </span>
        {column.unit && <span className="typo-data-header text-fg-subtle">{column.unit}</span>}
      </span>
      <Menu
        label={texts.columnMenu(column.header)}
        align="end"
        trigger={<IconButton icon={IconChevronDown} label={texts.columnMenu(column.header)} variant="ghost" size="s" />}
        groups={[
          {
            items: [
              {
                id: 'sort-asc',
                label: texts.sortAscending,
                icon: IconSortAscending,
                selected: sorted === 'asc',
                disabled: !header.column.getCanSort(),
                onSelect: () => header.column.toggleSorting(false),
              },
              {
                id: 'sort-desc',
                label: texts.sortDescending,
                icon: IconSortDescending,
                selected: sorted === 'desc',
                disabled: !header.column.getCanSort(),
                onSelect: () => header.column.toggleSorting(true),
              },
            ],
          },
          {
            items: [
              {
                id: 'group',
                label: grouped ? texts.ungroup : texts.groupBy,
                icon: IconCustomGrouping,
                selected: grouped,
                onSelect: onToggleGrouping,
              },
            ],
          },
          {
            items: [
              {
                id: 'hide',
                label: texts.hideColumn,
                icon: IconEyeOff,
                disabled: lastVisible || !header.column.getCanHide(),
                disabledReason: lastVisible ? texts.hideLastColumnReason : undefined,
                onSelect: () => header.column.toggleVisibility(false),
              },
            ],
          },
        ]}
      />
      {header.column.getCanResize() && (
        // The edge turns brand-colored on hover and while dragging; double-click resets the width
        <span
          aria-hidden="true"
          data-resizing={resizing || undefined}
          onMouseDown={resizeHandler}
          onTouchStart={resizeHandler}
          onDoubleClick={() => header.column.resetSize()}
          className={clsx(
            'absolute inset-y-0 -right-0.5 z-10 w-1 cursor-col-resize touch-none select-none',
            'hover:bg-(--color-line-brand) data-resizing:bg-(--color-line-brand)',
          )}
        />
      )}
    </th>
  )
}
