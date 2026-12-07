'use client'

import clsx from 'clsx'
import { useState } from 'react'
import { IconAdjustments, IconArrowBackUp, IconFilter, IconSection, IconSortAscending } from '../../icons'
import { BottomSheet, type BottomSheetGroup } from '../bottom-sheet/BottomSheet'
import { Chip } from '../chip/Chip'
import { IconButton } from '../icon-button/IconButton'

export type ListToolbarOption = { id: string; label: string }

export type ListToolbarFilter = {
  /** Stable id of the property. */
  id: string
  /** Property name, e.g. "Raum/Bereich". */
  label: string
  /** Values to filter by. */
  options: ListToolbarOption[]
  /** Most used property: when any filter is marked, only those show as Ghost chips; the rest stay in the Bottom sheet. */
  mostUsed?: boolean
}

/** The view of the list: one sort order, any number of groupings, one value per filter. */
export type ListToolbarView = {
  sort: string
  grouping: string[]
  filters: Record<string, string>
}

export type ListToolbarTexts = {
  configure: string
  sort: string
  group: string
  filter: string
  reset: string
  removeGrouping: string
  removeFilter: (label: string) => string
}

export type ListToolbarProps = {
  /** Current view. Changes come back through `onChange` – after the confirm button of the sheet, or at once from a chip's X. */
  value: ListToolbarView
  onChange: (view: ListToolbarView) => void
  /** The view "Ansicht zurücksetzen" goes back to. */
  defaultView: ListToolbarView
  /** Sort orders; a list always has one, so the sort chip is never removable. */
  sortOptions: ListToolbarOption[]
  /** Properties to group by. */
  groupOptions: ListToolbarOption[]
  /** Filterable properties, in the order of the Bottom sheet. */
  filters: ListToolbarFilter[]
  /** Subtitle of the "Ansicht konfigurieren" sheet, e.g. the audit name. */
  context?: string
  /** UI texts; German by default as in Figma. */
  texts?: Partial<ListToolbarTexts>
  className?: string
}

const defaultTexts: ListToolbarTexts = {
  configure: 'Ansicht konfigurieren',
  sort: 'Sortieren',
  group: 'Gruppieren',
  filter: 'Filtern',
  reset: 'Ansicht zurücksetzen',
  removeGrouping: 'Gruppierung entfernen',
  removeFilter: (label) => `Filter ${label} entfernen`,
}

const labelOf = (options: ListToolbarOption[], id: string | undefined) => options.find((o) => o.id === id)?.label

/**
 * Row above a list on mobile screens that groups, filters and sorts it: a config button for the view,
 * a sort chip, a group chip and filter chips. Holds only these three functions; the item count goes into the
 * Header / Mobile subtitle. Mobile only – on desktop the Table toolbar does this.
 * The screen places it above the list; it scrolls away when scrolling down and comes back when scrolling up.
 */
