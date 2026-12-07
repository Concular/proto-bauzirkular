'use client'

import { Checkbox, Radio, RadioGroup } from '@headlessui/react'
import clsx from 'clsx'
import { createContext, useContext, useId, type MouseEventHandler, type ReactNode } from 'react'
import { IconDotsVertical } from '../../icons'
import { Button } from '../button/Button'
import { IconButton } from '../icon-button/IconButton'
import { Menu, type MenuGroup } from '../menu/Menu'

export type CardAppearance = 'outlined' | 'elevated'
export type CardOrientation = 'vertical' | 'horizontal'

export type CardAction = {
  label: string
  onClick?: MouseEventHandler<HTMLElement>
  href?: string
}

export type CardProps<T extends string = string> = {
  /** Figma: Appearance. Outlined on pages; Elevated only when the Card floats above other content or lies on a surface without contrast. */
  appearance?: CardAppearance
  /** Figma: Orientation. Vertical in a grid and always on Schmal; Horizontal in single-column lists on Mittel and Breit. */
  orientation?: CardOrientation
  /** Figma: Show media. Leave it out on all Cards of a group as soon as one of them has no image. */
  image?: { src: string; alt: string }
  /** Figma: Header / Title. Wraps to max. 2 lines. Without a title the header is hidden. Required for interactive Cards – it is their accessible name. */
  title?: string
  /** Figma: Header / Subtitle. */
  subtitle?: string
  /** Figma: Header / Leading. An Avatar of the object, Size=M. */
  leading?: ReactNode
  /** Figma: Header / Action. Actions on the object, opened from the "more" icon in a Menu. */
  menu?: MenuGroup[]
  /** Accessible name of the "more" button. */
  menuLabel?: string
  /** Figma: Footer / Primary action. Rightmost; max. 1 per Card. */
  primaryAction?: CardAction
  /** Figma: Footer / Secondary action. */
  secondaryAction?: CardAction
  /** Figma: Content. Never another Card. */
  children?: ReactNode
  /** Figma: Interactive=True – the whole Card opens the object (stretched link). */
  href?: string
  /** Figma: Interactive=True – the whole Card runs an action, e.g. opens a drawer. */
  onClick?: MouseEventHandler<HTMLElement>
  /** Figma: State=Selected. Multiple selection: the whole Card is a checkbox. */
  selected?: boolean
  onSelectedChange?: (selected: boolean) => void
  /** Single selection: the value of this Card inside a `CardRadioGroup`. */
  value?: T
  className?: string
}

const appearanceClasses: Record<CardAppearance, string> = {
  outlined: 'border border-line-default bg-surface',
  elevated: 'bg-raised shadow-sm',
}

// The interactive element covers the whole Card (stretched link); header and footer controls sit above it
const stretched = clsx(
  'absolute inset-0 z-0 cursor-pointer rounded-xl',
  'outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-brand',
  'data-focus:outline-solid data-focus:outline-2 data-focus:outline-offset-2 data-focus:outline-line-brand',
  'hover:bg-overlay-hover active:bg-overlay-pressed',
)

const CardGroupContext = createContext(false)

/**
 * Groups the content of one object (project, building, material) – optional image, header, free content and actions –
 * usually in a grid. Height hugs the content; in a grid the Card fills its column, min. 280 px.
 * Comparable records → Table. Long compact list without images → Resource list (TODO: missing from the design system).
 * Status or hint → Alert / Box. Single key figure → Key value.
 */
export function Card<T extends string = string>({
  appearance = 'outlined',
  orientation = 'vertical',
  image,
  title,
  subtitle,
  leading,
  menu,
  menuLabel = 'Weitere Aktionen',
  primaryAction,
  secondaryAction,
  children,
  href,
  onClick,
  selected,
  onSelectedChange,
  value,
  className,
}: CardProps<T>) {
  const titleId = useId()
  const inRadioGroup = useContext(CardGroupContext)
  const horizontal = orientation === 'horizontal'

  let control: ReactNode = null
  if (inRadioGroup && value !== undefined) {
    // Headless UI drops aria-labelledby on Radio and Checkbox, so these take the title as aria-label
    control = <Radio value={value} aria-label={title} className={stretched} />
  } else if (onSelectedChange) {
    control = <Checkbox checked={selected} onChange={onSelectedChange} aria-label={title} className={stretched} />
  } else if (href) {
    control = <a href={href} onClick={onClick} aria-labelledby={titleId} className={stretched} />
  } else if (onClick) {
    control = <button type="button" onClick={onClick} aria-labelledby={titleId} className={stretched} />
  }

  return (
    <article
      className={clsx(
        'relative flex w-full min-w-70 overflow-hidden rounded-xl',
        horizontal ? 'flex-row' : 'flex-col',
        appearanceClasses[appearance],
        // Figma: State=Selected
        'has-data-checked:border-2 has-data-checked:border-line-brand',
        className,
      )}
    >
      {image && (
        <img
          src={image.src}
          alt={image.alt}
          className={clsx('shrink-0 bg-neutral object-cover', horizontal ? 'w-40 self-stretch' : 'aspect-video w-full')}
        />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-gap-stack p-inset">
        {title && (
          <div className="flex min-h-control-height-md items-center gap-control-gap-md py-1">
            {leading && <div className="flex shrink-0">{leading}</div>}
            <div className="flex min-w-0 flex-1 flex-col">
              <h3 id={titleId} className="line-clamp-2 typo-heading-card text-fg-default">
                {title}
              </h3>
              {subtitle && <p className="typo-body-sm text-fg-subtle">{subtitle}</p>}
            </div>
            {menu && (
              <Menu
                label={menuLabel}
                groups={menu}
                align="end"
                className="relative z-10"
                trigger={<IconButton icon={IconDotsVertical} label={menuLabel} variant="ghost" size="m" />}
              />
            )}
          </div>
        )}
        {children && <div className="flex flex-col typo-body-md text-fg-subtle">{children}</div>}
        {(primaryAction || secondaryAction) && (
          <div className="relative z-10 flex flex-wrap items-center justify-end gap-control-gap-md">
            {secondaryAction && <CardButton action={secondaryAction} variant="secondary" />}
            {primaryAction && <CardButton action={primaryAction} variant="primary" />}
          </div>
        )}
      </div>
      {control}
    </article>
  )
}

function CardButton({ action, variant }: { action: CardAction; variant: 'primary' | 'secondary' }) {
  return (
    <Button variant={variant} size="m" href={action.href} onClick={action.onClick}>
      {action.label}
    </Button>
  )
}

export type CardRadioGroupProps<T extends string = string> = {
  /** Accessible name of the group, e.g. "Vorlage". */
  label: string
  value?: T
  defaultValue?: T
  onChange?: (value: T) => void
  /** Cards with a `value`. Exactly one is selected. */
  children: ReactNode
  className?: string
}

/** Single selection of Cards (Figma: State=Selected): exactly one Card of the group is selected. Lay the Cards out with `className`. */
export function CardRadioGroup<T extends string = string>({ label, value, defaultValue, onChange, children, className }: CardRadioGroupProps<T>) {
  return (
    <CardGroupContext.Provider value>
      <RadioGroup value={value} defaultValue={defaultValue} onChange={onChange} aria-label={label} className={className}>
        {children}
      </RadioGroup>
    </CardGroupContext.Provider>
  )
}
