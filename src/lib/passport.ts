/**
 * Material passport helpers: what kind of passport a row is (derived from its blocks) and how
 * to label its owner. Isomorphic and pure. Ported from concular-frontend `src/lib/passport/`
 * (`passport-kind.ts`, `owner-label.ts`). Labels live in `messages/*.json` under `passports.*`.
 */

import type { Tone } from './marketplace';

export const PASSPORT_KINDS = ['catalog', 'audited', 'listed', 'manual'] as const;
export type PassportKind = (typeof PASSPORT_KINDS)[number];

export const PASSPORT_KIND_TONE: Record<PassportKind, Tone> = {
  catalog: 'neutral',
  audited: 'primary',
  listed: 'success',
  manual: 'warning',
};

/** The part of the `marketplace` block the kind needs. */
export interface MarketplaceBlockLike {
  is_published?: boolean | null;
  archived_at?: string | null;
}

/**
 * `listed` when the marketplace block says published (publication outranks origin), else
 * `catalog` with a `building_product` block, `audited` with `audit`, else `manual`. A list row
 * has no block payload, so without `marketplaceBlock` it is never `listed`.
 */
export function passportKind(
  blocks: readonly string[] | undefined | null,
  marketplaceBlock?: MarketplaceBlockLike | null,
): PassportKind {
  const has = new Set(blocks ?? []);
  if (has.has('marketplace') && marketplaceBlock?.is_published === true) return 'listed';
  if (has.has('building_product')) return 'catalog';
  if (has.has('audit')) return 'audited';
  return 'manual';
}

/** Neither audit nor catalog anchor: the only kind that can be deleted or sold directly. */
export function isOriginless(blocks: readonly string[] | undefined | null): boolean {
  const has = new Set(blocks ?? []);
  return !has.has('audit') && !has.has('building_product');
}

/** `org` (has an owner), `catalog` (Concular's catalogue), or `unknown` (not backfilled yet). */
export type OwnerKind = 'org' | 'catalog' | 'unknown';

export function ownerKind(ownerUuid: string | null | undefined, blocks: readonly string[] | undefined | null): OwnerKind {
  if (ownerUuid) return 'org';
  return (blocks ?? []).includes('building_product') ? 'catalog' : 'unknown';
}

/** Short form of a uuid for a cell whose name is not known. */
export function shortUuid(uuid: string): string {
  return uuid.slice(0, 8);
}
