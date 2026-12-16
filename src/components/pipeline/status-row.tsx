'use client';

import type { ReactNode } from 'react';
import clsx from 'clsx';
import { IconAlertTriangle, IconCircleCheck, IconX } from '@bamboo/icons';

export type RowStatus = 'ok' | 'weak' | 'missing';

const ICON = { ok: IconCircleCheck, weak: IconAlertTriangle, missing: IconX } as const;
const COLOR = { ok: 'text-fg-success', weak: 'text-fg-warning', missing: 'text-fg-danger' } as const;

/**
 * One line of a compact status table: an icon for how it stands, a label, the value with an
 * optional note below, and actions on the right. Built here because Bamboo's `KeyValue` has no
 * status or action slot; it uses Bamboo's tokens and icons only.
 */
export function StatusRow({ status, label, value, note, children }: { status?: RowStatus; label: string; value: ReactNode; note?: ReactNode; children?: ReactNode }) {
  const Icon = status ? ICON[status] : undefined;
  return (
    <div className="flex items-start gap-gap-cluster border-t border-line-default py-gap-stack first:border-t-0">
      <span className={clsx('flex shrink-0 pt-gap-tight', status ? COLOR[status] : 'text-fg-subtle')}>
        {Icon ? <Icon aria-hidden="true" className="size-icon-size-sm" /> : <span className="size-icon-size-sm" />}
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="typo-body-sm text-fg-subtle">{label}</span>
        <span className="typo-body-md text-fg-default">{value}</span>
        {note && <span className="typo-body-sm text-fg-subtle">{note}</span>}
      </div>
      {children && <div className="flex shrink-0 flex-wrap justify-end gap-gap-tight">{children}</div>}
    </div>
  );
}

/**
 * One figure in a compact table: the label left, the value right, a hairline between rows.
 * Bamboo's horizontal `KeyValue` runs label and value together in a narrow panel; this keeps
 * the values in one column, with Bamboo's tokens only.
 */
export function FigureRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-gap-cluster border-t border-line-default py-gap-tight first:border-t-0">
      <dt className="typo-body-sm text-fg-subtle">{label}</dt>
      <dd className="text-right typo-body-sm text-fg-default">{value}</dd>
    </div>
  );
}
