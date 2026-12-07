/**
 * Readers for URL search params (`searchParams` in `page.tsx`). Every reader is total: a
 * nonsense value means "not set", never an exception. Convention: a default is OMITTED from
 * the URL, so a clean view has a clean URL.
 *
 * Ported from concular-frontend `src/lib/marketplace/url-params.ts`.
 */

/** What Next hands a page: `await searchParams`. */
export type SearchParams = Record<string, string | string[] | undefined>;

/** The first value of a param that may repeat (`?tag=a&tag=b` → `a`). */
export function firstParam(value: unknown): string | undefined {
  if (Array.isArray(value)) return typeof value[0] === 'string' ? value[0] : undefined;
  return typeof value === 'string' ? value : undefined;
}

/** A non-empty trimmed string, or `undefined`. */
export function parseText(value: unknown): string | undefined {
  const trimmed = firstParam(value)?.trim();
  return trimmed ? trimmed : undefined;
}

/** 1-based page, or `undefined` for page 1 / a nonsense value. */
export function parsePage(value: unknown): number | undefined {
  const page = Number(firstParam(value));
  if (!Number.isFinite(page) || page < 2) return undefined;
  return Math.floor(page);
}

/** A single positive integer id (`?id=`), or `undefined`. */
export function parseId(value: unknown): number | undefined {
  const id = Number(firstParam(value));
  if (!Number.isFinite(id) || id <= 0) return undefined;
  return Math.floor(id);
}

/** A repeatable or comma-joined id list (`?id=1&id=2`, `?id=1,2`). */
export function parseIdList(value: unknown): string[] | undefined {
  const raw = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  const ids = raw
    .flatMap((v) => (typeof v === 'string' ? v.split(',') : []))
    .map((v) => v.trim())
    .filter(Boolean);
  return ids.length > 0 ? ids : undefined;
}

/** The same, for numeric ids. */
export function parseNumberList(value: unknown): number[] | undefined {
  const ids = (parseIdList(value) ?? []).map(Number).filter((n) => Number.isFinite(n));
  return ids.length > 0 ? ids : undefined;
}

/** `"true"` / `"false"` map through; anything else (including absent) is "all" (`undefined`). */
export function parseTriState(value: unknown): boolean | undefined {
  const text = typeof value === 'boolean' ? String(value) : firstParam(value);
  if (text === 'true') return true;
  if (text === 'false') return false;
  return undefined;
}

/** A value from a closed vocabulary, or `undefined`. */
export function parseEnum<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  const text = firstParam(value);
  return text !== undefined && (allowed as readonly string[]).includes(text) ? (text as T) : undefined;
}

/**
 * A value from a closed vocabulary, or one of its older spellings (so old bookmarks keep
 * working). Only the map's own keys count.
 */
export function parseEnumOrAlias<T extends string>(
  value: unknown,
  allowed: readonly T[],
  aliases: Readonly<Record<string, T>>,
): T | undefined {
  const text = firstParam(value);
  if (text === undefined) return undefined;
  const resolved = Object.prototype.hasOwnProperty.call(aliases, text) ? aliases[text] : text;
  return parseEnum(resolved, allowed);
}

/** A calendar date as date inputs produce it (`yyyy-mm-dd`), or `undefined`. */
export function parseIsoDate(value: unknown): string | undefined {
  const trimmed = firstParam(value)?.trim();
  if (!trimmed || !/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return undefined;
  return Number.isNaN(new Date(trimmed).getTime()) ? undefined : trimmed;
}

/** A non-negative amount (money, quantity), or `undefined`. */
export function parseAmount(value: unknown): number | undefined {
  const text = firstParam(value);
  if (text === undefined || text === '') return undefined;
  const amount = Number(text);
  return Number.isFinite(amount) && amount >= 0 ? amount : undefined;
}

/**
 * A query string from values, leaving out `undefined`, `''` and defaults so the URL stays
 * clean: `toSearch({ q: 'oak', page: undefined })` → `?q=oak`; nothing set → `''`.
 */
export function toSearch(values: Record<string, string | number | boolean | null | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null || value === '') continue;
    params.set(key, String(value));
  }
  const query = params.toString();
  return query ? `?${query}` : '';
}
