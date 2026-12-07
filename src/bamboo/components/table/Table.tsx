'use client'

import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import clsx from 'clsx'
import { defaultRangeExtractor, useVirtualizer, type Range, type VirtualItem } from '@tanstack/react-virtual'
import {
  columnOrderingFeature,
  columnResizingFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  createColumnHelper,
  createSortedRowModel,
  rowSortingFeature,
  sortFn_basic,
  sortFn_datetime,
  sortFn_text,
  tableFeatures,
  useTable,
  type ColumnDef,
  type ColumnOrderState,
  type ColumnSizingState,
  type ColumnVisibilityState,
  type OnChangeFn,
  type RowData,
  type SortingState,
} from '@tanstack/react-table'
import type { IconComponent } from '../../types/icon'
import { IconAlertTriangle, IconArrowsSort, IconColumns3, IconCustomGrouping, IconDatabaseOff, IconDots, IconFilter, IconFilterOff } from '../../icons'
import { AlertText } from '../alert-text/AlertText'
import { BulkActionBar, type BulkActionBarProps } from '../bulk-action-bar/BulkActionBar'
import { Button } from '../button/Button'
import type { ButtonGroupItem } from '../button-group/ButtonGroup'
import { Checkbox } from '../checkbox/Checkbox'
import type { ChipStatus } from '../chip/Chip'
import { EmptyState, type EmptyStateAction } from '../empty-state/EmptyState'
import { IconButton } from '../icon-button/IconButton'
import { Menu } from '../menu/Menu'
import type { SegmentedControlProps } from '../segmented-control/SegmentedControl'
import { displayValue, sortValue, TableCellContent } from './TableCell'
import { TableColumnHeader } from './TableColumnHeader'
import { DataGridCell, type DataGridCellState } from '../data-grid/DataGridCell'
import { TableColumnList } from './TableColumnList'
import { TableGroupHeader, type TableGroup } from './TableGroupHeader'
import { TableToolbar, type TableRuleChip, type TableRuleType } from './TableToolbar'

type TableColumnBase = {
  /** Stable id; used for sorting, widths and visibility in saved views. */
  id: string
  /** Figma: Column header {title} – the column name. */
  header: string
  /** Figma: Column header {subtitle} – the unit, e.g. "kg CO₂e". Number cells then show the number only. */
  unit?: string
  /** Id of a column group from `columnGroups`, e.g. "Bauteil" or "Ökobilanz". */
  group?: string
  /** Initial width in px; users can resize it. Defaults depend on the type. */
  width?: number
  /** Can this column be sorted? Default true. */
  sortable?: boolean
}

/** Text with an optional subline (`subtitle`, e.g. the category). One line each, truncated with a Tooltip. */
export type TableTextColumn<T> = TableColumnBase & {
  type?: 'text'
  value: (row: T) => string | null | undefined
  subtitle?: (row: T) => string | null | undefined
}

/** Aggregation of a number column in the group header. */
export type TableAggregation = 'sum' | 'average' | 'median' | 'min' | 'max'

/** Number, right-aligned, de-DE format. The unit belongs in `unit`. */
export type TableNumberColumn<T> = TableColumnBase & {
  type: 'number'
  value: (row: T) => number | null | undefined
  /** Maximum decimals. Default 2. */
  fractionDigits?: number
  /** What the group header shows for this column. Without it the cell stays empty (unless all objects share the value). */
  aggregation?: TableAggregation
}

/** Status as a Chip. */
export type TableStatusColumn<T> = TableColumnBase & {
  type: 'status'
  value: (row: T) => string | null | undefined
  status: (row: T) => ChipStatus
}

/** Date as TT.MM.JJJJ. */
export type TableDateColumn<T> = TableColumnBase & {
  type: 'date'
  value: (row: T) => Date | string | null | undefined
}

export type TableColumn<T> = TableTextColumn<T> | TableNumberColumn<T> | TableStatusColumn<T> | TableDateColumn<T>

export type TableColumnGroup = {
  id: string
  /** Figma: Column header / Group header {title}. */
  label: string
  /** Figma: Column header / Group header Icon. */
  icon?: IconComponent
}

export type TableRowAction<T> = {
  id: string
  /** Accessible name and Tooltip. */
  label: string
  icon: IconComponent
  /** Destructive action, e.g. delete – shown in danger color inside the "Mehr" Menu. */
  danger?: boolean
  onSelect: (row: T) => void
}

export type TableEmptyContent = {
  description: string
  icon?: IconComponent
  action?: EmptyStateAction
}

/**
 * Selected rows. `all: true` = the header checkbox selected every object, including rows that are not loaded yet;
 * `except` lists the rows unchecked afterwards.
 */
export type TableSelection = { all: false; ids: string[] } | { all: true; except: string[] }

/** A button in the title (Figma: {primary_action}, {secondary_action}) or an action for the whole Table. */
export type TableAction = { label: string; onClick?: () => void; icon?: IconComponent }

/** Collection switch in the action bar, e.g. Komponenten / Bauprodukte. Each screen decides whether it needs one and what it switches. */
export type TableCollections = SegmentedControlProps<string>

/** Search in the action bar. It searches one column set by the screen, across the whole data set (server). */
export type TableSearch = { label: string; value: string; onChange: (value: string) => void; placeholder?: string }

/** An active filter rule from the screen, shown as a Chip "{property}: {operator} {value}". */
export type TableFilter = { id: string; property: string; operator: string; value: string; onEdit?: () => void; onRemove: () => void }

/** Figma: Chip overview / Style. */
export type TableChipStyle = 'horizontal' | 'vertical'

/** Actions for the selected rows, shown in the Bulk action bar. */
export type TableBulkActions = Pick<BulkActionBarProps, 'instance' | 'actions' | 'instantActions' | 'texts'>

/** UI strings of the Table. German defaults; replace for other languages. */
export type TableTexts = {
  footer: (loaded: string, total: string) => string
  /** Footer while the first batch loads and the total is not known yet. */
  loadingFirst: string
  loadMoreError: string
  noMatch: string
  resetFilters: string
  error: string
  retry: string
  columnMenu: (column: string) => string
  sortAscending: string
  sortDescending: string
  hideColumn: string
  hideLastColumnReason: string
  moreActions: string
  selectAll: string
  selectRow: (row: string) => string
  groupBy: string
  ungroup: string
  collapseGroup: (group: string) => string
  expandGroup: (group: string) => string
  selectGroup: (group: string) => string
  aggregation: Record<TableAggregation, string>
  /** Short marker before the value; the sum shows a Σ icon instead. */
  aggregationShort: Record<Exclude<TableAggregation, 'sum'>, string>
  tools: string
  grouping: string
  filtering: string
  sortingTool: string
  showDetails: string
  hideDetails: string
  columns: string
  moveColumn: (column: string) => string
  resetAll: string
  removeRule: (rule: string) => string
  removeSorting: string
  sortOrder: { asc: string; desc: string }
  ruleType: Record<TableRuleType, string>
  noRules: string
  chipStyle: string
  chipStyleHorizontal: string
  chipStyleVertical: string
}

