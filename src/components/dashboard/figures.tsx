'use client';

import { type Concept, ConceptIcon } from '@/components/app/concepts';

/**
 * Small figures for the dashboard. TODO: ChartCard and a stat tile missing from the design
 * system — Bamboo has neither, so these are stand-ins from its tokens: tiles in the look of
 * Bamboo's Card (outlined, `bg-surface`), bars in `data/1` on a `bg-canvas` track, status in
 * `bg-success` / `bg-warning` / `bg-danger` (DV-COL-04). Every bar and segment is named and
 * counted in text beside it, so nothing reads by colour alone (DV-A11Y-02), and the text is the
 * table view (DV-A11Y-03).
 */

/** One headline number with what it is, and a line of context under it. */
export function StatTile({ label, value, detail, concept }: { label: string; value: string; detail?: string; concept?: Concept }) {
  return (
    <div className="flex flex-col gap-gap-tight rounded-xl border border-line-default bg-surface p-inset">
      <span className="flex items-center gap-gap-tight typo-body-sm text-fg-subtle">
        {concept && <ConceptIcon concept={concept} />}
        {label}
      </span>
      <span className="typo-heading-page tabular-nums text-fg-default">{value}</span>
      {detail && <span className="typo-body-sm text-fg-subtle">{detail}</span>}
    </div>
  );
}

export type Meter = { key: string; label: string; value: number; text: string };

/** Named counts, each against the same whole: the name and count on a line, a thin bar under it (fits narrow columns). */
export function MeterList({ label, whole, rows }: { label: string; whole: number; rows: Meter[] }) {
  return (
    <dl aria-label={label} className="flex flex-col gap-gap-stack">
      {rows.map((row) => (
        <div key={row.key} className="flex flex-col gap-gap-tight">
          <div className="flex items-baseline justify-between gap-gap-cluster typo-body-sm">
            <dt className="text-fg-default">{row.label}</dt>
            <dd className="tabular-nums text-fg-default">{row.text}</dd>
          </div>
          <div aria-hidden className="h-1.5 overflow-hidden rounded-full bg-canvas">
            {/* Width is the data, not a layout value: an inline style, as Bamboo's ProgressLinear sets it. */}
            <div className="h-full rounded-full bg-data-1" style={{ width: `${whole > 0 ? (row.value / whole) * 100 : 0}%` }} />
          </div>
        </div>
      ))}
    </dl>
  );
}

export type Segment = { key: string; label: string; value: number; text: string; tone: 'success' | 'warning' | 'danger' | 'neutral' };

const TONE: Record<Segment['tone'], string> = { success: 'bg-success', warning: 'bg-warning', danger: 'bg-danger', neutral: 'bg-data-neutral' };

/** One whole split into parts: a thin bar with a surface gap between parts, and a legend with the counts. */
export function SegmentBar({ label, segments }: { label: string; segments: Segment[] }) {
  const whole = segments.reduce((sum, segment) => sum + segment.value, 0);
  return (
    <div className="flex flex-col gap-gap-stack">
      <div aria-hidden className="flex h-2 gap-0.5 overflow-hidden rounded-full bg-canvas">
        {segments
          .filter((segment) => segment.value > 0)
          .map((segment) => (
            <div key={segment.key} className={`h-full ${TONE[segment.tone]}`} style={{ width: `${(segment.value / Math.max(1, whole)) * 100}%` }} />
          ))}
      </div>
      <dl aria-label={label} className="flex flex-wrap gap-x-layout-gutter gap-y-gap-tight">
        {segments.map((segment) => (
          <div key={segment.key} className="flex items-center gap-gap-tight typo-body-sm">
            <span aria-hidden className={`size-2 rounded-full ${TONE[segment.tone]}`} />
            <dt className="text-fg-subtle">{segment.label}</dt>
            <dd className="tabular-nums text-fg-default">{segment.text}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
