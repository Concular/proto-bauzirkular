import clsx from 'clsx'

export type DividerType = 'text' | 'title' | 'line'
export type DividerOrientation = 'horizontal' | 'vertical'

export type DividerProps = {
  /** Figma: Type. Text = short separator between alternatives, e.g. "oder". Title = names a section inside a form or panel. Line = no label. */
  type?: DividerType
  /** Figma: Label / Title. Required for Text and Title. 1–3 words, single line, text only. Not in Figma yet as a text property. */
  label?: string
  /** Figma: Orientation. Vertical only with Type=Line – separates groups in a horizontal row, e.g. a toolbar. */
  orientation?: DividerOrientation
  className?: string
}

const labelClasses: Record<Exclude<DividerType, 'line'>, string> = {
  text: 'typo-body-md',
  title: 'typo-heading-subsection',
}

/**
 * Visually separates related groups of content, optionally with a label. Brings no outer margin – the parent's gap sets the spacing.
 * Not between table or list rows, and not where spacing alone separates the groups. Page section title → a heading (`typo-heading-section`).
 */
export function Divider({ type = 'text', label, orientation = 'horizontal', className }: DividerProps) {
  if (type === 'line') {
    return orientation === 'vertical' ? (
      <div role="separator" aria-orientation="vertical" className={clsx('shrink-0 self-stretch border-l border-line-default', className)} />
    ) : (
      <hr className={clsx('w-full border-line-default', className)} />
    )
  }

  return (
    <div className={clsx('flex w-full items-center gap-gap-cluster', className)}>
      <span aria-hidden="true" className="flex-1 border-t border-line-default" />
      <span className={clsx('shrink-0 whitespace-nowrap text-fg-default', labelClasses[type])}>{label}</span>
      <span aria-hidden="true" className="flex-1 border-t border-line-default" />
    </div>
  )
}
