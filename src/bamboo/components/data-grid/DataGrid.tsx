'use client'

import type { RowData } from '@tanstack/react-table'
import { TableCore, type TableColumn, type TableEditing, type TableProps } from '../table/Table'
import type { DataGridCellState } from './DataGridCell'

export type DataGridCellCondition = { state: Exclude<DataGridCellState, 'editable'>; reason: string }

/** Column of the Data grid: a Table column plus what can be edited. */
export type DataGridColumn<T> = TableColumn<T> & {
  /** Cells of this column can be edited inline (text, number, date). Without it the column is Read only. */
  editable?: boolean
  /** Why the column cannot be edited, shown in a Tooltip, e.g. "Berechnet aus Masse und Faktor". */
  readOnlyReason?: string
  /** Condition per cell: Read only or Disabled, always with the reason (Tooltip), e.g. "Wert aus EPD importiert". */
  cellState?: (row: T) => DataGridCellCondition | undefined
  /** Returns an error message for an invalid value; the cell stays in Editing until it is fixed or discarded with Esc. */
  validate?: (value: string | number | Date | null, row: T) => string | undefined
}

export type DataGridTexts = TableEditing<unknown>['texts']

export type DataGridProps<T extends RowData> = Omit<TableProps<T>, 'columns' | 'onRowClick'> & {
  columns: DataGridColumn<T>[]
  /**
   * Saves one edited cell (Enter, Tab or leaving the cell). Each cell is sent on its own. Return a promise: if it rejects,
   * the value stays visible in State Error with "Erneut versuchen" and the error's message.
   */
  onCellChange: (row: T, columnId: string, value: string | number | Date | null) => void | Promise<void>
  editTexts?: Partial<DataGridTexts>
}

const defaultEditTexts: DataGridTexts = {
  invalidNumber: 'Bitte eine Zahl eingeben, z. B. 1250,5',
  invalidDate: 'Bitte ein Datum im Format TT.MM.JJJJ eingeben',
  saveFailed: 'Der Wert konnte nicht gespeichert werden.',
  retry: 'Erneut versuchen',
}

/**
 * Everything the Table does, plus editing cell values inline, cell by cell, with the keyboard like a spreadsheet.
 * Values are only shown, not edited → Table.
 * Desktop only – on mobile: TODO: Mobile counterpart of Data grid missing from the design system.
 */
export function DataGrid<T extends RowData>({ columns, onCellChange, editTexts, ...props }: DataGridProps<T>) {
  const byId = new Map(columns.map((c) => [c.id, c]))
  const editing: TableEditing<T> = {
    onCellChange,
    texts: { ...defaultEditTexts, ...editTexts },
    cellState: (column, row) => {
      const def = byId.get(column.id)
      const condition = def?.cellState?.(row)
      if (condition) return condition
      // TODO: Dropdown missing from the design system – selection editor for status columns; until then they are Read only
      if (!def?.editable || column.type === 'status') return { state: 'readOnly', reason: def?.readOnlyReason }
      return { state: 'editable' }
    },
    validate: (column, value, row) => byId.get(column.id)?.validate?.(value, row),
  }
  return <TableCore {...props} columns={columns} editing={editing} />
}
