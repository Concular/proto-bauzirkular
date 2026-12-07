import clsx from 'clsx'
import { progressTone, type ProgressTone } from './progressTone'

export type ProgressCircularSize = 'xs' | 's' | 'm' | 'l' | 'xl'

export type ProgressCircularProps = {
  /** Known value from 0 to 100. Shown as whole percent, rounded down. */
  value: number
  /** Figma: Size. XS/S = table rows and lists, M = cards, L/XL = detail and result pages. */
  size?: ProgressCircularSize
  /** A running process (role="progressbar"): Tone=Info until 100 %, then Success. Without it the value is a measurement or completeness (role="meter") and the tone follows the value. */
  running?: boolean
  /** Figma: Show value. Hide only when the same value stands as text right next to the ring. */
  showValue?: boolean
  /** Accessible name, e.g. "Vollständigkeit Materialpass". Only when the surroundings (row header, heading) do not give the context. */
  label?: string
  /** Id of a visible element that names the value, e.g. the heading above. */
  'aria-labelledby'?: string
  className?: string
}

// Ring diameter from the media tokens; stroke widths in the 20–64 viewBox units from Figma
const sizeClasses: Record<ProgressCircularSize, { root: string; box: number; stroke: number; text: string; inside: boolean }> = {
  xs: { root: 'size-media-xs', box: 20, stroke: 2.5, text: 'typo-body-sm-strong', inside: false },
  s: { root: 'size-media-sm', box: 24, stroke: 3, text: 'typo-body-sm-strong', inside: false },
  m: { root: 'size-media-md', box: 32, stroke: 4, text: 'typo-body-md-strong', inside: false },
  l: { root: 'size-media-lg', box: 48, stroke: 5, text: 'typo-body-sm-strong', inside: true },
  xl: { root: 'size-media-xl', box: 64, stroke: 6, text: 'typo-body-lg-strong', inside: true },
}

// The ring uses the bg/* tokens from Figma; they have no stroke utility, so they are referenced as variables
const toneClasses: Record<ProgressTone, { track: string; indicator: string }> = {
  error: { track: 'stroke-(--bg-danger-subtle)', indicator: 'stroke-(--bg-danger)' },
  warning: { track: 'stroke-(--bg-warning-subtle)', indicator: 'stroke-(--bg-warning)' },
  success: { track: 'stroke-(--bg-success-subtle)', indicator: 'stroke-(--bg-success)' },
  info: { track: 'stroke-(--bg-brand-subtle)', indicator: 'stroke-(--bg-brand)' },
}

/**
 * Shows a known value from 0 to 100 % compactly as a ring – the progress of a running process or a completeness.
 * Unknown waiting time → Spinner. Status without a value → Badge / Status. Value with a unit → Key value.
 * Progress across the full width or with absolute numbers → Progress / Linear.
 */
export function ProgressCircular({
  value,
  size = 'xl',
  running = false,
  showValue = true,
  label,
  'aria-labelledby': labelledBy,
  className,
}: ProgressCircularProps) {
  const clamped = Math.min(100, Math.max(0, value))
  const percent = Math.floor(clamped)
  const s = sizeClasses[size]
  const t = toneClasses[progressTone(clamped, running)]
  const radius = (s.box - s.stroke) / 2
  const circumference = 2 * Math.PI * radius

  return (
    <span
      role={running ? 'progressbar' : 'meter'}
      aria-valuenow={percent}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuetext={`${percent}%`}
      aria-label={label}
      aria-labelledby={labelledBy}
      className={clsx('inline-flex shrink-0 items-center gap-2', className)}
    >
      <span className={clsx('relative inline-flex shrink-0 items-center justify-center', s.root)}>
        <svg viewBox={`0 0 ${s.box} ${s.box}`} fill="none" aria-hidden="true" className="absolute inset-0 size-full -rotate-90">
          <circle cx={s.box / 2} cy={s.box / 2} r={radius} strokeWidth={s.stroke} className={t.track} />
          <circle
            cx={s.box / 2}
            cy={s.box / 2}
            r={radius}
            strokeWidth={s.stroke}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={circumference * (1 - clamped / 100)}
            className={clsx(t.indicator, percent === 0 && 'hidden', 'transition-all duration-300')}
          />
        </svg>
        {showValue && s.inside && (
          <span aria-hidden="true" className={clsx('relative text-fg-default', s.text)}>
            {percent}%
          </span>
        )}
      </span>
      {showValue && !s.inside && (
        <span aria-hidden="true" className={clsx('text-fg-default', s.text)}>
          {percent}%
        </span>
      )}
    </span>
  )
}