export type TableProps<T extends RowData> = {
  /** Accessible name of the table, e.g. "Bauteile". */
  label: string
  /** Figma: Title {title}. Only when the Table is one section among others; as the main content of a page leave it out. */
  title?: string
  /** Figma: {subtitle} below the title, one line. */
  subtitle?: string
  /** Up to two Buttons in the title. */
  primaryAction?: TableAction
  secondaryAction?: TableAction
  /** Shows the action bar with Gruppieren, Sortieren, Details einblenden and the column list. Default true. */
  toolbar?: boolean
  collections?: TableCollections
  search?: TableSearch
  /** Shows "Filtern"; it opens the screen's filter popup (TODO: Filter popup missing from the design system). */
  onFilterClick?: () => void
  /** Active filter rules, shown as Chips in the chip overview. */
  filters?: TableFilter[]
  /** Further actions for the whole Table, e.g. export, as Icon buttons next to the Button group. */
  toolbarActions?: (TableAction & { icon: IconComponent })[]
  columns: TableColumn<T>[]
  /** Optional column groups shown as an extra header row above their columns. */
  columnGroups?: TableColumnGroup[]
  /** The loaded rows. */
  data: T[]
  /** Stable id of a row. Default: its index. */
  getRowId?: (row: T) => string
  /** Number of all objects, including the ones not loaded yet. Shown in the footer. Default: `data.length`. */
  total?: number
  /** Optional: what a row click does, e.g. open the detail page or a drawer. Without it a row only shows hover. */
  onRowClick?: (row: T) => void
  /**
   * Optional actions at the right edge of a row, visible on hover and keyboard focus. The first 3 are Icon buttons, the rest go into a "Mehr" Menu.
   * Not in Figma yet (TODO: Table / Row actions missing from the design system).
   */
  rowActions?: (row: T) => TableRowAction<T>[]
  /** Shows the selection column (fixed on the left). */
  selectable?: boolean
  /** Selected rows (controlled). Without it the Table keeps the selection itself. */
  selection?: TableSelection
  onSelectionChange?: (selection: TableSelection) => void
  /** Actions in the Bulk action bar, which floats above the grid while at least one row is selected. */
  bulkActions?: TableBulkActions
  /** Name of a row for the accessible name of its checkbox. Default: the value of the first text column. */
  rowLabel?: (row: T) => string
  /** Data is loading: skeleton rows when there are no rows yet, otherwise the shown rows are dimmed until the new result arrives. */
  loading?: boolean
  /**
   * Called shortly before the end of the loaded rows while fewer than `total` are loaded. Load the next batch
   * (batch size set by the screen, e.g. 50) and append it to `data`.
   */
  onLoadMore?: () => void
  /** The next batch is loading: skeleton rows at the end. */
  loadingMore?: boolean
  /** Loading the next batch failed: the loaded rows stay, the footer shows the error with "Erneut versuchen". */
  loadMoreError?: { description?: string; onRetry: () => void }
  /** Loading failed. Shows an Empty state in error tone with "Erneut versuchen". */
  error?: { description?: string; onRetry: () => void }
  /** Content when there are no objects at all. */
  empty: TableEmptyContent
  /** Search or filter is active. With no rows the Table then shows "no match" with "Filter zurücksetzen" instead of `empty`. */
  filtered?: boolean
  onResetFilters?: () => void
  /** Sorting (controlled). With `manualSorting` the server sorts the whole data set and `data` arrives sorted. */
  sorting?: SortingState
  onSortingChange?: OnChangeFn<SortingState>
  manualSorting?: boolean
  /** Column widths in px by column id (controlled), e.g. stored in a saved view. */
  columnSizing?: ColumnSizingState
  onColumnSizingChange?: OnChangeFn<ColumnSizingState>
  /** Column order as ids (controlled), e.g. stored in a saved view. Users reorder by dragging a column header or in the column list. */
  columnOrder?: ColumnOrderState
  onColumnOrderChange?: OnChangeFn<ColumnOrderState>
  /** Hidden columns as `{ [id]: false }` (controlled), e.g. stored in a saved view. */
  columnVisibility?: ColumnVisibilityState
  onColumnVisibilityChange?: OnChangeFn<ColumnVisibilityState>
  /**
   * Column ids to group by (controlled), e.g. stored in a saved view. Several columns form one combined group
   * ("Beton · KG 330"), never nested groups. Changing it clears the selection.
   */
  grouping?: string[]
  onGroupingChange?: (grouping: string[]) => void
  /** Keys of collapsed groups (controlled), e.g. stored per view. Groups start expanded. */
  collapsedGroups?: string[]
  onCollapsedGroupsChange?: (keys: string[]) => void
  /**
   * Aggregations of the whole group from the server, by group key and column id – covering all objects, not only the
   * loaded rows. A missing group shows a skeleton until it arrives. Without this prop the loaded rows are aggregated.
   */
  groupSummaries?: Record<string, Record<string, number | null>>
  texts?: Partial<TableTexts>
  className?: string
}

const defaultTexts: TableTexts = {
  footer: (loaded, total) => `${loaded} von ${total} Objekten wurden geladen`,
  loadingFirst: 'Objekte werden geladen …',
  loadMoreError: 'Weitere Objekte konnten nicht geladen werden.',
  noMatch: 'Keine Treffer für die aktuelle Suche oder die Filter.',
  resetFilters: 'Filter zurücksetzen',
  error: 'Die Daten konnten nicht geladen werden.',
  retry: 'Erneut versuchen',
  columnMenu: (column) => `Optionen für „${column}“`,
  sortAscending: 'Aufsteigend sortieren',
  sortDescending: 'Absteigend sortieren',
  hideColumn: 'Spalte ausblenden',
  hideLastColumnReason: 'Mindestens eine Spalte bleibt sichtbar',
  moreActions: 'Mehr',
  selectAll: 'Alle auswählen',
  selectRow: (row) => `„${row}“ auswählen`,
  groupBy: 'Nach dieser Spalte gruppieren',
  ungroup: 'Gruppierung nach dieser Spalte aufheben',
  collapseGroup: (group) => `Gruppe „${group}“ einklappen`,
  expandGroup: (group) => `Gruppe „${group}“ aufklappen`,
  selectGroup: (group) => `Gruppe „${group}“ auswählen`,
  aggregation: { sum: 'Summe', average: 'Durchschnitt', median: 'Median', min: 'Minimum', max: 'Maximum' },
  aggregationShort: { average: 'Ø', median: 'Median', min: 'Min', max: 'Max' },
  tools: 'Tabelle anpassen',
  grouping: 'Gruppieren',
  filtering: 'Filtern',
  sortingTool: 'Sortieren',
  showDetails: 'Details einblenden',
  hideDetails: 'Details ausblenden',
  columns: 'Spalten',
  moveColumn: (column) => `„${column}“ verschieben (Alt + Pfeiltasten)`,
  resetAll: 'Alle zurücksetzen',
  removeRule: (rule) => `„${rule}“ entfernen`,
  removeSorting: 'Sortierung entfernen',
  sortOrder: { asc: 'aufsteigend', desc: 'absteigend' },
  ruleType: { grouping: 'Gruppierung', filter: 'Filter', sorting: 'Sortierung' },
  noRules: 'Keine Gruppierung, Filter oder Sortierung aktiv.',
  chipStyle: 'Darstellung der Regeln',
  chipStyleHorizontal: 'In einer Zeile',
  chipStyleVertical: 'Untereinander',
}

