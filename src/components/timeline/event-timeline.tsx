'use client';

import { useLocale, useTranslations } from 'next-intl';
import { EmptyState, KeyValue } from '@bamboo/components';
import { IconActivity } from '@bamboo/icons';
import { formatEventDayHeading, groupByDay, readableAffectedLabel } from '@/lib/events';
import { formatTime } from '@/lib/format';
import type { TimelineEntry } from '@/server/queries/events';

/**
 * An entity's event history, grouped by day, newest first. Read-only: comments on events
 * need a signed-in user (`CONCORE_AUTH=auth0`) and are not shown yet.
 *
 * TODO: Timeline missing from the design system; this composes headings, text tokens and
 * `KeyValue` instead of drawing a lookalike.
 */
export function EventTimeline({
  entries,
  hideAffected = 'material_identity',
}: {
  entries: TimelineEntry[];
  /** The affected kind that IS the page's entity, so its label is not repeated on every row. */
  hideAffected?: string;
}) {
  const t = useTranslations('timeline');
  const locale = useLocale();

  if (entries.length === 0) {
    return <EmptyState icon={IconActivity} description={t('empty')} />;
  }

  const actor = (entry: TimelineEntry) =>
    entry.actorKind === 'system' ? t('systemActor') : entry.actorKind === 'api_key' ? t('apiKeyActor') : entry.actorName;

  return (
    <ol className="flex flex-col gap-layout-section-gap">
      {groupByDay(entries).map((group) => (
        <li key={group.day} className="flex flex-col gap-gap-group">
          <h3 className="typo-heading-subsection text-fg-default">
            {formatEventDayHeading(group.entries[0].occurredAt, { today: t('today'), yesterday: t('yesterday') }, locale)}
          </h3>
          <ol className="flex flex-col gap-gap-stack border-l border-line-default pl-inset">
            {group.entries.map((entry) => {
              const affected = readableAffectedLabel(entry.affectedLabel, entry.affectedKind === hideAffected);
              const meta = [formatTime(new Date(entry.occurredAt), locale), actor(entry), affected].filter(Boolean).join(' · ');
              return (
                <li key={entry.id} className="flex flex-col gap-gap-tight">
                  <span className="typo-body-md-strong text-fg-default">{entry.typeLabel}</span>
                  <span className="typo-body-sm text-fg-subtle">
                    {meta}
                    {entry.commentCount > 0 && ` · ${t('comments', { count: entry.commentCount })}`}
                  </span>
                  {entry.payload.length > 0 && (
                    <dl className="flex flex-col gap-gap-tight">
                      {entry.payload.map((line) => (
                        <KeyValue key={line.key} label={line.key} value={line.value} orientation="horizontal" size="sm" />
                      ))}
                    </dl>
                  )}
                </li>
              );
            })}
          </ol>
        </li>
      ))}
    </ol>
  );
}
