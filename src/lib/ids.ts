/**
 * Small string helpers for ids, slugs and links. Isomorphic and pure.
 * Ported from concular-frontend `src/lib/entity-id.ts`, `marketplace/slug.ts`, `mailto.ts`.
 */

/**
 * The integer id a search box query names, if it names one: `4711`, or `4711` after a `#`
 * (how tables print ids). Anything else is `null` and the search stays a text search. Match the id
 * EXACTLY: a substring match would make `47` hit 4711, 1470 and 8047 alike.
 */
export function parseEntityIdQuery(query: string): number | null {
  const match = /^#?\s*(\d+)$/.exec(query.trim());
  if (!match) return null;
  const id = Number(match[1]);
  return Number.isSafeInteger(id) ? id : null;
}

/** Lowercase, hyphenated, German umlauts spelled out: `Türblätter Eiche` → `tuerblaetter-eiche`. */
export function slugify(title: string): string {
  return title
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

/** A `mailto:` link with subject and body. Spaces as `%20`: mail clients don't read `+` back. */
export function mailtoHref(address: string, fields: { subject: string; body: string }): string {
  return `mailto:${address}?${new URLSearchParams(fields).toString().replace(/\+/g, '%20')}`;
}
