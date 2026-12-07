import 'server-only';
import { cache } from 'react';
import { formatPayload, humanizeEventCode, type PayloadLine } from '@/lib/events';
import { getMaterialIdentityTimeline, listEventTypes, unwrap, type EventSchema } from '@/server/concore';

/** The event history of one material identity (a listing, a passport), newest first. */

export type TimelineEntry = {
  id: string;
  typeCode: string;
  /** Concore's description of the type, else the humanized code. */
  typeLabel: string;
  /** Display name (Concore already falls back from real name to e-mail). */
  actorName: string | undefined;
  /** `user`, `system` or `api_key`. */
  actorKind: string | undefined;
  occurredAt: string;
  affectedLabel: string;
  affectedKind: string;
  payload: PayloadLine[];
  commentCount: number;
};

const TIMELINE_LIMIT = 200;

/** Event type code → label, once per request. */
const eventTypeLabels = cache(async (): Promise<Map<string, string>> => {
  try {
    const types = await unwrap('listEventTypes', listEventTypes());
    return new Map(
      Object.values(types).map((type) => [
        type.code,
        type.description && type.description !== type.code ? type.description : humanizeEventCode(type.code),
      ]),
    );
  } catch {
    return new Map(); // labels are a nicety; the codes still read via humanizeEventCode
  }
});

/**
 * The org-scoped, machine-filtered timeline (`include_machine=false` drops the
 * `passport_block_refresh` row every user action writes beside its own event).
 */
export async function getIdentityTimeline(identityUuid: string): Promise<TimelineEntry[]> {
  const [events, labels] = await Promise.all([
    unwrap(
      'getMaterialIdentityTimeline',
      getMaterialIdentityTimeline({ path: { identity_uuid: identityUuid }, query: { limit: TIMELINE_LIMIT } }),
    ),
    eventTypeLabels(),
  ]);
  return events.map((event) => toEntry(event, labels));
}

function toEntry(event: EventSchema, labels: Map<string, string>): TimelineEntry {
  return {
    id: String(event.id),
    typeCode: event.event_type_code,
    typeLabel: labels.get(event.event_type_code) ?? humanizeEventCode(event.event_type_code),
    actorName: event.actor_name ?? undefined,
    actorKind: event.actor_kind ?? undefined,
    occurredAt: event.created_at,
    affectedLabel: event.affected.label,
    affectedKind: event.affected.kind,
    payload: formatPayload(event.payload),
    commentCount: event.comment_count ?? 0,
  };
}
