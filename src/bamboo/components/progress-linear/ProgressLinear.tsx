'use client'

import { useId } from 'react'
import clsx from 'clsx'
import { progressTone, type ProgressTone } from '../progress-circular/progressTone'

export type ProgressLinearProps = {
  /** What is counted or measured, e.g. "Bauteile zugeordnet", "hochgeladen". Ends the label; accessible name when the label is hidden. */
  what: string
  /** Countable progress: the label reads "{done}/{total} {what}", e.g. "25/100 Bauteile zugeordnet". */
  done?: number
  total?: number
  /** Percent 0–100 when there is no countable amount; the label reads "75 % hochgeladen" (rounded down). Ignored when `done` and `total` are set. */
  value?: number
  /** A running process (role="progressbar"): Tone=Info until 100 %, then Success. Without it the tone follows the value (role="meter"). */
  running?: boolean
  /** Figma: Show label. Hide only when the same value stands as text right next to the bar, e.g. in a table column. */
  showLabel?: boolean
  className?: string
}

const toneClasses: Record<ProgressTone, { track: string; indicator: string }> = {
  error: { track: 'bg-danger-subtle', indicator: 'bg-danger' },
  warning: { track: 'bg-warning-subtle', indicator: 'bg-warning' },
  success: { track: 'bg-success-subtle', indicator: 'bg-success' },
  info: { track: 'bg-brand-subtle', indicator: 'bg-brand' },
}

/**
 * Shows a known value from 0 to 100 % as a bar across the full width, labelled with the absolute progress.
 * Compact percentage, e.g. in a table cell or a card → Progress / Circular.
 * Unknown waiting time → Loader / Bar (TODO: missing from the design system).
 */
export function ProgressLinear({ what, done, total, value = 0, running = false, showLabel = true, className }: ProgressLinearProps) {
  const labelId = useId()
  const counted = done !== undefined && total !== undefined && total > 0
  const percent = Math.min(100, Math.max(0, counted ? (done / total) * 100 : value))
  const t = toneClasses[progressTone(percent, running)]
  const text = counted ? `${done}/${total} ${what}` : `${Math.floor(percent)} % ${what}`

  return (
    <div className={clsx('flex w-full flex-col gap-gap-tight', className)}>
      {showLabel && (
        <span id={labelId} className="typo-body-sm-strong text-fg-default">
          {text}
        </span>
      )}
      <div
        role={running ? 'progressbar' : 'meter'}
        aria-valuenow={Math.floor(percent)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuetext={text}
        aria-labelledby={showLabel ? labelId : undefined}
        aria-label={showLabel ? undefined : what}
        className={clsx('h-1 w-full overflow-hidden rounded-xs', t.track)}
      >
        <div className={clsx('h-full rounded-xs transition-all duration-300', t.indicator)} style={{ width: `${percent}%` }} />
      </div>
    </div>
  )
}