const noSelection: TableSelection = { all: false, ids: [] }
// Checkbox plus inset on both sides and its right border, like Figma's Cell / Selection; follows the density.
// The border sits on the fixed column so it stays while the other columns scroll under it
const SELECTION_WIDTH = 'calc(2 * var(--spacing-inset) + 1rem + 1px)'
const selectionCellStyle: CSSProperties = { flex: '0 0 auto', width: SELECTION_WIDTH }

const features = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: { text: sortFn_text, basic: sortFn_basic, datetime: sortFn_datetime },
  columnSizingFeature,
  columnResizingFeature,
  columnVisibilityFeature,
  columnOrderingFeature,
})

/** Feature set of the shared Table core. */
export type TableCoreFeatures = typeof features

const defaultWidth: Record<NonNullable<TableColumn<unknown>['type']>, number> = { text: 240, number: 140, status: 160, date: 140 }
const sortFnByType = { text: 'text', number: 'basic', status: 'text', date: 'datetime' } as const
const SKELETON_ROWS = 8
const LOAD_MORE_SKELETON_ROWS = 3
// Rows before the end of the loaded rows at which the next batch is requested
const LOAD_MORE_THRESHOLD = 10
const MAX_ROW_ACTIONS = 3
// Comfortable row with subline; rows are measured after render
const ESTIMATED_ROW_HEIGHT = 61
const ESTIMATED_GROUP_HEIGHT = 49
const groupKeyCollator = new Intl.Collator('de-DE', { numeric: true })

type TableItem<T extends RowData> = { kind: 'group'; group: TableGroup<T> } | { kind: 'row'; row: TableGroup<T>['rows'][number] }
const countFormat = new Intl.NumberFormat('de-DE')

// Cells grow in proportion to their width when the table is narrower than its container
function cellStyle(size: number): CSSProperties {
  return { flex: `${size} 0 ${size}px` }
}

/** Inline editing of the Data grid; the Table core uses it when set. */
export type TableEditing<T> = {
  /** Saves one cell. A rejected promise shows the cell in State Error with "Erneut versuchen" (message: the error's message). */
  onCellChange: (row: T, columnId: string, value: string | number | Date | null) => void | Promise<void>
  /** Editable, Read only or Disabled, with the reason for the latter two. */
  cellState: (column: TableColumn<T>, row: T) => { state: DataGridCellState; reason?: string }
  /** Error message for an invalid value; the cell then stays in Editing. */
  validate: (column: TableColumn<T>, value: string | number | Date | null, row: T) => string | undefined
  texts: { invalidNumber: string; invalidDate: string; saveFailed: string; retry: string }
}

type CellRef = { rowId: string; columnId: string }
type SavedCell = { text: string; value: string | number | Date | null; error?: string }

// Text in the editor: numbers without thousands separators, dates as TT.MM.JJJJ
function editText<T>(column: TableColumn<T>, row: T): string {
  if (column.type === 'number') {
    const value = column.value(row)
    return value == null ? '' : value.toLocaleString('de-DE', { useGrouping: false, maximumFractionDigits: 20 })
  }
  return displayValue(column, row)
}

function parseEditText<T>(column: TableColumn<T>, text: string, texts: TableEditing<T>['texts']) {
  const trimmed = text.trim()
  if (column.type === 'number') {
    if (!trimmed) return { value: null }
    const value = Number(trimmed.replace(/\s|\./g, '').replace(',', '.'))
    return Number.isNaN(value) ? { error: texts.invalidNumber } : { value }
  }
  if (column.type === 'date') {
    if (!trimmed) return { value: null }
    const match = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(trimmed)
    const date = match ? new Date(Number(match[3]), Number(match[2]) - 1, Number(match[1])) : null
    return !date || date.getDate() !== Number(match![1]) ? { error: texts.invalidDate } : { value: date }
  }
  return { value: text }
}

