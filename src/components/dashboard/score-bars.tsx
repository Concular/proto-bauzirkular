'use client';

import { useLocale, useTranslations } from 'next-intl';
import { formatAmount } from '@/lib/format';
import { bucketRange } from '@/lib/dashboard';

/**
 * Product drafts per score bucket as horizontal bars, one series or two (saved settings against
 * a preview). TODO: ChartCard missing from the design system — Bamboo has no chart component, so
 * this is a small stand-in from its data tokens: the series in `data/1`, the comparison in
 * `data/neutral` (DV-COL-03), bars from 0 (DV-SCL-01), every bar labelled with its count, so the
 * figure reads without colour (DV-A11Y-02) and the list is its own table view (DV-A11Y-03).
 */
export function ScoreBars({ series, compare, label }: { series: number[]; compare?: number[]; label: string }) {
  const t = useTranslations('dashboard.scores');
  const locale = useLocale();
  const max = Math.max(1, ...series, ...(compare ?? []));
  const width = (count: number) => `${(count / max) * 100}%`;

  return (
    <dl aria-label={label} className="flex flex-col gap-gap-stack">
      {series.map((count, index) => (
        <div key={index} className="grid grid-cols-6 items-center gap-gap-cluster">
          <dt className="whitespace-nowrap typo-body-sm text-fg-subtle">{t('bucket', bucketRange(index))}</dt>
          <dd className="col-span-5 flex flex-col gap-gap-tight">
            {compare && <Bar width={width(compare[index] ?? 0)} tone="neutral" text={formatAmount(compare[index] ?? 0, 0, locale)} />}
            <Bar width={width(count)} tone="series" text={formatAmount(count, 0, locale)} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Bar({ width, tone, text }: { width: string; tone: 'series' | 'neutral'; text: string }) {
  return (
    <div className="flex items-center gap-gap-cluster">
      <div className="h-3 min-w-0 flex-1">
        {/* Width is the data, not a layout value: an inline style, as Bamboo's ProgressLinear sets it. */}
        <div className={`h-full rounded-r-sm ${tone === 'series' ? 'bg-data-1' : 'bg-data-neutral'}`} style={{ width }} />
      </div>
      <span className="w-control-height-md typo-body-sm text-right tabular-nums">{text}</span>
    </div>
  );
}
