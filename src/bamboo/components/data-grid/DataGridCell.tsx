import type { CSSProperties, KeyboardEvent } from 'react'
import clsx from 'clsx'
import { IconRefresh } from '../../icons'
import { IconButton } from '../icon-button/IconButton'
import { Tooltip } from '../tooltip/Tooltip'
import { displayValue, TableCellContent, TruncatedText } from '../table/TableCell'
import type { TableColumn } from '../table/Table'

/** Figma: Data Grid / Row / Cell / Text – State. Hover and Focus are interaction states, not stored. */
export type DataGridCellState = 'editable' | 'readOnly' | 'disabled'

export type DataGridCellProps<T> = {
  column: TableColumn<T>
  row: T
  /** `rowId:columnId`, used to move the focus between cells. */
  cellId: string
  style: CSSProperties
  state: DataGridCellState
  /** Why the cell is Read only or Disabled, shown in a Tooltip. */
  reason?: string
  /** The cell is the grid's single Tab stop. */
  active: boolean
  /** Text in the editor while editing; `undefined` = not editing. */
  draft?: string
  /** Value that is saving or failed to save – shown instead of the row's value. */
  pendingValue?: string
  /** Invalid value (while editing) or server error (after saving). */
  error?: string
  /** The server rejected the value: shows "Erneut versuchen". */
  serverError: boolean
  onFocusCell: () => void
  onStartEdit: (initial?: string) => void
  onDraftChange: (draft: string) => void
  onCommit: (move: 'down' | 'right' | 'left' | null) => void
  onCancel: () => void
  onRetry: () => void
  onNavigate: (event: KeyboardEvent<HTMLTableCellElement>) => void
  retryLabel: string
}

/** One cell of the Data grid: shows the value, or an editor while editing. */
export function DataGridCell<T>({
  column,
  row,
  cellId,
  style,
  state,
  reason,
  active,
  draft,
  pendingValue,
  error,
  serverError,
  onFocusCell,
  onStartEdit,
  onDraftChange,
  onCommit,
  onCancel,
  onRetry,
  onNavigate,
  retryLabel,
}: DataGridCellProps<T>) {
  const editing = draft !== undefined
  const numeric = column.type === 'number'
  const text = pendingValue ?? displayValue(column, row)

  function onCellKeyDown(event: KeyboardEvent<HTMLTableCellElement>) {
    if (event.target !== event.currentTarget) return
    if (state === 'editable' && (event.key === 'Enter' || event.key === 'F2')) {
      event.preventDefault()
      onStartEdit()
      return
    }
    // Typing a character replaces the value
    if (state === 'editable' && event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault()
      onStartEdit(event.key)
      return
    }
    if (event.key === 'Escape') event.currentTarget.blur()
    onNavigate(event)
  }

  function onEditorKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') {
      event.preventDefault()
      onCommit('down')
    } else if (event.key === 'Tab') {
      event.preventDefault()
      onCommit(event.shiftKey ? 'left' : 'right')
    } else if (event.key === 'Escape') {
      // Discards and keeps the cell focused; the selection stays
      event.preventDefault()
      event.stopPropagation()
      onCancel()
    }
  }

  const content = editing ? (
    <Tooltip content={error ?? ''} disabled={!error} className="w-full">
      <input
        autoFocus
        aria-label={column.header}
        aria-invalid={!!error || undefined}
        inputMode={numeric ? 'decimal' : undefined}
        value={draft}
        onChange={(e) => onDraftChange(e.target.value)}
        onKeyDown={onEditorKeyDown}
        onBlur={() => onCommit(null)}
        className={clsx(
          'w-full min-w-0 bg-transparent outline-none typo-data-cell-strong',
          error ? 'text-fg-danger' : 'text-fg-default',
          numeric && 'text-right tabular-nums',
        )}
      />
    </Tooltip>
  ) : column.type === 'status' && pendingValue === undefined ? (
    <TableCellContent column={column} row={row} />
  ) : text ? (
    <TruncatedText
      text={text}
      className={clsx(
        'typo-data-cell-strong',
        numeric && 'tabular-nums',
        error ? 'text-fg-danger' : state === 'readOnly' ? 'text-fg-subtle' : 'text-fg-default',
      )}
    />
  ) : null

  return (
    <td
      role="gridcell"
      data-cell-id={cellId}
      tabIndex={state === 'disabled' ? undefined : active ? 0 : -1}
      aria-readonly={state !== 'editable' || undefined}
      aria-disabled={state === 'disabled' || undefined}
      aria-invalid={!!error || undefined}
      style={style}
      onClick={() => state !== 'disabled' && onFocusCell()}
      onDoubleClick={() => state === 'editable' && onStartEdit()}
      onKeyDown={editing ? undefined : onCellKeyDown}
      className={clsx(
        'relative flex min-h-row-height min-w-0 items-center gap-gap-tight border-l border-line-default first:border-l-0',
        'px-inset py-row-padding-y outline-none',
        numeric && 'justify-end text-right',
        // Figma: State – Hover, Focus, Editing, Error, Disabled, Read only
        state === 'editable' && !editing && !error && 'cursor-cell hover:bg-canvas',
        state === 'readOnly' && 'bg-canvas',
        state === 'disabled' && 'opacity-50',
        editing && 'bg-overlay-selected',
        error ? 'ring-1 ring-line-danger ring-inset' : editing ? 'ring-1 ring-line-brand ring-inset' : 'focus:ring-1 focus:ring-line-brand focus:ring-inset',
      )}
    >
      {reason && !editing ? (
        <Tooltip content={reason} className={clsx('min-w-0 max-w-full', numeric && 'justify-end')}>
          {content ?? <span className="h-4 w-8" />}
        </Tooltip>
      ) : error && !editing ? (
        <Tooltip content={error} className={clsx('min-w-0 max-w-full', numeric && 'justify-end')}>
          {content}
        </Tooltip>
      ) : (
        content
      )}
      {serverError && !editing && <IconButton icon={IconRefresh} label={retryLabel} variant="ghost" size="s" onClick={onRetry} />}
    </td>
  )
}
