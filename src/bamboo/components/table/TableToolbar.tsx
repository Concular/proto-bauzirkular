import { Fragment, type Ref } from 'react'
import clsx from 'clsx'
import type { IconComponent } from '../../types/icon'
import { IconArrowsSort, IconCustomChip, IconCustomGrouping, IconFilter, IconLayoutList, IconSearch } from '../../icons'
import { Button } from '../button/Button'
import { ButtonGroup, type ButtonGroupItem } from '../button-group/ButtonGroup'
import { Chip } from '../chip/Chip'
import { Divider } from '../divider/Divider'
import { IconButton } from '../icon-button/IconButton'
import { InputField } from '../input-field/InputField'
import { SegmentedControl } from '../segmented-control/SegmentedControl'
import type { TableAction, TableChipStyle, TableCollections, TableSearch, TableTexts } from './Table'

export type TableRuleChip = { key: string; label: string; onClick?: () => void; onRemove: () => void }
export type TableRuleType = 'grouping' | 'filter' | 'sorting'

type TableToolbarProps = {
  title?: string
  subtitle?: string
  primaryAction?: TableAction
  secondaryAction?: TableAction
  collections?: TableCollections
  search?: TableSearch
  /** The Button group in the action buttons slot. Without items there is no action bar. */
  tools: ButtonGroupItem[]
  /** Further actions for the whole Table, e.g. export, as Icon buttons next to the Button group. */
  extraActions?: (TableAction & { icon: IconComponent })[]
  /** Chips per rule type; `undefined` = chip overview hidden ("Details einblenden" is off). */
  rules?: Record<TableRuleType, TableRuleChip[]>
  onResetAll: () => void
  chipStyle: TableChipStyle
  onChipStyleChange: (style: TableChipStyle) => void
  texts: TableTexts
  rootRef: Ref<HTMLDivElement>
}

const ruleIcons: Record<TableRuleType, IconComponent> = { grouping: IconCustomGrouping, filter: IconFilter, sorting: IconArrowsSort }

/** Figma: Table / Header – title, action bar and chip overview. */
export function TableToolbar({
  title,
  subtitle,
  primaryAction,
  secondaryAction,
  collections,
  search,
  tools,
  extraActions = [],
  rules,
  onResetAll,
  chipStyle,
  onChipStyleChange,
  texts,
  rootRef,
}: TableToolbarProps) {
  const ruleGroups = rules ? (Object.entries(rules) as [TableRuleType, TableRuleChip[]][]).filter(([, chips]) => chips.length > 0) : []
  const showActionBar = !!(collections || search || tools.length > 0 || extraActions.length > 0)

  const chipsOf = (type: TableRuleType, chips: TableRuleChip[]) => {
    const Icon = ruleIcons[type]
    return (
      <span className="flex min-w-0 flex-wrap items-center gap-gap-group">
        <Icon aria-label={texts.ruleType[type]} role="img" className="size-icon-size-md shrink-0 text-fg-subtle" />
        {chips.map((chip) => (
          <Chip
            key={chip.key}
            label={chip.label}
            size="xs"
            onClick={chip.onClick}
            onRemove={chip.onRemove}
            removeLabel={texts.removeRule(chip.label)}
          />
        ))}
      </span>
    )
  }

  return (
    <div ref={rootRef} className="flex flex-col">
      {title && (
        // Figma: Table / Header / Title – only when the Table is one section among others on the page
        // Fixed header-height/lg; title and optional subtitle each one line (HD-H-01, HD-C-02)
        <div className="flex h-header-height-lg shrink-0 items-center gap-gap-group border-b border-line-default px-inset">
          <div className="flex min-w-0 flex-1 flex-col gap-gap-tight">
            <h2 className="truncate typo-heading-card text-fg-default">{title}</h2>
            {subtitle && <p className="truncate typo-body-sm text-fg-subtle">{subtitle}</p>}
          </div>
          {(secondaryAction || primaryAction) && (
            <div className="flex shrink-0 items-center gap-gap-group">
              {secondaryAction && (
                <Button variant="secondary" iconLeft={secondaryAction.icon} onClick={secondaryAction.onClick}>
                  {secondaryAction.label}
                </Button>
              )}
              {primaryAction && (
                <Button variant="primary" iconLeft={primaryAction.icon} onClick={primaryAction.onClick}>
                  {primaryAction.label}
                </Button>
              )}
            </div>
          )}
        </div>
      )}

      {showActionBar && (
        // Figma: Table / Header / Action bar
        <div className="flex flex-col gap-gap-stack border-b border-line-default p-inset">
          <div className="flex flex-wrap items-center justify-between gap-gap-group">
            <div className="flex min-w-0 items-center gap-gap-group">
              {collections && <SegmentedControl {...collections} />}
              {search && (
                <InputField
                  label={search.label}
                  hideLabel
                  type="search"
                  placeholder={search.placeholder}
                  value={search.value}
                  onChange={(e) => search.onChange(e.target.value)}
                  iconRight={IconSearch}
                  className="w-64"
                />
              )}
              {/* TODO: Dropdown missing from the design system – view preset "Ansicht: Standard" (saved views) */}
            </div>
            <div className="flex items-center gap-gap-group">
              {tools.length > 0 && <ButtonGroup label={texts.tools} items={tools} />}
              {extraActions.map((action) => (
                <IconButton key={action.label} icon={action.icon} label={action.label} variant="tertiary" onClick={action.onClick} />
              ))}
            </div>
          </div>

          {rules && (
            // Figma: Table / Header / Chip overview
            <div className="flex items-start gap-gap-stack">
              <div
                className={clsx(
                  'flex min-h-control-height-md min-w-0 flex-1',
                  chipStyle === 'horizontal' ? 'flex-wrap items-center gap-gap-group' : 'flex-col justify-center gap-gap-stack',
                )}
              >
                {ruleGroups.length === 0 ? (
                  <span className="typo-body-sm text-fg-subtle">{texts.noRules}</span>
                ) : (
                  ruleGroups.map(([type, chips], i) => (
                    <Fragment key={type}>
                      {i > 0 && <Divider type="line" orientation={chipStyle === 'horizontal' ? 'vertical' : 'horizontal'} className="self-stretch" />}
                      {chipsOf(type, chips)}
                    </Fragment>
                  ))
                )}
                {ruleGroups.length > 0 && (
                  <Button variant="ghost" size="s" onClick={onResetAll} className={clsx(chipStyle === 'vertical' && 'self-start')}>
                    {texts.resetAll}
                  </Button>
                )}
              </div>
              <SegmentedControl
                label={texts.chipStyle}
                iconOnly
                value={chipStyle}
                onChange={onChipStyleChange}
                options={[
                  { value: 'horizontal', label: texts.chipStyleHorizontal, icon: IconCustomChip },
                  { value: 'vertical', label: texts.chipStyleVertical, icon: IconLayoutList },
                ]}
              />
            </div>
          )}
        </div>
      )}
    </div>
  )
}