/** Shared core of Table and Data grid. */
export function TableCore<T extends RowData>({
  label,
  title,
  subtitle,
  primaryAction,
  secondaryAction,
  toolbar = true,
  collections,
  search,
  onFilterClick,
  filters = [],
  toolbarActions,
  columns,
  columnGroups,
  data,
  getRowId,
  total,
  onRowClick,
  rowActions,
  selectable = false,
  selection,
  onSelectionChange,
  bulkActions,
  rowLabel,
  loading = false,
  onLoadMore,
  loadingMore = false,
  loadMoreError,
  error,
  empty,
  filtered = false,
  onResetFilters,
  sorting,
  onSortingChange,
  manualSorting = false,
  columnSizing,
  onColumnSizingChange,
  columnVisibility,
  onColumnVisibilityChange,
  columnOrder,
  onColumnOrderChange,
  grouping,
  onGroupingChange,
  collapsedGroups,
  onCollapsedGroupsChange,
  groupSummaries,
  texts: customTexts,
  className,
  editing,
}: TableProps<T> & { editing?: TableEditing<T> }) {
  const texts = { ...defaultTexts, ...customTexts }
  const scrollRef = useRef<HTMLDivElement>(null)
  const columnById = useMemo(() => new Map(columns.map((c) => [c.id, c])), [columns])

  const columnDefs = useMemo(() => {
    const helper = createColumnHelper<typeof features, T>()
    return columns.map((column): ColumnDef<TableCoreFeatures, T, unknown> =>
      helper.accessor((row: T): unknown => sortValue(column, row), {
        id: column.id,
        header: column.header,
        size: column.width ?? defaultWidth[column.type ?? 'text'],
        minSize: 80,
        enableSorting: column.sortable ?? true,
        sortFn: sortFnByType[column.type ?? 'text'],
        sortUndefined: 'last',
      }),
    )
  }, [columns])

  // Pass only the slices the screen controls; the others stay inside the table
  const [internalSorting, setInternalSorting] = useState<SortingState>([])
  const [internalSizing, setInternalSizing] = useState<ColumnSizingState>({})
  const [internalVisibility, setInternalVisibility] = useState<ColumnVisibilityState>({})
  const [internalOrder, setInternalOrder] = useState<ColumnOrderState>([])

  // Selection: ids, or "all except"; sorting and Esc clear it
  const [internalSelection, setInternalSelection] = useState<TableSelection>(noSelection)
  const currentSelection = selection ?? internalSelection
  const totalCount = total ?? data.length
  const selectionSet = useMemo(
    () => new Set(currentSelection.all ? currentSelection.except : currentSelection.ids),
    [currentSelection],
  )
  const selectedCount = currentSelection.all ? Math.max(totalCount - selectionSet.size, 0) : selectionSet.size
  const allSelected = totalCount > 0 && selectedCount === totalCount

  function setSelection(next: TableSelection) {
    if (selection === undefined) setInternalSelection(next)
    onSelectionChange?.(next)
  }
  function isSelected(id: string) {
    return currentSelection.all ? !selectionSet.has(id) : selectionSet.has(id)
  }
  function toggleRow(id: string) {
    const ids = new Set(selectionSet)
    if (ids.has(id)) ids.delete(id)
    else ids.add(id)
    if (!currentSelection.all) setSelection({ all: false, ids: [...ids] })
    else setSelection(ids.size >= totalCount ? noSelection : { all: true, except: [...ids] })
  }
  function clearSelection() {
    if (selectedCount > 0) setSelection(noSelection)
  }
  function setRowsSelected(ids: string[], selected: boolean) {
    const set = new Set(selectionSet)
    // In "all except" mode the set holds the unchecked rows, so selecting removes and deselecting adds
    for (const id of ids) {
      if (selected !== currentSelection.all) set.add(id)
      else set.delete(id)
    }
    if (!currentSelection.all) setSelection({ all: false, ids: [...set] })
    else setSelection(set.size >= totalCount ? noSelection : { all: true, except: [...set] })
  }

  // Grouping: one level; changing it clears the selection and expands all groups
  const [internalGrouping, setInternalGrouping] = useState<string[]>([])
  const currentGrouping = (grouping ?? internalGrouping).filter((id) => columnById.has(id))
  const [internalCollapsed, setInternalCollapsed] = useState<string[]>([])
  const collapsed = new Set(collapsedGroups ?? internalCollapsed)
  function setCollapsed(keys: string[]) {
    if (collapsedGroups === undefined) setInternalCollapsed(keys)
    onCollapsedGroupsChange?.(keys)
  }
  function setGrouping(next: string[]) {
    if (grouping === undefined) setInternalGrouping(next)
    onGroupingChange?.(next)
    setCollapsed([])
    clearSelection()
  }
  function toggleGrouping(id: string) {
    setGrouping(currentGrouping.includes(id) ? currentGrouping.filter((g) => g !== id) : [...currentGrouping, id])
  }
  const firstTextColumn = columns.find((c) => (c.type ?? 'text') === 'text') as TableTextColumn<T> | undefined
  const labelOf = (row: T, id: string) => rowLabel?.(row) ?? firstTextColumn?.value(row) ?? id

  const table = useTable({
    features,
    columns: columnDefs,
    data,
    getRowId: getRowId ? (row: T) => getRowId(row) : undefined,
    manualSorting,
    enableSortingRemoval: false,
    columnResizeMode: 'onChange',
    state: {
      sorting: sorting ?? internalSorting,
      columnSizing: columnSizing ?? internalSizing,
      columnVisibility: columnVisibility ?? internalVisibility,
      columnOrder: columnOrder ?? internalOrder,
    },
    onSortingChange: (updater) => {
      ;(onSortingChange ?? setInternalSorting)(updater)
      clearSelection()
    },
    onColumnSizingChange: onColumnSizingChange ?? setInternalSizing,
    onColumnVisibilityChange: onColumnVisibilityChange ?? setInternalVisibility,
    onColumnOrderChange: onColumnOrderChange ?? setInternalOrder,
  })

  // Column order: ids from the state, columns that are missing there keep their place at the end
  const currentOrder = columnOrder ?? internalOrder
  const orderedIds = [...currentOrder.filter((id) => columnById.has(id)), ...columns.map((c) => c.id).filter((id) => !currentOrder.includes(id))]
  function moveColumn(id: string, index: number) {
    const ids = orderedIds.filter((c) => c !== id)
    ids.splice(Math.max(0, Math.min(index, ids.length)), 0, id)
    table.setColumnOrder(ids)
  }

  // Search and filters are owned by the screen; any change to them clears the selection
  const filterKey = filters.map((f) => `${f.id}:${f.operator}:${f.value}`).join('|')
  const searchValue = search?.value
  const ruleKeyRef = useRef(`${searchValue}#${filterKey}`)
  useEffect(() => {
    const key = `${searchValue}#${filterKey}`
    if (key !== ruleKeyRef.current) clearSelection()
    ruleKeyRef.current = key
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchValue, filterKey])

  const rows = table.getRowModel().rows
  const headers = table.getFlatHeaders()
  const visibleCount = headers.length
  const currentSorting = sorting ?? internalSorting

  // Groups follow the sorting when it sorts by a grouped column, otherwise their key in ascending order
  const groups = useMemo(() => {
    if (currentGrouping.length === 0) return []
    const groupColumns = currentGrouping.map((id) => columnById.get(id)!)
    const byKey = new Map<string, TableGroup<T>>()
    for (const row of rows) {
      const key = groupColumns.map((c) => displayValue(c, row.original) || '–').join(' · ')
      const group = byKey.get(key)
      if (group) group.rows.push(row)
      else byKey.set(key, { key, rows: [row] })
    }
    const list = [...byKey.values()]
    const sortedByGroupColumn = currentSorting.some((s) => currentGrouping.includes(s.id))
    return sortedByGroupColumn ? list : list.sort((a, b) => groupKeyCollator.compare(a.key, b.key))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, currentGrouping.join(), columnById, currentSorting])

  const items = useMemo<TableItem<T>[]>(() => {
    if (groups.length === 0) return rows.map((row) => ({ kind: 'row', row }))
    return groups.flatMap((group) => [
      { kind: 'group' as const, group },
      ...(collapsed.has(group.key) ? [] : group.rows.map((row) => ({ kind: 'row' as const, row }))),
    ])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, groups, [...collapsed].join()])

  // The header of the current group sticks below the column header until the next group arrives
  const groupIndexes = useMemo(() => items.flatMap((item, i) => (item.kind === 'group' ? [i] : [])), [items])
  const activeGroupRef = useRef<number | undefined>(undefined)
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => (items[index].kind === 'group' ? ESTIMATED_GROUP_HEIGHT : ESTIMATED_ROW_HEIGHT),
    getItemKey: (index) => {
      const item = items[index]
      return item.kind === 'group' ? `group:${item.group.key}` : item.row.id
    },
    overscan: 8,
    rangeExtractor: (range: Range) => {
      activeGroupRef.current = [...groupIndexes].reverse().find((i) => range.startIndex >= i)
      const indexes = new Set(defaultRangeExtractor(range))
      if (activeGroupRef.current !== undefined) indexes.add(activeGroupRef.current)
      return [...indexes].sort((a, b) => a - b)
    },
  })

  // Read the virtual items first: their range extractor marks the active group, whose header must stay rendered
  const virtualItems = virtualizer.getVirtualItems()
  // Loads the next batch shortly before the end of the loaded rows; not while a batch loads or after it failed
  const lastVisibleIndex = virtualItems[virtualItems.length - 1]?.index ?? -1
  const canLoadMore = !!onLoadMore && !loading && !loadingMore && !loadMoreError && data.length < totalCount
  useEffect(() => {
    if (canLoadMore && items.length > 0 && lastVisibleIndex >= items.length - LOAD_MORE_THRESHOLD) onLoadMore?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canLoadMore, lastVisibleIndex, items.length])

  // Index of the group header item each item belongs to
  const groupOf = useMemo(() => {
    let current = -1
    return items.map((item, i) => (item.kind === 'group' ? (current = i) : current))
  }, [items])

  // Height of the column header, so a sticky group header sits right below it (it changes with column groups and density)
  const theadRef = useRef<HTMLTableSectionElement>(null)
  const [theadHeight, setTheadHeight] = useState(0)
  useEffect(() => {
    const el = theadRef.current
    if (!el) return
    const observer = new ResizeObserver(() => setTheadHeight(el.offsetHeight))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // Adjacent columns of the same group share one group header; split by reordering, each block gets its own.
  // Computed on every render (cheap), so the blocks follow column widths while resizing
  const groupBlocks = (() => {
    if (!columnGroups?.length) return []
    const blocks: { key: string; group?: TableColumnGroup; size: number; span: number }[] = []
    for (const header of headers) {
      const group = columnGroups.find((g) => g.id === columnById.get(header.column.id)?.group)
      const last = blocks[blocks.length - 1]
      if (last && last.group?.id === group?.id) {
        last.size += header.getSize()
        last.span += 1
      } else {
        blocks.push({ key: `${group?.id ?? 'none'}-${header.id}`, group, size: header.getSize(), span: 1 })
      }
    }
    return blocks
  })()

  const firstLoad = loading && rows.length === 0
  const reloading = loading && rows.length > 0
  const showEmpty = !loading && rows.length === 0

  function onRowKeyDown(event: KeyboardEvent<HTMLTableRowElement>, row: T) {
    if (event.key === 'Enter' && event.target === event.currentTarget) onRowClick?.(row)
  }

  // Toolbar: Button group (Gruppieren, Filtern, Sortieren, Details einblenden, column list) and the chip overview
  const toolbarRef = useRef<HTMLDivElement>(null)
  const [detailsShown, setDetailsShown] = useState(false)
  const [chipStyle, setChipStyle] = useState<TableChipStyle>('horizontal')
  const sortedBy = currentSorting[0]
  const setSortingState = (next: SortingState) => {
    ;(onSortingChange ?? setInternalSorting)(next)
    clearSelection()
  }
  // A Chip opens its rule for editing: for grouping and sorting that is the Menu of the matching tool
  const openTool = (toolLabel: string) =>
    [...(toolbarRef.current?.querySelectorAll('button') ?? [])].find((b) => b.textContent === toolLabel)?.click()

  const tools: ButtonGroupItem[] = !toolbar
    ? []
    : [
        {
          label: texts.grouping,
          icon: IconCustomGrouping,
          menu: [{ items: columns.map((c) => ({ id: c.id, label: c.header })) }],
          menuMultiple: { selected: currentGrouping, onApply: setGrouping },
        },
        ...(onFilterClick ? [{ label: texts.filtering, icon: IconFilter, onClick: onFilterClick }] : []),
        {
          label: texts.sortingTool,
          icon: IconArrowsSort,
          menu: [
            {
              items: columns
                .filter((c) => c.sortable ?? true)
                .map((c) => ({
                  id: c.id,
                  label: c.header,
                  selected: sortedBy?.id === c.id,
                  meta: sortedBy?.id === c.id ? texts.sortOrder[sortedBy.desc ? 'desc' : 'asc'] : undefined,
                  // First click ascending, the next click on the same column descending
                  onSelect: () => setSortingState([{ id: c.id, desc: sortedBy?.id === c.id ? !sortedBy.desc : false }]),
                })),
            },
            ...(sortedBy ? [{ items: [{ id: 'remove', label: texts.removeSorting, onSelect: () => setSortingState([]) }] }] : []),
          ],
        },
        { label: detailsShown ? texts.hideDetails : texts.showDetails, pressed: detailsShown, onClick: () => setDetailsShown(!detailsShown) },
        {
          label: texts.columns,
          icon: IconColumns3,
          iconOnly: true,
          panel: () => (
            <TableColumnList
              columns={orderedIds.map((id) => {
                const column = table.getColumn(id)
                return { id, header: columnById.get(id)!.header, visible: column?.getIsVisible() ?? true, canHide: column?.getCanHide() ?? true }
              })}
              onToggle={(id, visible) => table.getColumn(id)?.toggleVisibility(visible)}
              onMove={moveColumn}
              texts={texts}
            />
          ),
        },
      ]

  const rules: Record<TableRuleType, TableRuleChip[]> | undefined = detailsShown
    ? {
        grouping: currentGrouping.map((id) => ({
          key: id,
          label: columnById.get(id)!.header,
          onClick: () => openTool(texts.grouping),
          onRemove: () => toggleGrouping(id),
        })),
        filter: filters.map((f) => ({ key: f.id, label: `${f.property}: ${f.operator} ${f.value}`, onClick: f.onEdit, onRemove: f.onRemove })),
        sorting: currentSorting.map((sort, i) => ({
          key: sort.id,
          label: `${i + 1}: ${columnById.get(sort.id)?.header ?? sort.id} ${texts.sortOrder[sort.desc ? 'desc' : 'asc']}`,
          onClick: () => openTool(texts.sortingTool),
          onRemove: () => setSortingState(currentSorting.filter((s) => s.id !== sort.id)),
        })),
      }
    : undefined

  function resetAllRules() {
    if (currentGrouping.length > 0) setGrouping([])
    if (currentSorting.length > 0) setSortingState([])
    filters.forEach((f) => f.onRemove())
    onResetFilters?.()
  }

  // Inline editing (Data grid): one cell is the grid's single Tab stop. Arrows, Home and End move it (Disabled cells are
  // skipped); Enter, F2, double-click or typing edit it; Enter saves and moves down, Tab saves and moves right
  const [activeCell, setActiveCell] = useState<CellRef | null>(null)
  const [edit, setEdit] = useState<(CellRef & { draft: string; error?: string }) | null>(null)
  const editRef = useRef(edit)
  editRef.current = edit
  const [saved, setSaved] = useState<Record<string, SavedCell>>({})
  const focusRequested = useRef(false)
  const rowItemIndexes = useMemo(() => items.flatMap((item, i) => (item.kind === 'row' ? [i] : [])), [items])
  const visibleColumnIds = headers.map((h) => h.column.id)
  const rowOf = (rowId: string) => {
    const item = items.find((it) => it.kind === 'row' && it.row.id === rowId)
    return item?.kind === 'row' ? item.row : undefined
  }
  const stateOf = (columnId: string, row: T) => editing!.cellState(columnById.get(columnId)!, row)
  const cellKey = (ref: CellRef) => `${ref.rowId}:${ref.columnId}`

  // The Tab stop: the active cell, or the first cell that is not Disabled
  const tabStop =
    activeCell ??
    (() => {
      if (!editing) return null
      for (const index of rowItemIndexes.slice(0, 1)) {
        const item = items[index]
        if (item.kind !== 'row') continue
        const columnId = visibleColumnIds.find((id) => stateOf(id, item.row.original).state !== 'disabled')
        if (columnId) return { rowId: item.row.id, columnId }
      }
      return null
    })()

  function focusCell(ref: CellRef) {
    setActiveCell(ref)
    focusRequested.current = true
    const index = items.findIndex((it) => it.kind === 'row' && it.row.id === ref.rowId)
    if (index >= 0) virtualizer.scrollToIndex(index, { align: 'auto' })
  }
  useEffect(() => {
    if (!focusRequested.current || !activeCell || edit) return
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-cell-id="${CSS.escape(cellKey(activeCell))}"]`)
    if (el) {
      el.focus()
      focusRequested.current = false
    }
  })

  // Steps from the active cell; `fromColumn` starts the search there (Home/End)
  function moveActive(dRow: number, dCol: number, fromColumn?: number) {
    const from = editRef.current ?? activeCell
    if (!from) return
    let r = rowItemIndexes.indexOf(items.findIndex((it) => it.kind === 'row' && it.row.id === from.rowId))
    let c = fromColumn ?? visibleColumnIds.indexOf(from.columnId)
    while (true) {
      r += dRow
      c += dCol
      if (r < 0 || r >= rowItemIndexes.length || c < 0 || c >= visibleColumnIds.length) return
      const item = items[rowItemIndexes[r]]
      if (item.kind === 'row' && stateOf(visibleColumnIds[c], item.row.original).state !== 'disabled') {
        focusCell({ rowId: item.row.id, columnId: visibleColumnIds[c] })
        return
      }
    }
  }
  function onCellNavigate(event: KeyboardEvent<HTMLTableCellElement>) {
    const steps: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }
    if (steps[event.key]) {
      event.preventDefault()
      moveActive(...steps[event.key])
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      if (event.key === 'Home') moveActive(0, 1, -1)
      else moveActive(0, -1, visibleColumnIds.length)
    }
  }

  function startEdit(ref: CellRef, initial?: string) {
    const row = rowOf(ref.rowId)
    if (!row || stateOf(ref.columnId, row.original).state !== 'editable') return
    // Keys typed faster than the editor appears still land in it
    const current = editRef.current
    if (current && cellKey(current) === cellKey(ref)) {
      if (initial !== undefined) setEdit((e) => (e ? { ...e, draft: e.draft + initial } : e))
      return
    }
    setActiveCell(ref)
    const next = { ...ref, draft: initial ?? saved[cellKey(ref)]?.text ?? editText(columnById.get(ref.columnId)!, row.original) }
    editRef.current = next
    setEdit(next)
  }
  function save(ref: CellRef, row: T, text: string, value: SavedCell['value']) {
    const key = cellKey(ref)
    setSaved((all) => ({ ...all, [key]: { text, value } }))
    Promise.resolve()
      .then(() => editing!.onCellChange(row, ref.columnId, value))
      .then(
        () =>
          setSaved((all) => {
            const { [key]: _, ...rest } = all
            return rest
          }),
        (e: unknown) =>
          setSaved((all) => ({ ...all, [key]: { text, value, error: e instanceof Error && e.message ? e.message : editing!.texts.saveFailed } })),
      )
  }
  function commitEdit(move: 'down' | 'right' | 'left' | null) {
    const current = editRef.current
    if (!current || !editing) return
    const row = rowOf(current.rowId)
    const column = columnById.get(current.columnId)!
    if (!row) return
    const parsed = parseEditText(column, current.draft, editing.texts)
    const error = 'error' in parsed ? parsed.error : editing.validate(column, parsed.value ?? null, row.original)
    if (error) {
      setEdit({ ...current, error })
      return
    }
    editRef.current = null
    setEdit(null)
    const key = cellKey(current)
    if (current.draft !== editText(column, row.original) || saved[key]) save(current, row.original, current.draft, parsed.value ?? null)
    if (move === null) return
    focusRequested.current = true
    if (move === 'down') moveActive(1, 0)
    else moveActive(0, move === 'right' ? 1 : -1)
  }
  function cancelEdit() {
    editRef.current = null
    setEdit(null)
    focusRequested.current = true
  }

  function renderSkeletonRows(count: number) {
    return Array.from({ length: count }, (_, i) => (
      <tr key={i} aria-hidden="true" className="flex border-b border-line-default">
        {selectable && <td style={selectionCellStyle} className="sticky left-0 border-r border-line-default bg-surface [&+*]:border-l-0" />}
        {headers.map((header) => (
          <td
            key={header.id}
            style={cellStyle(header.getSize())}
            className="flex min-h-row-height items-center border-l border-line-default px-inset py-row-padding-y first:border-l-0"
          >
            <span className="block h-4 w-2/3 rounded-sm bg-neutral motion-safe:animate-pulse" />
          </td>
        ))}
      </tr>
    ))
  }

  // One item of the grid; `offset` = start of the block it is placed in
  function renderItem(item: VirtualItem, offset: number) {
    const entry = items[item.index]
    if (entry.kind === 'group') {
      const { group } = entry
      const ids = group.rows.map((r) => r.id)
      const selectedInGroup = ids.filter(isSelected).length
      return (
        <TableGroupHeader
          key={`group:${group.key}`}
          group={group}
          dataIndex={item.index}
          measureRef={virtualizer.measureElement}
          columns={headers.map((h) => ({ column: columnById.get(h.column.id)!, style: cellStyle(h.getSize()) }))}
          serverSide={groupSummaries !== undefined}
          summary={groupSummaries?.[group.key]}
          collapsed={collapsed.has(group.key)}
          onToggle={() =>
            setCollapsed(
              collapsed.has(group.key) ? [...collapsed].filter((k) => k !== group.key) : [...collapsed, group.key],
            )
          }
          selection={
            selectable
              ? {
                  checked: selectedInGroup === ids.length,
                  indeterminate: selectedInGroup > 0 && selectedInGroup < ids.length,
                  onChange: () => setRowsSelected(ids, selectedInGroup < ids.length),
                  style: selectionCellStyle,
                }
              : undefined
          }
          texts={texts}
          style={{ position: 'sticky', top: theadHeight, zIndex: 10 }}
        />
      )
    }
    const row = entry.row
    const actions = rowActions?.(row.original) ?? []
    const clickable = !!onRowClick
    return (
      <tr
        key={row.id}
        data-index={item.index}
        ref={virtualizer.measureElement}
        aria-rowindex={item.index + 1}
        tabIndex={!editing && (clickable || actions.length > 0) ? 0 : undefined}
        onClick={clickable ? () => onRowClick(row.original) : undefined}
        onKeyDown={clickable ? (e) => onRowKeyDown(e, row.original) : undefined}
        style={{ transform: `translateY(${item.start - offset}px)` }}
        className={clsx(
          'group/row absolute flex w-full border-b border-line-default bg-surface',
          // Hover overlay above the cells and row actions; clicks pass through. The Data grid shows hover per cell instead
          !editing &&
            'after:pointer-events-none after:absolute after:inset-0 after:z-10 after:bg-overlay-hover after:opacity-0 hover:after:opacity-100',
          'outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-line-brand',
          clickable && 'cursor-pointer',
        )}
      >
        {selectable && (
          // Figma: Row / Cell / Selection – fixed on the left while scrolling horizontally
          <td
            style={selectionCellStyle}
            className="sticky left-0 flex items-center justify-center border-r border-line-default bg-surface [&+*]:border-l-0"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.key !== 'Escape' && e.stopPropagation()}
          >
            <Checkbox
              aria-label={texts.selectRow(labelOf(row.original, row.id))}
              checked={isSelected(row.id)}
              onChange={() => toggleRow(row.id)}
            />
          </td>
        )}
        {row.getVisibleCells().map((cell) => {
          const column = columnById.get(cell.column.id)!
          if (editing) {
            const ref = { rowId: row.id, columnId: column.id }
            const key = cellKey(ref)
            const info = stateOf(column.id, row.original)
            const editingThis = edit?.rowId === row.id && edit.columnId === column.id
            return (
              <DataGridCell
                key={cell.id}
                column={column}
                row={row.original}
                cellId={key}
                style={cellStyle(cell.column.getSize())}
                state={info.state}
                reason={info.reason}
                active={tabStop?.rowId === row.id && tabStop.columnId === column.id}
                draft={editingThis ? edit.draft : undefined}
                pendingValue={saved[key]?.text}
                error={editingThis ? edit.error : saved[key]?.error}
                serverError={!!saved[key]?.error}
                onFocusCell={() => setActiveCell(ref)}
                onStartEdit={(initial) => startEdit(ref, initial)}
                onDraftChange={(draft) => setEdit((e) => (e ? { ...e, draft, error: undefined } : e))}
                onCommit={commitEdit}
                onCancel={cancelEdit}
                onRetry={() => saved[key] && save(ref, row.original, saved[key].text, saved[key].value)}
                onNavigate={onCellNavigate}
                retryLabel={editing.texts.retry}
              />
            )
          }
          return (
            <td
              key={cell.id}
              style={cellStyle(cell.column.getSize())}
              className={clsx(
                'flex min-h-row-height min-w-0 flex-col justify-center gap-gap-tight border-l border-line-default first:border-l-0',
                'px-inset py-row-padding-y',
                column.type === 'number' && 'items-end text-right',
                column.type === 'status' && 'items-start',
              )}
            >
              <TableCellContent column={column} row={row.original} />
            </td>
          )
        })}
        {actions.length > 0 && (
          // Sticks to the visible right edge, also while scrolling horizontally
          <td
            className="sticky right-0 w-0 p-0"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.key !== 'Escape' && e.stopPropagation()}
          >
            <span
              className={clsx(
                'absolute inset-y-0 right-0 flex items-center gap-gap-tight bg-surface px-inset',
                'opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 has-data-open:opacity-100',
              )}
            >
              {actions.slice(0, MAX_ROW_ACTIONS).map((action) => (
                <IconButton
                  key={action.id}
                  icon={action.icon}
                  label={action.label}
                  variant="ghost"
                  size="s"
                  onClick={() => action.onSelect(row.original)}
                />
              ))}
              {actions.length > MAX_ROW_ACTIONS && (
                <Menu
                  label={texts.moreActions}
                  align="end"
                  trigger={<IconButton icon={IconDots} label={texts.moreActions} variant="ghost" size="s" />}
                  groups={[
                    {
                      items: actions.slice(MAX_ROW_ACTIONS).map((action) => ({
                        id: action.id,
                        label: action.label,
                        icon: action.icon,
                        danger: action.danger,
                        onSelect: () => action.onSelect(row.original),
                      })),
                    },
                  ]}
                />
              )}
            </span>
          </td>
        )}
      </tr>
    )
  }

  const blockClasses = clsx('grid content-start transition-opacity', reloading && 'opacity-50')

  return (
    <div
      onKeyDown={(e) => {
        // Esc clears the selection – but not when it closes a Menu or Status modal (rendered in a portal outside the table)
        if (e.key === 'Escape' && !e.defaultPrevented && e.currentTarget.contains(e.target as Node)) clearSelection()
      }}
      className={clsx('flex min-h-0 flex-col border border-line-default bg-surface', className)}
    >
      <TableToolbar
        rootRef={toolbarRef}
        title={title}
        subtitle={subtitle}
        primaryAction={primaryAction}
        secondaryAction={secondaryAction}
        collections={collections}
        search={search}
        tools={tools}
        extraActions={toolbarActions}
        rules={rules}
        onResetAll={resetAllRules}
        chipStyle={chipStyle}
        onChipStyleChange={setChipStyle}
        texts={texts}
      />
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div ref={scrollRef} className="relative flex min-h-0 flex-1 flex-col overflow-auto">
          <table
            aria-label={label}
            role={editing ? 'grid' : undefined}
            aria-rowcount={total ?? data.length}
            aria-busy={loading || undefined}
            className="relative grid shrink-0 content-start"
            style={{
              minWidth: '100%',
              width: selectable ? `calc(${table.getTotalSize()}px + ${SELECTION_WIDTH})` : table.getTotalSize(),
            }}
          >
            <thead ref={theadRef} className="sticky top-0 z-20 grid bg-sunken">
              {groupBlocks.length > 0 && (
                <tr className="flex border-b border-line-default">
                  {selectable && <td aria-hidden="true" style={selectionCellStyle} className="sticky left-0 z-10 border-r border-line-default bg-sunken [&+*]:border-l-0" />}
                  {groupBlocks.map(({ key, group, size, span }) => (
                    <th
                      key={key}
                      scope="colgroup"
                      colSpan={span}
                      style={cellStyle(size)}
                      className={clsx(
                        'flex min-w-0 items-center gap-gap-cluster border-l border-line-default first:border-l-0',
                        'px-control-padding-x-lg py-row-padding-y text-left typo-meta-overline text-fg-subtlest',
                      )}
                    >
                      {group?.icon && <group.icon aria-hidden="true" className="size-icon-size-sm shrink-0" />}
                      {group && <span className="truncate">{group.label}</span>}
                    </th>
                  ))}
                </tr>
              )}
              <tr className="flex border-b border-line-default">
                {selectable && (
                  // Figma: Column header / Selection – selects really all objects, also the ones not loaded yet
                  <th scope="col" style={selectionCellStyle} className="sticky left-0 z-10 flex items-center justify-center border-r border-line-default bg-sunken [&+*]:border-l-0">
                    <Checkbox
                      aria-label={texts.selectAll}
                      checked={allSelected}
                      indeterminate={selectedCount > 0 && !allSelected}
                      disabled={totalCount === 0}
                      onChange={() => setSelection(allSelected ? noSelection : { all: true, except: [] })}
                    />
                  </th>
                )}
                {headers.map((header) => (
                  <TableColumnHeader
                    key={header.id}
                    header={header}
                    column={columnById.get(header.column.id)!}
                    lastVisible={visibleCount === 1}
                    grouped={currentGrouping.includes(header.column.id)}
                    onToggleGrouping={() => toggleGrouping(header.column.id)}
                    onDropColumn={(id, after) => {
                      const target = orderedIds.filter((c) => c !== id).indexOf(header.column.id)
                      moveColumn(id, after ? target + 1 : target)
                    }}
                    texts={texts}
                    style={cellStyle(header.getSize())}
                  />
                ))}
              </tr>
            </thead>

            {firstLoad ? (
              <tbody className="grid">{renderSkeletonRows(SKELETON_ROWS)}</tbody>
            ) : (
              groups.length > 0 ? (
                // One block per group: its header sticks inside the block, so the next block pushes it out natively.
                // An empty body in the flow keeps the height of all blocks
                [<tbody key="spacer" aria-hidden="true" style={{ height: virtualizer.getTotalSize() }} />, ...[...new Set(virtualItems.map((item) => groupOf[item.index]))].map((groupIndex) => {
                  const measurements = virtualizer.measurementsCache
                  const start = measurements[groupIndex].start
                  const next = groupIndexes[groupIndexes.indexOf(groupIndex) + 1]
                  const end = next === undefined ? virtualizer.getTotalSize() : measurements[next].start
                  return (
                    <tbody
                      key={measurements[groupIndex].key}
                      className={clsx('absolute left-0 w-full', blockClasses)}
                      style={{ top: theadHeight + start, height: end - start }}
                    >
                      {renderItem(measurements[groupIndex], start)}
                      {virtualItems
                        .filter((item) => groupOf[item.index] === groupIndex && item.index !== groupIndex)
                        .map((item) => renderItem(item, start))}
                    </tbody>
                  )
                })]
              ) : (
                <tbody className={clsx('relative', blockClasses)} style={{ height: virtualizer.getTotalSize() }}>
                  {virtualItems.map((item) => renderItem(item, 0))}
                </tbody>
              )
            )}
            {/* Skeleton rows at the end while the next batch loads */}
            {loadingMore && !firstLoad && <tbody className="grid">{renderSkeletonRows(LOAD_MORE_SKELETON_ROWS)}</tbody>}
          </table>

          {showEmpty && (
            <div className="flex flex-1 items-center justify-center p-inset">
              {error ? (
                <EmptyState
                  type="error"
                  icon={IconAlertTriangle}
                  description={error.description ?? texts.error}
                  primaryAction={{ label: texts.retry, onClick: error.onRetry }}
                />
              ) : filtered ? (
                <EmptyState
                  icon={IconFilterOff}
                  description={texts.noMatch}
                  primaryAction={onResetFilters ? { label: texts.resetFilters, onClick: onResetFilters } : undefined}
                />
              ) : (
                <EmptyState icon={empty.icon ?? IconDatabaseOff} description={empty.description} primaryAction={empty.action} />
              )}
            </div>
          )}
        </div>

        {bulkActions && selectedCount > 0 && (
          <div className="pointer-events-none absolute inset-x-0 bottom-inset z-30 flex justify-center">
            <BulkActionBar
              {...bulkActions}
              amount={selectedCount}
              all={currentSelection.all && selectedCount === totalCount}
              onClear={() => setSelection(noSelection)}
              className="pointer-events-auto"
            />
          </div>
        )}
      </div>

      {/* Figma: Table / Footer – always visible; a failed batch shows its error here, the loaded rows stay */}
      <div className="flex flex-wrap items-center gap-gap-group border-t border-line-default bg-sunken p-inset typo-body-sm text-fg-subtle">
        <span>{firstLoad && total === undefined ? texts.loadingFirst : texts.footer(countFormat.format(data.length), countFormat.format(totalCount))}</span>
        {loadMoreError && (
          <>
            <AlertText type="error" description={loadMoreError.description ?? texts.loadMoreError} />
            <Button variant="ghost" size="s" onClick={loadMoreError.onRetry}>
              {texts.retry}
            </Button>
          </>
        )}
      </div>
    </div>
  )
}

/**
 * Shows many objects of one kind with their properties side by side, so they can be compared, sorted and acted on.
 * Only the rows scroll; the column header stays. Rows are virtualized.
 * Desktop only – on mobile: TODO: Mobile counterpart of Table missing from the design system.
 * Editing cell values inline → Data grid. Few objects that are not compared column by column → list or cards.
 */
export function Table<T extends RowData>(props: TableProps<T>) {
  return <TableCore {...props} />
}