export function ListToolbar({
  value,
  onChange,
  defaultView,
  sortOptions,
  groupOptions,
  filters,
  context,
  texts: customTexts,
  className,
}: ListToolbarProps) {
  const texts = { ...defaultTexts, ...customTexts }
  // Open sheet: the sub-level it starts on ([] = top level); null = closed
  const [sheetPath, setSheetPath] = useState<string[] | null>(null)
  // Changes in the sheet apply only with its confirm button
  const [draft, setDraft] = useState(value)
  const openSheet = (path: string[]) => {
    setDraft(value)
    setSheetPath(path)
  }

  const groupingLabel = value.grouping.map((id) => labelOf(groupOptions, id)).filter(Boolean).join(', ')
  const activeFilters = filters.filter((f) => value.filters[f.id])
  const anyMostUsed = filters.some((f) => f.mostUsed)
  const ghostFilters = filters.filter((f) => !value.filters[f.id] && (!anyMostUsed || f.mostUsed))

  const groups: BottomSheetGroup[] = [
    {
      items: [
        {
          id: 'sort',
          label: texts.sort,
          icon: IconSortAscending,
          meta: labelOf(sortOptions, draft.sort),
          selected: true,
          children: [
            {
              items: sortOptions.map((o) => ({
                id: o.id,
                label: o.label,
                selected: draft.sort === o.id,
                onSelect: () => setDraft({ ...draft, sort: o.id }),
              })),
            },
          ],
        },
        {
          id: 'group',
          label: texts.group,
          icon: IconSection,
          meta: draft.grouping.map((id) => labelOf(groupOptions, id)).filter(Boolean).join(', ') || undefined,
          selected: draft.grouping.length > 0,
          children: [
            {
              items: groupOptions.map((o) => ({
                id: o.id,
                label: o.label,
                selected: draft.grouping.includes(o.id),
                onSelect: () =>
                  setDraft({
                    ...draft,
                    grouping: draft.grouping.includes(o.id) ? draft.grouping.filter((g) => g !== o.id) : [...draft.grouping, o.id],
                  }),
              })),
            },
          ],
        },
      ],
    },
    {
      title: texts.filter,
      items: filters.map((f) => ({
        id: `filter:${f.id}`,
        label: f.label,
        meta: labelOf(f.options, draft.filters[f.id]),
        selected: !!draft.filters[f.id],
        children: [
          {
            items: f.options.map((o) => ({
              id: o.id,
              label: o.label,
              selected: draft.filters[f.id] === o.id,
              // Tapping the chosen value again clears the filter
              onSelect: () => {
                const next = { ...draft.filters }
                if (next[f.id] === o.id) delete next[f.id]
                else next[f.id] = o.id
                setDraft({ ...draft, filters: next })
              },
            })),
          },
        ],
      })),
    },
    { items: [{ id: 'reset', label: texts.reset, icon: IconArrowBackUp, onSelect: () => setDraft(defaultView) }] },
  ]

  const removeFilter = (id: string) => {
    const next = { ...value.filters }
    delete next[id]
    onChange({ ...value, filters: next })
  }

  return (
    // Fixed toolbar-height/md, no vertical padding; controls centered (HD-H-01, HD-C-04)
    <div className={clsx('flex h-toolbar-height-md shrink-0 items-center gap-gap-cluster bg-surface pl-control-padding-x-md', className)}>
      <IconButton icon={IconAdjustments} label={texts.configure} variant="ghost" className="shrink-0" onClick={() => openSheet([])} />
      {/* One row that scrolls sideways; the config button stays on the left */}
      <div className="flex min-w-0 flex-1 items-center gap-gap-cluster overflow-x-auto pr-control-padding-x-md [scrollbar-width:none]">
        <Chip
          label={labelOf(sortOptions, value.sort) ?? texts.sort}
          iconLeft={IconSortAscending}
          onClick={() => openSheet(['sort'])}
          className="shrink-0"
        />
        {value.grouping.length > 0 ? (
          <Chip
            label={groupingLabel}
            iconLeft={IconSection}
            onClick={() => openSheet(['group'])}
            onRemove={() => onChange({ ...value, grouping: [] })}
            removeLabel={texts.removeGrouping}
            className="shrink-0"
          />
        ) : (
          <Chip label={texts.group} status="ghost" iconLeft={IconSection} onClick={() => openSheet(['group'])} className="shrink-0" />
        )}
        {activeFilters.map((f) => (
          <Chip
            key={f.id}
            label={`${f.label}: ${labelOf(f.options, value.filters[f.id])}`}
            iconLeft={IconFilter}
            onClick={() => openSheet([`filter:${f.id}`])}
            onRemove={() => removeFilter(f.id)}
            removeLabel={texts.removeFilter(f.label)}
            className="shrink-0"
          />
        ))}
        {ghostFilters.map((f) => (
          <Chip key={f.id} label={f.label} status="ghost" onClick={() => openSheet([`filter:${f.id}`])} className="shrink-0" />
        ))}
      </div>

      <BottomSheet
        open={sheetPath !== null}
        onClose={() => setSheetPath(null)}
        onConfirm={() => {
          onChange(draft)
          setSheetPath(null)
        }}
        title={texts.configure}
        subtitle={context}
        groups={groups}
        initialPath={sheetPath ?? []}
      />
    </div>
  )
}
