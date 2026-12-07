'use client'

import { useState, type KeyboardEvent } from 'react'
import { Field, Label } from '@headlessui/react'
import clsx from 'clsx'
import { IconGripVertical } from '../../icons'
import { Checkbox } from '../checkbox/Checkbox'
import type { TableTexts } from './Table'

export type TableColumnListEntry = { id: string; header: string; visible: boolean; canHide: boolean }

type TableColumnListProps = {
  /** All columns in their current order. */
  columns: TableColumnListEntry[]
  onToggle: (id: string, visible: boolean) => void
  /** Moves a column to a new index in the order. */
  onMove: (id: string, index: number) => void
  texts: TableTexts
}

/**
 * Column list of the Table: show and hide columns, and reorder them by dragging the grip or with Alt + ↑/↓ on it.
 * Not in Figma yet (see figma_gaps of the Table).
 */
export function TableColumnList({ columns, onToggle, onMove, texts }: TableColumnListProps) {
  const [dragged, setDragged] = useState<string | null>(null)
  const [target, setTarget] = useState<number | null>(null)
  const visibleCount = columns.filter((c) => c.visible).length

  function onGripKeyDown(event: KeyboardEvent, id: string, index: number) {
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
    event.preventDefault()
    const next = event.key === 'ArrowUp' ? index - 1 : index + 1
    if (next >= 0 && next < columns.length) onMove(id, next)
  }

  return (
    <ul aria-label={texts.columns} className="flex max-h-96 flex-col overflow-auto py-1">
      {columns.map((column, index) => {
        const lastVisible = column.visible && visibleCount === 1
        return (
          <li
            key={column.id}
            draggable
            onDragStart={(e) => {
              setDragged(column.id)
              e.dataTransfer.effectAllowed = 'move'
            }}
            onDragOver={(e) => {
              if (!dragged) return
              e.preventDefault()
              setTarget(index)
            }}
            onDragEnd={() => (setDragged(null), setTarget(null))}
            onDrop={(e) => {
              e.preventDefault()
              if (dragged) onMove(dragged, index)
              setDragged(null)
              setTarget(null)
            }}
            className={clsx(
              'flex min-h-control-height-sm items-center gap-control-gap-md px-control-padding-x-md py-row-padding-y',
              target === index && dragged !== column.id && 'bg-overlay-hover',
              dragged === column.id && 'opacity-50',
            )}
          >
            <button
              type="button"
              aria-label={texts.moveColumn(column.header)}
              onKeyDown={(e) => onGripKeyDown(e, column.id, index)}
              className={clsx(
                'inline-flex shrink-0 cursor-grab items-center rounded-sm text-fg-subtle',
                'outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-brand',
              )}
            >
              <IconGripVertical aria-hidden="true" className="size-icon-size-sm" />
            </button>
            <Field disabled={lastVisible || !column.canHide} className="flex min-w-0 flex-1 items-center gap-control-gap-md">
              <Checkbox checked={column.visible} onChange={(visible) => onToggle(column.id, visible)} />
              <Label className="min-w-0 flex-1 truncate typo-control-button-md text-fg-default data-disabled:text-fg-disabled">
                {column.header}
              </Label>
            </Field>
          </li>
        )
      })}
    </ul>
  )
}
