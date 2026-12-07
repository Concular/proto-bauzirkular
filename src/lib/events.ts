/**
 * Event-sourcing helpers: flatten untyped payloads, label event codes, group by day.
 * Isomorphic and pure. Ported from concular-frontend `src/features/EventTimeline/`
 * (`formatPayload.ts`, `eventLabels.ts`, `formatDate.ts`).
 */

import { DEFAULT_LOCALE, intlLocale, type Locale } from './locale';

export interface PayloadLine {
  /** Dotted path, e.g. `affected.label` or `variants.0.name`. */
  key: string;
  value: string;
}

const MAX_DEPTH = 4;

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isEmpty = (v: unknown): boolean =>
  v === null ||
  v === undefined ||
  v === '' ||
  (Array.isArray(v) && v.length === 0) ||
  (isPlainObject(v) && Object.keys(v).length === 0);

function walk(value: unknown, key: string, depth: number, out: PayloadLine[]) {
  if (isEmpty(value)) return;
  if (depth >= MAX_DEPTH) {
    out.push({ key, value: JSON.stringify(value) });
    return;
  }
  if (Array.isArray(value)) {
    if (value.every((el) => ['string', 'number', 'boolean'].includes(typeof el))) {
      out.push({ key, value: value.map(String).join(', ') });
    } else {
      value.forEach((el, i) => walk(el, `${key}.${i}`, depth + 1, out));
    }
    return;
  }
  if (isPlainObject(value)) {
    for (const [childKey, childValue] of Object.entries(value)) walk(childValue, `${key}.${childKey}`, depth + 1, out);
    return;
  }
  out.push({ key, value: String(value) }); // 0 and false are kept
}

/**
 * An event payload (untyped in Concore) as ordered display lines. Skips null and empty
 * values, recurses with dotted/indexed paths, joins flat scalar lists.
 */
export function formatPayload(payload: unknown): PayloadLine[] {
  if (!isPlainObject(payload)) return [];
  const out: PayloadLine[] = [];
  for (const [key, value] of Object.entries(payload)) walk(value, key, 0, out);
  return out;
}

/** `manual_block_replace` → `Manual block replace`: the last resort for an unknown code. */
export function humanizeEventCode(code: string): string {
  const words = code.split('_').filter(Boolean).join(' ');
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : code;
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/**
 * The "affected" label worth showing, or `undefined`: dropped when the page already is that
 * entity, and when Concore fell back to a raw uuid (which tells a person nothing).
 */
export function readableAffectedLabel(label: string | undefined, hidden: boolean): string | undefined {
  if (hidden || !label || UUID.test(label)) return undefined;
  return label;
}

/** The local calendar day of a timestamp (`2026-01-02`), the key timelines group by. */
export function eventDayKey(value: string | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** The heading over one day: `today` / `yesterday` (already translated), else the long date. */
export function formatEventDayHeading(
  value: string | null | undefined,
  labels: { today: string; yesterday: string },
  locale: Locale = DEFAULT_LOCALE,
  now: Date = new Date(),
): string {
  const key = eventDayKey(value);
  if (!key || !value) return '';
  if (key === eventDayKey(now.toISOString())) return labels.today;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (key === eventDayKey(yesterday.toISOString())) return labels.yesterday;
  return new Date(value).toLocaleDateString(intlLocale(locale), { day: 'numeric', month: 'long', year: 'numeric' });
}

/** Entries grouped by local day, in the order given (newest first from Concore). */
export function groupByDay<T extends { occurredAt: string }>(entries: readonly T[]): { day: string; entries: T[] }[] {
  const groups: { day: string; entries: T[] }[] = [];
  for (const entry of entries) {
    const day = eventDayKey(entry.occurredAt);
    const last = groups.at(-1);
    if (last && last.day === day) last.entries.push(entry);
    else groups.push({ day, entries: [entry] });
  }
  return groups;
}
